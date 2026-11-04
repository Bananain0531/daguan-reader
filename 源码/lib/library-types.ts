import {sampleBook, type ReaderBook} from './sample-book';
import {bookLayout} from './book-content';
import type {BookPreparationProgress} from './book-preparation-types';

export type ReadingPosition = {chapter: number; page: number};
export type LibraryEntry = ReadingPosition & {
  id: string; title: string; author: string; format: string;
  chapterCount: number; progress: number; updatedAt: number; isSample: boolean;
  preparation?:BookPreparationProgress;
};

export function bookEntry(book: ReaderBook, position: ReadingPosition = {chapter: 0, page: 0}, updatedAt = 0): LibraryEntry {
  const layout=bookLayout(book),raw=Math.max(0, Math.min(book.chapters.length - 1, position.chapter));
  const chapter=layout.kinds[raw]==='content'?raw:
    (layout.kinds[raw]==='heading'?layout.sections.find(s=>s.index>raw)?.index:undefined)??layout.sections[0]?.index??raw;
  const ordinal=Math.max(0,layout.sections.findIndex(s=>s.index===chapter));
  const pages = Math.max(1, Math.ceil(book.chapters[chapter].paragraphs.length / 3));
  const page = Math.max(0, Math.min(pages - 1, chapter===raw?position.page:0));
  return {id: book.id, title: book.title, author: book.author, format: book.format,
    chapterCount: layout.sections.length, chapter, page,
    progress: Math.round((ordinal + (page + 1) / pages) / Math.max(1,layout.sections.length) * 100),
    updatedAt, isSample: book.id === sampleBook.id};
}
