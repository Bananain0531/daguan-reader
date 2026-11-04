import type {ReaderBook} from './sample-book';
import {contentParagraphs,bookLayout,readingLocationLabel} from './book-content';
import type {TextAnchor, ReadingCutoff, AnalysisRequest} from './analysis-types';

export class AnalysisError extends Error {
  constructor(message: string, public status = 400) {super(message);}
}
export function nearbyContextRadius(task: AnalysisRequest['task']) {
  return task === 'word' ? 1200 : 2400;
}
export function validateCutoff(book: ReaderBook, cutoff: ReadingCutoff) {
  if (!book.chapters[cutoff.chapter]?.paragraphs[cutoff.paragraph]) throw new AnalysisError('截止位置超出书籍正文范围。');
  return cutoff;
}
export function readSelection(book: ReaderBook, anchor: TextAnchor, surrounding = false) {
  const {start, end} = anchor;
  const first = book.chapters[start.chapter]?.paragraphs[start.paragraph], last = book.chapters[end.chapter]?.paragraphs[end.paragraph];
  if (first === undefined || last === undefined || start.offset > first.length || end.offset > last.length ||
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
  return {text,context:paragraphs.join('\n'),contextStart:shift+start.offset,contextEnd:shift+selectedEnd,
    paragraphs:paragraphs.map((text,i)=>({text,chapter:start.chapter,paragraph:firstParagraph+i})),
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
  {task:'question'|'depth';scope:'auto'|'nearby'|'book'|'read';selection:ReturnType<typeof readSelection>;range:string};
export function prepareAnalysisMaterial(book: ReaderBook, request: AnalysisRequest): AnalysisMaterial {
  if (request.task === 'summary') {
    const scope=request.summaryScope||'read';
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
    if(!request.anchor)throw new AnalysisError('请先选中正文中的句子。');
    const spoilerFree=request.settings.spoilerFree;
    const selection=readSelection(spoilerFree?bookThroughSelection(book,request.anchor):book,request.anchor,!spoilerFree);
    if(bookLayout(book).kinds[selection.cutoff.chapter]!=='content')throw new AnalysisError('请选中正文中的句子，书籍信息不参与解读。');
    const scope=spoilerFree?'read':request.task==='question'?'book':request.depthScope||'auto';
    return {task:request.task,scope,selection,range:request.task==='depth'||spoilerFree?selection.range:`全书关联 · ${selection.range}`};
  }
  return {task: request.task, selection: request.anchor ? readSelection(book, request.anchor) : null};
}
