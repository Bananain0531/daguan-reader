import {assistResearchFetch} from './local-assist/research-client';
import type {PDFDocumentLoadingTask, RenderTask} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {readerJSON} from './reader-json';
import {researchVisualPageSchema, type ResearchVisualPage} from './research-document-types';
import {loadResearchDocumentCache, saveResearchDocumentCache} from './research-document-cache';
import {researchVisionImageBytes, type ResearchVisionSource} from './research-vision-types';

export type ResearchDocumentProgress = {
  phase: 'idle' | 'preparing' | 'reading' | 'ready' | 'error' | 'cancelled' | 'text-only';
  completed: number;
  total: number;
  cached?: number;
  message?: string;
};
export type ResearchDocumentMemory = Map<string, ResearchVisualPage[]>;
type Options = {
  owner: string;
  paperId: string;
  title: string;
  file: Blob;
  pageCount: number;
  nativePages: Array<{page: number; text: string}>;
  signal: AbortSignal;
  memory: ResearchDocumentMemory;
  onProgress: (progress: ResearchDocumentProgress) => void;
};
const BATCH_SIZE = 3;
let lastBatchStarted = 0;
function check(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('全文图文读取已取消。', 'AbortError');
}
function pause(ms: number, signal: AbortSignal): Promise<void> {
  check(signal);
  return new Promise((resolve, reject) => {
    const abort = () => {clearTimeout(timer); reject(new DOMException('已取消', 'AbortError'));};
    const timer = setTimeout(() => {signal.removeEventListener('abort', abort); resolve();}, ms);
    signal.addEventListener('abort', abort, {once: true});
  });
}
function cacheIdentity(value: unknown): string {
  if (!value || typeof value !== 'object' || !('cacheKey' in value) || typeof value.cacheKey !== 'string' || !value.cacheKey || value.cacheKey.length > 200)
    throw new Error('无法确认当前图像服务，请检查 AI 接口后重试。');
  return value.cacheKey;
}
async function responseJSON(response: Response): Promise<Record<string, unknown>> {
  const data = await readerJSON(response, '全文图文读取暂时无法连接，请重试。') as Record<string, unknown>;
  if (!response.ok) {
    const fallback = response.status === 429 ? '当前请求较多，请稍后重试；已读页面会保留。' : '全文图文读取未完成，请检查 AI 接口后重试。';
    throw new Error(typeof data.error === 'string' ? data.error : fallback);
  }
  return data;
}

/** Read actual rendered pages, including vector diagrams, rather than only PDF image objects.
 * A separate PDF.js document and offscreen canvas never disturb the reader's page or selection.
 * Every completed batch is retained; cancellation and retries do not resubmit completed pages.
 */
export async function prepareResearchDocument(options: Options): Promise<{pages: ResearchVisualPage[]; cacheKey: string}> {
  const {owner, paperId, title, file, pageCount, nativePages, signal, memory, onProgress} = options;
  let completed = 0, cached = 0, cacheWarning = false;
  let loading: PDFDocumentLoadingTask | undefined, rendering: RenderTask | undefined;
  const report = (phase: ResearchDocumentProgress['phase'], message?: string) => onProgress({phase, completed, total: pageCount, cached, ...(message ? {message} : {})});
  const abort = () => {rendering?.cancel(); void loading?.destroy().catch(() => {});};
  signal.addEventListener('abort', abort, {once: true});
  try {
    check(signal);
    if (!owner || !paperId || pageCount < 1 || pageCount > 500) throw new Error('请等待论文加载完成，再生成概览或提问。');
    report('preparing');
    const headers = {'X-Reading-Owner': owner};
    const settings = await responseJSON(await assistResearchFetch('/api/research/document-vision', {headers, signal, cache: 'no-store'}));
    check(signal);
    const cacheKey = cacheIdentity(settings), memoryKey = JSON.stringify([owner, paperId, cacheKey]);
    const available = new Map<number, ResearchVisualPage>();
    const add = (items: ResearchVisualPage[]) => {
      for (const item of items) {
        const parsed = researchVisualPageSchema.safeParse(item);
        if (parsed.success && parsed.data.page <= pageCount) available.set(parsed.data.page, parsed.data);
      }
    };
    add(memory.get(memoryKey) || []);
    try {add(await loadResearchDocumentCache(owner, paperId, cacheKey));} catch {cacheWarning = true;}
    check(signal);
    completed = cached = available.size;
    const missing = Array.from({length: pageCount}, (_, i) => i + 1).filter(page => !available.has(page));
    if (missing.length) {
      report('preparing');
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      check(signal);
      pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs?v=legacy-' + pdfjs.version;
      const data = new Uint8Array(await file.arrayBuffer());
      check(signal);
      loading = pdfjs.getDocument({data, useSystemFonts: true});
      const pdf = await loading.promise;
      check(signal);
      if (pdf.numPages !== pageCount) throw new Error('文献页数已改变，请重新打开后重试。');
      const canvas = document.createElement('canvas');
      try {
        for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
          check(signal);
          report('reading');
          const batch = missing.slice(offset, offset + BATCH_SIZE), sources: ResearchVisionSource[] = [];
          for (const number of batch) {
            check(signal);
            const page = await pdf.getPage(number), base = page.getViewport({scale: 1});
            const viewport = page.getViewport({scale: 2000 / Math.max(base.width, base.height)});
            canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext('2d', {alpha: false});
            if (!context) throw new Error('浏览器无法准备论文页面图像，请重新打开页面。');
            rendering = page.render({canvas, canvasContext: context, viewport, background: 'white'});
            await rendering.promise; rendering = undefined; check(signal);
            let dataUrl = canvas.toDataURL('image/jpeg', .86);
            for (const quality of [.72, .58, .42]) {
              if (dataUrl.length < 1_650_000) break;
              dataUrl = canvas.toDataURL('image/jpeg', quality);
            }
            if (!dataUrl.startsWith('data:image/jpeg;') || dataUrl.length > 1_750_000)
              throw new Error(`第 ${number} 页图像过大，暂未完成读取；已读页面已保留。`);
            sources.push({page: number, image: {dataUrl, width: canvas.width, height: canvas.height, region: {x: 0, y: 0, width: 1, height: 1}}, context: (nativePages.find(item => item.page === number)?.text || '').slice(0, 4000)});
            page.cleanup();
            // Yield between pages so the visible PDF remains responsive.
            await pause(0, signal);
          }
          if (sources.reduce((sum, item) => sum + researchVisionImageBytes(item.image), 0) > 4_000_000)
            throw new Error('当前页面图像总量过大，请重试或暂时仅根据正文分析。');
          // Respect the shared platform request rate even with fast cached providers.
          await pause(Math.max(0, 3200 - (Date.now() - lastBatchStarted)), signal);
          lastBatchStarted = Date.now();
          const value = await responseJSON(await assistResearchFetch('/api/research/document-vision', {
            method: 'POST', headers: {...headers, 'Content-Type': 'application/json', 'X-Research-Cache-Key': cacheKey},
            signal, body: JSON.stringify({title, sources}),
          }));
          check(signal);
          if (cacheIdentity(value) !== cacheKey) throw new Error('AI 接口已切换，请重新生成全文图文信息。');
          if (!Array.isArray(value.pages) || value.pages.length !== batch.length) throw new Error('部分页面未完整返回，请重试；已读页面会保留。');
          const parsed = value.pages.map(item => researchVisualPageSchema.safeParse(item));
          if (parsed.some(item => !item.success)) throw new Error('部分页面的图文信息不完整，请重试；已读页面会保留。');
          const received = parsed.flatMap(item => item.success ? [item.data] : []);
          const returnedPages = new Set(received.map(item => item.page));
          if (returnedPages.size !== batch.length || batch.some(page => !returnedPages.has(page))) throw new Error('返回的图文页码不完整，请重试。');
          add(received);
          const saved = [...available.values()].sort((a, b) => a.page - b.page);
          memory.set(memoryKey, saved);
          try {await saveResearchDocumentCache(owner, paperId, cacheKey, received);} catch {cacheWarning = true;}
          check(signal);
          completed = available.size; report('reading');
        }
      } finally {canvas.width = 0; canvas.height = 0;}
    }
    check(signal);
    const result = [...available.values()].sort((a, b) => a.page - b.page);
    memory.set(memoryKey, result);
    completed = result.length;
    report('ready', cacheWarning ? '全文图文已读完，本次会话可复用；浏览器暂未保存缓存。' : undefined);
    return {pages: result, cacheKey};
  } catch (error) {
    report(signal.aborted ? 'cancelled' : 'error', signal.aborted ? '已读页面已保留，下次继续。' : error instanceof Error ? error.message : '全文图文读取未完成，请重试。');
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    rendering?.cancel();
    await loading?.destroy().catch(() => {});
  }
}
