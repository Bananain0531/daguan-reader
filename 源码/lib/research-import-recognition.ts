import type {PDFDocumentLoadingTask} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {RESEARCH_PDF_MAX_BYTES,RESEARCH_PDF_MAX_PAGES} from './research-pdf';
import {loadResearchOcrCache,saveResearchOcrCache} from './research-ocr-cache';
import {RESEARCH_FULL_PAGE_REGION,researchOcrRegionKey,type ResearchOcrResult} from './research-ocr';
import {createResearchTranslationOcrSession,type ResearchTranslationOcrProgress} from './research-translation-ocr';

const fullPage = researchOcrRegionKey(RESEARCH_FULL_PAGE_REGION);
const sessionKey = (file:Blob,owner?:string,id?:string) => owner && id ? JSON.stringify([owner,id]) : file;
const cancelled = () => new DOMException('文献已关闭','AbortError');

function openTextDocument(file:Blob,owner?:string,id?:string) {
  let stopped = false, task:PDFDocumentLoadingTask|undefined;
  let session:ReturnType<typeof createResearchTranslationOcrSession>|undefined;
  let results:ResearchOcrResult[] = [];
  let storageWarning = '';
  const listeners = new Set<(results:ResearchOcrResult[],warning:string)=>void>();
  const publish = () => { if (!stopped) for (const notify of listeners) notify(results,storageWarning); };
  const cache = owner && id ? loadResearchOcrCache(owner,id).then(saved => {results=saved;publish();}).catch(()=>{}) : Promise.resolve();
  const ready = (async () => {
    if (file.size > RESEARCH_PDF_MAX_BYTES) throw new Error('科研模式支持不超过 60 MB 的 PDF，请拆分较大的文件。');
    const module = await import('pdfjs-dist/legacy/build/pdf.mjs');
    if (stopped) throw cancelled();
    module.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs?v=legacy-' + module.version;
    const data = new Uint8Array(await file.arrayBuffer());
    if (stopped) throw cancelled();
    task = module.getDocument({data,useSystemFonts:true,cMapUrl:'/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/',wasmUrl:'/vendor/pdfjs/wasm/',iccUrl:'/vendor/pdfjs/iccs/'});
    const pdf = await task.promise;
    if (stopped) throw cancelled();
    if (pdf.numPages > RESEARCH_PDF_MAX_PAGES) throw new Error('科研模式支持不超过 500 页的 PDF，请拆分后导入。');
    session = createResearchTranslationOcrSession({pdf,module,getCachedResults:()=>results});
    return {pdf,module};
  })();
  async function preparePage(page:number,signal:AbortSignal,onProgress?:ResearchTranslationOcrProgress,recheck=false) {
    await ready;
    await cache;
    if (signal.aborted || stopped || !session) throw cancelled();
    const prepared = await session.preparePage(page,{signal,onProgress,recheck});
    if (signal.aborted || stopped) throw cancelled();
    const result = prepared.result;
    if (result) {
      const previous = results.find(item=>item.page===page && researchOcrRegionKey(item.region)===fullPage);
      if (previous !== result) {
        results = [...results.filter(item=>item!==previous),result];
        publish();
        if (owner && id && prepared.status !== 'cached') {
          try {await saveResearchOcrCache(owner,id,result,{signal});}
          catch (error) {
            if (signal.aborted || stopped) throw error;
            if (!storageWarning) {storageWarning='识别文字可在本次阅读中使用，本机缓存未能保存。';publish();}
          }
        }
      }
    }
    return prepared;
  }
  return {
    ready,cache,preparePage,
    releaseIdleWorker() {session?.releaseIdleWorker();},
    get results() {return results;},
    get saved() {return !storageWarning;},
    subscribe(notify:(value:ResearchOcrResult[],warning:string)=>void) {listeners.add(notify);notify(results,storageWarning);return ()=>{listeners.delete(notify);};},
    close() {stopped=true;listeners.clear();session?.dispose();void task?.destroy().catch(()=>{});},
  };
}

// Import, the visible reader and figure translation share the same PDF.js
// document and serial OCR worker, even while the shelf imports several files.
const documents = new Map<string|Blob,{doc:ReturnType<typeof openTextDocument>;users:number}>();
export function retainResearchTextDocument(file:Blob,owner?:string,id?:string) {
  const key = sessionKey(file,owner,id);
  const entry = documents.get(key) ?? {doc:openTextDocument(file,owner,id),users:0};
  entry.users++;
  documents.set(key,entry);
  let released=false;
  return {doc:entry.doc,release() {
    if (released) return;
    released=true;
    if (--entry.users===0) {documents.delete(key);entry.doc.close();}
  }};
}

type ImportJob = {
  file:Blob;owner:string;id:string;key:string;controller:AbortController;
  failed:boolean;visited:Set<number>;next:number;lease?:ReturnType<typeof retainResearchTextDocument>;
};
const queue = new Map<string,ImportJob>();
const completed = new Set<string>();
let channel:BroadcastChannel|undefined;
let running = false, visible:{key:string;page:number}|undefined;
function finish(job:ImportJob) {
  job.lease?.doc.releaseIdleWorker();
  job.lease?.release();
  job.lease=undefined;
  if (queue.get(job.key)===job) queue.delete(job.key);
}
function yieldToReader() {
  return new Promise<void>(resolve=>{
    if (typeof window.requestIdleCallback==='function') window.requestIdleCallback(()=>resolve(),{timeout:100});
    else setTimeout(resolve,16);
  });
}
async function run() {
  if (running) return;
  running=true;
  if(typeof BroadcastChannel!=='undefined')try {
    channel=new BroadcastChannel('transight-research-library');
    channel.onmessage=({data})=>{if(data?.deleted && typeof data.owner==='string' && typeof data.id==='string')cancelResearchTextRecognition(data.owner,data.id);};
  }catch { /* Some WebViews disallow cross-window messages. */ }
  const workspaceChanged=(event:Event)=>{
    const owner=(event as CustomEvent<{workspace?:string}>).detail?.workspace;
    if(owner)for(const job of queue.values())if(job.owner!==owner)cancelResearchTextRecognition(job.owner,job.id);
  };
  window.addEventListener('transight-workspace-changed',workspaceChanged);
  try {
    while (queue.size) {
      await yieldToReader();
      const job = (visible && queue.get(visible.key)) || queue.values().next().value;
      if (!job) continue;
      const {signal} = job.controller;
      try {
        job.lease ??= retainResearchTextDocument(job.file,job.owner,job.id);
        const doc = job.lease.doc;
        const {pdf} = await doc.ready;
        await doc.cache;
        if (signal.aborted) continue;
        while (job.visited.has(job.next)) job.next++;
        if (job.next>pdf.numPages) {
          if (!job.failed && doc.saved) completed.add(job.key);
          finish(job);
          continue;
        }
        const target = visible?.key===job.key && visible.page<=pdf.numPages && !job.visited.has(visible.page) ? visible.page : job.next;
        job.visited.add(target);
        if (doc.results.some(result=>result.page===target && researchOcrRegionKey(result.region)===fullPage)) continue;
        try {await doc.preparePage(target,signal);} catch {job.failed=true;}
      } catch {finish(job);}
    }
  } finally {
    running=false;channel?.close();channel=undefined;
    window.removeEventListener('transight-workspace-changed',workspaceChanged);
  }
}
export function queueResearchTextRecognition(file:Blob,owner:string,id:string) {
  const key=JSON.stringify([owner,id]);
  if (completed.has(key)||queue.has(key)) return;
  queue.set(key,{file,owner,id,key,controller:new AbortController(),failed:false,next:1,visited:new Set()});
  void run();
}
export function prioritizeResearchTextPage(owner:string,id:string,page:number) {
  const key=JSON.stringify([owner,id]);
  const target={key,page};
  visible=target;
  return ()=>{if(visible===target)visible=undefined;};
}
export function cancelResearchTextRecognition(owner:string,id:string) {
  const key=JSON.stringify([owner,id]),job=queue.get(key);
  completed.delete(key);
  if(job){job.controller.abort();finish(job);}
}
