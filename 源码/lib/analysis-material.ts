import type {ReaderBook} from './sample-book';
import {contentParagraphs,bookLayout,readingLocationLabel} from './book-content';
import type {TextAnchor, ReadingCutoff, AnalysisRequest} from './analysis-types';

export class AnalysisError extends Error {
  constructor(message: string, public status = 400) {super(message);}
}
const missingAIKeyCode = 'missing-key';
export const missingAIKeyMessage = '请在「配置 AI 接口」填写 DeepSeek API Key。';

export class MissingAIKeyError extends AnalysisError {
  readonly code = missingAIKeyCode;

  constructor() {
    super(missingAIKeyMessage, 401);
  }
}

export function isMissingAIKeyError(error: unknown) {
  return !!error && typeof error === 'object' && 'code' in error && error.code === missingAIKeyCode;
}

export function nearbyContextRadius(task: AnalysisRequest['task']) {
  return task === 'word' ? 1200 : 2400;
}
export const maxSummaryParagraphs=1000;
type ReadingPoint=TextAnchor['end'];
const sourceIndex=(value:number)=>Number.isInteger(value)&&value>=0;
/** Reading progress is advisory; selections and annotation anchors are exact.
 * Unknown chapter/paragraph identities must fall back to the start, never the
 * last available paragraph, which could reveal text the reader has not read. */
export function normalizeAnalysisReadingBoundary(book:ReaderBook,point:ReadingPoint|undefined):ReadingPoint|undefined{
  if(point&&sourceIndex(point.chapter)&&sourceIndex(point.paragraph)){
    const text=book.chapters[point.chapter]?.paragraphs[point.paragraph];
    if(typeof text==='string')return {...point,offset:sourceIndex(point.offset)?Math.min(point.offset,text.length):0};
  }
  const chapter=book.chapters.findIndex(part=>part.paragraphs.length>0);
  return chapter<0?undefined:{chapter,paragraph:0,offset:0};
}
export function normalizeAnalysisReadingRequest(book:ReaderBook,request:AnalysisRequest):AnalysisRequest{
  if(request.task!=='question'||request.anchor)return request;
  const readingBoundary=normalizeAnalysisReadingBoundary(book,request.readingBoundary);
  if(!readingBoundary)throw new AnalysisError('当前书籍没有可供问答的正文。');
  return {...request,readingBoundary};
}
export function validateCutoff(book: ReaderBook, cutoff: ReadingCutoff) {
  if (!sourceIndex(cutoff.chapter)||!sourceIndex(cutoff.paragraph)||typeof book.chapters[cutoff.chapter]?.paragraphs[cutoff.paragraph]!=='string') throw new AnalysisError('截止位置超出书籍正文范围。');
  return cutoff;
}
export function readSelection(book: ReaderBook, anchor: TextAnchor, surrounding = false) {
  const {start, end} = anchor;
  const first = book.chapters[start.chapter]?.paragraphs[start.paragraph], last = book.chapters[end.chapter]?.paragraphs[end.paragraph];
  if (![start.chapter,start.paragraph,start.offset,end.chapter,end.paragraph,end.offset].every(sourceIndex) ||
      first === undefined || last === undefined || start.offset > first.length || end.offset > last.length ||
      start.chapter !== end.chapter || start.paragraph > end.paragraph ||
      (start.paragraph === end.paragraph && start.offset >= end.offset) || end.paragraph - start.paragraph > 20)
    throw new AnalysisError('选中文字的位置无效，请重新选择。');
  const lastParagraph = end.offset === 0 && end.paragraph > start.paragraph ? end.paragraph-1 : end.paragraph;
  const selectedParagraphs = book.chapters[start.chapter].paragraphs.slice(start.paragraph, lastParagraph + 1);
  const selectedContext = selectedParagraphs.join('\n');
  const selectedEnd=end.paragraph===lastParagraph?selectedContext.length-selectedParagraphs.at(-1)!.length+end.offset:selectedContext.length;
  const text = selectedContext.slice(start.offset,selectedEnd).trim();
  if (!text || text.length > 2000) throw new AnalysisError('请选中 2000 字符以内的单词或句子。');
  // Only preceding neighbours and selected paragraphs are eligible. Reading a
  // later chapter previously never widens this explanation's spoiler boundary.
  const firstParagraph=Math.max(0,start.paragraph-3);
  const paragraphs=book.chapters[start.chapter].paragraphs.slice(firstParagraph,lastParagraph+1+(surrounding?3:0));
  const prefix=paragraphs.slice(0,start.paragraph-firstParagraph).join('\n');
  const shift=prefix.length+(start.paragraph>firstParagraph?1:0);
  // An imported paragraph may be an entire chapter. Keep the original
  // paragraph identities and the selection's offsets within the excerpt.
  const joined=paragraphs.join('\n');
  const raw=selectedContext.slice(start.offset,selectedEnd);
  const begin=shift+start.offset+raw.length-raw.trimStart().length;
  const finish=begin+text.length;
  const radius=nearbyContextRadius('sentence');
  const from=Math.max(0,begin-radius),to=Math.min(joined.length,finish+radius);
  let cursor=0;
  const excerpt=paragraphs.flatMap((paragraph,i)=>{
    const offset=cursor;
    cursor+=paragraph.length+1;
    if(offset+paragraph.length<from||offset>to)return [];
    return [{chapter:start.chapter,paragraph:firstParagraph+i,text:paragraph.slice(Math.max(0,from-offset),to-offset)}];
  });
  return {text,context:joined.slice(from,to),contextStart:begin-from,contextEnd:finish-from,paragraphs:excerpt,
    cutoff:{chapter:start.chapter,paragraph:lastParagraph},
    range: readingLocationLabel(book,{chapter:start.chapter,paragraph:start.paragraph})};
}
export function readToCutoff(book: ReaderBook, cutoff: ReadingCutoff) {
  validateCutoff(book, cutoff);
  return contentParagraphs(book).filter(p=>p.chapter<cutoff.chapter||(p.chapter===cutoff.chapter&&p.paragraph<=cutoff.paragraph));
}

// Crop inside the selected paragraph as well as across chapters. A paragraph
// may reveal a later event immediately after the selected sentence.
export function bookThroughSelection(book: ReaderBook, anchor: TextAnchor): ReaderBook {
  readSelection(book, anchor);
  const {chapter, paragraph} = anchor.end;
  return {...book, chapters: book.chapters.slice(0, chapter + 1).map((part, index) => index !== chapter ? part : {
    ...part, paragraphs: part.paragraphs.slice(0, paragraph + 1).map((text, p) =>
      p === paragraph ? text.slice(0, anchor.end.offset) : text),
  })};
}

export type AnalysisMaterial = {task: 'summary'; scope:'read'|'book'|'chapter'; range:string; paragraphs: ReturnType<typeof readToCutoff>} |
  {task: 'word' | 'sentence'; selection: ReturnType<typeof readSelection> | null} |
  {task:'question';scope:'book'|'read';selection:ReturnType<typeof readSelection>|null;range:string} |
  {task:'depth';scope:'auto'|'nearby'|'book'|'read';selection:ReturnType<typeof readSelection>;range:string};
export function prepareAnalysisMaterial(book: ReaderBook, request: AnalysisRequest): AnalysisMaterial {
  request=normalizeAnalysisReadingRequest(book,request);
  if (request.task === 'summary') {
    const scope=request.summaryScope||'read';
    if(request.summaryBoundary){
      const end=request.summaryBoundary;
      validateCutoff(book,end);
      if(end.offset>book.chapters[end.chapter].paragraphs[end.paragraph].length)throw new AnalysisError('阅读边界超出本段正文。');
      const paragraphs=contentParagraphs(book).filter(p=>(scope!=='chapter'||p.chapter===request.chapter)&&(p.chapter<end.chapter||p.chapter===end.chapter&&p.paragraph<=end.paragraph))
        .map(p=>p.chapter===end.chapter&&p.paragraph===end.paragraph?{...p,text:p.text.slice(0,end.offset)}:p).filter(p=>p.text.trim());
      if(!paragraphs.length)throw new AnalysisError('当前已读范围没有可总结的正文。');
      return {task:'summary',scope,range:`${scope==='chapter'?'本章':'全书'}已读部分 → ${readingLocationLabel(book,end)}`,paragraphs};
    }
    if(scope==='book'){
      const paragraphs=contentParagraphs(book),count=bookLayout(book).sections.length;
      if(!paragraphs.length)throw new AnalysisError('没有可梳理的正文，书籍信息不参与总结。');
      return {task:'summary',scope,range:`全书正文 · ${count} 个章节 · ${paragraphs.length} 段`,paragraphs};
    }
    if(scope==='chapter'){
      const section=bookLayout(book).sections.find(s=>s.index===request.chapter);
      if(!section)throw new AnalysisError('请打开一个正文章节，再生成局部总结。');
      const paragraphs=book.chapters[section.index].paragraphs.map((text,paragraph)=>({text,chapter:section.index,paragraph}));
      if(!paragraphs.length)throw new AnalysisError('当前章节没有可梳理的正文。');
      return {task:'summary',scope,range:`当前章节 · ${section.title} · ${paragraphs.length} 段`,paragraphs};
    }
    if (!request.cutoff) throw new AnalysisError('请确认从开头读到的位置。');
    const paragraphs=readToCutoff(book,request.cutoff);if(!paragraphs.length)throw new AnalysisError('当前范围只有书籍信息，请先阅读正文再梳理。');
    return {task: 'summary',scope,range:`正文开头 → ${readingLocationLabel(book,request.cutoff)}`,paragraphs};
  }
  if(request.task==='question'||request.task==='depth'){
    if(request.task==='question'&&!request.question?.trim())throw new AnalysisError('请填写你想了解的剧情问题。');
    if(request.task==='question'&&!request.anchor&&request.readingBoundary){
      const point=validateCutoff(book,request.readingBoundary);
      if(request.readingBoundary.offset>book.chapters[point.chapter].paragraphs[point.paragraph].length)throw new AnalysisError('阅读边界超出本段正文。');
      return {task:'question',scope:request.settings.spoilerFree?'read':'book',selection:null,
        range:request.settings.spoilerFree?'读到 '+readingLocationLabel(book,point):'全书正文'};
    }
    if(!request.anchor)throw new AnalysisError('请先选中正文中的句子。');
    const spoilerFree=request.settings.spoilerFree;
    const selection=readSelection(spoilerFree?bookThroughSelection(book,request.anchor):book,request.anchor,!spoilerFree);
    if(bookLayout(book).kinds[selection.cutoff.chapter]!=='content')throw new AnalysisError('请选中正文中的句子，书籍信息不参与解读。');
    if(request.task==='question')return {task:'question',scope:spoilerFree?'read':'book',selection,range:spoilerFree?selection.range:`全书关联 · ${selection.range}`};
    return {task:'depth',scope:spoilerFree?'read':request.depthScope||'auto',selection,range:selection.range};
  }
  return {task: request.task, selection: request.anchor ? readSelection(book, request.anchor) : null};
}
