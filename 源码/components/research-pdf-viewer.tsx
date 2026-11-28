"use client";

import {createPortal} from 'react-dom';
import {measureResearchRenderSpans} from './research-render-stage';
import {useContinuousResearchPdf, type ContinuousPdfPage} from './use-continuous-research-pdf';
import {DirectoryButton, ReaderDirectory, type DirectoryTab} from './reader-directory';
import {MobileReadingMenu, type MobileReadingAction} from './mobile-book-toolbar';
import ResearchReadingToolbar, {ResearchDisplayModes} from './research-reading-toolbar';
import ResearchReflow, {type ResearchReflowAnchor,type ResearchReflowFocusRequest} from './research-reflow';
import {useResearchReadingPreferences} from './use-research-reading-preferences';
import {buildResearchReflow,enclosingRegion,resolveResearchReflowTranslation,researchReflowContainsBlock,type ResearchReflowBlock} from '@/lib/research-reflow';
import {extractResearchPageFigures,type ResearchFigure} from '@/lib/research-figures';
import {readResearchComparisonLayout} from '@/lib/research-focus-layout';
import {researchSentenceLinks} from '@/lib/research-sentence-links';
import {researchReflowLocation} from '@/lib/research-reflow-location';
import {readPdfTextContent} from '@/lib/pdf-text-content';
import {useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref} from 'react';
import {ArrowLeftRight,ArrowUpDown,Rows2,Columns2,FileSearch, Search, X} from 'lucide-react';
import {researchSourceTap, useResearchTouchReading} from './use-research-touch-reading';
import {readResearchPhoneState, saveResearchPhoneState} from './research-phone-state';
import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {cleanResearchText, researchPageText, researchSelectionContext, searchResearchPages,
  type ResearchPdfInfo, type ResearchPdfPage, type ResearchPdfSelection} from '@/lib/research-pdf';
import {mergeResearchOcrText, normalizedResearchRegion, type ResearchImageRegion, type ResearchOcrResult} from '@/lib/research-ocr';
import {retainResearchTextDocument,queueResearchTextRecognition,prioritizeResearchTextPage} from '@/lib/research-import-recognition';
import {clearPaperSelection} from '@/lib/paged-reader';
import {captureResearchSelectionRects} from '@/lib/research-highlight-geometry';
import {placeSelectionToolbar,selectionToolbarFrame} from '@/lib/reader-selection-position';
import type {ResearchHighlight} from '@/lib/research-highlight-types';
import type {ResearchTranslationBlockState,ResearchTranslationPage} from '@/lib/research-translation-types';
import {mapResearchTranslationRegions,type TranslationTextSpan} from '@/lib/research-translation-geometry';
import {researchTranslationPageText,mergeResearchTranslationPage,researchTranslationOcrWords,researchTranslationOcrWordKey} from '@/lib/research-translation-layout';
import type {ResearchTranslationPreparationActions} from '@/lib/research-translation-workflow';
import type {ResearchTranslationDisplayMode} from './research-translation-panel';
import {ResearchPageTranslationOverlay} from './research-page-translations';
import {ResearchMobileZoomMenu,ResearchPaneZoomControls,ResearchPaneDivider,type ResearchPdfHandle,type TranslatedPanePosition} from './research-document-pane';
import {useReaderHorizontalPosition} from './use-reader-horizontal-position';
import './paged-reader.css';
import 'pdfjs-dist/web/pdf_viewer.css';
import './research-pdf-viewer.css';

type PdfModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type PdfDisplayMode = 'original'|'translation';
export type ResearchReadingPosition = {
  page: number;
  zoom: number | 'fit' | 'page';
  relativeTop: number;
  relativeLeft: number;
  translation?: TranslatedPanePosition;
  reflow?: ResearchReflowAnchor;
  mode?: ResearchTranslationDisplayMode;
  sourcePage?: number;
};
export type ResearchPositionControls = {
  capture: () => ResearchReadingPosition | null;
  goToSource: (page: number, region?: ResearchImageRegion, top?: number) => void;
  clearLocationHint: () => void;
  restore: (position: ResearchReadingPosition) => void;
};
type Props = {
  positionControls?: Ref<ResearchPositionControls>;
  file: Blob;
  initialPage?: number;
  onPageChange?: (page: number, resetPosition?: boolean) => void;
  onReady?: (info: ResearchPdfInfo) => void;
  onSelection?: (selection: ResearchPdfSelection | null) => void;
  onDismissSelectionTools?: () => void;
  requestedPage?: {page: number; nonce: number; region?: ResearchImageRegion; relativeTop?: number};
  ownerId?: string;
  paperId?: string;
  highlights?: ResearchHighlight[];
  onSelectHighlight?: (id:string) => void;
  documentTitle?: string;
  mobileActions?: MobileReadingAction[];
  sidePanelOpen?: boolean;
  onShowDirectory?: () => void;
  onBeforeSearchJump?: () => boolean;
  navigationTools?: ReactNode;
  jumpActions?: ReactNode;
  assistantTools?: ReactNode;
  settingsTool?: ReactNode;
  documentActions?: ReactNode;
  onOpenTranslation?: () => void;
  translationOpen?: boolean;
  translationControls?: ReactNode;
  selectionTools?: ReactNode;
  mobile?: boolean;
  persistViewState?: boolean;
  selectionAnchor?: Pick<ResearchPdfSelection,'page'|'rects'> & {keepToolsVisible?:boolean};
  comparisonMode?: boolean;
  onPaneFocus?: (translated:boolean)=>void;
  comparisonCollapsed?: boolean;
  onComparisonCollapsedChange?: (collapsed:boolean)=>void;
  onComparisonPageChange?: (page:number)=>void;
  translationBlocks?: ResearchTranslationBlockState[];
  indexedFigures?: ReadonlyArray<{page:number;region:ResearchImageRegion}>;
  translationBusy?: boolean;
  onRetranslatePassage?: (id:string)=>void;
  onTranslationPreparationReady?: (actions:ResearchTranslationPreparationActions|null)=>void;
  translationMode?: PdfDisplayMode;
  onTranslationModeChange?: (mode:PdfDisplayMode)=>void;
  readingMode?:ResearchTranslationDisplayMode;
  onReadingModeChange?:(mode:ResearchTranslationDisplayMode)=>void;
  requestedText?: {page:number;text:string;nonce:number};
  defaultFit?: 'width'|'page';
  pageBrightness?: number;
  initialZoom?: number|'fit'|'page';
  initialRelativeTop?: number;
  onViewChange?: (view:{zoom:number|'fit'|'page';relativeTop:number})=>void;
};
type LoadedPdf = {pdf: PDFDocumentProxy; module: PdfModule; textDocument: ReturnType<typeof retainResearchTextDocument>['doc']};
const noOcr:ResearchOcrResult[]=[];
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
export default function ResearchPdfViewer({file, positionControls, initialPage: storedPage = 1, onPageChange, onReady, onSelection, onDismissSelectionTools, requestedPage, ownerId, paperId, highlights = [], onSelectHighlight, documentTitle='',mobileActions=[],sidePanelOpen=false,onShowDirectory,onBeforeSearchJump,navigationTools,jumpActions,assistantTools,settingsTool,documentActions,onOpenTranslation,translationOpen=false,translationControls,selectionTools,mobile=false,persistViewState=true,selectionAnchor,comparisonMode=false,onPaneFocus,comparisonCollapsed=false,onComparisonCollapsedChange,onComparisonPageChange,translationBlocks=[],indexedFigures,translationBusy=false,onRetranslatePassage,onTranslationPreparationReady,translationMode='original',onTranslationModeChange,readingMode,onReadingModeChange,requestedText,defaultFit:legacyDefaultFit='width',pageBrightness:legacyBrightness=1,initialZoom: storedZoom,initialRelativeTop: storedTop=0,onViewChange}: Props) {
  const {preferences:researchPreferences,ready:researchPreferencesReady}=useResearchReadingPreferences(ownerId,paperId);
  const defaultFit=researchPreferencesReady?researchPreferences.defaultFit:legacyDefaultFit,pageBrightness=researchPreferencesReady?researchPreferences.pageBrightness:legacyBrightness;
  const displayMode=readingMode??(comparisonMode?'comparison':translationMode),textOnly=displayMode==='reflow'||displayMode==='translation';
  const [phoneView] = useState(() => {
    if (!mobile || !persistViewState || !ownerId || !paperId) return;
    const view = readResearchPhoneState(ownerId, paperId, 'viewport');
    if (view) return {...view, page: storedPage, top: storedTop, left: view.page === storedPage ? view.left : 0};
    // Version 2.1 saved a separate position when reading the translated document.
    const layout = readResearchPhoneState(ownerId, paperId, 'layout');
    if (layout?.open && layout.mode === 'translation' && !layout.legacyInline) {
      return readResearchPhoneState(ownerId, paperId, 'translation');
    }
  });
  const initialPage = phoneView?.page ?? storedPage;
  const initialZoom = phoneView?.zoom ?? storedZoom;
  const initialRelativeTop = phoneView?.top ?? storedTop;
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null);
  const [page, setPage] = useState(initialPage), [pageInput, setPageInput] = useState(String(initialPage));
  const [pages, setPages] = useState<ResearchPdfPage[]>([]), [indexProgress, setIndexProgress] = useState(0);
  const [error, setError] = useState(''), [pageError, setPageError] = useState(''), [textWarning, setTextWarning] = useState('');
  const [paintedPage,setPaintedPage]=useState(0);
  const [rendering, setRendering] = useState(false), [renderVersion, setRenderVersion] = useState(0);
  const [retry, setRetry] = useState(0), [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState<number | 'fit'|'page'>(initialZoom??(defaultFit==='page'?'page':'fit')), [actualScale, setActualScale] = useState(1);
  const [outline,setOutline]=useState<Array<{title:string;page:number}>>([]),[directoryOpen,setDirectoryOpen]=useState(false),[directoryTab,setDirectoryTab]=useState<DirectoryTab>('chapters');
  const relativeTop=useRef(initialRelativeTop),viewTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),fitRef=useRef(defaultFit);
  const viewCallback=useRef(onViewChange);useEffect(()=>{viewCallback.current=onViewChange;},[onViewChange]);
  useEffect(()=>{if(fitRef.current!==defaultFit){fitRef.current=defaultFit;setZoom(defaultFit==='page'?'page':'fit');}},[defaultFit]);
  const [query, setQuery] = useState('');
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [translationMarkers,setTranslationMarkers]=useState<Marker[]>([]);
  const [translationSpans,setTranslationSpans]=useState<TranslationTextSpan[]>([]),[pageSize,setPageSize]=useState({width:0,height:0});
  const [locatedTranslationBlock,setLocatedTranslationBlock]=useState<string|null>(null);
  const [reflowBlocks,setReflowBlocks]=useState<ResearchReflowBlock[]>([]),[hoveredSentence,setHoveredSentence]=useState<string>();
  const reflowBlocksRef=useRef(reflowBlocks);reflowBlocksRef.current=reflowBlocks;
  const [focusedBlock,setFocusedBlock]=useState<string>();
  const [focusRequest,setFocusRequest]=useState<ResearchReflowFocusRequest>();
  const focusRequestToken=useRef(0);
  const [focusTarget,setFocusTarget]=useState<{id:string;page:number;region:ResearchImageRegion;image:boolean}>();
  const focusGeometry=useRef('');
  const cancelSourceFocus=useRef<()=>void>(()=>{});
  const focusFigureCache=useRef(new Map<number,ResearchFigure[]>());
  const focusReturn=useRef<(ResearchReadingPosition&{offset:number})|null>(null);
  const originalZoom=useRef<number|'fit'|'page'>(initialZoom??(defaultFit==='page'?'page':'fit')),translatedZoom=useRef<number|'fit'|'page'>('fit'),previousMode=useRef<ResearchTranslationDisplayMode>('original');
  const modeCallback=useRef(onTranslationModeChange),restoringDisplayScroll=useRef(false);
  useLayoutEffect(()=>{modeCallback.current=mode=>{if(comparisonMode&&mode==='original')return;onTranslationModeChange?.(mode);};},[onTranslationModeChange,comparisonMode]);
  const horizontalPosition=useReaderHorizontalPosition({mode:'research',owner:ownerId,viewportWidth:width,contentWidth:pageSize.width+2,persist:persistViewState});
  const horizontalPositionRef=useRef(horizontalPosition);horizontalPositionRef.current=horizontalPosition;
  const currentTranslationBlocks=useMemo(()=>translationBlocks.filter(block=>block.page===page),[translationBlocks,page]);
  const pageTranslationGeometry=useMemo(()=>mapResearchTranslationRegions(translationSpans,currentTranslationBlocks),[translationSpans,currentTranslationBlocks]);
  const inlineTranslation=!readingMode&&translationMode!=='original';
  // The phone keeps a single PDF transform; only the translated text overlay changes.
  const desktopInlineTranslation = !mobile && inlineTranslation;
  useEffect(()=>{
    const previous=previousMode.current;
    previousMode.current=translationMode;
    if (mobile) return;
    if(previous==='original'&&translationMode!=='original'){originalZoom.current=zoom;setZoom(translatedZoom.current);}
    else if(previous!=='original'&&translationMode==='original'){translatedZoom.current=zoom;setZoom(originalZoom.current);}
  },[mobile,translationMode,zoom]);

  const [ocrByPage,setOcrByPage]=useState(new Map<number,ResearchOcrResult[]>());
  const currentOcr=ocrByPage.get(page)??noOcr;
  const allOcr=useMemo(()=>[...ocrByPage.values()].flat(),[ocrByPage]);
  useEffect(()=>{focusFigureCache.current.clear();setFocusTarget(undefined);setFocusRequest(undefined);setFocusedBlock(undefined);focusReturn.current=null;focusGeometry.current='';},[loaded]);
  useEffect(()=>{let live=true;const abort=new AbortController();setHoveredSentence(undefined);setReflowBlocks([]);if(loaded){void buildResearchReflow(loaded.pdf,page,[],currentOcr).then(value=>{if(live)setReflowBlocks(value);}).catch(()=>{});if(researchPreferences.paragraphFocus&&!focusFigureCache.current.has(page))void extractResearchPageFigures(loaded.pdf,page,abort.signal).then(value=>{if(!live)return;focusFigureCache.current.set(page,value);while(focusFigureCache.current.size>10)focusFigureCache.current.delete(focusFigureCache.current.keys().next().value!);}).catch(()=>{});}return()=>{live=false;abort.abort();};},[loaded,page,currentOcr,researchPreferences.paragraphFocus]);
  const sourceSentences=useMemo(()=>{const translated=new Map(currentTranslationBlocks.map(block=>[block.id,block]));return reflowBlocks.flatMap(block=>researchSentenceLinks(resolveResearchReflowTranslation(block,translated)).map(link=>({id:link.id,page:block.page,index:link.index,text:link.source}))).map((sentence,index)=>({...sentence,index}));},[reflowBlocks,currentTranslationBlocks]);
  const sentenceGeometry=useMemo(()=>mapResearchTranslationRegions(translationSpans,sourceSentences),[translationSpans,sourceSentences]);
  const hoveredRects=useMemo(()=>researchPreferences.sentenceHover?sentenceGeometry.regions.filter(region=>region.blockId===hoveredSentence).flatMap(region=>region.rects):[],[sentenceGeometry,hoveredSentence,researchPreferences.sentenceHover]);
  const ocrByPageRef=useRef(ocrByPage);
  const indexedPages=useRef(new Map<number,{ocr:ResearchOcrResult[];search:ResearchPdfPage;translation:ResearchTranslationPage}>());
  const translationIndex=useRef<ResearchTranslationPage[]>([]);
  const [sourceRegion, setSourceRegion] = useState<{page: number; region: ResearchImageRegion} | null>(null);
  const [locationHint,setLocationHint]=useState<{page:number;blockId?:string;region:ResearchImageRegion}>();
  const locationHintOperation=useRef(0);
  const clearLocationHint=useCallback(()=>{++locationHintOperation.current;setLocationHint(undefined);setSourceRegion(null);},[]);
  useEffect(()=>{clearLocationHint();},[loaded,clearLocationHint]);
  const ocrResultsRef=useRef<ResearchOcrResult[]>([]);
  const nativeInfoRef=useRef<ResearchPdfInfo|null>(null), fileGeneration=useRef(0);
  const figureIndexRef=useRef(indexedFigures);
  useLayoutEffect(()=>{figureIndexRef.current=indexedFigures;},[indexedFigures]);
  const nativeTranslationRef=useRef(new Map<number,string>());
  const translatedPaneRef=useRef<ResearchPdfHandle>(null),spreadRef=useRef<HTMLDivElement>(null);
  const comparisonKey='research-comparison-layout:'+ownerId+':'+paperId;
  const [comparisonLayout,setComparisonLayout]=useState(()=>{let value=null;try{value=localStorage.getItem(comparisonKey);}catch{}return {...readResearchComparisonLayout(value),...(!value&&mobile?{stacked:true}:{}),key:comparisonKey};});
  useEffect(()=>{let value=null;try{value=localStorage.getItem(comparisonKey);}catch{}setComparisonLayout({...readResearchComparisonLayout(value),...(!value&&mobile?{stacked:true}:{}),key:comparisonKey});},[comparisonKey]);
  useEffect(()=>{if(persistViewState&&ownerId&&paperId&&comparisonLayout.key===comparisonKey)try{localStorage.setItem(comparisonKey,JSON.stringify(comparisonLayout));}catch{}},[comparisonKey,comparisonLayout,persistViewState,ownerId,paperId]);
  const comparisonRatio=comparisonLayout.ratio;
  const changeRatio=useCallback((ratio:number)=>setComparisonLayout(value=>({...value,ratio})),[]);
  const comparisonStacked=comparisonLayout.stacked,comparisonSwapped=comparisonLayout.swapped;
  const viewportRef = useRef<HTMLDivElement>(null), pageRef = useRef<HTMLDivElement>(null);
  const continuousPagesRef=useRef<HTMLDivElement>(null);
  const layerRef = useRef<{textDivs:HTMLElement[]} | null>(null), pageTextRef = useRef(new Map<number, string>());
  const callbacks = useRef({onPageChange, onReady, onSelection, onDismissSelectionTools});
  useEffect(() => {callbacks.current = {onPageChange, onReady, onSelection, onDismissSelectionTools};}, [onPageChange, onReady, onSelection, onDismissSelectionTools]);
  const matches = useMemo(() => searchResearchPages(pages, query), [pages, query]);
  const pageCount = loaded?.pdf.numPages || 0;
  const horizontalScroll=useRef(phoneView?.left ?? 0);
  const scrollPaper=mobile||comparisonMode;
  const touchReading=mobile&&!!loaded;
  useResearchTouchReading(viewportRef,touchReading);
  const originalPage=useRef(initialPage), sourceSyncUntil=useRef(0);
  const sourceUserScroll=useRef(false);
  const [reflowNavigation,setReflowNavigation]=useState<{page:number;blockId?:string;fraction?:number;token:number}>();
  const reflowScrolled=useRef(false);
  const reflowNavigationToken=useRef(0),sourceIdle=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const continuous=useContinuousResearchPdf({pdf:loaded?.pdf,module:loaded?.module,viewportRef,pagesRef:continuousPagesRef,initialPage,initialTop:initialRelativeTop,zoom,onZoom:setZoom,
    focus:focusTarget?{...focusTarget,comparison:comparisonMode}:undefined,fitOnResize:comparisonMode,active:!textOnly,
    onProgrammaticScroll:()=>{sourceUserScroll.current=false;clearTimeout(sourceIdle.current);},
    onActive:(active:ContinuousPdfPage)=>{
      const changed=originalPage.current!==active.page;
      originalPage.current=active.page;pageRef.current=active.host;
      layerRef.current={textDivs:active.textDivs};
      setPage(active.page);setPageInput(String(active.page));setPaintedPage(active.rendered?active.page:0);
      setActualScale(active.scale);setPageSize({width:active.host.clientWidth,height:active.host.clientHeight});
      setRendering(!active.rendered);
      setTranslationSpans(measureResearchRenderSpans(active.host,active.textDivs));
      setRenderVersion(value=>value+1);
      if(changed){
        setMarkers([]);setTranslationMarkers([]);
        const viewport=viewportRef.current;
        if(viewport)relativeTop.current=Math.max(0,(viewport.getBoundingClientRect().top-active.host.getBoundingClientRect().top)/Math.max(1,active.host.clientHeight));
        if(!textOnly)callbacks.current.onPageChange?.(active.page,false);
      }
    },onError:error=>{setPageError(message(error));setRendering(false);}});

  const savePhoneViewport = useCallback(() => {
    if (mobile && persistViewState && ownerId && paperId && loaded) {
      saveResearchPhoneState(ownerId, paperId, 'viewport', {
        page, zoom, top: relativeTop.current, left: horizontalScroll.current,
      });
    }
  }, [mobile, persistViewState, ownerId, paperId, loaded, page, zoom]);
  const saveOriginalScroll = useCallback((source: HTMLDivElement) => {
    if (rendering || restoringDisplayScroll.current || source.hasAttribute('data-pinch-zoom') || !pageRef.current) return;
    if (mobile) {
      const range = source.scrollWidth - source.clientWidth;
      horizontalScroll.current = range > 0 ? source.scrollLeft / range : 0;
    }
    relativeTop.current = Math.max(0, Math.min(1, (source.scrollTop-continuous.offsetOf(pageRef.current)) / Math.max(1, pageRef.current.offsetHeight)));
    clearTimeout(viewTimer.current);
    viewTimer.current = setTimeout(() => {
      if (restoringDisplayScroll.current) return;
      viewCallback.current?.({zoom, relativeTop: relativeTop.current});
      savePhoneViewport();
    }, 450);
    clearTimeout(sourceIdle.current);
    if(comparisonMode&&sourceUserScroll.current&&Date.now()>sourceSyncUntil.current)sourceIdle.current=setTimeout(()=>{
      const viewport=viewportRef.current,host=pageRef.current;if(!viewport||!host||!sourceUserScroll.current||Date.now()<sourceSyncUntil.current)return;
      const mid=(viewport.getBoundingClientRect().top+viewport.clientHeight*.5-host.getBoundingClientRect().top)/host.clientHeight;
      const blocks=reflowBlocksRef.current;
      const block=blocks.find(block=>{const region=enclosingRegion(block.rects);return region&&mid>=region.y&&mid<=region.y+region.height;})??blocks.reduce<ResearchReflowBlock|undefined>((nearest,block)=>{const region=enclosingRegion(block.rects),previous=nearest&&enclosingRegion(nearest.rects);return region&&(!previous||Math.abs(region.y-mid)<Math.abs(previous.y-mid))?block:nearest;},undefined);
      const region=block&&enclosingRegion(block.rects);
      setReflowNavigation({page:originalPage.current,blockId:block?.id,fraction:region?Math.max(0,Math.min(1,(mid-region.y)/region.height)):Math.max(0,Math.min(1,mid)),token:++reflowNavigationToken.current});
    },160);
  }, [rendering, zoom, mobile, savePhoneViewport,continuous.offsetOf,comparisonMode,reflowBlocks]);
  useEffect(()=>()=>clearTimeout(sourceIdle.current),[]);
  useEffect(savePhoneViewport, [savePhoneViewport]);
  const savedMarkers = useMemo(() => highlights.flatMap(highlight => highlight.segments.flatMap((segment, segmentIndex) => segment.page === page
    ? segment.rects.map((rect, index) => ({...rect, color: highlight.color, id: highlight.id, key: `${highlight.id}:${segmentIndex}:${index}`})) : [])), [highlights, page]);

  useEffect(()=>{
    const viewport=viewportRef.current;
    if(!viewport || !highlights.length || !onSelectHighlight)return;
    const activate=(event:Event)=>{
      const target=event.target instanceof Element?event.target:event.target instanceof Node?event.target.parentElement:null;
      const host=target?.closest<HTMLElement>('.rpv-continuous-pages .page');
      if(!host || window.getSelection()?.isCollapsed===false)return;
      if(event instanceof MouseEvent && (event.button!==0 || !event.detail))return;
      const point=event instanceof MouseEvent ? {x:event.clientX,y:event.clientY} : (event as CustomEvent<{x:number;y:number}>).detail;
      const bounds=host.getBoundingClientRect();
      const x=(point.x-bounds.left)/bounds.width, y=(point.y-bounds.top)/bounds.height;
      const marker=highlights.find(highlight=>highlight.segments.some(segment=>segment.page===Number(host.dataset.pageNumber)&&segment.rects.some(rect=>x>=rect.x&&x<=rect.x+rect.width&&y>=rect.y&&y<=rect.y+rect.height)));
      if(marker)onSelectHighlight(marker.id);
    };
    viewport.addEventListener('click',activate);
    viewport.addEventListener(researchSourceTap,activate);
    return ()=>{
      viewport.removeEventListener('click',activate);
      viewport.removeEventListener(researchSourceTap,activate);
    };
  },[highlights,onSelectHighlight]);

  useEffect(()=>{
    if (!locatedTranslationBlock) return;
    if (mobile && inlineTranslation) {
      setLocatedTranslationBlock(null);
      setTranslationMarkers([]);
      return;
    }
    if(translationMode!=='original'||rendering||!pageRef.current||!viewportRef.current)return;
    const frame=requestAnimationFrame(()=>{const host=pageRef.current!,viewport=viewportRef.current!,regions=pageTranslationGeometry.regions.filter(region=>region.blockId===locatedTranslationBlock);let found=regions.flatMap(region=>region.rects.map(rect=>({left:rect.x*pageSize.width,top:rect.y*pageSize.height,width:rect.width*pageSize.width,height:rect.height*pageSize.height})));
      if(!found.length){const block=currentTranslationBlocks.find(block=>block.id===locatedTranslationBlock),spans=[...(layerRef.current?.textDivs||[]),...host.querySelectorAll<HTMLElement>('.rpv-ocr-text-layer span')];if(block)found=searchMarkers({textDivs:spans},host,block.text.trim().replace(/\s+/g,' ').slice(0,80));}
      setTranslationMarkers(found);if(found[0])viewport.scrollTo({top:Math.max(0,continuous.offsetOf(host)+found[0].top-viewport.clientHeight*.2),behavior:'instant'});
    });const hide=setTimeout(()=>{setLocatedTranslationBlock(null);setTranslationMarkers([]);},6500);return()=>{cancelAnimationFrame(frame);clearTimeout(hide);};
  },[locatedTranslationBlock,translationMode,rendering,pageTranslationGeometry,pageSize,currentTranslationBlocks,mobile,inlineTranslation]);

  const publishOcrIndex = useCallback((results: ResearchOcrResult[]) => {
    const groups=new Map<number,ResearchOcrResult[]>();
    for(const result of results){
      const items=groups.get(result.page);
      if(items)items.push(result);else groups.set(result.page,[result]);
    }
    // Keep the visible selection layer intact when recognition finishes elsewhere.
    for(const [page,items] of groups){
      const previous=ocrByPageRef.current.get(page);
      if(previous?.length===items.length && items.every((item,i)=>item===previous[i]))groups.set(page,previous);
    }
    ocrByPageRef.current=groups;
    setOcrByPage(groups);
    const info=nativeInfoRef.current;
    if(!info)return;
    const merged:ResearchPdfPage[]=[],translationPages:ResearchTranslationPage[]=[];
    for(const sheet of info.pages){
      const ocr=groups.get(sheet.page)??noOcr;
      let row=indexedPages.current.get(sheet.page);
      if(!row || row.ocr!==ocr){
        row={ocr,search:ocr.length?{page:sheet.page,text:mergeResearchOcrText(sheet.text,ocr)}:sheet,
          translation:mergeResearchTranslationPage(sheet.page,nativeTranslationRef.current.get(sheet.page)??sheet.text,ocr)};
        indexedPages.current.set(sheet.page,row);
        pageTextRef.current.set(sheet.page,row.search.text);
      }
      merged.push(row.search);translationPages.push(row.translation);
    }
    translationIndex.current=translationPages;
    setPages(merged);
    callbacks.current.onReady?.({...info, pages: merged,translationPages});
  }, []);

  useEffect(()=>{
    if(!loaded){onTranslationPreparationReady?.(null);return;}
    const generation=fileGeneration.current;
    let alive=true;
    onTranslationPreparationReady?.({preparePage:async(number,signal,onProgress,recheck)=>{
      const valid=()=>alive&&generation===fileGeneration.current&&!signal.aborted;
      const prepared=await loaded.textDocument.preparePage(number,signal,onProgress,recheck);
      if(!valid())throw new DOMException('翻译准备已取消','AbortError');
      const pages=translationIndex.current;
      const figureTexts=recheck?await (await import('@/lib/research-figures')).readResearchChartLabels(
        await loaded.pdf.getPage(number),ocrResultsRef.current.filter(result=>result.page===number),signal,
        figureIndexRef.current?.filter(figure=>figure.page===number).map(figure=>figure.region)
      ):undefined;
      return {pages,status:prepared.status,figureTexts,...(!pages.find(sheet=>sheet.page===number)?.text.trim()?{warning:'此页没有识别到可译文字，请核对原页。'}:{})};
    }});
    return()=>{alive=false;onTranslationPreparationReady?.(null);};
  },[loaded,ownerId,paperId,onTranslationPreparationReady,publishOcrIndex]);

  useEffect(()=>{
    if(ownerId && paperId) return prioritizeResearchTextPage(ownerId,paperId,page);
  },[ownerId,paperId,page]);

  useEffect(() => {
    const target = viewportRef.current;
    if (!target) return;
    const observer = new ResizeObserver(entries => {const rect=entries[0]?.contentRect;if(rect&&rect.width>0){setWidth(rect.width);}});
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let disposed = false;
    ++fileGeneration.current;
    const lease = retainResearchTextDocument(file,ownerId,paperId);
    // A newly supplied external file invalidates the previous PDF.js document.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(null); setPages([]); setIndexProgress(0); setError(''); setPageError(''); setTextWarning('');
    const openingZoom = initialZoom ?? (defaultFit === 'page' ? 'page' : 'fit');
    setQuery(''); setDirectoryOpen(false); setMarkers([]);setTranslationMarkers([]);setZoom(openingZoom);relativeTop.current=initialRelativeTop;setOutline([]);setPage(initialPage); setPageInput(String(initialPage));
    horizontalScroll.current = phoneView?.left ?? 0;
    returningPosition.current = {page: initialPage, zoom: openingZoom, relativeTop: initialRelativeTop, relativeLeft: horizontalScroll.current};
    pageTextRef.current = new Map();
    nativeTranslationRef.current=new Map(); nativeInfoRef.current = null; ocrResultsRef.current = [];
    indexedPages.current.clear();translationIndex.current=[];setSourceRegion(null);
    callbacks.current.onSelection?.(null);
    let displayedWarning='';
    const unsubscribe = lease.doc.subscribe((results,warning)=>{
      if(disposed) return;
      if(warning && warning!==displayedWarning){displayedWarning=warning;setTextWarning(warning);}
      ocrResultsRef.current=results;
      publishOcrIndex(results);
    });
    async function load() {
      try {
        const {pdf,module} = await lease.doc.ready;
        if (disposed) return;
        setLoaded({pdf,module,textDocument:lease.doc});
        if(ownerId && paperId) queueResearchTextRecognition(file,ownerId,paperId);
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
            const content = await readPdfTextContent(sheet);
            if (disposed) return;
            const items = content.items.filter(item => 'str' in item);
            const text = researchPageText(items, sheet.getViewport({scale: 1, rotation: 0}).width);
            extracted.push({page: number, text});
            pageTextRef.current.set(number, text);
            nativeTranslationRef.current.set(number,researchTranslationPageText(items,sheet.getViewport({scale:1,rotation:0}).width));
            // Page proxies stay alive until the document closes, so a visible
            // page is never cleaned up while its canvas is rendering.
          } catch {
            if (disposed) return;
            failedPages++;
            extracted.push({page: number, text: ''});
          }
          if (number === pdf.numPages || number % 8 === 0) {
            setIndexProgress(number);
            await new Promise(resolve=>setTimeout(resolve,0));
          }
        }
        if (disposed) return;
        nativeInfoRef.current = {title, pageCount: pdf.numPages, pages: extracted};
        publishOcrIndex(ocrResultsRef.current);
        if (failedPages) setTextWarning(`${failedPages} 页文字暂时无法提取，可查看原页；AI 仅使用已提取的内容。`);
      } catch (failure) {
        if (disposed) return;
        setError(message(failure));
        setLoaded(null);
        lease.release();
      }
    }
    void load();
    return () => {disposed=true;unsubscribe();lease.release();};
    // The file owns document lifecycle; callbacks and initial reading position
    // must not reopen a PDF on every parent state update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, retry, ownerId, paperId, publishOcrIndex]);

  // Preserve a returned page's fractional scroll through asynchronous PDF rendering.
  const currentView = useRef({page,zoom,rendering,hasReadingMode:!!readingMode});
  currentView.current = {page,zoom,rendering,hasReadingMode:!!readingMode};
  const returningPosition = useRef<ResearchReadingPosition | null>(null);
  const goToPage = useCallback((next: number, atEnd = false, synchronizeTranslation = true) => {
    if (!pageCount || !Number.isFinite(next)) return;
    const clamped = Math.max(1, Math.min(pageCount, Math.round(next)));
    returningPosition.current = atEnd ? {page: clamped, zoom: currentView.current.zoom, relativeTop: 1, relativeLeft: 0} : null;
    clearTimeout(viewTimer.current);
    clearLocationHint();
    if(mobile)horizontalScroll.current=0;
    relativeTop.current=atEnd ? 1 : 0;
    setPage(clamped); setPageInput(String(clamped)); setPageError('');
    callbacks.current.onSelection?.(null);
    callbacks.current.onPageChange?.(clamped,true);
    sourceSyncUntil.current=Date.now()+500;
    continuous.jump(clamped,atEnd?1:0);
    const token=++reflowNavigationToken.current;
    if(synchronizeTranslation)setReflowNavigation({page:clamped,token});
  }, [pageCount,mobile,continuous.jump,clearLocationHint]);

  const goToSource = useCallback((target: number, region?: ResearchImageRegion, top?: number) => {
    // A note visit replaces any earlier focus/synchronization operation. Its
    // saved rectangle belongs to the PDF; the matching translation block must
    // be resolved separately rather than jumping both panes to the page top.
    cancelSourceFocus.current();
    sourceUserScroll.current=false;clearTimeout(sourceIdle.current);
    focusReturn.current=null;focusGeometry.current='';
    setFocusTarget(undefined);setFocusRequest(undefined);setFocusedBlock(undefined);setHoveredSentence(undefined);
    continuous.clearFocusInsets();
    if(!currentView.current.hasReadingMode)modeCallback.current?.('original');
    const resolveAnchor=!!loaded&&(!!region||top!==undefined);
    const initialTargetTop=top??(region?Math.max(0,region.y-.15):0);
    goToPage(target,false,!resolveAnchor);
    const operation=reflowNavigationToken.current,hintOperation=locationHintOperation.current,number=Math.max(1,Math.min(pageCount,Math.round(target)));
    if(region)setLocationHint({page:number,region:normalizedResearchRegion(region)});
    if(loaded&&resolveAnchor)void buildResearchReflow(loaded.pdf,number,[],ocrByPageRef.current.get(number)||noOcr).then(blocks=>{
      if(operation!==reflowNavigationToken.current)return;
      const anchor=researchReflowLocation(blocks,region,top);
      const matched=anchor&&blocks.find(block=>researchReflowContainsBlock(block,anchor.blockId)),bounds=matched&&enclosingRegion(matched.rects);
      if(anchor&&bounds&&hintOperation===locationHintOperation.current)setLocationHint({page:number,blockId:anchor.blockId,region:bounds});
      setReflowNavigation({page:number,...anchor,token:++reflowNavigationToken.current});
    }).catch(()=>{if(operation===reflowNavigationToken.current)setReflowNavigation({page:number,token:++reflowNavigationToken.current});});
    if (top !== undefined || region) {
      relativeTop.current = initialTargetTop;
      if(target!==currentView.current.page||currentView.current.rendering){
        returningPosition.current = {page: target, zoom: currentView.current.zoom, relativeTop: initialTargetTop, relativeLeft: 0};
      }
      const host = pageRef.current, viewport = viewportRef.current;
      if (host && viewport) continuous.jump(target,initialTargetTop);
    }
    setSourceRegion(region ? {page: target, region: normalizedResearchRegion(region)} : null);
  }, [goToPage,continuous.jump,continuous.clearFocusInsets,loaded,pageCount]);

  useImperativeHandle(positionControls, () => ({
    capture() {
      if (!pageCount) return null;
      const viewport = viewportRef.current;
      const range = viewport ? viewport.scrollWidth - viewport.clientWidth : 0;
      const stream=viewport?.closest('.rpv-viewer')?.querySelector<HTMLElement>('.research-reflow-scroll');
      const midpoint=stream?stream.getBoundingClientRect().top+stream.clientHeight*.5:0;
      const blocks=stream?[...stream.querySelectorAll<HTMLElement>('[data-block-id]')]:[];
      const block=blocks.find(node=>node.getBoundingClientRect().bottom>midpoint)??blocks.at(-1);
      const bounds=block?.getBoundingClientRect();
      const reflow=block&&bounds?{page:Number(block.dataset.blockPage),blockId:block.dataset.blockId,fraction:Math.max(0,Math.min(1,(midpoint-bounds.top)/Math.max(1,bounds.height)))}:undefined;
      return {page:textOnly&&reflow?reflow.page:page, sourcePage:page,zoom, relativeTop: relativeTop.current,mode:displayMode,reflow,
        relativeLeft: viewport && range > 0 ? viewport.scrollLeft / range : 0,
        translation: translatedPaneRef.current?.capturePosition()};
    },
    goToSource,
    clearLocationHint,
    restore(position) {
      if (position.translation) translatedPaneRef.current?.restorePosition(position.translation);
      goToPage(position.sourcePage??position.page);
      setZoom(position.zoom);
      relativeTop.current = position.relativeTop;
      horizontalScroll.current = position.relativeLeft;
      returningPosition.current = position;
      // Also cover a return to another location on the same already-painted page.
      const viewport = viewportRef.current, host = pageRef.current;
      if (viewport && host) viewport.scrollTo({top: continuous.offsetOf(host)+position.relativeTop * host.offsetHeight,
        left: position.relativeLeft * (viewport.scrollWidth - viewport.clientWidth), behavior: 'instant'});
      if (position.page === page && position.zoom === zoom && !rendering) returningPosition.current = null;
      if(position.mode&&position.mode!=='original')onReadingModeChange?.(position.mode);
      if(position.reflow)setReflowNavigation({...position.reflow,token:++reflowNavigationToken.current});
    },
  }), [pageCount, page, zoom, rendering, goToSource, goToPage,clearLocationHint,displayMode,textOnly,onReadingModeChange,continuous.offsetOf]);

  useEffect(() => {
    if (!requestedPage || !pageCount) return;
    const scheduled = setTimeout(() => {
      goToSource(requestedPage.page, requestedPage.region, requestedPage.relativeTop);
    }, 0);
    return () => clearTimeout(scheduled);
  }, [requestedPage?.nonce, requestedPage?.page, pageCount, goToSource]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sourceRegion) return;
    const hide = setTimeout(() => setSourceRegion(null), 6500);
    return () => clearTimeout(hide);
  }, [sourceRegion]);
  useEffect(() => {
    if (rendering || sourceRegion?.page !== page || !pageRef.current || !viewportRef.current) return;
    const viewport = viewportRef.current, host = pageRef.current;
    const top = host.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop + sourceRegion.region.y * host.offsetHeight;
    const left=mobile?host.offsetLeft+sourceRegion.region.x*host.offsetWidth-viewport.clientWidth*.25:undefined;
    viewport.scrollTo({top: Math.max(0, top - viewport.clientHeight * .3),left, behavior: 'instant'});
  }, [sourceRegion, page, rendering, renderVersion,mobile]);

  useEffect(()=>{if(loaded)viewCallback.current?.({zoom,relativeTop:relativeTop.current});},[loaded,zoom]);
  useEffect(()=>()=>{clearTimeout(viewTimer.current);},[]);
  useEffect(() => {
    const host = pageRef.current;
    if (!host || rendering) return;
    host.querySelector('.rpv-ocr-text-layer')?.remove();
    const relevant = currentOcr;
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
  }, [currentOcr, renderVersion, page, rendering, actualScale]);

  useEffect(()=>{if((!inlineTranslation&&!locatedTranslationBlock)||rendering||!pageRef.current)return;const host=pageRef.current,frame=requestAnimationFrame(()=>{const bounds=host.getBoundingClientRect();if(!bounds.width||!bounds.height)return;const spans=[...host.querySelectorAll<HTMLElement>('.rpv-text-layer span,.rpv-ocr-text-layer span[data-translation="true"]')].sort((a,b)=>{const order=(span:HTMLElement)=>span.closest('.rpv-ocr-text-layer')?Number(span.dataset.translationOrder??Number.MAX_SAFE_INTEGER):-1;return order(a)-order(b);}).map(span=>{const rect=span.getBoundingClientRect();return {text:span.textContent||'',x:(rect.left-bounds.left)/bounds.width,y:(rect.top-bounds.top)/bounds.height,width:rect.width/bounds.width,height:rect.height/bounds.height,source:span.closest('.rpv-ocr-text-layer')?'ocr' as const:'native' as const};}).filter(span=>span.text.trim()&&span.width>0&&span.height>0);setTranslationSpans(spans);});return()=>cancelAnimationFrame(frame);},[renderVersion,page,rendering,currentOcr,actualScale,inlineTranslation,locatedTranslationBlock]);

  useEffect(() => {
    if (!pageRef.current || rendering) return;
    if(!query.trim()){setMarkers(previous=>previous.length?[]:previous);return;}
    const textDivs = [...(layerRef.current?.textDivs || []), ...pageRef.current.querySelectorAll<HTMLElement>('.rpv-ocr-text-layer span')];
    setMarkers(searchMarkers({textDivs}, pageRef.current, query));
  }, [query, renderVersion, page, rendering, currentOcr, actualScale]);

  useEffect(() => {
    let draggingText=false;
    let outsidePress:{id:number;x:number;y:number;time:number}|null=null;
    const inTools=(target: EventTarget | null)=>target instanceof Element &&
      !!target.closest('.rpv-selection-tools,.reader-selection-color-picker');
    const captureSelection = () => {
      const selection = window.getSelection();
      const anchor=selection?.anchorNode,element=anchor instanceof Element?anchor:anchor?.parentElement;
      const host=element?.closest<HTMLDivElement>('.rpv-continuous-pages .page');
      if (!selection || selection.isCollapsed || !selection.rangeCount || !host || !viewportRef.current?.contains(host)) return;
      const selectedPage=Number(host.dataset.pageNumber)||page;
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
      callbacks.current.onSelection?.({text, page:selectedPage, context: researchSelectionContext(pageTextRef.current.get(selectedPage) || '', text), rects: geometry.rects});
    };
    // Avoid resizing the reading pane mid-drag. Keyboard and mobile handle
    // changes must be captured before focus moves to an assistant control.
    const selectionChanged=()=>{if(!draggingText)captureSelection();};
    const beginSelection=(event:PointerEvent)=>{
      const menu=selectionMenuRef.current;
      outsidePress=event.isPrimary && event.button===0 && menu && !inTools(event.target) &&
        !menu.querySelector('[aria-pressed="true"].research-cross-page-button')
        ? {id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp} : null;
      draggingText=event.pointerType==='mouse' && event.button===0 && event.target instanceof Node && !!viewportRef.current?.contains(event.target);
    };
    const finishSelection = (event:PointerEvent) => {
      const endedDrag=draggingText;
      draggingText=false;
      const press=outsidePress;
      outsidePress=null;
      if (event.type==='pointercancel') return;
      if (press && press.id===event.pointerId && !inTools(event.target) &&
          event.timeStamp-press.time<450 && Math.hypot(event.clientX-press.x,event.clientY-press.y)<8) {
        // A quick tap may suppress the browser click on the PDF's touch text layer.
        // Hide the strip independently of an excerpt already attached to the assistant.
        clearPaperSelection(pageRef.current);
        callbacks.current.onDismissSelectionTools?.();
        return;
      }
      if(endedDrag || event.target instanceof Node && viewportRef.current?.contains(event.target))captureSelection();
    };
    document.addEventListener('selectionchange', selectionChanged);
    document.addEventListener('pointerdown', beginSelection, true);
    document.addEventListener('pointerup', finishSelection);
    document.addEventListener('pointercancel', finishSelection);
    return () => {
      document.removeEventListener('selectionchange',selectionChanged);
      document.removeEventListener('pointerdown',beginSelection,true);
      document.removeEventListener('pointerup',finishSelection);
      document.removeEventListener('pointercancel',finishSelection);
    };
  }, [page]);

  useEffect(()=>{
    if(!requestedText||!pageCount)return;const timer=setTimeout(()=>{modeCallback.current?.('original');goToPage(requestedText.page);},0);return()=>clearTimeout(timer);
  },[requestedText?.nonce,requestedText?.page,pageCount,goToPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(!requestedText||requestedText.page!==page||rendering||!pageRef.current||!viewportRef.current)return;
    const host=pageRef.current,viewport=viewportRef.current,text=requestedText.text.trim().replace(/\s+/g,' ').slice(0,120),spans=[...(layerRef.current?.textDivs||[]),...host.querySelectorAll<HTMLElement>('.rpv-ocr-text-layer span')];
    const found=text?searchMarkers({textDivs:spans},host,text):[];const timer=setTimeout(()=>{setTranslationMarkers(found);if(found[0])viewport.scrollTo({top:Math.max(0,continuous.offsetOf(host)+found[0].top-viewport.clientHeight*.25),behavior:'smooth'});},0),hide=setTimeout(()=>setTranslationMarkers([]),6500);return()=>{clearTimeout(timer);clearTimeout(hide);};
  },[requestedText,page,rendering,renderVersion,currentOcr]);

  function visitDirectoryPage(target: number, searchResult = false) {
    if (searchResult && onBeforeSearchJump?.() === false) return;
    if ((mobile && inlineTranslation) || (searchResult && !comparisonMode)) modeCallback.current?.('original');
    goToPage(target);
    setDirectoryOpen(false);
  }
  useEffect(()=>{if(sidePanelOpen)setDirectoryOpen(false);},[sidePanelOpen]);
  const directoryButton = <DirectoryButton open={directoryOpen} disabled={!loaded} onClick={()=>{
    if (!directoryOpen) onShowDirectory?.();
    setDirectoryOpen(!directoryOpen);
  }}/>;
  const navigation = <>{navigationTools}{!jumpActions && directoryButton}{jumpActions ||
    <span className="research-toolbar-title" title={documentTitle}>{documentTitle}</span>}</>;
  const selectionMenuRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const menu=selectionMenuRef.current, viewport=viewportRef.current;
    const paper=selectionAnchor?.page?continuousPagesRef.current?.querySelector<HTMLDivElement>(`[data-page-number="${selectionAnchor.page}"]`):pageRef.current;
    const viewer=menu?.parentElement;
    if(!menu||!viewport||!paper||!viewer)return;
    const place=()=>{
      const host=viewer.getBoundingClientRect(), area=viewport.getBoundingClientRect(), sheet=paper.getBoundingClientRect();
      const padding=6, gap=8;
      const rects=selectionAnchor?.page===Number(paper.dataset.pageNumber) ? (selectionAnchor.rects||[]).map(rect=>({
        left:sheet.left+rect.x*sheet.width,right:sheet.left+(rect.x+rect.width)*sheet.width,
        top:sheet.top+rect.y*sheet.height,bottom:sheet.top+(rect.y+rect.height)*sheet.height,
      })) : [];
      if(mobile){
        const frame=selectionToolbarFrame(host,padding);
        menu.style.maxWidth=Math.max(0,frame.right-frame.left)+'px';
        const size=menu.getBoundingClientRect();
        const position=placeSelectionToolbar(rects,area,frame,size);
        menu.dataset.selectionPlacement=position?.side??'below';
        menu.style.visibility=position||!rects.length||selectionAnchor?.keepToolsVisible?'visible':'hidden';
        const left=position?.left??(frame.left+frame.right-size.width)/2;
        const top=position?.top??Math.min(Math.max(frame.top,area.top+padding),frame.bottom-size.height);
        menu.style.left=(left-host.left)+'px';
        menu.style.top=(top-host.top)+'px';
        return;
      }
      const available=menu.getBoundingClientRect();
      const visible=rects.filter(r=>r.bottom>area.top&&r.top<area.bottom&&r.right>area.left&&r.left<area.right);
      const center=visible.length?(Math.min(...visible.map(r=>r.left))+Math.max(...visible.map(r=>r.right)))/2:(area.left+area.right)/2;
      const left=Math.max(host.left+padding,Math.min(center-available.width/2,host.right-available.width-padding));
      const topEdge=area.top+padding,bottomEdge=Math.max(topEdge,area.bottom-available.height-padding);
      let top=topEdge;
      if(visible.length){
        const above=Math.min(...visible.map(r=>r.top))-available.height-gap;
        const below=Math.max(...visible.map(r=>r.bottom))+gap;
        top=Math.max(topEdge,Math.min(bottomEdge,above>=topEdge?above:below));
      }
      menu.style.left=(left-host.left)+'px';
      menu.style.top=(top-host.top)+'px';
    };
    let frame=0;
    const queue=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;place();});};
    place();
    const observer=new ResizeObserver(queue);
    for(const element of [viewer,viewport,paper,menu])observer.observe(element);
    viewport.addEventListener('scroll',queue,{passive:true});
    window.visualViewport?.addEventListener('resize',queue);
    window.visualViewport?.addEventListener('scroll',queue);
    return ()=>{
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener('scroll',queue);
      window.visualViewport?.removeEventListener('resize',queue);
      window.visualViewport?.removeEventListener('scroll',queue);
    };
  },[page,selectionAnchor,selectionTools,actualScale,renderVersion,mobile]);

  const selectionOverlay=selectionTools&&!(mobile && inlineTranslation)&&<div ref={selectionMenuRef} className="rpv-selection-tools">{selectionTools}</div>;
  const trackPaneFocus=(target:EventTarget|null)=>{
    if(!comparisonMode||!(target instanceof Element))return;
    const pane=target.closest('.rpv-document-pane');
    if(pane)onPaneFocus?.(pane.classList.contains('rpv-comparison-pane'));
  };
  const changeDisplayMode=(next:ResearchTranslationDisplayMode,locatingSource=false)=>{
    if(next===displayMode)return;
    cancelSourceFocus.current();
    if(next==='original'){
      setReflowNavigation(undefined);
      if(textOnly&&reflowScrolled.current&&!locatingSource&&loaded){
        const stream=viewportRef.current?.closest('.rpv-viewer')?.querySelector<HTMLElement>('.research-reflow-scroll');
        const midpoint=stream?stream.getBoundingClientRect().top+stream.clientHeight*.5:0;
        const nodes=stream?[...stream.querySelectorAll<HTMLElement>('[data-block-id]')]:[],node=nodes.find(node=>node.getBoundingClientRect().bottom>midpoint)??nodes.at(-1);
        const bounds=node?.getBoundingClientRect(),number=node?Number(node.dataset.blockPage):page,blockId=node?.dataset.blockId;
        const fraction=bounds?Math.max(0,Math.min(1,(midpoint-bounds.top)/bounds.height)):0;
        const token=++reflowNavigationToken.current;
        void buildResearchReflow(loaded.pdf,number,[],ocrByPageRef.current.get(number)||noOcr).then(blocks=>{
          if(token!==reflowNavigationToken.current)return;
          const block=blocks.find(block=>researchReflowContainsBlock(block,blockId)),region=block&&enclosingRegion(block.rects);
          sourceSyncUntil.current=Date.now()+500;continuous.jump(number,region?region.y+fraction*region.height:0,true);
        }).catch(()=>continuous.jump(number));
      }
      reflowScrolled.current=false;
    }
    else {
      const viewport=viewportRef.current,host=pageRef.current;
      const stream=viewport?.closest('.rpv-viewer')?.querySelector<HTMLElement>('.research-reflow-scroll');
      if(textOnly&&stream){
        const middle=stream.getBoundingClientRect().top+stream.clientHeight*.5;
        const blocks=[...stream.querySelectorAll<HTMLElement>('[data-block-id]')],block=blocks.find(node=>node.getBoundingClientRect().bottom>middle)??blocks.at(-1),bounds=block?.getBoundingClientRect();
        setReflowNavigation({page:block?Number(block.dataset.blockPage):page,blockId:block?.dataset.blockId,fraction:bounds?Math.max(0,Math.min(1,(middle-bounds.top)/bounds.height)):0,token:++reflowNavigationToken.current});
      }else{
        const middle=viewport&&host?(viewport.getBoundingClientRect().top+viewport.clientHeight*.5-host.getBoundingClientRect().top)/host.clientHeight:0;
        const block=reflowBlocks.find(block=>{const region=enclosingRegion(block.rects);return region&&region.y+region.height>middle;})??reflowBlocks.at(-1),region=block&&enclosingRegion(block.rects);
        setReflowNavigation({page,blockId:block?.id,fraction:region?Math.max(0,Math.min(1,(middle-region.y)/region.height)):0,token:++reflowNavigationToken.current});
      }
    }
    setHoveredSentence(undefined);callbacks.current.onDismissSelectionTools?.();
    if(onReadingModeChange)onReadingModeChange(next);else if(next==='original'||next==='translation')onTranslationModeChange?.(next);
  };
  const translationMenu=<>{documentActions}<ResearchDisplayModes disabled={!loaded} value={displayMode} onChange={changeDisplayMode}/></>;
  const resetParagraphFocus=useCallback(()=>{
    cancelSourceFocus.current();
    const previous=focusReturn.current;focusReturn.current=null;focusGeometry.current='';
    setFocusedBlock(undefined);setFocusTarget(undefined);setFocusRequest(undefined);setHoveredSentence(undefined);
    sourceUserScroll.current=false;clearTimeout(sourceIdle.current);sourceSyncUntil.current=Date.now()+700;
    if(!previous){continuous.clearFocusInsets();return;}
    setZoom(previous.zoom);relativeTop.current=previous.relativeTop;horizontalScroll.current=previous.relativeLeft;
    returningPosition.current=previous;horizontalPositionRef.current.moveBy(previous.offset-horizontalPositionRef.current.offsetX);
    continuous.restoreView(previous.page,previous.zoom,previous.relativeTop,previous.relativeLeft);
  },[continuous.restoreView,continuous.clearFocusInsets]);
  const focusSourceTarget=useCallback((target:{id:string;page:number;region:ResearchImageRegion;image:boolean},sentenceId?:string)=>{
    // Explicit focus from either pane supersedes an earlier deferred source
    // click, including work already awaiting paragraph/figure extraction.
    cancelSourceFocus.current();
    clearLocationHint();
    const viewport=viewportRef.current,host=continuousPagesRef.current?.querySelector<HTMLDivElement>(`[data-page-number="${target.page}"]`);
    if(!viewport||!host)return;
    sourceUserScroll.current=false;clearTimeout(sourceIdle.current);sourceSyncUntil.current=Date.now()+1000;++reflowNavigationToken.current;
    setFocusedBlock(target.id);setFocusTarget(target);setHoveredSentence(undefined);
    setFocusRequest({page:target.page,blockId:target.image?undefined:target.id,sentenceId,
      figureId:target.image?target.id:undefined,region:target.region,token:++focusRequestToken.current});
    const key=[target.id,target.page,Math.round(viewport.clientWidth),Math.round(viewport.clientHeight)].join(':');
    // Repeated clicks select the corresponding sentence without undoing the
    // reading scale or moving the original paragraph beneath the pointer.
    if(focusGeometry.current===key)return;
    focusGeometry.current=key;
    if(!focusReturn.current)focusReturn.current={page:originalPage.current,zoom,relativeTop:relativeTop.current,
      relativeLeft:viewport.scrollLeft/Math.max(1,viewport.scrollWidth-viewport.clientWidth),offset:horizontalPositionRef.current.offsetX};
    continuous.focusRegion({...target,comparison:comparisonMode},true);
  },[zoom,comparisonMode,continuous.focusRegion,clearLocationHint]);
  const focusParagraph=useCallback((block:ResearchReflowBlock,sentenceId?:string)=>{
    const region=enclosingRegion(block.rects);if(region)focusSourceTarget({id:block.id,page:block.page,region,image:false},sentenceId);
  },[focusSourceTarget]);
  const focusFigure=useCallback((figure:{id:string;page:number;region:ResearchImageRegion})=>{
    focusSourceTarget({...figure,image:true});
  },[focusSourceTarget]);
  useEffect(()=>{if(!researchPreferences.paragraphFocus)resetParagraphFocus();},[researchPreferences.paragraphFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  const sourceInteraction=useRef({researchPreferences,page,sentenceGeometry,highlights,reflowBlocks,translationBlocks,focusFigure,focusParagraph});
  useLayoutEffect(()=>{sourceInteraction.current={researchPreferences,page,sentenceGeometry,highlights,reflowBlocks,translationBlocks,focusFigure,focusParagraph};});
  useEffect(()=>{
    const viewport=viewportRef.current;if(!viewport||textOnly||!loaded)return;
    let clickTimer:ReturnType<typeof setTimeout>|undefined,operation=0;
    // Hover is a passive geometry layer. It must never enter the focus path or
    // resize the paper, and only a changed sentence updates React state.
    const hoverFrame=document.createElement('div');
    hoverFrame.className='rpv-paragraph-hover';hoverFrame.setAttribute('aria-hidden','true');
    const hoverBlocks=new Map<number,{ocr:ResearchOcrResult[];blocks:ResearchReflowBlock[]}>();
    const hoverRequests=new Map<number,Promise<ResearchReflowBlock[]>>();
    const blockBounds=new WeakMap<ResearchReflowBlock,ResearchImageRegion|undefined>();
    let hoverAnimation=0,hoverToken=0,hoverEvent:PointerEvent|undefined;
    const boundsOf=(block:ResearchReflowBlock)=>{if(!blockBounds.has(block))blockBounds.set(block,enclosingRegion(block.rects));return blockBounds.get(block);};
    const leave=()=>{++hoverToken;hoverEvent=undefined;cancelAnimationFrame(hoverAnimation);hoverAnimation=0;hoverFrame.remove();setHoveredSentence(undefined);};
    const userInput=()=>{leave();cancelSourceFocus.current();continuous.cancelFocusMotion();sourceUserScroll.current=true;sourceSyncUntil.current=0;++reflowNavigationToken.current;};
    const wheelInput=(event:WheelEvent)=>{if(!event.ctrlKey&&!event.metaKey)userInput();};
    const keyInput=(event:KeyboardEvent)=>{if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','PageDown','PageUp','Home','End',' '].includes(event.key))userInput();};
    const inside=(r:ResearchImageRegion,p:{x:number;y:number})=>p.x>=r.x&&p.x<=r.x+r.width&&p.y>=r.y&&p.y<=r.y+r.height;
    const hostAt=(event:MouseEvent|PointerEvent)=>{const host=(event.target as Element).closest<HTMLDivElement>('.rpv-continuous-pages .page');if(!host)return;const b=host.getBoundingClientRect();return {host,number:Number(host.dataset.pageNumber),point:{x:(event.clientX-b.left)/b.width,y:(event.clientY-b.top)/b.height}};};
    const paintHover=async()=>{
      hoverAnimation=0;const event=hoverEvent,current=sourceInteraction.current,token=hoverToken;
      if(!event)return;
      if(event.buttons||event.pointerType==='touch'||window.getSelection()?.isCollapsed===false||document.documentElement.dataset.readerPanelResizing||document.documentElement.dataset.researchPaneResizing){leave();return;}
      const hit=hostAt(event);if(!hit){leave();return;}
      if(hoverFrame.parentElement!==hit.host)hoverFrame.remove();
      const sentence=current.researchPreferences.sentenceHover&&hit.number===current.page?current.sentenceGeometry.regions.find(region=>region.rects.some(rect=>inside(rect,hit.point))):undefined;
      setHoveredSentence(sentence?.blockId);
      if(!current.researchPreferences.paragraphFocus){hoverFrame.remove();return;}
      const ocr=ocrByPageRef.current.get(hit.number)||noOcr;
      let blocks=hit.number===current.page?current.reflowBlocks:undefined;
      if(!blocks?.length){
        const cached=hoverBlocks.get(hit.number);
        if(cached?.ocr===ocr)blocks=cached.blocks;
        else {
          let request=hoverRequests.get(hit.number);
          if(!request){request=buildResearchReflow(loaded.pdf,hit.number,[],ocr).catch(()=>[]);hoverRequests.set(hit.number,request);}
          blocks=await request;
          hoverBlocks.set(hit.number,{ocr,blocks});hoverRequests.delete(hit.number);
          while(hoverBlocks.size>10)hoverBlocks.delete(hoverBlocks.keys().next().value!);
        }
      }
      if(token!==hoverToken||hoverEvent!==event||window.getSelection()?.isCollapsed===false||!hit.host.isConnected)return;
      const figures=focusFigureCache.current.get(hit.number)||[],figure=figures.find(item=>inside(item.region,hit.point));
      const block=figure?undefined:blocks.find(item=>{const box=boundsOf(item);return box&&inside(box,hit.point);});
      const caption=block&&figures.find(item=>item.caption&&block.text.replace(/\s+/g,' ').startsWith(item.caption.replace(/\s+/g,' ').slice(0,65)));
      const target=figure||caption,region=target?.region||(block&&boundsOf(block));
      if(!region){hoverFrame.remove();return;}
      hoverFrame.dataset.hoveredSource=target?.id||block!.id;hoverFrame.dataset.hoverKind=target?'figure':'paragraph';
      Object.assign(hoverFrame.style,{left:region.x*100+'%',top:region.y*100+'%',width:region.width*100+'%',height:region.height*100+'%'});
      if(hoverFrame.parentElement!==hit.host)hit.host.append(hoverFrame);
    };
    const hover=(event:PointerEvent)=>{
      if(event.buttons||event.pointerType==='touch'){leave();return;}
      hoverEvent=event;++hoverToken;if(!hoverAnimation)hoverAnimation=requestAnimationFrame(()=>void paintHover());
    };
    const click=(event:MouseEvent)=>{
      clearTimeout(clickTimer);
      if(!sourceInteraction.current.researchPreferences.paragraphFocus||event.button!==0||event.detail!==1||(event.target as Element).closest('a,button')||window.getSelection()?.isCollapsed===false)return;
      const hit=hostAt(event);if(!hit)return;
      if(sourceInteraction.current.highlights.some(mark=>mark.segments.some(segment=>segment.page===hit.number&&segment.rects.some(rect=>inside(rect,hit.point)))))return;
      const token=++operation;
      clickTimer=setTimeout(async()=>{
        const current=sourceInteraction.current;
        if(!current.researchPreferences.paragraphFocus||window.getSelection()?.isCollapsed===false)return;
        const blocks=hit.number===current.page&&current.reflowBlocks.length?current.reflowBlocks:await buildResearchReflow(loaded.pdf,hit.number,[],ocrByPageRef.current.get(hit.number)||noOcr).catch(()=>[]);
        const figures=focusFigureCache.current.get(hit.number)??await extractResearchPageFigures(loaded.pdf,hit.number).catch(()=>[]);
        if(token!==operation||!sourceInteraction.current.researchPreferences.paragraphFocus||window.getSelection()?.isCollapsed===false)return;
        const figure=figures.find(figure=>inside(figure.region,hit.point));
        if(figure){sourceInteraction.current.focusFigure(figure);return;}
        const block=blocks.find(block=>block.rects.some(rect=>inside(rect,hit.point)));
        if(!block)return;
        // Captions carry the same focus target as their artwork.
        const caption=figures.find(figure=>figure.caption&&block.text.replace(/\s+/g,' ').startsWith(figure.caption.replace(/\s+/g,' ').slice(0,65)));
        if(caption){sourceInteraction.current.focusFigure(caption);return;}
        let sentenceId=hit.number===current.page?current.sentenceGeometry.regions.find(region=>region.rects.some(rect=>inside(rect,hit.point)))?.blockId:undefined;
        if(!sentenceId){const translated=new Map(current.translationBlocks.map(item=>[item.id,item])),links=researchSentenceLinks(resolveResearchReflowTranslation(block,translated));
          const spans=[...hit.host.querySelectorAll<HTMLElement>('.textLayer span:not(.markedContent)')],geometry=mapResearchTranslationRegions(measureResearchRenderSpans(hit.host,spans),links.map((link,index)=>({id:link.id,page:block.page,index,text:link.source})));
          sentenceId=geometry.regions.find(region=>region.rects.some(rect=>inside(rect,hit.point)))?.blockId;}
        sourceInteraction.current.focusParagraph(block,sentenceId);
      },180);
    };
    const cancel=()=>{clearTimeout(clickTimer);++operation;};
    cancelSourceFocus.current=cancel;
    viewport.addEventListener('wheel',wheelInput,{passive:true});viewport.addEventListener('touchmove',userInput,{passive:true});viewport.addEventListener('pointerdown',userInput);viewport.addEventListener('keydown',keyInput);
    viewport.addEventListener('pointermove',hover);viewport.addEventListener('pointerleave',leave);viewport.addEventListener('scroll',leave,{passive:true});viewport.addEventListener('click',click);viewport.addEventListener('dblclick',cancel);
    return()=>{cancel();leave();if(cancelSourceFocus.current===cancel)cancelSourceFocus.current=()=>{};viewport.removeEventListener('wheel',wheelInput);viewport.removeEventListener('touchmove',userInput);viewport.removeEventListener('pointerdown',userInput);viewport.removeEventListener('keydown',keyInput);viewport.removeEventListener('pointermove',hover);viewport.removeEventListener('pointerleave',leave);viewport.removeEventListener('scroll',leave);viewport.removeEventListener('click',click);viewport.removeEventListener('dblclick',cancel);};
  },[loaded,textOnly,researchPreferences.paragraphFocus,researchPreferences.sentenceHover]);
  const observeReflowPage=(number:number)=>{
    onComparisonPageChange?.(number);
    if(textOnly)callbacks.current.onPageChange?.(number,false);
  };
  const followReflowAnchor=async(anchor:ResearchReflowAnchor)=>{
    reflowScrolled.current=true;
    if(!comparisonMode||!loaded)return;
    const token=++reflowNavigationToken.current;
    sourceSyncUntil.current=Date.now()+500;
    const blocks=anchor.page===page?reflowBlocks:await buildResearchReflow(loaded.pdf,anchor.page,[],ocrByPageRef.current.get(anchor.page)||noOcr).catch(()=>[]);
    if(token!==reflowNavigationToken.current)return;
    const block=blocks.find(block=>researchReflowContainsBlock(block,anchor.blockId)),region=block&&enclosingRegion(block.rects);
    sourceSyncUntil.current=Date.now()+500;
    continuous.jump(anchor.page,region?region.y+anchor.fraction*region.height:anchor.fraction,true);
  };
  const reflowView=loaded&&<ResearchReflow owner={ownerId} paperId={paperId} pdf={loaded.pdf} page={page}
    mode={displayMode==='reflow'?'reflow':'translation'} comparison={comparisonMode} translations={translationBlocks}
    ocr={allOcr} preferences={researchPreferences} hovered={hoveredSentence} onHover={setHoveredSentence}
    navigation={reflowNavigation} locationHint={locationHint} onClearLocationHint={clearLocationHint} onPage={observeReflowPage} onVisiblePage={observeReflowPage} onVisibleAnchor={followReflowAnchor}
    onOriginal={block=>{if(!comparisonMode)changeDisplayMode('original',true);if(block)goToSource(block.page,enclosingRegion(block.rects));}}
    focusRequest={focusRequest} onClearFocus={resetParagraphFocus}
    onFocusBlock={comparisonMode?focusParagraph:undefined} onFocusFigure={comparisonMode?focusFigure:undefined}/>;
  const focusedRegion=focusTarget?.region;
  const clickedRects=focusRequest?.sentenceId?sentenceGeometry.regions.filter(region=>region.blockId===focusRequest.sentenceId).flatMap(region=>region.rects):[];
  return <section className={"rpv-viewer rpv-neoread-modes"+(comparisonMode?' rpv-comparison-active':'')+(inlineTranslation?' rpv-inline-translation-active':'')+(textOnly?' rpv-text-reading':'')} data-research-reading-mode={displayMode} data-source-page={page} data-reflow-target={reflowNavigation?.page} aria-label="PDF 原版阅读器">
    {mobile?<div className="rpv-phone-toolbar" role="toolbar" aria-label="科研阅读工具栏">
      <div className="rpv-phone-primary"><div className="rpv-phone-navigation">{navigation}</div>
        {!jumpActions&&assistantTools}<MobileReadingMenu title={documentTitle} actions={mobileActions}/></div>
      <div className="rpv-phone-document-modes">{translationMenu}</div>
    </div>:<ResearchReadingToolbar
      navigation={navigation}
      zoomControls={!comparisonMode&&!textOnly&&<div className="research-toolbar-zoom">
        <ResearchPaneZoomControls scale={actualScale} zoom={zoom} disabled={!loaded} onZoom={setZoom}/>
        <ResearchMobileZoomMenu scale={actualScale} zoom={zoom} disabled={!loaded} onZoom={setZoom}/>
      </div>}
      assistant={assistantTools} translation={translationMenu} settings={settingsTool}
    />}
    {directoryOpen&&<>
      {mobile&&<button className="mobile-book-panel-shade" aria-label="关闭阅读面板" onClick={()=>setDirectoryOpen(false)}/>}
      <ReaderDirectory mobile={mobile} tab={directoryTab} onTab={setDirectoryTab} onClose={()=>setDirectoryOpen(false)}>
        {directoryTab==='chapters'?<>
          {!!outline.length&&<ol className="directory-sections" aria-label="PDF 目录">{outline.map((item,index)=>
            <li key={index}><button type="button" aria-current={item.page===page?'location':undefined} onClick={()=>visitDirectoryPage(item.page)}>
              <small>{item.page}</small><span>{item.title}</span>
            </button></li>)}</ol>}
          {!outline.length&&<p className="directory-hint">这篇论文没有内置目录，可按页码跳转。</p>}
          <form className="directory-page-jump" onSubmit={event=>{event.preventDefault();visitDirectoryPage(Number(pageInput));}}>
            <label>第 <input aria-label="目录跳转页码" type="number" required min={1} max={pageCount||1} value={pageInput} onChange={event=>setPageInput(event.target.value)}/> / {pageCount} 页</label><button type="submit">跳转</button>
          </form>
        </>:<>
          <label className="zh-search"><Search size={15}/><input aria-label="搜索论文关键词" placeholder="搜索论文中的文字" value={query} maxLength={150} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing&&matches.length)visitDirectoryPage(matches[0].page,true);}}/></label>
          {indexProgress<pageCount&&<p className="directory-hint" role="status">正在准备全文搜索 {indexProgress}/{pageCount}</p>}
          {query.trim()&&pages.some(result=>!result.text.trim())&&<p className="directory-hint">部分页面没有可搜索的文字。</p>}
          <div className="zh-search-results" role="search" aria-label="论文原文搜索">
            {query.trim()&&<p role="status">{matches.length?`${matches.length} 页包含“${query.trim()}” · 共 ${matches.reduce((sum,match)=>sum+match.count,0)} 处`:indexProgress===pageCount?'没有找到相关原文。':''}</p>}
            {matches.map(match=><button key={match.page} type="button" onClick={()=>visitDirectoryPage(match.page,true)}><small>第 {match.page} 页</small><p>{match.excerpt}</p></button>)}
          </div>
        </>}
      </ReaderDirectory>
    </>}
    {textWarning && <div className="rpv-text-warning" role="status"><span>{textWarning}</span><button type="button" aria-label="关闭文字提取提示" onClick={() => setTextWarning('')}><X size={14}/></button></div>}
    {mobile&&!textOnly&&selectionOverlay}
    <div className={'rpv-reading-surface'+(scrollPaper?' is-comparing':'')}
      onWheelCapture={event=>{if((event.target as Element).closest('.research-reflow-scroll'))reflowScrolled.current=true;}}
      onTouchMoveCapture={event=>{if((event.target as Element).closest('.research-reflow-scroll'))reflowScrolled.current=true;}}
      onKeyDownCapture={event=>{if(event.key==='Escape'&&focusTarget){event.preventDefault();resetParagraphFocus();return;}if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(event.key)&&(event.target as Element).closest('.research-reflow-scroll'))reflowScrolled.current=true;}}>
      {translationControls}
      {!mobile&&!textOnly&&selectionOverlay}
      {focusedBlock&&!textOnly&&<button type="button" className="rpv-focus-return" onClick={resetParagraphFocus}>退出段落聚焦</button>}
      {textOnly&&reflowView}
    <div ref={spreadRef} onPointerDownCapture={event=>trackPaneFocus(event.target)} onFocusCapture={event=>trackPaneFocus(event.target)} className={"rpv-page-spread"+(comparisonStacked?" is-stacked":"")+(comparisonSwapped?" is-swapped":"")}>
      {comparisonMode&&<section className="rpv-document-pane rpv-reflow-comparison" style={{flexBasis:(1-comparisonRatio)*100+'%',order:comparisonSwapped?0:2}} onPointerDownCapture={()=>onPaneFocus?.(true)} onFocusCapture={()=>onPaneFocus?.(true)} aria-label="中文译文对照">{reflowView}</section>}
      {comparisonMode&&<div className="rpv-comparison-divider">
        <ResearchPaneDivider containerRef={spreadRef} value={comparisonSwapped?1-comparisonRatio:comparisonRatio} onPreview={value=>{
          const ratio=comparisonSwapped?1-value:value,spread=spreadRef.current;
          const original=spread?.querySelector<HTMLElement>(':scope > .rpv-original-pane'),translated=spread?.querySelector<HTMLElement>(':scope > .rpv-reflow-comparison');
          if(original)original.style.flexBasis=ratio*100+'%';if(translated)translated.style.flexBasis=(1-ratio)*100+'%';
        }} onChange={value=>changeRatio(comparisonSwapped?1-value:value)} mobile={mobile} stacked={comparisonStacked}/>
        <div className="rpv-comparison-layout-actions" role="group" aria-label="对照排列">
          <button type="button" title="交换原文与译文位置" aria-label="交换原文与译文位置" onClick={()=>setComparisonLayout(value=>({...value,swapped:!value.swapped}))}>{comparisonStacked?<ArrowUpDown size={15}/>:<ArrowLeftRight size={15}/>}</button>
          <button type="button" title={comparisonStacked?'左右排列':'上下排列'} aria-label={comparisonStacked?'左右排列':'上下排列'} aria-pressed={comparisonStacked} onClick={()=>setComparisonLayout(value=>({...value,stacked:!value.stacked}))}>{comparisonStacked?<Columns2 size={15}/>:<Rows2 size={15}/>}</button>
        </div>
      </div>}
      <section className="rpv-document-pane rpv-original-pane" style={comparisonMode?{flexBasis:comparisonRatio*100+'%',order:comparisonSwapped?2:0}:undefined} aria-label={mobile&&inlineTranslation?'中文译本文档':'英文原版文档'}>

    <div className="rpv-original-scroll-host"><div ref={viewportRef} data-research-page-viewport data-touch-reading={touchReading?'':undefined} className="rpv-viewport rpv-original-viewport rpv-continuous-viewport" tabIndex={0} aria-label={mobile?'论文页面，单指移动，长按拖选文字':'论文页面，可滚动和拖选文字'} onPointerDownCapture={event=>{if((event.target as Element).closest('.rpv-continuous-pages .page'))clearLocationHint();}} onScroll={event=>saveOriginalScroll(event.currentTarget)}>
      {!loaded && !error && <div className="rpv-placeholder" role="status"><FileSearch size={32}/><strong>正在打开 PDF 原页</strong><p>保留双栏、图表与公式的原始位置</p></div>}
      {error && <div className="rpv-placeholder rpv-error" role="alert"><FileSearch size={32}/><strong>暂时无法打开文献</strong><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>重新加载</button></div>}
      <div ref={continuousPagesRef} className="pdfViewer rpv-continuous-pages" style={{filter:pageBrightness===1?undefined:`brightness(${pageBrightness})`}}/>
      {[...continuous.hosts].map(([number,host])=>createPortal(<>
        <div className="rpv-saved-highlights" aria-hidden="true">{highlights.flatMap(highlight=>highlight.segments.flatMap((segment,segmentIndex)=>segment.page===number?segment.rects.map((rect,index)=><i key={`${highlight.id}:${segmentIndex}:${index}`} data-highlight-id={highlight.id} data-color={highlight.color} style={{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%'}}/>):[]))}</div>
        {locationHint?.page===number&&<div className="rpv-location-hint" data-location-block={locationHint.blockId} aria-hidden="true" style={{left:locationHint.region.x*100+'%',top:locationHint.region.y*100+'%',width:locationHint.region.width*100+'%',height:locationHint.region.height*100+'%'}}/>}
        {focusTarget?.page===number&&focusedRegion&&<div className="rpv-paragraph-focus" data-focused-source={focusTarget.id} data-focus-kind={focusTarget.image?'figure':'paragraph'} aria-hidden="true" style={{left:focusedRegion.x*100+'%',top:focusedRegion.y*100+'%',width:focusedRegion.width*100+'%',height:focusedRegion.height*100+'%'}}/>}
        {number===page&&<>
        {loaded&&paintedPage===page&&!comparisonMode&&translationMode!=='original'&&<ResearchPageTranslationOverlay key={page+':'+translationMode} blocks={translationBlocks} busy={translationBusy} onRetranslate={onRetranslatePassage} geometry={pageTranslationGeometry} page={page} pageSize={pageSize} scale={actualScale} brightness={pageBrightness} mode={translationMode} onOriginal={()=>modeCallback.current?.('original')} onLocate={block=>{setLocatedTranslationBlock(block.id);if(block.page!==page)goToPage(block.page);modeCallback.current?.('original');}}/>}
        <div className="rpv-translation-markers" aria-label="译文对应的原文段落">{translationMarkers.map((marker,index)=><i key={index} style={marker}/>)}</div>
        <div className="rpv-sentence-marks" aria-hidden="true">{hoveredRects.map((rect,index)=><i key={index} style={{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%'}}/>)}</div>
        {!!clickedRects.length&&<div className="rpv-clicked-sentence-marks" aria-hidden="true">{clickedRects.map((rect,index)=><i key={index} style={{left:rect.x*100+'%',top:rect.y*100+'%',width:rect.width*100+'%',height:rect.height*100+'%'}}/>)}</div>}
        <div className="rpv-search-markers" aria-hidden="true">{markers.map((marker, index) => <i key={index} style={marker}/>)}</div>
        </>}
      </>,host,number))}
      {pageError && <div className="rpv-page-error" role="alert">{pageError}<button type="button" onClick={() => setRetry(value => value + 1)}>重新加载</button></div>}
    </div></div>
    </section>
    </div>
    </div>
  </section>;
}

