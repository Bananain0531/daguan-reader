'use client';
import {annotateBook} from '../book-content';
import {bookEntry,type LibraryEntry,type ReadingPosition} from '../library-types';
import {sampleBook,type ReaderBook} from '../sample-book';
import {localGet,localSet,localDelete,localList,localMutate,localRecordsTransaction} from './database';
import {writeLocalFile,deleteLocalFile,prepareLocalFile,discardLocalFileValue} from './file-store';
import {isDiskLibraryWorkspace} from './disk-library';
export async function listLocalBooks(owner:string){return (await localList<LibraryEntry>(owner,'english:entry:')).map(item=>item.value).sort((a,b)=>b.updatedAt-a.updatedAt);}
export async function getLocalBook(owner:string,id:string){const book=await localGet<ReaderBook>(owner,'english:book:'+id);if(book)return annotateBook(book);if(id===sampleBook.id)return sampleBook;throw new Error('这本书未保存在当前本机资料空间，请先导入或迁移。');}
export async function saveLocalBook(owner:string,book:ReaderBook,file?:Blob){
  if(!book.id||!book.chapters.length)throw new Error('书籍正文为空。');
  const entryKey='english:entry:'+book.id,bookKey='english:book:'+book.id,fileKey='english:file:'+book.id;
  if(isDiskLibraryWorkspace(owner)){
    const previous=await localGet<LibraryEntry>(owner,entryKey),entry=bookEntry(book,previous||{chapter:0,page:0},Date.now());
    if(file)await writeLocalFile(owner,fileKey,file);await localSet(owner,bookKey,book);await localSet(owner,entryKey,entry);return {book,entry};
  }
  const prepared=file?await prepareLocalFile(owner,file):undefined;
  let committed:{entry:LibraryEntry;previousFile:unknown};
  try{
    committed=await localRecordsTransaction(owner,[entryKey,bookKey,fileKey],current=>{
      const entry=bookEntry(book,(current.get(entryKey) as LibraryEntry|undefined)||{chapter:0,page:0},Date.now());
      const changes=new Map<string,unknown>([[bookKey,book],[entryKey,entry]]);if(prepared)changes.set(fileKey,prepared.value);
      return {changes,result:{entry,previousFile:current.get(fileKey)}};
    });
  }catch(error){await prepared?.discard();throw error;}
  if(prepared)await discardLocalFileValue(committed.previousFile);
  return {book,entry:committed.entry};
}
export async function saveLocalPosition(owner:string,book:ReaderBook,position:ReadingPosition){return localMutate<LibraryEntry>(owner,'english:entry:'+book.id,old=>old?{...old,...bookEntry(book,position,Date.now())}:undefined);}
export async function removeLocalBook(owner:string,id:string){
  if(isDiskLibraryWorkspace(owner)){await localMutate<Record<string,unknown>>(owner,'preprocess:task:'+id,current=>current?{...current,status:'cancelled'}:undefined);await localDelete(owner,'english:entry:'+id);await localDelete(owner,'english:book:'+id);await deleteLocalFile(owner,'english:file:'+id);return;}
  const task='preprocess:task:'+id,file='english:file:'+id,entry='english:entry:'+id,book='english:book:'+id;
  const previous=await localRecordsTransaction(owner,[task,file,entry,book],current=>{const running=current.get(task) as Record<string,unknown>|undefined;return {changes:new Map([[task,running?{...running,status:'cancelled'}:undefined],[file,undefined],[entry,undefined],[book,undefined]]),result:current.get(file)};});
  await discardLocalFileValue(previous);
}
/** Explicit read-only cloud migration; normal opening never calls this. */
export async function migrateCloudEnglishLibrary(owner:string){const {libraryRequest,loadStoredBook}=await import('../library-import-client');const data=await libraryRequest('/api/library?profile=english') as {entries:LibraryEntry[]};let count=0;const errors:string[]=[];for(const entry of data.entries){try{if(await localGet(owner,'english:entry:'+entry.id))continue;const loaded=await loadStoredBook(entry.id,undefined,{owner});await saveLocalBook(owner,loaded.book);await localSet(owner,'english:entry:'+entry.id,entry);count++;}catch(error){errors.push(entry.title+'：'+(error instanceof Error?error.message:'读取失败'));}}return {count,errors};}
