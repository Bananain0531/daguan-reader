import type {TextAnchor} from './analysis-types';
import type {ReaderBook} from './sample-book';
import {wordSentenceContext} from './favorite-context';

export type ReaderWordContext={text:string;start:number;end:number};

/** Resolve only the anchored occurrence; dictionary searches have no source sentence. */
export function readerWordContext(book:ReaderBook,anchor:TextAnchor|null,word:string):ReaderWordContext|null{
  const selected=word.trim();
  if(!anchor||!selected||!/^[A-Za-z]+(?:['’\-][A-Za-z]+)*$/.test(selected))return null;
  const {start,end}=anchor;
  if(!start||!end||[start.chapter,start.paragraph,start.offset,end.chapter,end.paragraph,end.offset].some(value=>!Number.isInteger(value)||value<0))return null;
  if(start.chapter!==end.chapter||start.paragraph!==end.paragraph||end.offset<=start.offset)return null;
  const paragraph=book.chapters[start.chapter]?.paragraphs[start.paragraph];
  if(typeof paragraph!=='string'||end.offset>paragraph.length)return null;
  const anchored=paragraph.slice(start.offset,end.offset);
  if(anchored.trim().toLowerCase()!==selected.toLowerCase())return null;
  const offset=start.offset+anchored.length-anchored.trimStart().length;
  const value=wordSentenceContext(paragraph,offset,selected.length),highlight=value.highlight;
  if(!highlight||value.text.slice(highlight.start,highlight.end).toLowerCase()!==selected.toLowerCase())return null;
  return {text:value.text,start:highlight.start,end:highlight.end};
}
