import type {ReaderBook} from './sample-book';
import {loadBook} from './book-import';
import {annotateBook} from './book-content';
import {previewTextDocument, type TextEncoding} from './text-document-import';

export type ChineseTextOptions = {encoding?: TextEncoding; paragraphMode?: 'auto' | 'preserve'};
export type ChineseImportResult = {book: ReaderBook; warnings: string[]; needsPreview: boolean; encoding?: string};
type ParseProgress = (completed: number, total: number) => void;

const informationTitle = /^(?:封面|扉页|版权(?:页|信息)?|出版信息|目录|致谢|献词|作者简介|书籍信息|copyright(?: page)?|cover|title page|table of contents|contents)$/i;

/** Classification only: retain every paragraph, illustration and source index. */
export function prepareChineseBook(input: ReaderBook): ReaderBook {
  const sample = input.chapters.slice(0, 20).flatMap(chapter => chapter.paragraphs).join('').slice(0, 20_000);
  const chinese = (sample.match(/[\u3400-\u9FFF]/g)?.length || 0) > sample.replace(/\s/g, '').length * .25;
  const chapters = input.chapters.map(chapter => {
    const text = chapter.paragraphs.join(' ').trim();
    if (!chinese || !text || informationTitle.test(chapter.title.trim()) || informationTitle.test(chapter.paragraphs[0]?.trim() || '')) return chapter;
    // A Chinese short chapter is often real prose. The older English front
    // matter heuristic must not hide it simply for lacking a Latin full stop.
    if (text.length < 250 && [input.title, input.author].includes(text)) return chapter;
    return {...chapter, kind: 'content' as const};
  });
  return annotateBook({...input, chapters, ...(chinese ? {metadata: {...input.metadata, language: input.metadata?.language || 'zh'}} : {})});
}

export async function previewChineseText(file: File, options: ChineseTextOptions = {}): Promise<ChineseImportResult> {
  if (!/\.txt$/i.test(file.name)) throw new Error('编码预览适用于 TXT 文件。');
  const result = await previewTextDocument(file, {...options, chinese: true});
  return {...result, book: prepareChineseBook(result.book)};
}

export async function importChineseBookFile(file: File, options: ChineseTextOptions = {}, onProgress?: ParseProgress): Promise<ChineseImportResult> {
  if (/\.txt$/i.test(file.name)) {
    const result = await previewTextDocument(file, {...options, chinese: true}, onProgress);
    return {...result, book: prepareChineseBook(result.book)};
  }
  const book = prepareChineseBook(await loadBook(file, onProgress));
  const warnings: string[] = [];
  if (/\.pdf$/i.test(file.name)) {
    const emptyPages = book.chapters.filter(chapter => !chapter.paragraphs.some(text => text.trim() && text !== '[This page contains no extractable text.]')).length;
    warnings.push(emptyPages > book.chapters.length / 2
      ? '这份 PDF 以图片页为主。建议使用科研阅读保留原版，并识别图片中的文字。'
      : 'PDF 已按文字重排。多栏、图表或版式复杂的文档可使用科研阅读查看原版。');
  }
  return {book, warnings, needsPreview: false};
}
