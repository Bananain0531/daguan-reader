"use client";

import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, FileScan, FileSearch, Image as ImageIcon, Maximize2, Minus, Plus, ScanText, Search, X} from 'lucide-react';
import type {PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask, TextLayer} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {cleanResearchText, orderedPdfLines, researchPageText, researchSelectionContext, searchResearchPages,
  RESEARCH_PDF_MAX_BYTES, RESEARCH_PDF_MAX_PAGES, type ResearchPdfInfo, type ResearchPdfPage, type ResearchPdfSelection} from '@/lib/research-pdf';
import {cropResearchCanvas, mergeResearchOcrText, normalizedResearchRegion, recognizeResearchImage, RESEARCH_FULL_PAGE_REGION, researchOcrRegionKey,
  type ResearchImageRegion, type ResearchImageSelection, type ResearchOcrResult} from '@/lib/research-ocr';
import {loadResearchOcrCache, saveResearchOcrCache} from '@/lib/research-ocr-cache';
import {captureResearchSelectionRects} from '@/lib/research-highlight-geometry';
import type {ResearchHighlight} from '@/lib/research-highlight-types';
import type {ResearchTranslationBlockState} from '@/lib/research-translation-types';
import {mapResearchTranslationRegions,type TranslationTextSpan} from '@/lib/research-translation-geometry';
import {researchTranslationPageText,mergeResearchTranslationPage,researchTranslationOcrWords,researchTranslationOcrWordKey} from '@/lib/research-translation-layout';
import {createResearchTranslationOcrSession} from '@/lib/research-translation-ocr';
import type {ResearchTranslationPreparationActions} from '@/lib/research-translation-workflow';
import type {ResearchTranslationDisplayMode} from './research-translation-panel';
import {ResearchPageTranslationOverlay} from './research-page-translations';
import './research-pdf-viewer.css';

type PdfModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type Props = {
  file: Blob;
  initialPage?: number;
  onPageChange?: (page: number) => void;
  onReady?: (info: ResearchPdfInfo) => void;
  onSelection?: (selection: ResearchPdfSelection | null) => void;
  requestedPage?: {page: number; nonce: number; region?: ResearchImageRegion};
  ownerId?: string;
  paperId?: string;
  onImageSelection?: (selection: ResearchImageSelection | null) => void;
  highlights?: ResearchHighlight[];
  highlightTool?: ReactNode;
  navigationTools?: ReactNode;
  assistantTools?: ReactNode;
  translationTools?: ReactNode;
  translationControls?: ReactNode;
  translationBlocks?: ResearchTranslationBlockState[];
  translationBusy?: boolean;
  onRetranslatePassage?: (id:string)=>void;
  onTranslationPreparationReady?: (actions:ResearchTranslationPreparationActions|null)=>void;
  translationMode?: ResearchTranslationDisplayMode;
  onTranslationModeChange?: (mode:ResearchTranslationDisplayMode)=>void;
  requestedText?: {page:number;text:string;nonce:number};
  requestedOcrPage?: {page:number;nonce:number};
  onRequestedOcrComplete?: (result:{page:number;nonce:number;success:boolean;error?:string})=>void;
  defaultFit?: 'width'|'page';
  pageBrightness?: number;
  initialZoom?: number|'fit'|'page';
  initialRelativeTop?: number;
  onViewChange?: (view:{zoom:number|'fit'|'page';relativeTop:number})=>void;
};
type LoadedPdf = {pdf: PDFDocumentProxy; module: PdfModule};
type Marker = {left: number; top: number; width: number; height: number};

function message(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  if (name === 'PasswordException') return '这份 PDF 有密码保护，请先解锁文件后导入。';
  if (name === 'InvalidPDFException') return '这份 PDF 无法读取，请检查文件是否完整。';
  return error instanceof Error ? error.message : 'PDF 加载失败，请重新导入。';
}

function searchMarkers(layer: {textDivs: HTMLElement[]}, pageHost: HTMLElement, needle: string): Marker[] {
  if (!needle.trim()) return [];
  const characters: Array<{node: Text; offset: number} | null> = [];
  let text = '';
  for (const div of layer.textDivs) {
    const node = div.firstChild;
    if (!(node instanceof Text)) continue;
    for (let i = 0; i < node.length && text.length < 150000; i++) {
      const char = node.data[i];
      if (/\s/.test(char)) {
        if (text.endsWith(' ')) continue;
        text += ' ';
      } else text += char.toLocaleLowerCase();
      characters.push({node, offset: i});
    }
    // A PDF.js line-end <br> is outside its span; include that boundary in search.
    if (div.nextSibling instanceof HTMLBRElement && !text.endsWith(' ')) {
      text += ' '; characters.push(null);
    }
  }
  const query = needle.trim().toLocaleLowerCase().replace(/\s+/g, ' '), bounds = pageHost.getBoundingClientRect();
  let from = 0, match: number;
  const markers: Marker[] = [];
  while ((match = text.indexOf(query, from)) >= 0 && markers.length < 200) {
    from = match + query.length;
    const start = characters[match], end = characters[match + query.length - 1];
    if (!start || !end) continue;
    const range = document.createRange();
    range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset + 1);
    for (const rect of range.getClientRects()) {
      if (rect.width < 1 || rect.height < 1) continue;
      markers.push({left: rect.left - bounds.left, top: rect.top - bounds.top, width: rect.width, height: rect.height});
    }
  }
  return markers;
}

/** Original PDF pixels and a matching selectable text layer share one viewport. */
export default function ResearchPdfViewer({file, initialPage = 1, onPageChange, onReady, onSelection, requestedPage, ownerId, paperId, onImageSelection, highlights = [], highlightTool,navigationTools,assistantTools,translationTools,translationControls,translationBlocks=[],translationBusy=false,onRetranslatePassage,onTranslationPreparationReady,translationMode='original',onTranslationModeChange,requestedText,requestedOcrPage,onRequestedOcrComplete,defaultFit='width',pageBrightness=1,initialZoom,initialRelativeTop=0,onViewChange}: Props) {
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null);
  const [page, setPage] = useState(initialPage), [pageInput, setPageInput] = useState(String(initialPage));
  const [pages, setPages] = useState<ResearchPdfPage[]>([]), [indexProgress, setIndexProgress] = useState(0);
  const [error, setError] = useState(''), [pageError, setPageError] = useState(''), [textWarning, setTextWarning] = useState('');
  const [rendering, setRendering] = useState(false), [renderVersion, setRenderVersion] = useState(0);
  const [retry, setRetry] = useState(0), [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState<number | 'fit'|'page'>(initialZoom??(defaultFit==='page'?'page':'fit')), [actualScale, setActualScale] = useState(1);
  const [height,setHeight]=useState(700),[outline,setOutline]=useState<Array<{title:string;page:number}>>([]),[outlineOpen,setOutlineOpen]=useState(false);
  const relativeTop=useRef(initialRelativeTop),viewTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),fitRef=useRef(defaultFit);
  const viewCallback=useRef(onViewChange);useEffect(()=>{viewCallback.current=onViewChange;},[onViewChange]);
  useEffect(()=>{if(fitRef.current!==defaultFit){fitRef.current=defaultFit;setZoom(defaultFit==='page'?'page':'fit');}},[defaultFit]);
  const [searchOpen, setSearchOpen] = useState(false), [queryInput, setQueryInput] = useState(''), [query, setQuery] = useState('');
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [translationMarkers,setTranslationMarkers]=useState<Marker[]>([]);
  const [translationSpans,setTranslationSpans]=useState<TranslationTextSpan[]>([]),[pageSize,setPageSize]=useState({width:0,height:0});
  const [locatedTranslationBlock,setLocatedTranslationBlock]=useState<string|null>(null);
  const originalZoom=useRef<number|'fit'|'page'>(initialZoom??(defaultFit==='page'?'page':'fit')),translatedZoom=useRef<number|'fit'|'page'>('fit'),previousMode=useRef<ResearchTranslationDisplayMode>('original');
  const displayModeRef=useRef(translationMode),modeCallback=useRef(onTranslationModeChange),restoringDisplayScroll=useRef(false);
  useLayoutEffect(()=>{displayModeRef.current=translationMode;modeCallback.current=onTranslationModeChange;},[translationMode,onTranslationModeChange]);
  const currentTranslationBlocks=useMemo(()=>translationBlocks.filter(block=>block.page===page),[translationBlocks,page]);
  const pageTranslationGeometry=useMemo(()=>mapResearchTranslationRegions(translationSpans,currentTranslationBlocks),[translationSpans,currentTranslationBlocks]);
  const inlineTranslation=translationMode!=='original';
  useEffect(()=>{const previous=previousMode.current;previousMode.current=translationMode;if(previous==='original'&&translationMode!=='original'){originalZoom.current=zoom;setZoom(translatedZoom.current);}else if(previous!=='original'&&translationMode==='original'){translatedZoom.current=zoom;setZoom(originalZoom.current);}},[translationMode,zoom]);

  const handledOcr=useRef<number|undefined>(undefined),requestedOcrCallback=useRef(onRequestedOcrComplete);
  useEffect(()=>{requestedOcrCallback.current=onRequestedOcrComplete;},[onRequestedOcrComplete]);
  const [currentHasText, setCurrentHasText] = useState(true);
  const [ocrResults, setOcrResults] = useState<ResearchOcrResult[]>([]);
  const [ocrProgress, setOcrProgress] = useState<{progress: number; stage: string} | null>(null), [ocrNotice, setOcrNotice] = useState('');
  const [regionMode, setRegionMode] = useState<'ocr' | 'vision' | null>(null), [regionDraft, setRegionDraft] = useState<ResearchImageRegion | null>(null);
  const [sourceRegion, setSourceRegion] = useState<{page: number; region: ResearchImageRegion} | null>(null);
  const ocrController = useRef<AbortController | null>(null), ocrResultsRef = useRef<ResearchOcrResult[]>([]);
  const nativeInfoRef = useRef<ResearchPdfInfo | null>(null), fileGeneration = useRef(0), nativeTextRef = useRef(new Map<number, string>());
  const nativeTranslationRef=useRef(new Map<number,string>());
  const dragStart = useRef<{x: number; y: number} | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null), pageRef = useRef<HTMLDivElement>(null), searchRef = useRef<HTMLInputElement>(null);
  const layerRef = useRef<TextLayer | null>(null), pageTextRef = useRef(new Map<number, string>());
  const callbacks = useRef({onPageChange, onReady, onSelection, onImageSelection});
  useEffect(() => {callbacks.current = {onPageChange, onReady, onSelection, onImageSelection};}, [onPageChange, onReady, onSelection, onImageSelection]);
  const matches = useMemo(() => searchResearchPages(pages, query), [pages, query]);
  const pageCount = loaded?.pdf.numPages || 0;
  const savedMarkers = useMemo(() => highlights.flatMap(highlight => highlight.segments.flatMap((segment, segmentIndex) => segment.page === page
    ? segment.rects.map((rect, index) => ({...rect, color: highlight.color, id: highlight.id, key: `${highlight.id}:${segmentIndex}:${index}`})) : [])), [highlights, page]);

  // Both languages use the same physical PDF page and normalized reading position.
  useLayoutEffect(()=>{const viewport=viewportRef.current;if(!viewport)return;restoringDisplayScroll.current=true;clearTimeout(viewTimer.current);let release=0;const frame=requestAnimationFrame(()=>{viewport.scrollTop=relativeTop.current*pageSize.height;release=requestAnimationFrame(()=>{restoringDisplayScroll.current=false;});});return()=>{cancelAnimationFrame(frame);cancelAnimationFrame(release);restoringDisplayScroll.current=false;};},[translationMode,page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(!locatedTranslationBlock||translationMode!=='original'||rendering||!pageRef.current||!viewportRef.current)return;
    const frame=requestAnimationFrame(()=>{const host=pageRef.current!,viewport=viewportRef.current!,regions=pageTranslationGeometry.regions.filter(region=>region.blockId===locatedTranslationBlock);let found=regions.flatMap(region=>region.rects.map(rect=>({left:rect.x*pageSize.width,top:rect.y*pageSize.height,width:rect.width*pageSize.width,height:rect.height*pageSize.height})));
      if(!found.length){const block=currentTranslationBlocks.find(block=>block.id===locatedTranslationBlock),spans=[...(layerRef.current?.textDivs||[]),...host.querySelectorAll<HTMLElement>('.rpv-ocr-text-layer span')];if(block)found=searchMarkers({textDivs:spans},host,block.text.trim().replace(/\s+/g,' ').slice(0,80));}
      setTranslationMarkers(found);if(found[0])viewport.scrollTo({top:Math.max(0,host.offsetTop+found[0].top-viewport.clientHeight*.2),behavior:'instant'});
    });const hide=setTimeout(()=>{setLocatedTranslationBlock(null);setTranslationMarkers([]);},6500);return()=>{cancelAnimationFrame(frame);clearTimeout(hide);};
  },[locatedTranslationBlock,translationMode,rendering,pageTranslationGeometry,pageSize,currentTranslationBlocks]);

  const publishOcrIndex = useCallback((results: ResearchOcrResult[]) => {
    const info = nativeInfoRef.current;
    if (!info) return;
    const merged = info.pages.map(sheet => ({page: sheet.page, text: mergeResearchOcrText(sheet.text, results.filter(result => result.page === sheet.page))}));
    const translationPages=info.pages.map(sheet=>mergeResearchTranslationPage(sheet.page,nativeTranslationRef.current.get(sheet.page)??sheet.text,results.filter(result=>result.page===sheet.page)));
    pageTextRef.current = new Map(merged.map(sheet => [sheet.page, sheet.text]));
    setPages(merged);
    callbacks.current.onReady?.({...info, pages: merged,translationPages});
  }, []);

  useEffect(()=>{
    if(!loaded){onTranslationPreparationReady?.(null);return;}
    const generation=fileGeneration.current,session=createResearchTranslationOcrSession({pdf:loaded.pdf,module:loaded.module,getCachedResults:()=>ocrResultsRef.current});
    let alive=true;
    onTranslationPreparationReady?.({preparePage:async(number,signal,onProgress)=>{
      const valid=()=>alive&&generation===fileGeneration.current&&!signal.aborted;
      const prepared=await session.preparePage(number,{signal,onProgress});
      if(!valid())throw new DOMException('翻译准备已取消','AbortError');
      if(prepared.result){
        const result=prepared.result,key=researchOcrRegionKey(result.region),previous=ocrResultsRef.current.find(item=>item.page===number&&researchOcrRegionKey(item.region)===key);
        if(previous!==result){
          const next=[...ocrResultsRef.current.filter(item=>item.page!==number||researchOcrRegionKey(item.region)!==key),result];
          ocrResultsRef.current=next;setOcrResults(next);publishOcrIndex(next);
          if(ownerId&&paperId&&prepared.status!=='cached')try{await saveResearchOcrCache(ownerId,paperId,result,{signal});}catch{if(valid())setOcrNotice('图片文字已识别，本次可继续翻译；浏览器未能保存识别缓存。');}
        }
      }
      if(!valid())throw new DOMException('翻译准备已取消','AbortError');
      const pages=(nativeInfoRef.current?.pages||[]).map(sheet=>mergeResearchTranslationPage(sheet.page,nativeTranslationRef.current.get(sheet.page)??sheet.text,ocrResultsRef.current.filter(result=>result.page===sheet.page)));
      return {pages,status:prepared.status,...(!pages.find(sheet=>sheet.page===number)?.text.trim()?{warning:'此页没有识别到可译文字，请核对原页。'}:{})};
    }});
    return()=>{alive=false;session.dispose();onTranslationPreparationReady?.(null);};
  },[loaded,ownerId,paperId,onTranslationPreparationReady,publishOcrIndex]);

  const cancelOcr = useCallback(() => {
    ocrController.current?.abort(); ocrController.current = null; setOcrProgress(null);
  }, []);
  useEffect(()=>{if(!requestedOcrPage&&ocrController.current){const timer=setTimeout(cancelOcr,0);return()=>clearTimeout(timer);}},[requestedOcrPage,cancelOcr]);

  useEffect(() => {
    const target = viewportRef.current;
    if (!target) return;
    const observer = new ResizeObserver(entries => {const rect=entries[0]?.contentRect;if(rect&&rect.width>0){setWidth(rect.width);setHeight(rect.height||700);}});
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let disposed = false, task: PDFDocumentLoadingTask | undefined;
    const generation = ++fileGeneration.current;
    ocrController.current?.abort(); ocrController.current = null;
    // A newly supplied external file invalidates the previous PDF.js document.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(null); setPages([]); setIndexProgress(0); setError(''); setPageError(''); setTextWarning('');
    setQuery(''); setQueryInput(''); setMarkers([]);setTranslationMarkers([]);handledOcr.current=undefined; setZoom(initialZoom??(defaultFit==='page'?'page':'fit'));relativeTop.current=initialRelativeTop;setOutline([]);setPage(initialPage); setPageInput(String(initialPage));
    pageTextRef.current = new Map();
    nativeTextRef.current = new Map();nativeTranslationRef.current=new Map(); nativeInfoRef.current = null; ocrResultsRef.current = [];
    setOcrResults([]); setOcrProgress(null); setOcrNotice(''); setRegionMode(null); setRegionDraft(null); setSourceRegion(null); dragStart.current = null;
    callbacks.current.onSelection?.(null);
    callbacks.current.onImageSelection?.(null);
    async function load() {
      try {
        if (file.size > RESEARCH_PDF_MAX_BYTES) throw new Error('科研模式支持不超过 60 MB 的 PDF，请拆分较大的文件。');
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs?v=legacy-' + pdfjs.version;
        const data = new Uint8Array(await file.arrayBuffer());
        if (disposed) return;
        task = pdfjs.getDocument({data, useSystemFonts: true});
        const pdf = await task.promise;
        if (disposed) return;
        if (pdf.numPages > RESEARCH_PDF_MAX_PAGES) throw new Error('科研模式支持不超过 500 页的 PDF，请拆分后导入。');
        setLoaded({pdf, module: pdfjs});
        const first = Math.max(1, Math.min(pdf.numPages, initialPage));
        setPage(first); setPageInput(String(first));
        callbacks.current.onPageChange?.(first);
        void pdf.getOutline().then(async items=>{const links:Array<{title:string;page:number}>=[];async function walk(nodes:typeof items){for(const item of nodes||[]){if(disposed||links.length>=150)return;try{const dest=typeof item.dest==='string'?await pdf.getDestination(item.dest):item.dest;if(Array.isArray(dest)&&dest[0]!==undefined)links.push({title:item.title.slice(0,150),page:typeof dest[0]==='number'?dest[0]+1:(await pdf.getPageIndex(dest[0]))+1});}catch{/* Ignore an invalid optional outline destination. */}if(item.items?.length)await walk(item.items);}}await walk(items);if(!disposed)setOutline(links);}).catch(()=>{});
        let title = file instanceof File ? file.name.replace(/\.pdf$/i, '') : '科研文献';
        try {
          const metadata = await pdf.getMetadata();
          const value = metadata.info && 'Title' in metadata.info ? metadata.info.Title : undefined;
          if (typeof value === 'string' && value.trim()) title = cleanResearchText(value).slice(0, 500);
        } catch { /* A damaged optional metadata block must not prevent reading. */ }
        const extracted: ResearchPdfPage[] = [];
        let failedPages = 0;
        for (let number = 1; number <= pdf.numPages && !disposed; number++) {
          try {
            const sheet = await pdf.getPage(number);
            const content = await sheet.getTextContent();
            if (disposed) return;
            const items = content.items.filter(item => 'str' in item);
            const text = researchPageText(items, sheet.getViewport({scale: 1, rotation: 0}).width);
            extracted.push({page: number, text});
            pageTextRef.current.set(number, text);
            nativeTextRef.current.set(number, text);
            nativeTranslationRef.current.set(number,researchTranslationPageText(items,sheet.getViewport({scale:1,rotation:0}).width));
            // Page proxies stay alive until the document closes, so a visible
            // page is never cleaned up while its canvas is rendering.
          } catch {
            if (disposed) return;
            failedPages++;
            extracted.push({page: number, text: ''});
          }
          setIndexProgress(number);
          if (number % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (disposed) return;
        nativeInfoRef.current = {title, pageCount: pdf.numPages, pages: extracted};
        publishOcrIndex(ocrResultsRef.current);
        if (failedPages) setTextWarning(`${failedPages} 页文字暂时无法提取，可查看原页；AI 仅使用已提取的内容。`);
        if (ownerId && paperId) {
          try {
            const cached = await loadResearchOcrCache(ownerId, paperId);
            if (disposed || generation !== fileGeneration.current) return;
            const combined = [...cached.filter(item => !ocrResultsRef.current.some(current => current.page === item.page && researchOcrRegionKey(current.region) === researchOcrRegionKey(item.region))), ...ocrResultsRef.current];
            ocrResultsRef.current = combined; setOcrResults(combined); publishOcrIndex(combined);
          } catch {if (!disposed) setOcrNotice('本地识别缓存暂不可用，当前文献仍可正常阅读和识别。');}
        }
      } catch (failure) {
        if (disposed) return;
        setError(message(failure));
        setLoaded(null);
        await task?.destroy().catch(() => {});
      }
    }
    void load();
    return () => {disposed = true; ocrController.current?.abort(); void task?.destroy().catch(() => {});};
    // The file owns document lifecycle; callbacks and initial reading position
    // must not reopen a PDF on every parent state update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, retry, ownerId, paperId, publishOcrIndex]);

  const goToPage = useCallback((next: number) => {
    if (!pageCount || !Number.isFinite(next)) return;
    const clamped = Math.max(1, Math.min(pageCount, Math.round(next)));
    relativeTop.current=0;
    setPage(clamped); setPageInput(String(clamped)); setPageError('');
    setRegionMode(null); setRegionDraft(null); dragStart.current = null;
    callbacks.current.onSelection?.(null);
    callbacks.current.onImageSelection?.(null);
    callbacks.current.onPageChange?.(clamped);
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [pageCount]);

  useEffect(() => {
    if (!requestedPage || !pageCount) return;
    const scheduled = setTimeout(() => {
      modeCallback.current?.('original');
      goToPage(requestedPage.page);
      setSourceRegion(requestedPage.region ? {page: requestedPage.page, region: normalizedResearchRegion(requestedPage.region)} : null);
    }, 0);
    const hide = setTimeout(() => setSourceRegion(null), 6500);
    return () => {clearTimeout(scheduled); clearTimeout(hide);};
  }, [requestedPage?.nonce, requestedPage?.page, pageCount, goToPage]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (rendering || sourceRegion?.page !== page || !pageRef.current || !viewportRef.current) return;
    const viewport = viewportRef.current, host = pageRef.current;
    const top = host.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop + sourceRegion.region.y * host.offsetHeight;
    viewport.scrollTo({top: Math.max(0, top - viewport.clientHeight * .3), behavior: 'smooth'});
  }, [sourceRegion, page, rendering, renderVersion]);

  useEffect(() => {
    const host = pageRef.current;
    if (!loaded || !host || page < 1 || page > loaded.pdf.numPages) return;
    let cancelled = false, renderTask: RenderTask | undefined, textLayer: TextLayer | undefined;
    setRendering(true); setPageError(''); setMarkers([]);
    layerRef.current = null;
    async function render() {
      try {
        const sheet = await loaded!.pdf.getPage(page);
        if (cancelled) return;
        const original = sheet.getViewport({scale: 1});
        const fitWidth=Math.max(.2,Math.min(2.5,(width-48)/original.width));
        const scale = zoom === 'fit' ? (inlineTranslation?Math.max(1,fitWidth):fitWidth) : zoom==='page'?Math.max(.2,Math.min(fitWidth,(height-40)/original.height)):zoom;
        const viewport = sheet.getViewport({scale});
        const canvas = document.createElement('canvas');
        canvas.lang = 'en';
        // Supersample small journal type even on ordinary 1× displays; the
        // pixel budget bounds memory use when a page is enlarged.
        const density = Math.min(2, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
        canvas.width = Math.max(1, Math.floor(viewport.width * density));
        canvas.height = Math.max(1, Math.floor(viewport.height * density));
        canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`;
        canvas.setAttribute('aria-hidden', 'true');
        const textContainer = document.createElement('div');
        textContainer.className = 'rpv-text-layer';
        textContainer.setAttribute('role', 'document');
        textContainer.setAttribute('aria-label', `论文第 ${page} 页可选文字`);
        host!.style.width = `${viewport.width}px`; host!.style.height = `${viewport.height}px`;
        host!.style.setProperty('--total-scale-factor', String(viewport.scale * sheet.userUnit));
        host!.replaceChildren(canvas, textContainer);
        setPageSize({width:viewport.width,height:viewport.height});
        setActualScale(scale);
        renderTask = sheet.render({canvas, viewport, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0], background: '#ffffff'});
        await renderTask.promise;
        if (cancelled) return;
        canvas.dataset.renderedPage=String(page);
        try {
          const content = await sheet.getTextContent();
          if (cancelled) return;
          const language = content.lang || 'en';
          textContainer.lang = language;
          // PDF.js measures fallback fonts in a canvas before positioning the
          // DOM text. Explicit Latin families keep both measurements consistent
          // on Windows when the surrounding interface is Chinese.
          const styles = Object.fromEntries(Object.entries(content.styles).map(([name, style]) => [name, {
            ...style,
            fontFamily: style.fontFamily === 'serif' ? '"Times New Roman", serif'
              : style.fontFamily === 'sans-serif' ? 'Arial, sans-serif'
                : style.fontFamily === 'monospace' ? '"Courier New", monospace' : style.fontFamily,
          }]));
          const originalItems = content.items.filter(item => 'str' in item);
          const ordered = orderedPdfLines(originalItems, sheet.getViewport({scale: 1, rotation: 0}).width)
            .flatMap(line => line.map((item, index) => ({...item, hasEOL: index === line.length - 1})));
          setCurrentHasText(ordered.some(item => item.str.trim()));
          textLayer = new loaded!.module.TextLayer({textContentSource: {...content, styles, lang: language, items: ordered}, container: textContainer, viewport});
          await textLayer.render();
          if (cancelled) return;
          layerRef.current = textLayer;
          setRenderVersion(value => value + 1);
        } catch (failure) {
          if (cancelled) return;
          setCurrentHasText(false);
          setTextWarning(`此页文字图层暂时无法加载，原页仍可查看。${message(failure)}`);
        }
        if (!cancelled){setRendering(false);if(viewportRef.current)viewportRef.current.scrollTop=relativeTop.current*host!.offsetHeight;}
      } catch (failure) {
        if (cancelled) return;
        setPageError(message(failure)); setRendering(false);
      }
    }
    void render();
    return () => {cancelled = true; renderTask?.cancel(); textLayer?.cancel(); layerRef.current = null;};
  }, [loaded, page, zoom, width,height,inlineTranslation]);

  useEffect(()=>{if(loaded)viewCallback.current?.({zoom,relativeTop:relativeTop.current});},[loaded,zoom]);
  useEffect(()=>()=>{clearTimeout(viewTimer.current);},[]);
  useEffect(()=>{const escape=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('[role="dialog"][data-state="open"]'))return;setOutlineOpen(false);setRegionMode(null);setRegionDraft(null);document.querySelectorAll('.rpv-more-tools[open]').forEach(node=>node.removeAttribute('open'));};document.addEventListener('keydown',escape);return()=>document.removeEventListener('keydown',escape);},[]);

  useEffect(() => {
    const host = pageRef.current;
    if (!host || rendering) return;
    host.querySelector('.rpv-ocr-text-layer')?.remove();
    const relevant = ocrResults.filter(result => result.page === page);
    if (!relevant.length) return;
    const bounds = host.getBoundingClientRect(), overlay = document.createElement('div');
    overlay.className = 'rpv-ocr-text-layer'; overlay.lang = 'en';
    overlay.setAttribute('role', 'document'); overlay.setAttribute('aria-label', `论文第 ${page} 页识别文字`);
    const nativeRects = [...host.querySelectorAll('.rpv-text-layer span')].map(span => span.getBoundingClientRect());
    const measure = document.createElement('canvas').getContext('2d');
    const translationWordOrder=new Map(researchTranslationOcrWords(relevant,{flow:nativeTranslationRef.current.get(page)?.trim()?'figure-label':'prose'}).map((word,index)=>[researchTranslationOcrWordKey(word),index]));
    const selectionKey=(word:ResearchOcrResult['words'][number])=>`${word.text.toLocaleLowerCase()}:${Math.round(word.x*1000)}:${Math.round(word.y*1000)}`;
    const canonicalDuplicates=new Map<string,ResearchOcrResult['words'][number]>();
    for(const result of relevant)for(const word of result.words)if(translationWordOrder.has(researchTranslationOcrWordKey(word))){const key=selectionKey(word),old=canonicalDuplicates.get(key);if(!old||word.confidence>old.confidence)canonicalDuplicates.set(key,word);}
    const seen = new Set<string>();
    let lastLine = '';
    for (const [resultIndex, result] of relevant.entries()) for (const word of result.words) {
      const x = word.x * bounds.width, y = word.y * bounds.height, w = word.width * bounds.width, h = word.height * bounds.height;
      // A region may contain both image text and ordinary text. Keep the native
      // text as the sole selection surface wherever its glyphs already exist.
      const centerX = bounds.left + x + w / 2, centerY = bounds.top + y + h / 2;
      if (nativeRects.some(rect => centerX >= rect.left && centerX <= rect.right && centerY >= rect.top - 2 && centerY <= rect.bottom + 2)) continue;
      const key = selectionKey(word);
      if(canonicalDuplicates.has(key)&&canonicalDuplicates.get(key)!==word)continue;
      if (seen.has(key)) continue;
      seen.add(key);
      const line = `${resultIndex}:${word.line}`;
      if (lastLine && line !== lastLine) overlay.appendChild(document.createElement('br'));
      lastLine = line;
      const span = document.createElement('span');
      span.textContent = word.text + ' '; span.dataset.confidence = String(Math.round(word.confidence));
      const translationOrder=translationWordOrder.get(researchTranslationOcrWordKey(word));
      span.dataset.translation=String(translationOrder!==undefined);
      if(translationOrder!==undefined)span.dataset.translationOrder=String(translationOrder);
      const fontSize = Math.max(2, h);
      if (measure) measure.font = `${fontSize}px Arial`;
      const measured = measure?.measureText(word.text).width || w;
      Object.assign(span.style, {left: `${word.x * 100}%`, top: `${word.y * 100}%`, fontSize: `${fontSize}px`, height: `${h}px`,
        transform: `scaleX(${w / Math.max(1, measured)})`});
      overlay.appendChild(span);
    }
    host.appendChild(overlay);
  }, [ocrResults, renderVersion, page, rendering, actualScale]);

  useEffect(()=>{if(rendering||!pageRef.current)return;const host=pageRef.current,frame=requestAnimationFrame(()=>{const bounds=host.getBoundingClientRect();if(!bounds.width||!bounds.height)return;const spans=[...host.querySelectorAll<HTMLElement>('.rpv-text-layer span,.rpv-ocr-text-layer span[data-translation="true"]')].sort((a,b)=>{const order=(span:HTMLElement)=>span.closest('.rpv-ocr-text-layer')?Number(span.dataset.translationOrder??Number.MAX_SAFE_INTEGER):-1;return order(a)-order(b);}).map(span=>{const rect=span.getBoundingClientRect();return {text:span.textContent||'',x:(rect.left-bounds.left)/bounds.width,y:(rect.top-bounds.top)/bounds.height,width:rect.width/bounds.width,height:rect.height/bounds.height,source:span.closest('.rpv-ocr-text-layer')?'ocr' as const:'native' as const};}).filter(span=>span.text.trim()&&span.width>0&&span.height>0);setTranslationSpans(spans);});return()=>cancelAnimationFrame(frame);},[renderVersion,page,rendering,ocrResults,actualScale]);

  useEffect(() => {
    if (!pageRef.current || rendering) return;
    const textDivs = [...(layerRef.current?.textDivs || []), ...pageRef.current.querySelectorAll<HTMLElement>('.rpv-ocr-text-layer span')];
    setMarkers(searchMarkers({textDivs}, pageRef.current, query));
  }, [query, renderVersion, page, rendering, ocrResults, actualScale]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readSelection = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const selection = window.getSelection(), host = pageRef.current;
        if (!selection || selection.isCollapsed || !selection.rangeCount || !host) return;
        if (!host.contains(selection.anchorNode) || !host.contains(selection.focusNode)) return;
        const sourceLayer=(node:Node|null)=>(node instanceof Element?node:node?.parentElement)?.closest('.rpv-text-layer,.rpv-ocr-text-layer');
        if(!sourceLayer(selection.anchorNode)||!sourceLayer(selection.focusNode))return;
        const text = cleanResearchText(selection.toString());
        if (!text) return;
        if (text.length > 12000) {
          setTextWarning('选中文字超过 12,000 字符，请缩小选区后再进行 AI 分析。');
          callbacks.current.onSelection?.(null);
          return;
        }
        const geometry = captureResearchSelectionRects(selection, host);
        if (geometry.overflow) setTextWarning('当前选区过长，无法完整添加高亮。请分段选择后标记；仍可翻译或解读当前文字。');
        callbacks.current.onSelection?.({text, page, context: researchSelectionContext(pageTextRef.current.get(page) || '', text), rects: geometry.rects});
      }, 180);
    };
    document.addEventListener('selectionchange', readSelection);
    return () => {clearTimeout(timer); document.removeEventListener('selectionchange', readSelection);};
  }, [page]);

  async function recognize(image: ResearchImageSelection):Promise<boolean> {
    cancelOcr();
    const controller = new AbortController(), generation = fileGeneration.current;
    ocrController.current = controller;
    setRegionMode(null); setRegionDraft(null); setOcrNotice(''); setOcrProgress({progress: 0, stage: '正在准备文字识别'});
    const host = pageRef.current, bounds = host?.getBoundingClientRect();
    const nativeRects = bounds ? [...host!.querySelectorAll('.rpv-text-layer span')].map(span => {
      const rect = span.getBoundingClientRect();
      return {x: (rect.left - bounds.left) / bounds.width, y: (rect.top - bounds.top) / bounds.height, width: rect.width / bounds.width, height: rect.height / bounds.height};
    }) : [];
    try {
      const recognized = await recognizeResearchImage(image, {signal: controller.signal, onProgress: (progress, stage) => {
        if (generation === fileGeneration.current && !controller.signal.aborted) setOcrProgress({progress, stage: stage === '正在准备本地识别引擎' ? '正在准备文字识别' : stage});
      }});
      if (controller.signal.aborted || generation !== fileGeneration.current) return false;
      const words = recognized.words.filter(word => !nativeRects.some(rect => word.x + word.width / 2 >= rect.x && word.x + word.width / 2 <= rect.x + rect.width
        && word.y + word.height / 2 >= rect.y - .002 && word.y + word.height / 2 <= rect.y + rect.height + .002));
      if (!words.length) {setOcrNotice('本次未新增可识别文字。请核对原页；已有文字可直接使用，图片内小字可尝试“框选识别”。'); return false;}
      // Build the index from the very same boxes exposed by the selection
      // layer, so full-page OCR never duplicates an existing native text layer.
      const lines = new Map<number, string[]>();
      for (const word of words) {const line = lines.get(word.line) || []; line.push(word.text); lines.set(word.line, line);}
      const result: ResearchOcrResult = {...recognized, words, text: [...lines.values()].map(line => line.join(' ')).join('\n')};
      const next = [...ocrResultsRef.current.filter(previous => previous.page !== result.page || researchOcrRegionKey(previous.region) !== researchOcrRegionKey(result.region)), result];
      ocrResultsRef.current = next; setOcrResults(next); publishOcrIndex(next);
      setOcrNotice(`第 ${result.page} 页识别完成 · 可直接拖选识别文字进行翻译、解读或收藏。识别结果请结合原图核对。`);
      if (ownerId && paperId) {
        try {await saveResearchOcrCache(ownerId, paperId, result);}
        catch {if (generation === fileGeneration.current) setOcrNotice('识别已完成，但浏览器存储空间不足或缓存不可用；本次仍可拖选，刷新后需重新识别。');}
      }
      return true;
    } catch (failure) {
      if (!controller.signal.aborted && generation === fileGeneration.current) setOcrNotice(`文字识别未完成：${message(failure)}`);
      return false;
    } finally {
      if (ocrController.current === controller) {ocrController.current = null; setOcrProgress(null);}
    }
  }

  function recognizePage() {
    const canvas = pageRef.current?.querySelector('canvas');
    if (!canvas) return;
    try {void recognize(cropResearchCanvas(canvas, page, RESEARCH_FULL_PAGE_REGION, 'page'));}
    catch (failure) {setOcrNotice(message(failure));}
  }

  const recognizeRef=useRef(recognize);
  useEffect(()=>{recognizeRef.current=recognize;});
  useEffect(()=>{
    if(!requestedOcrPage||!pageCount||handledOcr.current===requestedOcrPage.nonce)return;
    if(page!==requestedOcrPage.page){const timer=setTimeout(()=>goToPage(requestedOcrPage.page),0);return()=>clearTimeout(timer);}
    const canvas=pageRef.current?.querySelector('canvas');
    if(rendering||ocrProgress||!canvas||canvas.dataset.renderedPage!==String(page))return;
    handledOcr.current=requestedOcrPage.nonce;const task=requestedOcrPage,generation=fileGeneration.current;
    void (async()=>{try{const success=await recognizeRef.current(cropResearchCanvas(canvas,page,RESEARCH_FULL_PAGE_REGION,'page'));if(generation===fileGeneration.current)requestedOcrCallback.current?.({...task,success,...(!success?{error:'此页未获得可识别文字，请核对原页后重试。'}:{})});}catch(error){if(generation===fileGeneration.current)requestedOcrCallback.current?.({...task,success:false,error:message(error)});}})();
  },[requestedOcrPage,pageCount,page,rendering,renderVersion,ocrProgress,goToPage]);
  useEffect(()=>{
    if(!requestedText||!pageCount)return;const timer=setTimeout(()=>{modeCallback.current?.('original');goToPage(requestedText.page);},0);return()=>clearTimeout(timer);
  },[requestedText?.nonce,requestedText?.page,pageCount,goToPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(!requestedText||requestedText.page!==page||rendering||!pageRef.current||!viewportRef.current)return;
    const host=pageRef.current,viewport=viewportRef.current,text=requestedText.text.trim().replace(/\s+/g,' ').slice(0,120),spans=[...(layerRef.current?.textDivs||[]),...host.querySelectorAll<HTMLElement>('.rpv-ocr-text-layer span')];
    const found=text?searchMarkers({textDivs:spans},host,text):[];const timer=setTimeout(()=>{setTranslationMarkers(found);if(found[0])viewport.scrollTo({top:Math.max(0,host.offsetTop+found[0].top-viewport.clientHeight*.25),behavior:'smooth'});},0),hide=setTimeout(()=>setTranslationMarkers([]),6500);return()=>{clearTimeout(timer);clearTimeout(hide);};
  },[requestedText,page,rendering,renderVersion,ocrResults]);

  function regionPoint(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))};
  }
  function updateRegion(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragStart.current) return null;
    const current = regionPoint(event), start = dragStart.current;
    const rect = normalizedResearchRegion({x: Math.min(current.x, start.x), y: Math.min(current.y, start.y), width: Math.abs(current.x - start.x), height: Math.abs(current.y - start.y)});
    setRegionDraft(rect); return rect;
  }
  function finishRegion(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragStart.current) return;
    const region = updateRegion(event), mode = regionMode;
    dragStart.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const canvas = pageRef.current?.querySelector('canvas');
    if (!region || !canvas || !mode) return;
    try {
      const image = cropResearchCanvas(canvas, page, region, 'region');
      setRegionMode(null); setRegionDraft(null);
      if (mode === 'ocr') void recognize(image);
      else {callbacks.current.onImageSelection?.(image); setOcrNotice('已框选图表，可在右侧提出问题并进行图像解读。');}
    } catch (failure) {setOcrNotice(message(failure)); setRegionDraft(null);}
  }

  function submitSearch() {
    modeCallback.current?.('original');
    const next = queryInput.trim().slice(0, 150);
    setQuery(next);
    const found = searchResearchPages(pages, next);
    if (found.length) goToPage(found[0].page);
  }
  function stepMatch(direction: number) {
    modeCallback.current?.('original');
    const index = matches.findIndex(match => match.page === page);
    const next = index < 0 ? (direction > 0 ? 0 : matches.length - 1) : (index + direction + matches.length) % matches.length;
    if (matches[next]) goToPage(matches[next].page);
  }

  return <section className={"rpv-viewer"+(inlineTranslation?' rpv-inline-translation-active':'')} aria-label="PDF 原版阅读器">
    <div className="rpv-toolbar">
      {navigationTools&&<div className="rpv-navigation-tools">{navigationTools}</div>}
      <button className="rpv-outline-toggle" type="button" onClick={()=>setOutlineOpen(value=>!value)} aria-expanded={outlineOpen}>目录</button>
      <div className="rpv-page-controls">
        <button type="button" title="上一页" aria-label="论文上一页" disabled={!loaded || page <= 1} onClick={() => goToPage(page - 1)}><ChevronLeft size={17}/></button>
        <form onSubmit={event => {event.preventDefault(); goToPage(Number(pageInput));}}>
          <input aria-label="论文页码" type="number" min={1} max={pageCount || 1} value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => {if (Number(pageInput) !== page) goToPage(Number(pageInput));}} disabled={!loaded}/>
          <span>/ {pageCount || '—'}</span>
        </form>
        <button type="button" title="下一页" aria-label="论文下一页" disabled={!loaded || page >= pageCount} onClick={() => goToPage(page + 1)}><ChevronRight size={17}/></button>
      </div>
      <span className="rpv-toolbar-divider"/>
      <div className="rpv-zoom-controls">
        <button type="button" aria-label="缩小论文" title="缩小" disabled={!loaded || actualScale <= .3} onClick={() => setZoom(Math.max(.3, Math.round((actualScale - .15) * 100) / 100))}><Minus size={15}/></button>
        <span className="rpv-scale">{Math.round(actualScale * 100)}%</span>
        <button type="button" aria-label="放大论文" title="放大" disabled={!loaded || actualScale >= 3} onClick={() => setZoom(Math.min(3, Math.round((actualScale + .15) * 100) / 100))}><Plus size={15}/></button>
        <button type="button" className={zoom === 'fit' ? 'rpv-tool-active' : ''} title="适应宽度" aria-label="论文适应宽度" disabled={!loaded} onClick={() => setZoom('fit')}><Maximize2 size={15}/><span className="rpv-fit-label">适宽</span></button>
      </div>
      <div className="rpv-image-tools" role="group" aria-label="图片文字与图表工具">
        <button type="button" aria-label="识别本页文字" title="识别本页文字" disabled={!loaded || rendering || !!ocrProgress} onClick={recognizePage}><FileScan size={15} aria-hidden="true"/><span className="rpv-tool-label">识别本页文字</span></button>
        <button type="button" aria-label="框选识别" title="框选识别图片中的文字" aria-pressed={regionMode === 'ocr'} className={regionMode === 'ocr' ? 'rpv-tool-active' : ''} disabled={!loaded || rendering || !!ocrProgress} onClick={() => {modeCallback.current?.('original');setRegionMode(regionMode === 'ocr' ? null : 'ocr'); setRegionDraft(null);}}><ScanText size={15} aria-hidden="true"/><span className="rpv-tool-label">框选识别</span></button>
        <button type="button" aria-label="框选图表" title="框选图表并进行 AI 解读" aria-pressed={regionMode === 'vision'} className={regionMode === 'vision' ? 'rpv-tool-active' : ''} disabled={!loaded || rendering || !!ocrProgress || !onImageSelection} onClick={() => {modeCallback.current?.('original');setRegionMode(regionMode === 'vision' ? null : 'vision'); setRegionDraft(null);}}><ImageIcon size={15} aria-hidden="true"/><span className="rpv-tool-label">框选图表</span></button>
      </div>
      {highlightTool && <div className="rpv-highlight-tool">{highlightTool}</div>}
      <button type="button" className={`rpv-search-toggle ${searchOpen ? 'rpv-tool-active' : ''}`} aria-label="搜索论文文字" title="搜索全文" aria-expanded={searchOpen} disabled={!loaded} onClick={() => {setSearchOpen(!searchOpen); if (!searchOpen) setTimeout(() => searchRef.current?.focus(), 0);}}><Search size={17}/><span className="rpv-tool-label">搜索</span></button>
      {assistantTools&&<div className="rpv-assistant-tools">{assistantTools}</div>}
      {translationTools&&<div className="rpv-translation-tools">{translationTools}</div>}
      <details className="rpv-more-tools"><summary>工具</summary><div onClick={event=>{const button=(event.target as Element).closest('button');if(button?.parentElement===event.currentTarget)event.currentTarget.parentElement?.removeAttribute('open');}}><button type="button" onClick={()=>setOutlineOpen(value=>!value)}>目录与页码导航</button><button type="button" disabled={!loaded||rendering||!!ocrProgress} onClick={recognizePage}>识别本页文字</button><button type="button" disabled={!loaded||rendering||!!ocrProgress} onClick={()=>{modeCallback.current?.('original');setRegionMode('ocr');setRegionDraft(null);}}>框选识别</button><button type="button" disabled={!loaded||rendering||!!ocrProgress||!onImageSelection} onClick={()=>{modeCallback.current?.('original');setRegionMode('vision');setRegionDraft(null);}}>框选图表</button><button type="button" disabled={!loaded} onClick={()=>{modeCallback.current?.('original');setZoom('fit');}}>适合宽度</button><button type="button" disabled={!loaded} onClick={()=>{modeCallback.current?.('original');setZoom('page');}}>适合整页</button><button type="button" disabled={!loaded} onClick={()=>{modeCallback.current?.('original');setZoom(Math.min(3,actualScale+.15));}}>放大论文</button><button type="button" disabled={!loaded} onClick={()=>{modeCallback.current?.('original');setZoom(Math.max(.3,actualScale-.15));}}>缩小论文</button><div className="rpv-mobile-highlight">{highlightTool}</div>{assistantTools}{translationTools}</div></details>
    </div>
    {translationControls}
    {outlineOpen&&<div className="rpv-outline-panel"><div><strong>目录与页码</strong><button aria-label="关闭论文目录" onClick={()=>setOutlineOpen(false)}><X size={16}/></button></div>{outline.length?<nav aria-label="PDF 目录">{outline.map((item,index)=><button key={index} onClick={()=>{goToPage(item.page);setOutlineOpen(false);}}><span>{item.title}</span><small>{item.page}</small></button>)}</nav>:<p>此 PDF 没有内置目录，可通过上方页码跳转。</p>}<form onSubmit={event=>{event.preventDefault();goToPage(Number(pageInput));setOutlineOpen(false);}}><input aria-label="目录跳转页码" type="number" min={1} max={pageCount||1} value={pageInput} onChange={event=>setPageInput(event.target.value)}/><button disabled={!loaded}>跳转</button></form></div>}
    {ocrProgress && <div className="rpv-ocr-progress" role="status"><span>{ocrProgress.stage} · {Math.round(ocrProgress.progress * 100)}%</span><progress max={1} value={ocrProgress.progress}/><button type="button" onClick={() => {cancelOcr(); setOcrNotice('文字识别已取消。');}}>取消识别</button></div>}
    {regionMode && <div className="rpv-region-instruction" role="status"><span>{regionMode === 'ocr' ? '在页面上拖动，框住需要识别的图片文字。' : '在页面上拖动，框住需要解读的图表或图片。'}</span><button type="button" onClick={() => {setRegionMode(null); setRegionDraft(null); dragStart.current = null;}}>取消框选</button></div>}
    {searchOpen && <div className="rpv-search-panel">
      <form onSubmit={event => {event.preventDefault(); submitSearch();}}>
        <Search size={15}/>
        <input ref={searchRef} aria-label="搜索论文关键词" placeholder="搜索论文中的英文关键词" value={queryInput} maxLength={150} onChange={event => setQueryInput(event.target.value)}/>
        <button type="submit" disabled={indexProgress < pageCount || !queryInput.trim()}>查找</button>
        <button type="button" className="rpv-search-close" aria-label="关闭论文搜索" onClick={() => {setSearchOpen(false); setQuery(''); setQueryInput('');}}><X size={15}/></button>
      </form>
      <p className="rpv-search-coverage">搜索原生文字与已识别的 OCR 内容；未识别的扫描页尚未加入搜索。</p>
      {query && <div className="rpv-search-summary" role="status">
        <span>{matches.length ? `${matches.length} 页包含“${query}” · 共 ${matches.reduce((sum, match) => sum + match.count, 0)} 处` : `未找到“${query}”`}</span>
        {matches.length > 0 && <div><button type="button" aria-label="上一个搜索结果页" onClick={() => stepMatch(-1)}><ArrowLeft size={14}/></button><button type="button" aria-label="下一个搜索结果页" onClick={() => stepMatch(1)}><ArrowRight size={14}/></button></div>}
      </div>}
      {!!matches.length && <div className="rpv-search-results">{matches.map(match => <button key={match.page} type="button" className={page === match.page ? 'rpv-search-result-active' : ''} onClick={() => {modeCallback.current?.('original');goToPage(match.page);}}><strong>第 {match.page} 页</strong><span>{match.excerpt}</span></button>)}</div>}
    </div>}
    <div ref={viewportRef} className="rpv-viewport" tabIndex={0} aria-label="论文页面，可滚动和拖选文字" onScroll={()=>{if(rendering||restoringDisplayScroll.current||!pageRef.current||!viewportRef.current)return;relativeTop.current=Math.max(0,Math.min(1,viewportRef.current.scrollTop/Math.max(1,pageRef.current.offsetHeight)));clearTimeout(viewTimer.current);viewTimer.current=setTimeout(()=>{if(!restoringDisplayScroll.current)viewCallback.current?.({zoom,relativeTop:relativeTop.current});},450);}}>
      {!loaded && !error && <div className="rpv-placeholder" role="status"><FileSearch size={32}/><strong>正在打开 PDF 原页</strong><p>保留双栏、图表与公式的原始位置</p></div>}
      {error && <div className="rpv-placeholder rpv-error" role="alert"><FileSearch size={32}/><strong>暂时无法打开文献</strong><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>重新加载</button></div>}
      <div className="rpv-paper-wrap" style={{display: loaded ? undefined : 'none'}}> 
        <div ref={pageRef} className="rpv-page" aria-busy={rendering} style={{filter:pageBrightness===1?undefined:`brightness(${pageBrightness})`}}/>
        {loaded&&!rendering&&translationMode!=='original'&&<ResearchPageTranslationOverlay key={page+':'+translationMode} blocks={translationBlocks} busy={translationBusy} onRetranslate={onRetranslatePassage} geometry={pageTranslationGeometry} page={page} pageSize={pageSize} scale={actualScale} brightness={pageBrightness} mode={translationMode} onOriginal={()=>modeCallback.current?.('original')} onLocate={block=>{setLocatedTranslationBlock(block.id);if(block.page!==page)goToPage(block.page);modeCallback.current?.('original');}}/>}
        {!rendering && <div className="rpv-saved-highlights" aria-hidden="true">{savedMarkers.map(marker => <i key={marker.key} data-highlight-id={marker.id} data-color={marker.color}
          style={{left: `${marker.x * 100}%`, top: `${marker.y * 100}%`, width: `${marker.width * 100}%`, height: `${marker.height * 100}%`}}/>)}</div>}
        {sourceRegion?.page === page && !rendering && <div className="rpv-source-region" aria-label="已收藏图片的原文位置" style={{left: `${sourceRegion.region.x * 100}%`, top: `${sourceRegion.region.y * 100}%`, width: `${sourceRegion.region.width * 100}%`, height: `${sourceRegion.region.height * 100}%`}}/>}
        {regionMode && !rendering && <div className="rpv-region-surface" role="group" aria-label={regionMode === 'ocr' ? '框选图片文字区域' : '框选图表区域'}
          onPointerDown={event => {if (event.button !== 0) return; event.preventDefault(); window.getSelection()?.removeAllRanges(); dragStart.current = regionPoint(event); event.currentTarget.setPointerCapture(event.pointerId); setRegionDraft(null);}}
          onPointerMove={event => {updateRegion(event);}} onPointerUp={finishRegion} onPointerCancel={() => {dragStart.current = null; setRegionDraft(null);}}>
          {regionDraft && <i style={{left: `${regionDraft.x * 100}%`, top: `${regionDraft.y * 100}%`, width: `${regionDraft.width * 100}%`, height: `${regionDraft.height * 100}%`}}/>}
        </div>}
        <div className="rpv-translation-markers" aria-label="译文对应的原文段落">{translationMarkers.map((marker,index)=><i key={index} style={marker}/>)}</div>
        <div className="rpv-search-markers" aria-hidden="true">{markers.map((marker, index) => <i key={index} style={marker}/>)}</div>
        {rendering && <div className="rpv-rendering" role="status">正在渲染第 {page} 页…</div>}
      </div>
      {pageError && <div className="rpv-page-error" role="alert">{pageError}<button type="button" onClick={() => setRetry(value => value + 1)}>重新加载</button></div>}
    </div>
    <div className="rpv-footer">
      <span>{loaded ? `${translationMode==='original'?'PDF 原版':translationMode==='bilingual'?'双语对照':'中文译文'} · 第 ${page} / ${pageCount} 页` : 'PDF 原版阅读'}</span>
      <span role="status">{loaded && indexProgress < pageCount ? `正在准备全文搜索 ${indexProgress}/${pageCount}` : !currentHasText && loaded && !rendering && !ocrResults.some(result => result.page === page) ? '此页无文字层 · 点击“识别本页文字”后可拖选' : translationMode!=='original'?'译文显示在原页 · 点击译段查看完整对照':'拖选文字，在右侧翻译或解读'}</span>
    </div>
    {ocrNotice && <div className="rpv-ocr-notice" role="status"><span>{ocrNotice}</span><button type="button" aria-label="关闭识别提示" onClick={() => setOcrNotice('')}><X size={14}/></button></div>}
    {textWarning && <div className="rpv-text-warning" role="status"><span>{textWarning}</span><button type="button" aria-label="关闭文字提取提示" onClick={() => setTextWarning('')}><X size={14}/></button></div>}
  </section>;
}

