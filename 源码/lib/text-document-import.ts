import type {Chapter, ReaderBook} from './sample-book';

type ParseProgress = (completed: number, total: number) => void;
type TextBlock = {text: string; heading?: boolean; preserveLines?: boolean};
export type TextEncoding = 'auto' | 'utf-8' | 'gb18030' | 'utf-16le' | 'utf-16be';
export type TextDocumentOptions = {encoding?: TextEncoding; paragraphMode?: 'auto' | 'preserve'; chinese?: boolean};
export type TextDocumentPreview = {book: ReaderBook; encoding: string; warnings: string[]; needsPreview: boolean};

const MAX_FILE = 40 * 1024 * 1024;
const MAX_TEXT = 8_000_000;
const MAX_CHAPTERS = 1500;
const MAX_PARAGRAPH = 1400;
const SECTION_TEXT = 24_000;

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function trimLength(text: string, limit: number): string {
  const end = text.length > limit && /[\uD800-\uDBFF]/.test(text.charAt(limit - 1)) ? limit - 1 : limit;
  return text.slice(0, end);
}

function fileTitle(file: File, extension: string): string {
  return trimLength(cleanText(file.name.replace(new RegExp(`\\.${extension}$`, 'i'), '')), 1000) || '未命名书籍';
}

function checkFile(file: File): void {
  if (!file.size) throw new Error('文件为空。');
  if (file.size > MAX_FILE) throw new Error('支持 40 MB 以内的书籍。');
}

function splitParagraph(text: string, preserveLines = false): string[] {
  const paragraphs: string[] = [];
  let rest = preserveLines ? text.split('\n').map(line => cleanText(line)).join('\n').trim() : cleanText(text);
  while (rest.length > MAX_PARAGRAPH) {
    const prefix = rest.slice(0, MAX_PARAGRAPH);
    let end = -1;
    // Prefer a sentence or word boundary, while retaining every non-space character.
    for (const match of prefix.matchAll(/[。！？；][”"’')）]?|[.!?;][”"’')）]?(?:\s|$)|\s/g)) {
      const candidate = match.index! + match[0].length;
      if (candidate >= MAX_PARAGRAPH / 2) end = candidate;
    }
    if (end < 1) end = MAX_PARAGRAPH;
    if (/[\uD800-\uDBFF]/.test(rest.charAt(end - 1))) end--;
    paragraphs.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) paragraphs.push(rest);
  return paragraphs;
}

function buildChapters(blocks: TextBlock[], prefix: string): Chapter[] {
  const chapters: Chapter[] = [];
  let total = 0;
  let current: Chapter | undefined;
  let currentSize = 0;
  let baseTitle = '正文';
  let continuation = 1;
  const flush = () => {
    if (!current?.paragraphs.length) return;
    if (chapters.length >= MAX_CHAPTERS) throw new Error('章节数量过多，最多支持 1500 个章节。');
    chapters.push({...current, id: `${prefix}-chapter-${chapters.length + 1}`});
    current = undefined;
    currentSize = 0;
  };
  const begin = (title: string) => {
    current = {id: '', title: trimLength(title, 2000), paragraphs: [], kind: 'content'};
  };
  for (const block of blocks) {
    const text = block.preserveLines ? block.text.split('\n').map(line => cleanText(line)).join('\n').trim() : cleanText(block.text);
    if (!text) continue;
    total += text.length;
    if (total > MAX_TEXT) throw new Error('书籍文字过多，请使用 800 万字以内的文件。');
    if (block.heading && text.length <= 2000) {
      // Consecutive or final headings remain readable rather than disappearing.
      if (current && !current.paragraphs.length) current.paragraphs = splitParagraph(current.title);
      flush();
      baseTitle = text;
      continuation = 1;
      begin(text);
      continue;
    }
    for (const paragraph of splitParagraph(text, block.preserveLines)) {
      if (!current) begin(baseTitle);
      if (currentSize && currentSize + paragraph.length > SECTION_TEXT) {
        flush();
        continuation++;
        begin(`${baseTitle}（续 ${continuation}）`);
      }
      current!.paragraphs.push(paragraph);
      currentSize += paragraph.length;
    }
  }
  if (current && !current.paragraphs.length) current.paragraphs = splitParagraph(current.title);
  flush();
  return chapters;
}

function isTextHeading(text: string): boolean {
  if (text.length > 160) return false;
  return /^(?:(?:chapter|part|book|section)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?=$|[\s:：.．\-—]).*|第\s*[零〇一二三四五六七八九十百千万两\d]+\s*[章节部卷篇回](?:\s*.*)?|prologue|epilogue|序章|序言|前言|后记|尾声)$/i.test(text);
}

function decodeText(bytes: Uint8Array, requested: TextEncoding = 'auto'): {text: string; encoding: string; warnings: string[]; needsPreview: boolean} {
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b) ||
      (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) ||
      (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)) {
    throw new Error('该文件不是纯文本，请使用对应的原始格式导入。');
  }
  const decode = (encoding: string, offset = 0) => new TextDecoder(encoding, {fatal: true}).decode(bytes.subarray(offset));
  let text: string, encoding: string = requested;
  try {
    if (requested !== 'auto') text = decode(requested);
    else if (bytes[0] === 0xff && bytes[1] === 0xfe) {text = decode('utf-16le', 2); encoding = 'utf-16le';}
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) {text = decode('utf-16be', 2); encoding = 'utf-16be';}
    else {
      // BOM-less UTF-16 is common in exported TXT. Only infer it when ASCII
      // characters create a strong alternating-NUL pattern, never by filename.
      const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
      let evenZeros = 0, oddZeros = 0;
      for (let i = 0; i < sample.length; i++) if (sample[i] === 0) {if (i % 2) oddZeros++; else evenZeros++;}
      const pairs = Math.floor(sample.length / 2);
      if (pairs > 4 && oddZeros / pairs > .25 && oddZeros > evenZeros * 3) {text = decode('utf-16le'); encoding = 'utf-16le';}
      else if (pairs > 4 && evenZeros / pairs > .25 && evenZeros > oddZeros * 3) {text = decode('utf-16be'); encoding = 'utf-16be';}
      else {
        try {text = decode('utf-8'); encoding = 'utf-8';}
        catch {text = decode('gb18030'); encoding = 'gb18030';}
      }
    }
  } catch {
    throw new Error(requested === 'auto' ? '无法识别 TXT 的文字编码，请选择编码预览，或另存为 UTF-8 后重试。' : `无法按 ${requested.toUpperCase()} 读取文件，请切换编码后重试。`);
  }
  // NUL and binary control bytes usually indicate a renamed non-text file.
  const controls = text.match(/[\u0000-\u0008\u000B\u000E-\u001F\u007F-\u009F]/g)?.length || 0;
  if (text.includes('\u0000') || controls > Math.max(2, text.length * 0.01)) {
    throw new Error('该文件包含二进制内容，无法作为 TXT 读取；请另存为 UTF-8 纯文本。');
  }
  const warnings: string[] = [];
  if (text.includes('\uFFFD')) warnings.push('检测到替换字符，建议核对预览并尝试其他编码。');
  if ((text.match(/[ÃÂÐÑ]/g)?.length || 0) > Math.max(4, text.length * .015)) warnings.push('部分文字可能存在编码异常，请核对预览。');
  return {text: text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n'), encoding, warnings, needsPreview: warnings.length > 0};
}

function textBlocks(text: string, options: TextDocumentOptions = {}): TextBlock[] {
  if (options.paragraphMode === 'preserve' || options.chinese) {
    const blocks: TextBlock[] = [], lines: string[] = [];
    const wrappedLines = /\n[\t ]*\n/.test(text);
    const flush = () => {
      if (!lines.length) return;
      const group = lines.join(''), chineseCharacters = group.match(/[\u3400-\u9FFF]/g)?.length || 0;
      const preserve = options.paragraphMode === 'preserve' || (lines.length >= 2 && lines.every(line => line.length <= 36) && chineseCharacters > group.length * .35);
      if (preserve) blocks.push({text: lines.join('\n'), preserveLines: true});
      else if (!wrappedLines) blocks.push(...lines.map(line => ({text: line})));
      else {
        let joined = '';
        for (const line of lines) {
          // A Chinese soft wrap joins directly even after Chinese punctuation;
          // mixed English text keeps its word boundary.
          const direct = /[\u3400-\u9FFF，。！？；：、）》」』]$/.test(joined) && /^[\u3400-\u9FFF（《「『]/.test(line);
          joined += (joined && !direct ? ' ' : '') + line;
        }
        blocks.push({text: joined});
      }
      lines.length = 0;
    };
    for (const raw of text.split('\n')) {
      const line = cleanText(raw);
      if (!line) {flush(); continue;}
      if (isTextHeading(line)) {flush(); blocks.push({text: line, heading: true});}
      else lines.push(line);
    }
    flush();
    return blocks;
  }
  const blocks: TextBlock[] = [];
  const wrappedLines = /\n[\t ]*\n/.test(text);
  let paragraph = '';
  const flush = () => {
    if (paragraph) blocks.push({text: paragraph});
    paragraph = '';
  };
  for (const raw of text.split('\n')) {
    const line = cleanText(raw);
    if (!line) {flush(); continue;}
    if (isTextHeading(line)) {flush(); blocks.push({text: line, heading: true}); continue;}
    if (!wrappedLines) {blocks.push({text: line}); continue;}
    // Chinese soft wraps join directly; English words keep their separating space.
    const separator = /[\u3400-\u9FFF]$/.test(paragraph) && /^[\u3400-\u9FFF]/.test(line) ? '' : ' ';
    paragraph += (paragraph ? separator : '') + line;
  }
  flush();
  return blocks;
}

export async function previewTextDocument(file: File, options: TextDocumentOptions = {}, onProgress?: ParseProgress): Promise<TextDocumentPreview> {
  checkFile(file);
  onProgress?.(0, 1);
  const {text, encoding, warnings, needsPreview} = decodeText(new Uint8Array(await file.arrayBuffer()), options.encoding);
  if (text.length > MAX_TEXT) throw new Error('书籍文字过多，请使用 800 万字以内的文件。');
  const chapters = buildChapters(textBlocks(text, options), 'txt');
  if (!chapters.length) throw new Error('这份 TXT 没有可阅读的文字。');
  onProgress?.(1, 1);
  const chinese = (text.match(/[\u3400-\u9FFF]/g)?.length || 0) > text.replace(/\s/g, '').length * .25;
  return {book: {id: `txt-${file.name}-${file.lastModified}`, title: fileTitle(file, 'txt'), author: '导入书籍', format: 'TXT · 文字重排', chapters, ...(options.chinese && chinese ? {metadata: {language: 'zh'}} : {})}, encoding, warnings, needsPreview};
}

export async function loadTextDocument(file: File, onProgress?: ParseProgress, options: TextDocumentOptions = {}): Promise<ReaderBook> {
  return (await previewTextDocument(file, options, onProgress)).book;
}
