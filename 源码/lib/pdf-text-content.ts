import type {PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';

type TextContent = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;

export async function readPdfTextContent(page: PDFPageProxy): Promise<TextContent> {
  if (typeof Reflect.get(ReadableStream.prototype, Symbol.asyncIterator) === 'function') {
    return page.getTextContent();
  }

  // Older Android WebViews support readers but lack ReadableStream iteration,
  // which PDF.js uses even in its legacy build.
  const reader = page.streamTextContent().getReader() as ReadableStreamDefaultReader<TextContent>;
  const content: TextContent = {items: [], styles: Object.create(null), lang: null};
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return content;
      content.lang ??= value.lang;
      Object.assign(content.styles, value.styles);
      for (const item of value.items) content.items.push(item);
    }
  } finally {
    reader.releaseLock();
  }
}
