'use client';
import {localGet,localSet,localList,localMutate,localDelete,localRecordsTransaction} from './database';
import {writeLocalFile,deleteLocalFile,prepareLocalFile,discardLocalFileValue} from './file-store';
import {isDiskLibraryWorkspace} from './disk-library';
import {bookEntry,type LibraryEntry} from '../library-types';
import type {ReaderBook} from '../sample-book';
import {chineseContentRevision,chineseProgress,defaultChinesePosition,defaultChinesePreferences,validateChineseAnnotations,validateChinesePosition,validateChinesePreferences,type ChineseBookState,type ChineseBookPatch,type ChineseLibraryEntry,type ChinesePreferences} from '../chinese-types';
const bookKey=(id:string)=>'chinese:book:'+id,stateKey=(id:string)=>'chinese:state:'+id,entryKey=(id:string)=>'chinese:entry:'+id;
export async function loadLocalChineseBook(owner:string,id:string){const [book,entry]=await Promise.all([localGet<ReaderBook>(owner,bookKey(id)),localGet<LibraryEntry>(owner,entryKey(id))]);if(!book||!entry)throw Object.assign(new Error('这本书不在本机中文书架中。'),{status:404});return {book,entry};}
export async function listLocalChineseBooks(owner:string):Promise<ChineseLibraryEntry[]>{const rows=await localList<ChineseBookState>(owner,'chinese:state:');const entries=await localList<LibraryEntry>(owner,'chinese:entry:');const known=new Map(entries.map(row=>[row.value.id,row.value]));return rows.flatMap(({value:state})=>{const entry=known.get(state.bookId);return entry?[{...entry,...(state.title?{title:state.title}:{}),...(state.author!==undefined?{author:state.author}:{}),readingProfile:'chinese' as const,readingType:state.readingType,sourceLanguage:state.sourceLanguage,contentRevision:state.contentRevision,position:state.position,chapter:state.position.chapter,page:Math.floor(state.position.paragraph/3),progress:state.progress,version:state.version,updatedAt:state.updatedAt,importedAt:entry.updatedAt}]:[];});}
export async function saveLocalChineseBook(owner:string,input:ReaderBook,file?:Blob){
  let book={...input,chapters:input.chapters.map((chapter,index)=>({...chapter,id:`chapter-${index+1}`}))};const revision=await chineseContentRevision(book),now=Date.now();
  const previous=await localGet<ChineseBookState>(owner,stateKey(book.id));if(previous&&previous.contentRevision!==revision)book={...book,id:'zh-'+crypto.randomUUID()};
  if(!isDiskLibraryWorkspace(owner)){
    const fileKey='chinese:file:'+book.id,keys=[bookKey(book.id),entryKey(book.id),stateKey(book.id),fileKey],prepared=file?await prepareLocalFile(owner,file):undefined;
    let committed:{entry:LibraryEntry;previousFile:unknown};
    try{committed=await localRecordsTransaction(owner,keys,current=>{
      const existing=current.get(stateKey(book.id)) as ChineseBookState|undefined;
      if(existing&&existing.contentRevision!==revision)throw new Error('同名书籍内容版本已变化，请使用新的导入标识。');
      const state=existing||{bookId:book.id,contentRevision:revision,readingProfile:'chinese',readingType:'general',sourceLanguage:book.metadata?.language?.slice(0,32)||'zh',position:defaultChinesePosition(book),annotations:[],version:1,updatedAt:now,progress:0};
      const entry=bookEntry(book,(current.get(entryKey(book.id)) as LibraryEntry|undefined),now);
      const changes=new Map<string,unknown>([[bookKey(book.id),book],[entryKey(book.id),entry],[stateKey(book.id),state]]);if(prepared)changes.set(fileKey,prepared.value);
      return {changes,result:{entry,previousFile:current.get(fileKey)}};
    });}catch(error){await prepared?.discard();throw error;}
    if(prepared)await discardLocalFileValue(committed.previousFile);
    return {book,entry:committed.entry};
  }
  if(file)await writeLocalFile(owner,'chinese:file:'+book.id,file);
  await localSet(owner,bookKey(book.id),book);const entry=bookEntry(book,undefined,now);await localSet(owner,entryKey(book.id),entry);
  await localMutate<ChineseBookState>(owner,stateKey(book.id),current=>{if(current){if(current.contentRevision!==revision)throw new Error('同名书籍内容版本已变化，请使用新的导入标识。');return current;}return {bookId:book.id,contentRevision:revision,readingProfile:'chinese',readingType:'general',sourceLanguage:book.metadata?.language?.slice(0,32)||'zh',position:defaultChinesePosition(book),annotations:[],version:1,updatedAt:now,progress:0};});return {book,entry};
}
export async function getLocalChineseState(owner:string,id:string){const state=await localGet<ChineseBookState>(owner,stateKey(id));if(!state)throw Object.assign(new Error('本机中文阅读记录不存在。'),{status:404});return state;}
export async function patchLocalChineseState(owner:string,id:string,patch:ChineseBookPatch){const {book}=await loadLocalChineseBook(owner,id);return (await localMutate<ChineseBookState>(owner,stateKey(id),state=>{
  if(!state)throw Object.assign(new Error('书籍已在其他标签页删除。'),{status:404});
  if(state.contentRevision!==patch.contentRevision)throw new Error('原文版本已变化，请核对后保存。');if(patch.expectedVersion!==undefined&&patch.expectedVersion!==state.version)throw Object.assign(new Error('其他标签页已更新本条阅读记录。'),{status:409,state});
  if(patch.readingProfile&&patch.readingProfile!=='chinese')throw new Error('中文书架归属不能移动到其他模式。');
  if(patch.readingType!==undefined&&!['general','novel','nonfiction','classic'].includes(patch.readingType))throw new Error('阅读类型无效。');
  for(const key of ['title','author'] as const)if(patch[key]!==undefined&&(typeof patch[key]!=='string'||patch[key]!.length>1000||key==='title'&&!patch[key]!.trim()))throw new Error('书籍信息无效。');
  const position=patch.position?validateChinesePosition(book,patch.position):state.position;
  return {...state,...(patch.title!==undefined?{title:patch.title.trim()}:{}),...(patch.author!==undefined?{author:patch.author.trim()}:{}),...(patch.readingType?{readingType:patch.readingType}:{}),...(patch.sourceLanguage?{sourceLanguage:patch.sourceLanguage.slice(0,32)}:{}),annotations:patch.annotations?validateChineseAnnotations(book,state.contentRevision,patch.annotations):state.annotations,position,progress:chineseProgress(book,position),version:state.version+1,updatedAt:Date.now()};
}))!;}
export async function chineseLocalRequest(owner:string,url:string,options?:RequestInit):Promise<unknown>{const method=options?.method||'GET',body=options?.body?JSON.parse(String(options.body)) as unknown:undefined;
  if(url==='/api/chinese/library')return {entries:await listLocalChineseBooks(owner)};
  if(url==='/api/chinese/preferences'){if(method==='GET')return {preferences:await localGet<ChinesePreferences>(owner,'chinese:preferences')||defaultChinesePreferences};const preferences=validateChinesePreferences(body);await localSet(owner,'chinese:preferences',preferences);return {preferences};}
  const id=decodeURIComponent(url.split('/').pop()||'');
  if(method==='DELETE'){
    if(isDiskLibraryWorkspace(owner)){await localMutate<Record<string,unknown>>(owner,'preprocess:task:'+id,current=>current?{...current,status:'cancelled'}:undefined);await localDelete(owner,stateKey(id));await localDelete(owner,entryKey(id));await localDelete(owner,bookKey(id));await deleteLocalFile(owner,'chinese:file:'+id);return {};}
    const task='preprocess:task:'+id,file='chinese:file:'+id;
    const previous=await localRecordsTransaction(owner,[task,file,stateKey(id),entryKey(id),bookKey(id)],current=>{const running=current.get(task) as Record<string,unknown>|undefined;return {changes:new Map([[task,running?{...running,status:'cancelled'}:undefined],[file,undefined],[stateKey(id),undefined],[entryKey(id),undefined],[bookKey(id),undefined]]),result:current.get(file)};});
    await discardLocalFileValue(previous);return {};
  }
  return {state:method==='GET'?await getLocalChineseState(owner,id):await patchLocalChineseState(owner,id,body as ChineseBookPatch)};
}
/** Explicit GET-only migration; existing local revisions are never overwritten. */
export async function migrateChineseFromCloud(owner:string,onProgress?:(completed:number,total:number)=>void){const response=await fetch('/api/chinese/library',{cache:'no-store'}),data=await response.json() as {entries:ChineseLibraryEntry[];error?:string};if(!response.ok||!Array.isArray(data.entries))throw new Error(data.error||'旧中文书架无法读取。');let completed=0;const {loadStoredBook}=await import('../library-import-client');for(const entry of data.entries){if(!await localGet(owner,stateKey(entry.id))){const [{book},stateResponse]=await Promise.all([loadStoredBook(entry.id,undefined,{owner}),fetch('/api/chinese/books/'+encodeURIComponent(entry.id),{cache:'no-store'})]);const stateData=await stateResponse.json() as {state:ChineseBookState;error?:string};if(!stateResponse.ok||!stateData.state)throw new Error(stateData.error||'旧中文笔记无法读取。');await localSet(owner,bookKey(book.id),book);await localSet(owner,entryKey(book.id),entry);await localSet(owner,stateKey(book.id),stateData.state);}onProgress?.(++completed,data.entries.length);}return completed;}
