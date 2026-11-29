import {sampleBookId, type ReaderBook} from './sample-book';
import {bookLayout} from './book-content';
import type {BookPreparationProgress} from './book-preparation-types';

export type ReadingPosition = {chapter: number; page: number; paragraph?:number; offset?:number; pageCount?:number};
export type LibraryEntry = ReadingPosition & {
  id: string; title: string; author: string; format: string;
  chapterCount: number; progress: number; updatedAt: number; isSample: boolean; lastReadAt?: number;
  preparation?:BookPreparationProgress;
};

export function bookEntry(book: ReaderBook, position: ReadingPosition & {lastReadAt?:number} = {chapter: 0, page: 0}, updatedAt = 0): LibraryEntry {
  const layout=bookLayout(book),raw=Math.max(0, Math.min(book.chapters.length - 1, position.chapter));
  const chapter=layout.kinds[raw]==='content'?raw:
    (layout.kinds[raw]==='heading'?layout.sections.find(s=>s.index>raw)?.index:undefined)??layout.sections[0]?.index??raw;
  const ordinal=Math.max(0,layout.sections.findIndex(s=>s.index===chapter));
  const paragraphs=book.chapters[chapter].paragraphs;
  const hasAnchor=chapter===raw&&Number.isInteger(position.paragraph)&&Number.isInteger(position.offset);
  const paragraph=hasAnchor?Math.max(0,Math.min(paragraphs.length-1,position.paragraph!)):undefined;
  const offset=paragraph!==undefined?Math.max(0,Math.min(paragraphs[paragraph]?.length||0,position.offset!)):undefined;
  // Pages reflow per screen; persist the source position independently of page numbers.
  const pages = hasAnchor?Math.max(1,Math.min(1000000,position.pageCount||position.page+1)):Math.max(1, Math.ceil(paragraphs.length / 3));
  const page = Math.max(0, Math.min(pages - 1, chapter===raw?position.page:0));
  const total=paragraphs.reduce((sum,text)=>sum+text.length,0);
  const fraction=hasAnchor?(paragraphs.slice(0,paragraph).reduce((sum,text)=>sum+text.length,0)+(offset||0))/Math.max(1,total):(page+1)/pages;
  return {id: book.id, title: book.title, author: book.author, format: book.format,
    chapterCount: layout.sections.length, chapter, page,...(hasAnchor?{paragraph,offset,pageCount:pages}:{}),
    progress: Math.round((ordinal + fraction) / Math.max(1,layout.sections.length) * 100),
    updatedAt, ...(typeof position.lastReadAt==='number'&&Number.isFinite(position.lastReadAt)&&position.lastReadAt>0?{lastReadAt:position.lastReadAt}:{}), isSample: book.id === sampleBookId};
}
