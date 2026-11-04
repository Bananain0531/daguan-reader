import type {ReaderBook} from './sample-book';
import type {LibraryEntry} from './library-types';
import {annotateBook} from './book-content';
import {readerJSON} from './reader-json';
import {cachedBook,cacheBook,forgetCachedBook} from './book-cache';

const temporary=(error:unknown)=>{const status=(error as {status?:number})?.status;return !status||status>=500||status===408;};
export async function libraryRequest(url:string,options?:RequestInit,wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))){
  const headers=new Headers(options?.headers);headers.set('x-transight-library-stream','1');
  const attempts=!options?.method||options.method==='GET'?3:1;
  for(let attempt=0;attempt<attempts;attempt++){
    try{let response:Response;try{response=await fetch(url,{cache:'no-store',...options,headers});}catch{throw Object.assign(new Error('书架连接暂时中断，请稍后重试。'),{status:0});}
      return await readerJSON(response,'书架响应未完成，请稍后重试。');
    }catch(error){if(attempt===attempts-1||!temporary(error))throw error;await wait(1500*(attempt+1));}
  }
  throw new Error('书架暂时无法连接，请稍后重试。');
}
const importRequest=(url:string,options?:RequestInit)=>libraryRequest(url,options);
export async function loadStoredBook(id:string,request=importRequest,options?:{owner:string;onProgress?:(completed:number,total:number)=>void}){
  const url=`/api/library/${encodeURIComponent(id)}`;let manifest;
  try{manifest=await request(url+'?view=transfer');}catch(error){if(options?.owner&&(error as {status?:number}).status===404)void forgetCachedBook(options.owner,id).catch(()=>{});throw error;}
  if(manifest.book)return manifest as unknown as {book:ReaderBook;entry:LibraryEntry};
  const transfer=manifest.transfer as {version:string;parts:{index:number;segments:number}[]};
  if(!transfer||!/^[a-f0-9-]{36}$/i.test(transfer.version)||!Array.isArray(transfer.parts)||!transfer.parts.length||transfer.parts.length>32)throw new Error('书籍分块信息无效，请重新打开。');
  if(options?.owner){const cached=await cachedBook(options.owner,id,transfer.version).catch(()=>null);if(cached)return {book:annotateBook(cached),entry:manifest.entry as LibraryEntry};}
  const pieces:{part:number;segment:number}[]=[];
  for(const [index,part]of transfer.parts.entries()){
    if(part.index!==index||!Number.isInteger(part.segments)||part.segments<1||part.segments>5)throw new Error('书籍分块信息无效，请重新打开。');
    for(let segment=0;segment<part.segments;segment++)pieces.push({part:index,segment});
  }
  const texts=new Array<string>(pieces.length);let next=0,completed=0;options?.onProgress?.(0,pieces.length);
  await Promise.all(Array.from({length:Math.min(3,pieces.length)},async()=>{while(next<pieces.length){const index=next++,piece=pieces[index],data=await request(`${url}?view=part&version=${transfer.version}&part=${piece.part}&segment=${piece.segment}`);
    if(data.version!==transfer.version||data.part!==piece.part||data.segment!==piece.segment||typeof data.content!=='string')throw new Error('书籍分块不匹配，请重新打开。');texts[index]=data.content;options?.onProgress?.(++completed,pieces.length);
  }}));
  let book:ReaderBook;try{book=JSON.parse(texts.join('')) as ReaderBook;}catch{throw new Error('书籍正文未完整读取，请重新打开。');}
  if(book.id!==id||!Array.isArray(book.chapters))throw new Error('书籍正文不匹配，请重新打开。');
  if(options?.owner)void cacheBook(options.owner,book,transfer.version).catch(()=>{});
  return {book:annotateBook(book),entry:manifest.entry as LibraryEntry};
}
// Reuse one ID across transport retries. A metadata-only check recovers a
// committed import even when the original response connection was interrupted.
export async function saveImportedBook(parsed:ReaderBook,importId=crypto.randomUUID(),request=importRequest,wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)),options?:{owner:string}){
  const body=JSON.stringify(parsed);let entry:LibraryEntry|undefined,lastError:unknown,version:string|undefined;
  for(let attempt=0;attempt<3&&!entry;attempt++){
    if(attempt)await wait(2000*attempt);
    try{const data=await request('/api/library?view=entry',{method:'POST',headers:{'Content-Type':'application/json','x-transight-import-id':importId},body});entry=data.entry as LibraryEntry;version=typeof data.version==='string'?data.version:undefined;}
    catch(error){lastError=error;if(!temporary(error))throw error;
      try{const data=await request(`/api/library/${importId}?view=entry`);entry=data.entry as LibraryEntry;}
      catch(probeError){const status=(probeError as {status?:number}).status;if(status===401||status===403)throw probeError;if(status&&status!==404&&!temporary(probeError))throw probeError;}
    }
  }
  if(!entry)throw lastError||new Error('书籍暂时未保存，请稍后重试。');
  if(entry.id!==importId)throw new Error('导入回执不匹配，请刷新书架确认保存结果。');
  const book=annotateBook({...parsed,id:importId,title:parsed.title.trim(),chapters:parsed.chapters.map((chapter,index)=>({id:`chapter-${index+1}`,title:chapter.title,paragraphs:chapter.paragraphs,...(chapter.illustrations?.length?{illustrations:chapter.illustrations}:{}),...(chapter.kind==='information'?{kind:'information' as const}:{})}))});
  if(options?.owner&&version)void cacheBook(options.owner,book,version).catch(()=>{});
  return {book,entry};
}
