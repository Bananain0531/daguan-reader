import {env} from 'cloudflare:workers';
import {contentParagraphs} from './book-content';
import {sampleBook,type ReaderBook} from './sample-book';
import {buildContentIndex,hashContent,type ContentIndex} from './content-index';
import {AnalysisError} from './analysis-material';

import {readerTextStorage} from './text-storage';
export function contextPrefix(owner:string,bookId:string){return `reader-context/${encodeURIComponent(owner)}/${encodeURIComponent(bookId)}/`;}
async function active(owner:string,bookId:string){if(!env.DB)throw new AnalysisError('书架暂时无法连接。',503);const row=await env.DB.prepare('SELECT deleted FROM library_books WHERE owner_id = ? AND id = ?').bind(owner,bookId).first<{deleted:number}>();return row?row.deleted===0:bookId===sampleBook.id;}
async function save(owner:string,bookId:string,key:string,value:unknown){const storage=readerTextStorage(owner);if(!await active(owner,bookId))throw new AnalysisError('书籍已经移除，请返回书架。',404);await storage.put(key,JSON.stringify(value));if(!await active(owner,bookId)){await storage.delete(key);throw new AnalysisError('书籍已经移除，请返回书架。',404);}}
export async function getContentIndex(owner:string,book:ReaderBook){const key=contextPrefix(owner,book.id)+'index-v1.json',object=await readerTextStorage(owner).get(key),fingerprint=await hashContent({version:2,paragraphs:contentParagraphs(book)});if(object){try{const index=await object.json<ContentIndex>();if(index.version===2&&index.bookId===book.id&&index.fingerprint===fingerprint&&Array.isArray(index.blocks))return index;}catch{/* Rebuild an obsolete/corrupt derived index from the original. */}}
  const index=await buildContentIndex(book);await save(owner,book.id,key,index);return index;
}
export async function saveContentIndex(owner:string,book:ReaderBook){const index=await buildContentIndex(book);await save(owner,book.id,contextPrefix(owner,book.id)+'index-v1.json',index);}
export type VectorCache={version:1;fingerprint:string;vectors:Record<string,number[]>};
export async function getVectors(owner:string,bookId:string,provider:string,fingerprint:string):Promise<VectorCache>{const object=await readerTextStorage(owner).get(contextPrefix(owner,bookId)+`vectors-${provider}.json`);if(object){try{const value=await object.json<VectorCache>();if(value.version===1&&value.fingerprint===fingerprint&&value.vectors)return value;}catch{}}
  return {version:1,fingerprint,vectors:{}};
}
export async function saveVectors(owner:string,bookId:string,provider:string,value:VectorCache){await save(owner,bookId,contextPrefix(owner,bookId)+`vectors-${provider}.json`,value);}
export async function removeContextIndex(owner:string,bookId:string){await readerTextStorage(owner).deletePrefix(contextPrefix(owner,bookId));}
