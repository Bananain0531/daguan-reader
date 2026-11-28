'use client';
import type {ReaderBook} from '../sample-book';
import {chineseContentRevision,validateChineseAnnotations,type ChineseAnnotation} from '../chinese-types';
import {localGet,localMutate} from './database';

export type EnglishAnnotations = {bookId:string;contentRevision:string;annotations:ChineseAnnotation[];updatedAt:number};
export const englishAnnotationsKey=(id:string)=>'english:annotations:'+id;
export async function loadEnglishAnnotations(owner:string,book:ReaderBook):Promise<EnglishAnnotations>{
  const revision=await chineseContentRevision(book),saved=await localGet<EnglishAnnotations>(owner,englishAnnotationsKey(book.id));
  if(saved&&saved.contentRevision!==revision)throw new Error('书籍正文已变化，原有批注已保留，请先导出核对。');
  return {bookId:book.id,contentRevision:revision,annotations:validateChineseAnnotations(book,revision,saved?.annotations||[]),updatedAt:saved?.updatedAt||0};
}
export async function mutateEnglishAnnotations(owner:string,book:ReaderBook,revision:string,change:(annotations:ChineseAnnotation[])=>ChineseAnnotation[]):Promise<EnglishAnnotations>{
  let saved:EnglishAnnotations|undefined;
  await localMutate<EnglishAnnotations>(owner,englishAnnotationsKey(book.id),current=>{
    if(current&&current.contentRevision!==revision)throw new Error('书籍正文版本已变化，批注未覆盖，请重新打开书籍。');
    saved={bookId:book.id,contentRevision:revision,annotations:validateChineseAnnotations(book,revision,change(current?.annotations||[])),updatedAt:Date.now()};
    return saved;
  });
  if(!saved)throw new Error('批注保存失败，请重试。');
  return saved;
}
