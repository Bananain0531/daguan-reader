import {readPdfTextContent} from './pdf-text-content';
import type {Chapter, ReaderBook} from './sample-book';
import {createBookImageCollector} from './book-images';

const MAX_TEXT = 8_000_000;
const MAX_PAGES = 1500;
const PREVIEW_LONG_EDGE = 1440;
type ParseProgress = (completed: number, total: number) => void;
type PdfPage = import('pdfjs-dist/legacy/build/pdf.mjs').PDFPageProxy;

type PreviewResult = {bytes: Uint8Array; hasText: boolean};

function withTimeout<T>(promise: Promise<T>, milliseconds = 45_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('解析超时，请尝试较小或未加密的文件。')), milliseconds);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

function paragraphsFromText(text: string): string[] {
  const paragraphs: string[] = [];
  let rest = text.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  while (rest.length > 1400) {
    let end = -1;
    for (const match of rest.slice(0, 1400).matchAll(/[。！？；][”"’')）]?/g)) if (match.index! > 700) end = match.index! + match[0].length;
    if (end < 700) end = rest.lastIndexOf('. ', 1400);
    if (end < 700) end = rest.lastIndexOf(' ', 1400);
    if (end < 1) end = 1400; else if (rest.charAt(end) === ' ' || rest.charAt(end) === '.') end++;
    if (/[\uD800-\uDBFF]/.test(rest.charAt(end - 1))) end--;
    paragraphs.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) paragraphs.push(rest);
  return paragraphs;
}

function metadataText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, 1000) : '';
}

function supportsPagePreview(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/** Preserve the whole page so vector charts, labels and scanned illustrations stay together. */
async function createPagePreview(page: PdfPage, hasText: boolean, operators: Record<string, number>): Promise<PreviewResult | undefined> {
  if (!supportsPagePreview()) return;
  if (hasText) {
    const graphicOperators = new Set([
      operators.paintImageXObject, operators.paintInlineImageXObject, operators.paintInlineImageXObjectGroup,
      operators.paintImageMaskXObject, operators.paintImageMaskXObjectGroup, operators.paintImageXObjectRepeat,
      operators.paintImageMaskXObjectRepeat, operators.paintSolidColorImageMask, operators.shadingFill,
      operators.constructPath, operators.rawFillPath,
    ].filter(value => typeof value === 'number'));
    const list = await withTimeout(page.getOperatorList(), 20_000);
    if (!list.fnArray.some(operation => graphicOperators.has(operation))) return;
  }
  const original = page.getViewport({scale: 1});
  if (!Number.isFinite(original.width) || !Number.isFinite(original.height) || original.width <= 0 || original.height <= 0) return;
  const scale = Math.min(2, PREVIEW_LONG_EDGE / Math.max(original.width, original.height));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!canvas.getContext('2d') || typeof canvas.toBlob !== 'function') return;
    const renderTask = page.render({canvas, viewport, background: '#ffffff'});
    const renderTimeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        renderTask.cancel();
        reject(new Error('PDF 原页预览生成超时。'));
      }, 25_000);
    });
    await Promise.race([renderTask.promise, renderTimeout]);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob?.size) return;
    return {bytes: new Uint8Array(await blob.arrayBuffer()), hasText};
  } finally {
    clearTimeout(timer);
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Keep selectable text reflow, with optional original-page previews for illustrations and charts. */
export async function loadPdfDocument(file: File, onProgress?: ParseProgress): Promise<ReaderBook> {
  // The legacy parser and worker must be the same installed PDF.js version.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs?v=legacy-' + pdfjs.version;
  const task = pdfjs.getDocument({data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true});
  try {
    const pdf = await withTimeout(task.promise);
    if (pdf.numPages > MAX_PAGES) throw new Error('Demo 最多支持 1500 页的 PDF。');
    const chapters: Chapter[] = [];
    const images = createBookImageCollector();
    let total = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      onProgress?.(pageNumber - 1, pdf.numPages);
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await readPdfTextContent(page);
        let line = '';
        const lines: string[] = [];
        let lastY: number | undefined;
        for (const item of content.items) {
          if (!('str' in item)) continue;
          const y = item.transform[5];
          if (lastY !== undefined && Math.abs(y - lastY) > 4 && line.trim()) { lines.push(line.trim()); line = ''; }
          const chineseBoundary = /[\u3400-\u9FFF，。！？；：、）》」』]$/.test(line) && /^[\u3400-\u9FFF，。！？；：、（《「『]/.test(item.str);
          if (line && !line.endsWith(' ') && !item.str.startsWith(' ') && !chineseBoundary) line += ' ';
          line += item.str;
          lastY = y;
          if (item.hasEOL) { if (line.trim()) lines.push(line.trim()); line = ''; lastY = undefined; }
        }
        if (line.trim()) lines.push(line.trim());
        const text = lines.join(' ').replace(/([A-Za-z])- ([a-z])/g, '$1$2').replace(/([\u3400-\u9FFF，。！？；：、）》」』]) +(?=[\u3400-\u9FFF，。！？；：、（《「『])/g, '$1');
        total += text.length;
        if (total > MAX_TEXT) throw new Error('PDF 文字过多，请使用较小的文件。');
        const chapter: Chapter = {id: `pdf-${pageNumber}`, title: `第 ${pageNumber} 页`, paragraphs: paragraphsFromText(text)};
        let preview: PreviewResult | undefined;
        try {
          preview = await createPagePreview(page, Boolean(text.trim()), pdfjs.OPS);
        } catch {
          // A broken optional illustration must not discard otherwise readable PDF text.
        }
        if (preview) {
          const image = await images.add(preview.bytes, 'image/jpeg', `pdf-page-${pageNumber}`);
          if (image) chapter.illustrations = [{
            imageId: image.id, beforeParagraph: 0, kind: 'pdf-page',
            alt: preview.hasText ? `第 ${pageNumber} 页原页预览（包含插图或图表）` : `第 ${pageNumber} 页扫描图像（无可提取文字，需 OCR 后才能选词）`,
          }];
        }
        chapters.push(chapter);
      } finally {
        page.cleanup();
      }
      onProgress?.(pageNumber, pdf.numPages);
    }
    const hasText = chapters.some(chapter => chapter.paragraphs.length);
    if (!hasText && !images.assets.length) throw new Error('这份 PDF 没有可提取的文字，扫描件需要原页预览或先进行 OCR。');
    for (const chapter of chapters) {
      if (!chapter.paragraphs.length && !chapter.illustrations?.length) chapter.paragraphs = ['[This page contains no extractable text.]'];
    }
    let info: Record<string, unknown> | undefined;
    try {
      const metadata = await pdf.getMetadata();
      if (metadata?.info && typeof metadata.info === 'object') info = metadata.info as Record<string, unknown>;
    } catch {
      // Both synchronous browser incompatibilities and rejected metadata requests are optional failures.
    }
    return {
      id: `pdf-${file.name}-${file.lastModified}`,
      title: metadataText(info?.Title) || metadataText(file.name.replace(/\.pdf$/i, '')) || '导入 PDF',
      author: metadataText(info?.Author) || '导入书籍',
      format: images.assets.length ? (hasText ? 'PDF · 文字重排与原页预览' : 'PDF · 扫描页预览（无可选文字）') : 'PDF · 文字重排',
      chapters, ...(images.assets.length ? {assets: images.assets} : {}),
    };
  } finally {
    await task.destroy();
  }
}

