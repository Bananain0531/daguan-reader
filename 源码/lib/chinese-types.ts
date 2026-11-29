import type {ReaderBook} from './sample-book';
import type {LibraryEntry} from './library-types';

export type ChineseReadingType = 'general' | 'novel' | 'nonfiction' | 'classic';
export type ChinesePosition = {chapter:number;paragraph:number;offset:number};
export type ChineseRange = {start:ChinesePosition;end:ChinesePosition;text:string};
export type ChineseColor = 'yellow' | 'green' | 'blue' | 'pink';
export type ChineseAnnotation = {
  id:string;kind:'highlight'|'note'|'bookmark';contentRevision:string;
  range?:ChineseRange;position?:ChinesePosition;color?:ChineseColor;note:string;
  createdAt:number;updatedAt:number;
};
// Old editions also assigned a palette color to standalone notes.
export function textAnnotationColor(annotation: Pick<ChineseAnnotation, 'kind' | 'color'>) {
  return annotation.kind === 'note' ? undefined : annotation.color;
}

export function findPageBookmark(annotations: readonly ChineseAnnotation[], book: ReaderBook, page: {start:ChinesePosition; end:ChinesePosition}) {
  const {start,end}=page;
  const endsParagraph=end.offset===book.chapters[end.chapter]?.paragraphs[end.paragraph]?.length;
  return annotations.find(({kind,position})=>{
    if(kind!=='bookmark' || !position)return false;
    const from=compareChinesePosition(position,start), to=compareChinesePosition(position,end);
    // A paragraph split at this offset continues on the next page.
    return from===0 || (from>0 && (to<0 || (to===0 && endsParagraph)));
  });
}

export function sameTextRange(a?: ChineseRange | null, b?: ChineseRange | null) {
  return !!a && !!b && compareChinesePosition(a.start, b.start) === 0 && compareChinesePosition(a.end, b.end) === 0;
}

export function withTextNote(previous: ChineseAnnotation | undefined, range: ChineseRange, text: string, contentRevision: string): ChineseAnnotation {
  const now = Date.now();
  return {
    id: previous?.id ?? crypto.randomUUID(), contentRevision, range,
    ...(previous?.kind === 'highlight' ? {kind: 'highlight', color: previous.color} : {kind: 'note'}),
    note: text.trim(), createdAt: previous?.createdAt ?? now, updatedAt: now,
  };
}
export type ChinesePreferences = {
  font:'song'|'hei';fontSize:number;lineHeight:number;width:number;indent:boolean;
  theme:'paper'|'light'|'dark';
};
export const defaultChinesePreferences:ChinesePreferences = {font:'song',fontSize:20,lineHeight:1.9,width:740,indent:true,theme:'paper'};
export type ChineseBookState = {
  bookId:string;contentRevision:string;readingType:ChineseReadingType;sourceLanguage:string;
  position:ChinesePosition;annotations:ChineseAnnotation[];version:number;updatedAt:number;progress:number;
  title?:string;author?:string;lastReadAt?:number;
  readingProfile?:'english'|'chinese';
};
export type ChineseLibraryEntry = LibraryEntry & {
  readingProfile:'chinese';readingType:ChineseReadingType;sourceLanguage:string;
  contentRevision:string;position:ChinesePosition;version:number;importedAt:number;
};
export type ChineseBookPatch = {
  contentRevision:string;expectedVersion?:number;position?:ChinesePosition;
  readingType?:ChineseReadingType;sourceLanguage?:string;annotations?:ChineseAnnotation[];
  title?:string;author?:string;
  readingProfile?:'english'|'chinese';
};
export class ChineseValidationError extends Error {
  constructor(message:string,public status=400){super(message);}
}
function object(value:unknown):value is Record<string,unknown>{return Boolean(value)&&typeof value==='object'&&!Array.isArray(value);}
export function compareChinesePosition(a:ChinesePosition,b:ChinesePosition){return a.chapter-b.chapter||a.paragraph-b.paragraph||a.offset-b.offset;}
export function validateChinesePosition(book:ReaderBook,input:unknown):ChinesePosition{
  if(!object(input))throw new ChineseValidationError('阅读位置无效。');
  const {chapter,paragraph,offset}=input;
  if(!Number.isInteger(chapter)||Number(chapter)<0||Number(chapter)>=book.chapters.length)throw new ChineseValidationError('章节位置超出原文范围。');
  const paragraphs=book.chapters[Number(chapter)].paragraphs;
  if(!Number.isInteger(paragraph)||Number(paragraph)<0||Number(paragraph)>=Math.max(1,paragraphs.length)||!Number.isInteger(offset)||Number(offset)<0||Number(offset)>(paragraphs[Number(paragraph)]||'').length)throw new ChineseValidationError('段落或字符位置超出原文范围。');
  return {chapter:Number(chapter),paragraph:Number(paragraph),offset:Number(offset)};
}
export function defaultChinesePosition(book:ReaderBook,legacy?:{chapter:number;page:number}):ChinesePosition{
  const chapter=Math.max(0,Math.min(book.chapters.length-1,Number.isInteger(legacy?.chapter)?legacy!.chapter:0));
  const paragraph=Math.max(0,Math.min(Math.max(0,book.chapters[chapter].paragraphs.length-1),Number.isInteger(legacy?.page)?legacy!.page*3:0));
  return {chapter,paragraph,offset:0};
}
export function chineseRangeText(book:ReaderBook,range:{start:ChinesePosition;end:ChinesePosition}){
  const start=validateChinesePosition(book,range.start),end=validateChinesePosition(book,range.end);
  if(compareChinesePosition(start,end)>0)throw new ChineseValidationError('选文起止位置无效。');
  const pieces:string[]=[];
  for(let chapter=start.chapter;chapter<=end.chapter;chapter++){
    const paragraphs=book.chapters[chapter].paragraphs;
    for(let paragraph=chapter===start.chapter?start.paragraph:0;paragraph<paragraphs.length&&(chapter!==end.chapter||paragraph<=end.paragraph);paragraph++){
      pieces.push(paragraphs[paragraph].slice(chapter===start.chapter&&paragraph===start.paragraph?start.offset:0,chapter===end.chapter&&paragraph===end.paragraph?end.offset:undefined));
    }
  }
  return pieces.join('\n');
}
export function validateChineseRange(book:ReaderBook,input:unknown):ChineseRange{
  if(!object(input)||typeof input.text!=='string'||!input.text.trim()||input.text.length>12000)throw new ChineseValidationError('请选择不超过 12000 字符的原文。');
  const start=validateChinesePosition(book,input.start),end=validateChinesePosition(book,input.end);
  const text=chineseRangeText(book,{start,end});
  if(text!==input.text)throw new ChineseValidationError('选文与原文位置不一致，请重新选取。');
  return {start,end,text};
}
const progressIndexes = new WeakMap<ReaderBook['chapters'], {total:number; starts:number[][]}>();
export function chineseProgress(book:ReaderBook,position:ChinesePosition){
  let index=progressIndexes.get(book.chapters);
  if(!index){
    let total=0;
    const starts=book.chapters.map(chapter=>{
      const offsets=[total];
      for(const text of chapter.paragraphs){total+=text.length;offsets.push(total);}
      return offsets;
    });
    index={total,starts};
    progressIndexes.set(book.chapters,index);
  }
  if(!index.total || position.chapter<0)return 0;
  const starts=index.starts[position.chapter];
  if(!starts)return 100;
  const paragraph=Math.min(Math.max(0,position.paragraph),starts.length-1);
  const length=book.chapters[position.chapter].paragraphs[paragraph]?.length||0;
  const read=starts[paragraph]+(paragraph===position.paragraph?Math.min(length,position.offset):0);
  return Math.min(100,Math.max(0,Math.round(read/index.total*100)));
}
const contentRevisionCache = new WeakMap<ReaderBook['chapters'], Promise<string>>();
export function chineseContentRevision(book:ReaderBook){
  let cached=contentRevisionCache.get(book.chapters);
  if(!cached){
    cached=(async()=>{
      const bytes=new TextEncoder().encode(JSON.stringify(book.chapters.map(chapter=>[chapter.id,chapter.title,chapter.paragraphs])));
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      return 'sha256-'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    })();
    contentRevisionCache.set(book.chapters,cached);
  }
  return cached;
}
export function validateChinesePreferences(input:unknown):ChinesePreferences{
  if(!object(input)||!['song','hei'].includes(String(input.font))||!['paper','light','dark'].includes(String(input.theme))||typeof input.indent!=='boolean'||typeof input.fontSize!=='number'||input.fontSize<16||input.fontSize>32||typeof input.lineHeight!=='number'||input.lineHeight<1.4||input.lineHeight>2.6||typeof input.width!=='number'||input.width<560||input.width>960||![input.fontSize,input.lineHeight,input.width].every(Number.isFinite))throw new ChineseValidationError('阅读设置无效，请重新调整。');
  return {font:input.font as ChinesePreferences['font'],fontSize:input.fontSize,lineHeight:input.lineHeight,width:input.width,indent:input.indent,theme:input.theme as ChinesePreferences['theme']};
}
export function validateChineseAnnotations(book:ReaderBook,revision:string,input:unknown):ChineseAnnotation[]{
  if(!Array.isArray(input)||input.length>2000||JSON.stringify(input).length>600000)throw new ChineseValidationError('笔记数量或内容过多，请先导出整理。',413);
  const ids=new Set<string>();
  return input.map(value=>{
    if(!object(value)||typeof value.id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(value.id)||ids.has(value.id)||!['highlight','note','bookmark'].includes(String(value.kind))||value.contentRevision!==revision||((value.kind==='highlight'||value.color!==undefined)&&!['yellow','green','blue','pink'].includes(String(value.color)))||typeof value.note!=='string'||value.note.length>5000||typeof value.createdAt!=='number'||!Number.isSafeInteger(value.createdAt)||value.createdAt<0||typeof value.updatedAt!=='number'||!Number.isSafeInteger(value.updatedAt)||value.updatedAt<value.createdAt)throw new ChineseValidationError('笔记内容或原文版本无效，请核对后重试。');
    ids.add(value.id);
    const base={id:value.id,kind:value.kind as ChineseAnnotation['kind'],contentRevision:revision,...(value.kind!=='note'&&value.color?{color:value.color as ChineseColor}:{}),note:value.note,createdAt:value.createdAt,updatedAt:value.updatedAt};
    if(value.kind==='bookmark')return {...base,position:validateChinesePosition(book,value.position)};
    return {...base,range:validateChineseRange(book,value.range)};
  });
}
