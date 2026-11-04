import type {ReaderBook} from './sample-book';
import {annotateBook} from './book-content';
import {loadEpubDocument} from './epub-book-import';
import {loadPdfDocument} from './pdf-book-import';
import {loadTextDocument} from './text-document-import';
import {loadKindleDocument} from './kindle-book-import';
const MAX_FILE=40*1024*1024;
export type ImportProgress={phase:'parsing'|'saving'|'opening';name:string;completed:number;total:number;file:number;files:number};
type ParseProgress=(completed:number,total:number)=>void;
function cleanText(text:string){return text.replace(/\u0000/g,'').replace(/\s+/g,' ').trim();}
export function splitParagraph(text:string):string[]{const result:string[]=[];let rest=cleanText(text);while(rest.length>1400){let end=rest.lastIndexOf('. ',1400);if(end<700)end=rest.lastIndexOf(' ',1400);if(end<1)end=1400;else end++;result.push(rest.slice(0,end).trim());rest=rest.slice(end).trim();}if(rest)result.push(rest);return result;}
export async function loadBook(file:File,onProgress?:ParseProgress):Promise<ReaderBook>{
  if(file.size>MAX_FILE)throw new Error('支持 40 MB 以内的书籍文件。');
  if(!file.size)throw new Error('文件为空。');
  onProgress?.(0,0);
  try{
    if(/\.epub$/i.test(file.name))return annotateBook(await loadEpubDocument(file,onProgress));
    if(/\.pdf$/i.test(file.name))return annotateBook(await loadPdfDocument(file,onProgress));
    if(/\.txt$/i.test(file.name))return annotateBook(await loadTextDocument(file,onProgress));
    if(/\.(mobi|azw3)$/i.test(file.name))return annotateBook(await loadKindleDocument(file,onProgress));
    throw new Error('请选择 EPUB、PDF、TXT、MOBI 或 AZW3 文件。');
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(/password/i.test(message))throw new Error('该 PDF 已加密，请先解除密码保护。');
    if(/Invalid PDF|InvalidPDF/i.test(message))throw new Error('PDF 文件格式损坏，请选择有效的 PDF。');
    if(/end of central/i.test(message))throw new Error('文件格式损坏，请选择有效的 EPUB。');
    throw error;
  }
}
