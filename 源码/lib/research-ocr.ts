/** Browser-only OCR and local crops; image upload is a separate explicit AI action. */
export type ResearchImageRegion = {x: number; y: number; width: number; height: number};
export type ResearchImageSelection = {
  page: number; dataUrl: string; width: number; height: number;
  region: ResearchImageRegion; kind: 'page' | 'region';
};
export type ResearchOcrWord = ResearchImageRegion & {text: string; line: number; confidence: number};
export type ResearchOcrResult = {
  engine: string; page: number; region: ResearchImageRegion; text: string;
  words: ResearchOcrWord[]; confidence: number; createdAt: number;
};
export const RESEARCH_OCR_ENGINE = 'tesseract-7-eng-chi_sim-v1';
export const RESEARCH_OCR_MAX_PIXELS = 6_000_000;
export const RESEARCH_FULL_PAGE_REGION: ResearchImageRegion = {x: 0, y: 0, width: 1, height: 1};

export function normalizedResearchRegion(value: ResearchImageRegion): ResearchImageRegion {
  if (![value.x, value.y, value.width, value.height].every(Number.isFinite)) throw new Error('页面区域无效，请重新打开原文。');
  const x = Math.max(0, Math.min(1, value.x)), y = Math.max(0, Math.min(1, value.y));
  return {x, y, width: Math.max(0, Math.min(1 - x, value.width)), height: Math.max(0, Math.min(1 - y, value.height))};
}

export function cropResearchCanvas(canvas: HTMLCanvasElement, page: number, requested: ResearchImageRegion, kind: 'page' | 'region'): ResearchImageSelection {
  const region = normalizedResearchRegion(requested);
  const sourceWidth = Math.round(canvas.width * region.width), sourceHeight = Math.round(canvas.height * region.height);
  if (!canvas.width || !canvas.height || sourceWidth < 12 || sourceHeight < 12) throw new Error('页面图像太小，无法辨认内容。请核对原文清晰度。');
  const density = Math.min(1, Math.sqrt(RESEARCH_OCR_MAX_PIXELS / (sourceWidth * sourceHeight)), 3000 / Math.max(sourceWidth, sourceHeight));
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(sourceWidth * density)); output.height = Math.max(1, Math.round(sourceHeight * density));
  const context = output.getContext('2d');
  if (!context) throw new Error('浏览器暂时无法读取图片，请刷新后重试。');
  context.fillStyle = '#fff'; context.fillRect(0, 0, output.width, output.height);
  context.drawImage(canvas, canvas.width * region.x, canvas.height * region.y, sourceWidth, sourceHeight, 0, 0, output.width, output.height);
  return {page, dataUrl: output.toDataURL('image/png'), width: output.width, height: output.height, region, kind};
}

function object(value: unknown): Record<string, unknown> {return value && typeof value === 'object' ? value as Record<string, unknown> : {};}
function list(value: unknown): unknown[] {return Array.isArray(value) ? value : [];}
function number(value: unknown, fallback = 0): number {return typeof value === 'number' && Number.isFinite(value) ? value : fallback;}
const text = (value: unknown) => typeof value === 'string' ? value.replace(/\u0000/g, '').trim() : '';

/** Tesseract 7 only returns positioned words when blocks output is enabled. */
export function researchOcrResultFromData(image: Pick<ResearchImageSelection, 'page' | 'width' | 'height' | 'region'>, value: unknown): ResearchOcrResult {
  const data = object(value), words: ResearchOcrWord[] = [];
  let lineNumber = 0;
  for (const block of list(data.blocks)) for (const paragraph of list(object(block).paragraphs)) for (const rawLine of list(object(paragraph).lines)) {
    const line = object(rawLine); lineNumber++;
    for (const rawWord of list(line.words)) {
      const word = object(rawWord), bbox = object(word.bbox), content = text(word.text);
      if (!content || content.length > 1000 || words.length >= 20000) continue;
      const x0 = Math.max(0, Math.min(image.width, number(bbox.x0))), y0 = Math.max(0, Math.min(image.height, number(bbox.y0)));
      const x1 = Math.max(x0, Math.min(image.width, number(bbox.x1))), y1 = Math.max(y0, Math.min(image.height, number(bbox.y1)));
      if (x1 <= x0 || y1 <= y0) continue;
      words.push({text: content, line: lineNumber, confidence: Math.max(0, Math.min(100, number(word.confidence))),
        x: image.region.x + x0 / image.width * image.region.width, y: image.region.y + y0 / image.height * image.region.height,
        width: (x1 - x0) / image.width * image.region.width, height: (y1 - y0) / image.height * image.region.height});
    }
  }
  return {engine: RESEARCH_OCR_ENGINE, page: image.page, region: image.region, text: text(data.text).slice(0, 100000),
    words, confidence: Math.max(0, Math.min(100, number(data.confidence))), createdAt: Date.now()};
}

export async function recognizeResearchImage(image: ResearchImageSelection, options: {signal: AbortSignal; onProgress?: (progress: number, stage: string) => void}): Promise<ResearchOcrResult> {
  const cancelled = () => {if (options.signal.aborted) throw new DOMException('识别已取消', 'AbortError');};
  const waitFor = <T>(job: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('识别已取消', 'AbortError'));
    options.signal.addEventListener('abort', abort, {once: true});
    if (options.signal.aborted) abort();
    job.then(resolve, reject).finally(() => options.signal.removeEventListener('abort', abort));
  });
  cancelled();
  const tesseract = await import('tesseract.js');
  cancelled();
  let worker: Awaited<ReturnType<typeof tesseract.createWorker>> | undefined;
  const terminate = () => {void worker?.terminate().catch(() => {});};
  options.signal.addEventListener('abort', terminate, {once: true});
  try {
    const creation = tesseract.createWorker('eng+chi_sim', 1, {
      workerPath: '/vendor/ocr/worker.min.js', corePath: '/vendor/ocr/core', langPath: '/vendor/ocr/lang',
      workerBlobURL: false, gzip: true,
      logger: (event: {status: string; progress: number}) => {
        if (options.signal.aborted) return;
        const recognizing = event.status === 'recognizing text';
        options.onProgress?.(Math.max(0, Math.min(1, recognizing ? .2 + (event.progress || 0) * .8 : (event.progress || 0) * .18)), recognizing ? '正在识别中英文文字' : '正在准备本地识别引擎');
      },
    });
    // Cancellation during engine/language initialization must also terminate
    // the worker once creation completes, even if the UI has already left.
    void creation.then(created => {if (options.signal.aborted) void created.terminate().catch(() => {});}, () => {});
    worker = await waitFor(creation);
    cancelled();
    await worker.setParameters({preserve_interword_spaces: '1'});
    const result = await waitFor(worker.recognize(image.dataUrl, {}, {text: true, blocks: true}));
    cancelled();
    const output = researchOcrResultFromData(image, result.data);
    if (!output.text || !output.words.length) throw new Error('没有识别到清晰的文字，请核对原页或使用清晰度更高的 PDF。');
    options.onProgress?.(1, '识别完成');
    return output;
  } finally {
    options.signal.removeEventListener('abort', terminate);
    await worker?.terminate().catch(() => {});
  }
}

export function researchOcrRegionKey(region: ResearchImageRegion): string {
  return [region.x, region.y, region.width, region.height].map(value => Math.round(value * 10000)).join(':');
}

/** Native text remains authoritative; only previously absent OCR lines are appended. */
export function mergeResearchOcrText(nativeText: string, results: ResearchOcrResult[]): string {
  let combined = nativeText.trim();
  const normalized = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  for (const result of results) {
    const existing = normalized(combined);
    const additions = result.text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !existing.includes(normalized(line)));
    if (additions.length) combined += (combined ? '\n\n' : '') + additions.join('\n');
  }
  return combined.slice(0, 100000);
}
