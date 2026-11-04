"use client";
import {useCallback, useEffect, useLayoutEffect, useRef, useState,type CSSProperties} from 'react';
import {FileText, Upload, FlaskConical, Languages, Sparkles, MessageSquare, NotebookPen, Trash2, Download, X, LoaderCircle, PanelLeftClose, PanelLeftOpen, Send, BookmarkPlus, ChevronRight, FileSearch, Layers, Plus, ScanEye} from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import {Button} from '@/components/ui/button';
import {Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle} from '@/components/ui/sheet';
import {AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction} from '@/components/ui/alert-dialog';
import ReaderAppHeader from '@/components/reader-app-header';
import ReadingSettings from '@/components/reading-settings';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import ResearchLibrary from '@/components/research-library';
import {getWorkspaceSession,setWorkspaceSession,clearWorkspaceMaterial} from '@/lib/reading-workspace-session';
import AIConnectionSettings from '@/components/ai-connection-settings';
import ResearchPdfViewer from '@/components/research-pdf-viewer';
import ResearchDocumentStatus from '@/components/research-document-status';
import ResearchTranslationPanel, {type ResearchTranslationDisplayMode,type ResearchTranslationActions} from '@/components/research-translation-panel';
import type {ResearchTranslationSnapshot,ResearchTranslationPage} from '@/lib/research-translation-types';
import type {ResearchTranslationPreparationActions} from '@/lib/research-translation-workflow';
import {PanelResizeHandle,useResizablePanel} from '@/components/use-resizable-panel';
import {deleteResearchTranslationCache} from '@/lib/research-translation-cache';
import {ResearchHighlightTools, ResearchHighlightsList, highlightColors} from '@/components/research-highlights';
import type {ResearchHighlight, ResearchHighlightColor, ResearchHighlightRect, ResearchHighlightSegment} from '@/lib/research-highlight-types';
import {prepareResearchDocument, type ResearchDocumentProgress, type ResearchDocumentMemory} from '@/lib/research-document-client';
import {deleteResearchDocumentCache} from '@/lib/research-document-cache';
import {listResearchPapers, importResearchPaper, readResearchFile, syncResearchPaperFile, getResearchPaper, prepareResearchPaperUpdate, applyResearchPaperUpdate, type ResearchPaperUpdatePlan, deleteResearchPaper, type ResearchPaper, type ResearchNote, type ResearchImageSource, type ResearchPaperPatch} from '@/lib/research-storage';
import {AI_CONNECTION_CHANGED, watchAIConnectionRevision} from '@/lib/ai-connection-events';
import type {ResearchFileProgress} from '@/lib/research-file-client';
import type {ResearchCloudPaper} from '@/lib/research-cloud-types';
import type {ReaderAccount} from '@/lib/account-types';
import {readerJSON} from '@/lib/reader-json';
import {researchLimits, type ResearchAction, type ResearchPage, type ResearchSelection, type ResearchResult} from '@/lib/research-types';
import type {ResearchImageSelection} from '@/lib/research-ocr';
import {deleteResearchOcrCache} from '@/lib/research-ocr-cache';
import {researchVisionLimits} from '@/lib/research-vision-types';
import {archiveMergeKey,subscribeLocalData} from '@/lib/local-data/database';
import {useReaderWorkspace} from '@/components/use-reader-workspace';
import {loadLocalReaderSession,saveLocalReaderSession} from '@/lib/local-data/reader-session';
import {assistResearchFetch} from '@/lib/local-assist/research-client';
import './research-reader.css';

type Tab = 'selection' | 'overview' | 'question' | 'notes';
type Message = {id:string; question:string; result:ResearchResult};
type ImageMessage = Message & {sources:ResearchImageSource[]};
type MarkableSegment = {page:number;text:string;rects?:ResearchHighlightRect[]};
type MarkableSelection = Omit<ResearchSelection,'segments'> & {rects?:ResearchHighlightRect[];segments?:MarkableSegment[]};
type ResearchSession={selection:MarkableSelection|null;candidate:MarkableSelection|null;collecting:boolean;tab:Tab;result:ResearchResult|null;overview:ResearchResult|null;imageSelection:ResearchImageSelection|null;imageQuestion:string;imageMessages:ImageMessage[];imageMemory:ResearchImageSelection[];question:string;messages:Message[];note:string;documentProgress:ResearchDocumentProgress;assistantOpen:boolean;translationOpen?:boolean;translationMode?:ResearchTranslationDisplayMode;stopped?:boolean};
function sameImage(a:ResearchImageSelection,b:ResearchImageSelection) {return a.page===b.page&&Object.keys(a.region).every(key=>Math.round(a.region[key as keyof typeof a.region]*1e6)===Math.round(b.region[key as keyof typeof b.region]*1e6));}
function imageSources(images:ResearchImageSelection[]):ResearchImageSource[] {return images.map(image=>({page:image.page,region:{...image.region}}));}
function noteImageSources(note:ResearchNote):ResearchImageSource[] {return note.imageSources|| (note.imageRegion?[{page:note.page,region:note.imageRegion}]:[]);}
function errorText(error:unknown) {return error instanceof Error ? error.message : '操作未完成，请重试。';}
function formatSize(size:number) {return size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB`;}
function researchHistoryIndex(state:unknown){const value=(state as {transightResearchView?:{path?:unknown;index?:unknown}}|null)?.transightResearchView;return value?.path==='/research'&&Number.isSafeInteger(value.index)?Number(value.index):null;}
function researchHistoryState(index:number){return {...window.history.state,transightResearchView:{path:'/research',index}};}
function selectionSegments(value:MarkableSelection):MarkableSegment[] {return value.segments?.length?value.segments:[{page:value.page,text:value.text,rects:value.rects}];}
function selectedPages(value:MarkableSelection) {return [...new Set(selectionSegments(value).map(segment=>segment.page))].sort((a,b)=>a-b);}
// Page rectangles belong to local annotations, never to model request schemas.
function analysisSelection(value:MarkableSelection|null):ResearchSelection|undefined {
  return value?{page:value.page,text:value.text,...(value.context?{context:value.context}:{}),...(value.segments?{segments:value.segments.map(({page,text})=>({page,text}))}:{})}:undefined;
}
function matchingHighlight(highlights:ResearchHighlight[],selection:MarkableSelection|null) {
  if(!selection)return undefined;
  const segments=selectionSegments(selection);
  return highlights.find(highlight=>highlight.segments.length===segments.length&&highlight.segments.every((part,index)=>{
    const current=segments[index];
    return current.page===part.page&&current.text===part.text&&current.rects?.length===part.rects.length&&part.rects.every((rect,i)=>
      (['x','y','width','height'] as const).every(key=>Math.abs(rect[key]-current.rects![i][key])<.001));
  }));
}
function pageLabel(pages:number[]) {return `第 ${pages.join('、')} 页`;}
function ResearchAnswer({value,sources=[],onLocate}:{value:ResearchResult;sources?:ResearchImageSource[];onLocate:(page:number,region?:ResearchImageSelection['region'])=>void}) {
  const jump=(page:number)=>{const matches=sources.filter(source=>source.page===page);onLocate(page,matches.length===1?matches[0].region:undefined);};
  return <div className="research-result"><h3>{value.title}</h3><p className="research-answer">{value.answer}</p>{value.sections.map((section,index)=><section key={index}><h4>{section.heading}</h4><p>{section.content}</p><div className="research-citations">{section.pages.map(page=><button key={page} onClick={()=>jump(page)}>第 {page} 页 <ChevronRight size={12}/></button>)}</div></section>)}{value.citedPages.length>0&&<div className="research-citations" aria-label="原文依据">{value.citedPages.map(page=><button key={page} onClick={()=>jump(page)}>依据 · 第 {page} 页 <ChevronRight size={12}/></button>)}</div>}<small className="research-scope">{value.scope}</small></div>;
}
export default function ResearchReader({account}: {account:ReaderAccount|null}) {
  const owner = useReaderWorkspace(account?.id);
  const {preferences}=useReadingPreferences(owner);
  const [readingSettings,setReadingSettings]=useState(false),[view,setView]=useState<'library'|'reader'>('library'),[assistantOpen,setAssistantOpen]=useState(false);
  const [translationOpen,setTranslationOpen]=useState(false),[translationMode,setTranslationMode]=useState<ResearchTranslationDisplayMode>('translation'),[visiblePage,setVisiblePage]=useState(1),[wideWorkspace,setWideWorkspace]=useState(false);
  const [translationBusy,setTranslationBusy]=useState(false);
  const [translationSnapshot,setTranslationSnapshot]=useState<ResearchTranslationSnapshot>({phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''});
  const [translationPages,setTranslationPages]=useState<ResearchTranslationPage[]>([]);
  const translationActions=useRef<ResearchTranslationActions|null>(null);
  const onTranslationActionsReady=useCallback((actions:ResearchTranslationActions|null)=>{translationActions.current=actions;},[]);
  const translationPreparation=useRef<ResearchTranslationPreparationActions|null>(null);
  const onTranslationPreparationReady=useCallback((actions:ResearchTranslationPreparationActions|null)=>{translationPreparation.current=actions;},[]);
  const prepareTranslationPage=useCallback<ResearchTranslationPreparationActions['preparePage']>((page,signal,onProgress)=>{
    if(!translationPreparation.current)return Promise.reject(new Error('文献正在准备，请稍后再开始翻译。'));
    return translationPreparation.current.preparePage(page,signal,onProgress);
  },[]);
  const [sidebar,setSidebar]=useState(false);
  const workspaceRef=useRef<HTMLDivElement>(null);
  const assistantSize=useResizablePanel({ownerId:owner,mode:'research',defaultWidth:360,minWidth:320,maxWidth:760,minContentWidth:420+(wideWorkspace&&sidebar?240:0),containerRef:workspaceRef});
  const [requestedOcrPage,setRequestedOcrPage]=useState<{page:number;nonce:number}>();
  const ocrRequestNonce=useRef(0),pendingOcr=useRef<{nonce:number;resolve:(result:{success:boolean;error?:string})=>void}|null>(null);
  const cancelTranslationOcr=useCallback(()=>{pendingOcr.current?.resolve({success:false,error:'文字识别已停止。'});pendingOcr.current=null;setRequestedOcrPage(undefined);},[]);
  const requestTranslationOcr=useCallback((page:number)=>new Promise<{success:boolean;error?:string}>(resolve=>{pendingOcr.current?.resolve({success:false,error:'文字识别已停止。'});const nonce=++ocrRequestNonce.current;pendingOcr.current={nonce,resolve};setRequestedOcrPage({page,nonce});}),[]);
  const finishTranslationOcr=useCallback((result:{page:number;nonce:number;success:boolean;error?:string})=>{if(pendingOcr.current?.nonce!==result.nonce)return;pendingOcr.current.resolve(result);pendingOcr.current=null;setRequestedOcrPage(undefined);},[]);
  useEffect(()=>{const media=window.matchMedia('(min-width:1600px)'),update=()=>setWideWorkspace(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
  useEffect(()=>()=>{pendingOcr.current?.resolve({success:false,error:'已离开当前文献。'});},[]);
  const sessionRef=useRef<ResearchSession|null>(null),restoringSelection=useRef(false),sessionHydrating=useRef(false);
  useLayoutEffect(()=>{restoringSelection.current=true;},[assistantSize.width,assistantOpen,translationOpen,translationMode]);
  const [papers,setPapers] = useState<ResearchPaper[]>([]), [activeId,setActiveId] = useState(''), [file,setFile] = useState<Blob|null>(null);
  const [pages,setPages] = useState<ResearchPage[]>([]), [selection,setSelection] = useState<MarkableSelection|null>(null);
  const [collecting,setCollecting] = useState(false), [candidate,setCandidate] = useState<MarkableSelection|null>(null);
  const [highlightColor,setHighlightColor] = useState<ResearchHighlightColor>('yellow');
  const collectingRef = useRef(false);
  const [loading,setLoading] = useState(Boolean(owner)), [importing,setImporting] = useState(false), [opening,setOpening] = useState(false), [error,setError] = useState('');
  const [libraryLoadError,setLibraryLoadError]=useState(''),[retryTarget,setRetryTarget]=useState('');
  const [fileTransfer,setFileTransfer]=useState<{name:string;progress:ResearchFileProgress}|null>(null);
  const transferProgress=useCallback((name:string,progress:ResearchFileProgress)=>setFileTransfer({name,progress}),[]);
  const validURL=useRef('/research'),historyToken=useRef(0),committedHistoryIndex=useRef(0),repairingPop=useRef(false);
  const commitURL=useCallback((url:string,push:boolean)=>{validURL.current=url;if(push){committedHistoryIndex.current++;window.history.pushState(researchHistoryState(committedHistoryIndex.current),'',url);}},[]);
  const [settings,setSettings] = useState(false), [dragging,setDragging] = useState(false), [tab,setTab] = useState<Tab>('selection');
  const [busy,setBusy] = useState<ResearchAction|'vision'|null>(null), [aiError,setAIError] = useState(''), [result,setResult] = useState<ResearchResult|null>(null), [overview,setOverview] = useState<ResearchResult|null>(null);
  const [imageSelection,setImageSelection] = useState<ResearchImageSelection|null>(null), [imageQuestion,setImageQuestion] = useState(''), [imageMessages,setImageMessages] = useState<ImageMessage[]>([]);
  const imageRef = useRef<ResearchImageSelection|null>(null), imageRevision = useRef(0), imageQuestionRevision = useRef(0);
  const [imageMemory,setImageMemory] = useState<ResearchImageSelection[]>([]);
  const [question,setQuestion] = useState(''), [messages,setMessages] = useState<Message[]>([]), [note,setNote] = useState('');
  const [documentProgress,setDocumentProgress] = useState<ResearchDocumentProgress>({phase:'idle',completed:0,total:0});
  const [pendingQuestion,setPendingQuestion] = useState('');
  const documentMemory = useRef<ResearchDocumentMemory>(new Map());
  const activeAction = useRef<ResearchAction|'vision'|null>(null);
  const lastDocumentAction = useRef<'overview'|'question'>('overview');
  const questionRevision = useRef(0);
  const [removeId,setRemoveId] = useState(''), [saving,setSaving] = useState(0), [saveError,setSaveError] = useState(''), [toast,setToast] = useState('');
  const [requestedPage,setRequestedPage] = useState<{page:number;nonce:number;region?:ResearchImageSelection['region']}>();
  const inputRef = useRef<HTMLInputElement>(null), openToken = useRef(0), activeRef = useRef(''), controller = useRef<AbortController|null>(null), writes = useRef<Promise<void>>(Promise.resolve()), writeFailed = useRef(false), chatEnd = useRef<HTMLDivElement>(null);
  const pendingPatches=useRef<Array<{id:string;plan:ResearchPaperUpdatePlan}>>([]);
  const writeGeneration=useRef(0),resumeNavigationSync=useRef<()=>void>(()=>{}),requestNavigationSync=useRef<()=>void>(()=>{});
  const papersRef=useRef(papers),cloudOwner=useRef(owner);
  useLayoutEffect(()=>{papersRef.current=papers;cloudOwner.current=owner;},[papers,owner]);
  const [editingNote,setEditingNote]=useState<{entry:ResearchNote;content:string;base:ResearchCloudPaper}|null>(null);
  const applyPaper=useCallback((saved:ResearchPaper)=>{papersRef.current=papersRef.current.map(value=>value.id===saved.id?((value as ResearchCloudPaper).revision>(saved as ResearchCloudPaper).revision?value:saved):value);setPapers(papersRef.current);},[]);
  const paper = papers.find(value => value.id === activeId);
  const cancelAI = useCallback(() => {controller.current?.abort(); controller.current=null;activeAction.current=null;setBusy(null);setPendingQuestion('');setDocumentProgress(value=>value.phase==='reading'||value.phase==='preparing'?{...value,phase:'cancelled',message:'已读页面已保留，下次继续。'}:value);}, []);
  const clearImage = useCallback(() => {if(activeAction.current==='vision')cancelAI();imageRevision.current++;imageQuestionRevision.current++;imageRef.current=null;setImageMemory([]);setImageSelection(null);setImageQuestion('');setImageMessages([]);setAIError('');},[cancelAI]);
  const clearSelection = useCallback(() => {if(activeAction.current==='translate'||activeAction.current==='explain')cancelAI();collectingRef.current=false;setCollecting(false);setCandidate(null);setSelection(null);setResult(null);setAIError('');},[cancelAI]);
  const resetAI = useCallback(() => {setEditingNote(null);cancelAI();clearSelection();clearImage();cancelTranslationOcr();setTranslationOpen(false);setTranslationMode('translation');setTranslationPages([]);setTranslationSnapshot({phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''});setOverview(null);setMessages([]);questionRevision.current++;setQuestion('');setNote('');setDocumentProgress({phase:'idle',completed:0,total:0});}, [cancelAI,clearSelection,clearImage,cancelTranslationOcr,setEditingNote]);
  function detachImage() {cancelAI();imageRevision.current++;imageRef.current=null;setImageSelection(null);setAIError('');}
  function editQuestion(value:string) {questionRevision.current++;setQuestion(value);}
  function editImageQuestion(value:string) {imageQuestionRevision.current++;setImageQuestion(value);}
  const refresh = useCallback(async () => {try{const found=await listResearchPapers(owner);papersRef.current=found;setPapers(found);setLibraryLoadError('');return found;}catch(failure){setLibraryLoadError(errorText(failure));throw failure;}}, [owner]);
  const queuePatch = useCallback((id:string, patch:ResearchPaperPatch, baseline?:ResearchCloudPaper) => {
    const base=baseline||papersRef.current.find(value=>value.id===id) as ResearchCloudPaper|undefined;
    if(!base)return Promise.reject(new Error('文献记录尚未载入，请重新读取后保存。'));
    const entry={id,plan:prepareResearchPaperUpdate(base,patch)};writeGeneration.current++;pendingPatches.current.push(entry);setSaving(value=>value+1);
    const job=writes.current.then(async()=>{
      if(writeFailed.current)throw new Error('仍有内容等待重新保存，请先处理保存提示。');
      const saved=await applyResearchPaperUpdate(owner,id,entry.plan);
      pendingPatches.current=pendingPatches.current.filter(value=>value!==entry);
      if(cloudOwner.current===owner)applyPaper(saved);
    });
    writes.current=job.catch(failure=>{if(cloudOwner.current===owner){writeFailed.current=true;setSaveError(errorText(failure));}}).finally(()=>{if(cloudOwner.current===owner)setSaving(value=>Math.max(0,value-1));});
    return job;
  }, [owner,applyPaper]);
  async function retryPending() {
    await writes.current;setSaving(value=>value+1);setSaveError('');writeFailed.current=false;
    const job=(async()=>{while(pendingPatches.current.length){const entry=pendingPatches.current[0];const saved=await applyResearchPaperUpdate(owner,entry.id,entry.plan);pendingPatches.current.shift();applyPaper(saved);}})();
    writes.current=job.catch(failure=>{writeFailed.current=true;setSaveError(errorText(failure));}).finally(()=>setSaving(value=>Math.max(0,value-1)));
    await writes.current;
  }
  async function discardPending() {
    await writes.current;setSaving(value=>value+1);
    try{await refresh();pendingPatches.current=[];writeFailed.current=false;setSaveError('');setToast('已读取本机最新记录，当前笔记草稿仍保留。');}catch(failure){setSaveError(errorText(failure));}finally{setSaving(value=>Math.max(0,value-1));}
  }
  const finishPending = useCallback(async()=>{await writes.current;return !writeFailed.current;}, []);
  useEffect(()=>{sessionRef.current={selection,candidate,collecting,tab,result,overview,imageSelection,imageQuestion,imageMessages:imageMessages.slice(-20),imageMemory,question:question||pendingQuestion,messages:messages.slice(-20),note,documentProgress,assistantOpen,translationOpen,translationMode};},[selection,candidate,collecting,tab,result,overview,imageSelection,imageQuestion,imageMessages,imageMemory,question,pendingQuestion,messages,note,documentProgress,assistantOpen,translationOpen,translationMode]);
  const storeSession=useCallback((remember=true)=>{const id=activeRef.current,current=sessionRef.current;if(!id||!current||sessionHydrating.current)return;const stopped=!!controller.current;const snapshot:ResearchSession={...current,question:current.question||pendingQuestion,...(stopped?{stopped:true,documentProgress:{...current.documentProgress,phase:'cancelled' as const,message:'操作已停止，可继续提问或重新生成。'}}:{})};if(remember)setWorkspaceSession(owner,'research',id,id,snapshot);void saveLocalReaderSession(owner,'research',id,id,snapshot).catch(()=>setSaveError('问答草稿暂未保存到本机，请检查存储空间。'));},[owner,pendingQuestion]);
  useEffect(()=>{const timer=setTimeout(()=>storeSession(false),500);return()=>clearTimeout(timer);},[storeSession,activeId,selection,candidate,collecting,tab,result,overview,imageSelection,imageQuestion,imageMessages,imageMemory,question,messages,note,assistantOpen,translationOpen,translationMode]);
  const restoreSession=useCallback(async(id:string)=>{sessionHydrating.current=true;const saved=getWorkspaceSession<ResearchSession>(owner,'research',id,id)||await loadLocalReaderSession<ResearchSession>(owner,'research',id,id).catch(()=>undefined);sessionHydrating.current=false;if(!saved||activeRef.current!==id)return;restoringSelection.current=true;setSelection(saved.selection);setCandidate(saved.candidate);collectingRef.current=saved.collecting;setCollecting(saved.collecting);setTab(saved.tab);setResult(saved.result);setOverview(saved.overview);imageRef.current=saved.imageSelection;setImageSelection(saved.imageSelection);setImageQuestion(saved.imageQuestion);setImageMessages(saved.imageMessages);setImageMemory(saved.imageMemory);setQuestion(saved.question);setMessages(saved.messages);setNote(saved.note);setDocumentProgress(saved.documentProgress);setAssistantOpen(saved.assistantOpen);setTranslationOpen(saved.translationOpen||false);setTranslationMode(saved.translationMode||'translation');if(saved.stopped)setAIError('上次操作已停止，已完成的回答和草稿仍保留。');},[owner]);
  const leaveWorkspace=useCallback(async()=>{if(!await finishPending())return false;storeSession();++openToken.current;cancelAI();cancelTranslationOcr();setOpening(false);return true;},[finishPending,storeSession,cancelAI,cancelTranslationOcr]);
  const openPaper = useCallback(async(id:string,push=true,fromHistory=false)=>{
    if(!await leaveWorkspace())return false;
    const destination='/research?paper='+encodeURIComponent(id);
    const token=++openToken.current;setError('');setRetryTarget('');setOpening(true);
    try {const current=await getResearchPaper(owner,id);if(token!==openToken.current||window.location.pathname!=='/research')return false;if(id===activeRef.current&&file){applyPaper(current);setView('reader');void queuePatch(id,{lastOpenedAt:Date.now()}).catch(()=>{});commitURL(destination,push);return true;}let blob:Blob|null=null;try{blob=await readResearchFile(owner,id,{onProgress:progress=>{if(token===openToken.current)transferProgress(current.title,progress);}});}catch(failure){if(current.fileAvailable||current.localFileAvailable!==false)throw failure;}if(token!==openToken.current||window.location.pathname!=='/research')return false;resetAI();applyPaper(current);setPages([]);setRequestedPage(undefined);activeRef.current=id;setActiveId(id);setFile(blob);await restoreSession(id);if(!blob){setTab('notes');setAssistantOpen(true);}setView('reader');void queuePatch(id,{lastOpenedAt:Date.now()}).catch(()=>{});commitURL(destination,push);return true;}
    catch(failure){if(token===openToken.current&&window.location.pathname==='/research'){setError(errorText(failure));setRetryTarget(id);if(!fromHistory)window.history.replaceState(researchHistoryState(committedHistoryIndex.current),'',validURL.current);}return false;}
    finally{if(token===openToken.current){setOpening(false);setFileTransfer(null);}}
  },[owner,resetAI,leaveWorkspace,restoreSession,queuePatch,commitURL,applyPaper,file,transferProgress]);
  const openPaperRef=useRef(openPaper);useEffect(()=>{openPaperRef.current=openPaper;},[openPaper]);
  const invalidateOpening=useCallback(()=>{++openToken.current;},[]);
  useEffect(()=>{let alive=true;if(!owner)return;void listResearchPapers(owner).then(found=>{if(!alive||window.location.pathname!=='/research')return;papersRef.current=found;setPapers(found);setLibraryLoadError('');const target=new URLSearchParams(window.location.search).get('paper');if(target){if(found.some(paper=>paper.id===target))void openPaperRef.current(target,false);else{setError('本机文献库中未找到这篇文献，请重新导入原始 PDF。');setRetryTarget(target);window.history.replaceState({},'','/research');}}}).catch(failure=>{if(alive)setLibraryLoadError(errorText(failure));}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;invalidateOpening();controller.current?.abort();};},[owner,invalidateOpening]);
  const leaveRef=useRef(leaveWorkspace);useEffect(()=>{leaveRef.current=leaveWorkspace;},[leaveWorkspace]);
  const storeSessionRef=useRef(storeSession);useEffect(()=>{storeSessionRef.current=storeSession;},[storeSession]);
  useEffect(()=>()=>{storeSessionRef.current();controller.current?.abort();},[owner]);
  useEffect(()=>{committedHistoryIndex.current=researchHistoryIndex(window.history.state)??0;window.history.replaceState(researchHistoryState(committedHistoryIndex.current),'',window.location.href);const back=async(event:PopStateEvent)=>{if(repairingPop.current){repairingPop.current=false;return;}if(window.location.pathname!=='/research')return;const token=++historyToken.current,id=new URLSearchParams(window.location.search).get('paper'),previousIndex=committedHistoryIndex.current,targetIndex=researchHistoryIndex(event.state),previousURL=validURL.current;const restorePrevious=()=>{if(targetIndex!==null&&targetIndex!==previousIndex){repairingPop.current=true;window.history.go(previousIndex-targetIndex);}else window.history.replaceState(researchHistoryState(previousIndex),'',previousURL);};if(!await leaveRef.current()){if(token===historyToken.current&&window.location.pathname==='/research'){restorePrevious();setError('阅读记录尚未保存，请重试保存后再切换页面。');}return;}if(token!==historyToken.current||window.location.pathname!=='/research')return;if(id){if(!await openPaperRef.current(id,false,true)){restorePrevious();return;}}else{restoringSelection.current=true;setView('library');setError('');setRetryTarget('');validURL.current='/research';requestNavigationSync.current();}committedHistoryIndex.current=targetIndex??previousIndex;};window.addEventListener('popstate',back);return()=>window.removeEventListener('popstate',back);},[]);
  useEffect(()=>{
    if(!owner)return;let alive=true,refreshing=false,requested=false,libraryRequested=false,timer:ReturnType<typeof setTimeout>|undefined;
    const available=()=>alive&&document.visibilityState==='visible'&&window.location.pathname==='/research';
    const blocked=()=>pendingPatches.current.length>0||writeFailed.current;
    const removed=()=>{const id=activeRef.current;if(id)clearWorkspaceMaterial(owner,'research',id);++openToken.current;resetAI();activeRef.current='';setActiveId('');setFile(null);setPages([]);setView('library');validURL.current='/research';window.history.replaceState({},'','/research');setToast('这篇文献已在另一标签页移除。');libraryRequested=true;requested=true;};
    // Focus and visibility often arrive together. One short, event-only delay
    // combines them without scheduling any reads while the reader sits idle.
    const schedule=()=>{if(!requested||refreshing||timer!==undefined||!available()||blocked())return;timer=setTimeout(()=>{timer=undefined;void synchronize();},150);};
    const synchronize=async()=>{
      if(refreshing||!requested||!available()||blocked())return;
      refreshing=true;requested=false;const readLibrary=libraryRequested;libraryRequested=false;const id=new URLSearchParams(window.location.search).get('paper')||'',generation=writeGeneration.current,openingToken=openToken.current;
      const current=()=>alive&&cloudOwner.current===owner&&available()&&generation===writeGeneration.current&&!blocked()&&openingToken===openToken.current&&id===(new URLSearchParams(window.location.search).get('paper')||'');
      try{if(id&&!readLibrary){const saved=await getResearchPaper(owner,id);if(!current()){requested=true;return;}applyPaper(saved);}else{const found=await listResearchPapers(owner);if(!current()){requested=true;libraryRequested ||= readLibrary;return;}papersRef.current=found;setPapers(found);if(id){const saved=found.find(paper=>paper.id===id);if(saved)applyPaper(saved);else removed();}}setLibraryLoadError('');}catch(failure){if(current()){if(id&&(failure as {status?:number}).status===404)removed();else setLibraryLoadError(errorText(failure));}}finally{refreshing=false;schedule();}
    };
    const changed=()=>{requested=true;schedule();};
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('transight-research-library'):null;
    if(channel)channel.onmessage=event=>{const change=event.data as {owner?:string;id?:string;deleted?:boolean;revision?:number};if(change.owner!==owner||!change.id)return;const known=papersRef.current.find(paper=>paper.id===change.id) as ResearchCloudPaper|undefined;if(!change.deleted&&Number.isSafeInteger(change.revision)&&known&&known.revision>=change.revision!)return;libraryRequested=true;changed();};
    const stopMerge=subscribeLocalData(event=>{if(event.workspace===owner&&event.key===archiveMergeKey){libraryRequested=true;changed();}});
    resumeNavigationSync.current=schedule;requestNavigationSync.current=changed;
    window.addEventListener('focus',changed);window.addEventListener('online',changed);document.addEventListener('visibilitychange',changed);
    return()=>{alive=false;if(timer!==undefined)clearTimeout(timer);resumeNavigationSync.current=()=>{};requestNavigationSync.current=()=>{};stopMerge();channel?.close();window.removeEventListener('focus',changed);window.removeEventListener('online',changed);document.removeEventListener('visibilitychange',changed);};
  },[owner,resetAI,applyPaper]);
  // An event received during a queued write remains requested until the write
  // finishes. Conflicts stay blocked until the user resolves the saved draft.
  useEffect(()=>{resumeNavigationSync.current();},[saving,saveError]);
  async function returnToLibrary(){if(!await leaveWorkspace())return;restoringSelection.current=true;setView('library');setError('');setRetryTarget('');commitURL('/research',true);void refresh().catch(()=>{});}
  useEffect(()=>{const changed=()=>{cancelAI();setResult(null);setOverview(null);setAIError('');setDocumentProgress({phase:'idle',completed:0,total:0});};window.addEventListener(AI_CONNECTION_CHANGED,changed);const stop=watchAIConnectionRevision(account?.id,changed);return()=>{window.removeEventListener(AI_CONNECTION_CHANGED,changed);stop();};},[account?.id,cancelAI]);

  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),3500);return()=>clearTimeout(timer);},[toast]);
  useEffect(()=>{chatEnd.current?.scrollIntoView({block:'nearest',behavior:'smooth'});},[messages,busy]);
  useEffect(()=>{const beforeUnload=(event:BeforeUnloadEvent)=>{if(saving||saveError){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',beforeUnload);return()=>window.removeEventListener('beforeunload',beforeUnload);},[saving,saveError]);
  async function importFiles(files:File[]) {
    if(importing||!owner||!files.length)return;setImporting(true);setError('');let first='';const failures:string[]=[];
    for(const document of files){try{const saved=await importResearchPaper(owner,document,{onProgress:progress=>transferProgress(document.name,progress)});first ||= saved.id;}catch(failure){failures.push(`${document.name}：${errorText(failure)}`);}}
    try{await refresh();if(first)await openPaper(first);}catch(failure){failures.push(errorText(failure));}
    setError(failures.join('\n'));setFileTransfer(null);setImporting(false);if(inputRef.current)inputRef.current.value='';
  }
  async function retryFileUpload(id:string){
    const current=papersRef.current.find(value=>value.id===id);if(!current)return;
    try{setError('');await syncResearchPaperFile(owner,id,{onProgress:progress=>transferProgress(current.title,progress)});await refresh();setToast('PDF 原文件已保存在本机。');}catch(failure){setError(errorText(failure));}finally{setFileTransfer(null);}
  }
  const onReady=useCallback((info:{title:string;pageCount:number;pages:ResearchPage[];translationPages?:ResearchTranslationPage[]})=>{setPages(info.pages);setTranslationPages(info.translationPages||info.pages);const id=activeRef.current;if(id)void queuePatch(id,{...(info.title&&info.title!=='科研文献'?{extractedTitle:info.title}:{}),pageCount:info.pageCount}).catch(()=>{});},[queuePatch]);
  const onPageChange=useCallback((page:number)=>{setVisiblePage(page);const id=activeRef.current;if(id)void queuePatch(id,{page}).catch(()=>{});},[queuePatch]);
  const onSelection=useCallback((value:MarkableSelection|null)=>{
    // A pinned excerpt survives page rendering. New drag events only replace
    // the candidate; committing is explicit so one drag never adds many copies.
    if(restoringSelection.current&&!value)return;if(value){restoringSelection.current=false;setAssistantOpen(true);}
    if(collectingRef.current&&!value)return;
    if(imageRef.current&&!value&&!selection)return;
    if(activeAction.current==='translate'||activeAction.current==='explain')cancelAI();setResult(null);
    if(collectingRef.current)setCandidate(value);else{setSelection(value);setCandidate(null);}
    if(value){setAIError('');setTab('selection');}
  },[cancelAI,selection]);
  const onImageSelection=useCallback((value:ResearchImageSelection|null)=>{
    // Viewer selections are transient across page renders. The document's image
    // conversation and its last attachment are independent of that geometry.
    if(!value)return;
    clearSelection();imageRevision.current++;imageRef.current=value;setImageSelection(value);setTab('selection');setAssistantOpen(true);
  },[clearSelection]);
  const locate=useCallback((page:number,region?:ResearchImageSelection['region'])=>{if(!file){setToast('请先导入同一份原始 PDF，再定位这条笔记的原文。');return;}setRequestedPage(previous=>({page,region,nonce:(previous?.nonce||0)+1}));},[file]);
  function startCollecting() {
    if(!selection)return;
    collectingRef.current=true;setCollecting(true);setCandidate(null);setAIError('');
    setSelection({...selection,segments:selectionSegments(selection)});
  }
  function finishCollecting() {
    collectingRef.current=false;setCollecting(false);setCandidate(null);setAIError('');
  }
  function addCandidate() {
    if(!selection||!candidate)return;
    const current=selectionSegments(selection);
    if(current.some(segment=>segment.page===candidate.page&&segment.text===candidate.text)){setAIError('这段原文已在选文中，无需重复加入。');return;}
    const segments=[...current,{page:candidate.page,text:candidate.text,rects:candidate.rects}].sort((a,b)=>a.page-b.page);
    const text=segments.map(segment=>segment.text).join('\n\n');
    if(segments.length>researchLimits.selectionSegments||text.length>researchLimits.selectionCharacters){setAIError('一次最多接续 8 段、12000 字符，请先翻译或保存当前选文。');return;}
    cancelAI();setSelection({page:segments[0].page,text,segments});setCandidate(null);setResult(null);setAIError('');
  }
  async function runAI(action:ResearchAction,textOnly=false) {
    if(!paper||!pages.length||busy)return;
    if((action==='translate'||action==='explain')&&(!selection||candidate))return;
    if(action==='question'&&!question.trim())return;
    const currentPaper=paper.id, abort=new AbortController();controller.current?.abort();controller.current=abort;activeAction.current=action;setBusy(action);setAIError('');
    const wholeDocument=action==='overview'||action==='question';
    if(wholeDocument)lastDocumentAction.current=action;
    const submittedQuestion=question, asked=question.trim();
    const submittedRevision=action==='question'?++questionRevision.current:questionRevision.current;
    if(action==='question'){setQuestion('');setPendingQuestion(asked);}
    if(wholeDocument&&textOnly)setDocumentProgress(value=>({...value,phase:'text-only',message:undefined}));
    const restoreQuestion=()=>{if(action==='question'&&currentPaper===activeRef.current&&submittedRevision===questionRevision.current)setQuestion(current=>current||submittedQuestion);};
    try {
      const visual=wholeDocument&&!textOnly&&file?await prepareResearchDocument({owner,paperId:currentPaper,title:paper.title,file,pageCount:pages.length,nativePages:pages,signal:abort.signal,memory:documentMemory.current,onProgress:progress=>{if(currentPaper===activeRef.current&&controller.current===abort&&!abort.signal.aborted)setDocumentProgress(progress);}}):undefined;
      if(abort.signal.aborted||currentPaper!==activeRef.current)return;
      const body=JSON.stringify({action,title:paper.title,pages,selection:analysisSelection(selection),...(visual?{visualPages:visual.pages}:{}),...(action==='question'?{question:asked,history:messages.slice(-5).flatMap(message=>[{role:'user',content:message.question},{role:'assistant',content:message.result.answer.slice(0,6000)}])}:{})});
      if(new TextEncoder().encode(body).length>researchLimits.requestBytes)throw new Error('本次文献内容超过分析容量，请拆分文献后重试。已读取的图文信息仍保留。');
      const response=await assistResearchFetch('/api/research',{method:'POST',headers:{'Content-Type':'application/json','X-Reading-Owner':owner,...(visual?{'X-Research-Cache-Key':visual.cacheKey}:{})},signal:abort.signal,body});
      const data=await readerJSON(response,'AI 未返回有效结果，请重试。') as {result?:ResearchResult;error?:string};
      if(!response.ok||!data.result)throw new Error(data.error||'AI 未返回有效结果，请重试。');
      if(abort.signal.aborted||currentPaper!==activeRef.current)return;
      if(action==='question')setMessages(values=>[...values,{id:crypto.randomUUID(),question:asked,result:data.result!}]);
      else if(action==='overview')setOverview(data.result);else setResult(data.result);
    }catch(failure){if(!abort.signal.aborted&&currentPaper===activeRef.current){restoreQuestion();setAIError(errorText(failure));}}
    finally{if(abort.signal.aborted)restoreQuestion();if(controller.current===abort){controller.current=null;activeAction.current=null;setBusy(null);setPendingQuestion('');}}
  }
  async function saveHighlight(createdAt:number) {
    if(!paper||!paper.pageCount||!selection||candidate||saving||saveError)return;
    const segments=selectionSegments(selection);
    if(segments.some(segment=>!segment.rects?.length))return;
    const existing=matchingHighlight(paper.highlights||[],selection);
    if(!existing&&(paper.highlights?.length||0)>=2000){setAIError('当前文献已保存 2000 条高亮，请在笔记中删除部分标记后再添加。');return;}
    const nativeSelection=window.getSelection();
    const ranges=Array.from({length:nativeSelection?.rangeCount||0},(_,index)=>{
      const range=nativeSelection!.getRangeAt(index);
      return {start:range.startContainer,startOffset:range.startOffset,end:range.endContainer,endOffset:range.endOffset};
    });
    const highlight:ResearchHighlight={id:existing?.id||crypto.randomUUID(),color:highlightColor,quote:selection.text,createdAt:existing?.createdAt??createdAt,segments:segments.map(segment=>({...segment,rects:segment.rects!.map(rect=>({...rect}))})) as ResearchHighlightSegment[]};
    const highlights=existing?(paper.highlights||[]).map(value=>value.id===existing.id?highlight:value):[highlight,...(paper.highlights||[])];
    try{await queuePatch(paper.id,{highlights});if(activeRef.current===paper.id){
      const current=window.getSelection();
      if(ranges.length&&current?.rangeCount===ranges.length&&ranges.every((saved,index)=>{
        const range=current.getRangeAt(index);
        return range.startContainer===saved.start&&range.startOffset===saved.startOffset&&range.endContainer===saved.end&&range.endOffset===saved.endOffset;
      }))current.removeAllRanges();
      setToast(existing?'高亮颜色已更新':'已添加高亮，可在笔记中查看或删除');
    }}catch{}
  }
  async function saveNote(createdAt:number,includeAnalysis=false,quoteOnly=false) {
    if(!paper||candidate||(!note.trim()&&!selection))return;
    const submittedNote=note;
    const analysisText=result?[result.answer,...result.sections.map(section=>section.heading+'\n'+section.content+(section.pages.length?'\n原文：第 '+section.pages.join('、')+' 页':''))].join('\n\n'):'';
    const sourcePages=selection?selectedPages(selection):[paper.page||1];
    const entry:ResearchNote={id:crypto.randomUUID(),page:sourcePages[0],...(sourcePages.length>1?{pages:sourcePages}:{}),quote:selection?.text||'',content:includeAnalysis?analysisText:quoteOnly?'':note.trim(),createdAt};
    try{await queuePatch(paper.id,{notes:[entry,...paper.notes]});if(!includeAnalysis&&!quoteOnly)setNote(current=>current===submittedNote?'':current);setToast('已加入阅读笔记');}catch{}
  }
  async function saveEditedNote(){
    if(!paper||!editingNote)return;const pending=editingNote;
    const updated={...pending.entry,content:pending.content};
    try{await queuePatch(paper.id,{notes:pending.base.notes.map(value=>value.id===updated.id?updated:value)},pending.base);setEditingNote(null);setToast('笔记已保存在本机。');}catch{}
  }
  async function runVision() {
    if(!paper||!imageSelection||busy)return;
    const currentPaper=paper.id, selected=imageSelection, selectedRevision=imageRevision.current;
    const previous=imageMemory.filter(image=>!sameImage(image,selected)).slice(-2);
    const attachments=[...previous,selected], contextLimit=Math.min(8000,Math.floor(16000/attachments.length));
    const describe=(image:ResearchImageSelection)=>({page:image.page,image:{dataUrl:image.dataUrl,width:image.width,height:image.height,region:image.region},context:(pages.find(value=>value.page===image.page)?.text||'').slice(0,contextLimit)});
    const current=describe(selected);
    const submitted=imageQuestion, asked=imageQuestion.trim()||'请结合附近正文解读这张图，说明图中信息、主要趋势与可支持的结论。';
    const history=imageMessages.slice(-3).flatMap(message=>[
      {role:'user',content:(`问题关联图像：${pageLabel([...new Set(message.sources.map(source=>source.page))])}。\n${message.question}`).slice(0,1300)},
      {role:'assistant',content:[message.result.answer,...message.result.sections.map(section=>`${section.heading}（${pageLabel(section.pages)}）：${section.content}`)].join('\n').slice(0,2500)},
    ]);
    const body=JSON.stringify({title:paper.title,...current,previousImages:previous.map(describe),question:asked,history});
    const imageBytes=attachments.reduce((total,image)=>{const encoded=image.dataUrl.slice(image.dataUrl.indexOf(',')+1);return total+encoded.length/4*3-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);},0);
    if(imageBytes>researchVisionLimits.imageBytes||new TextEncoder().encode(body).length>researchVisionLimits.requestBytes){setAIError('本轮图像总量过大，请缩小新选区，或清空图表对话后单独解读。已有回答仍保留。');return;}
    const submittedRevision=++imageQuestionRevision.current, abort=new AbortController();
    controller.current?.abort();controller.current=abort;activeAction.current='vision';setBusy('vision');setAIError('');setImageQuestion('');
    const restore=()=>{if(activeRef.current===currentPaper&&imageRevision.current===selectedRevision&&imageQuestionRevision.current===submittedRevision)setImageQuestion(value=>value||submitted);};
    try {
      const response=await assistResearchFetch('/api/research/vision',{method:'POST',headers:{'Content-Type':'application/json'},signal:abort.signal,body});
      const data=await readerJSON(response,'图片解读未返回有效结果，请重试。') as {result?:ResearchResult;error?:string};
      if(!response.ok||!data.result)throw new Error(data.error||'图片解读未返回有效结果，请重试。');
      if(abort.signal.aborted||activeRef.current!==currentPaper||imageRevision.current!==selectedRevision)return;
      setImageMemory(attachments);
      setImageMessages(values=>[...values,{id:crypto.randomUUID(),question:asked,result:data.result!,sources:imageSources(attachments)}]);
    } catch(failure) {if(!abort.signal.aborted&&activeRef.current===currentPaper&&imageRevision.current===selectedRevision){restore();setAIError(errorText(failure));}}
    finally {if(abort.signal.aborted)restore();if(controller.current===abort){controller.current=null;activeAction.current=null;setBusy(null);}}
  }
  async function saveImageNote(message:ImageMessage,createdAt:number) {
    if(!paper)return;
    const sources=message.sources, sourcePages=[...new Set(sources.map(source=>source.page))].sort((a,b)=>a-b);
    const content=['提问：'+message.question,message.result.answer,...message.result.sections.map(section=>section.heading+'\n'+section.content),message.result.scope].join('\n\n');
    const entry:ResearchNote={id:crypto.randomUUID(),page:sourcePages[0],...(sourcePages.length>1?{pages:sourcePages}:{}),quote:'图表选区 · '+pageLabel(sourcePages),...(sources.length===1?{imageRegion:{...sources[0].region}}:{}),imageSources:sources.map(source=>({page:source.page,region:{...source.region}})),content,createdAt};
    try {await queuePatch(paper.id,{notes:[entry,...paper.notes]});setToast('图表解读已加入阅读笔记');}catch{}
  }
  async function removePaper() {
    if(!removeId)return;const id=removeId;setRemoveId('');
    try{await writes.current;if(writeFailed.current)return;if(id===activeRef.current)cancelAI();if(id===activeRef.current){cancelTranslationOcr();setTranslationOpen(false);}await deleteResearchPaper(owner,id,(papersRef.current.find(value=>value.id===id) as ResearchCloudPaper|undefined)?.revision);await deleteResearchTranslationCache(owner,id);await deleteResearchOcrCache(owner,id);await deleteResearchDocumentCache(owner,id);for(const key of documentMemory.current.keys()){const scope=JSON.parse(key) as string[];if(scope[0]===owner&&scope[1]===id)documentMemory.current.delete(key);}clearWorkspaceMaterial(owner,'research',id);if(id===activeRef.current){++openToken.current;resetAI();activeRef.current='';setActiveId('');setFile(null);setPages([]);}await refresh();if(id===activeId){setView('library');validURL.current='/research';window.history.replaceState({},'','/research');}}
    catch(failure){setError(errorText(failure));}
  }
  function exportNotes() {
    if(!paper)return;
    const highlights=(paper.highlights||[]).map(value=>`## 高亮 · ${pageLabel([...new Set(value.segments.map(segment=>segment.page))])} · ${highlightColors.find(color=>color.value===value.color)?.label}\n\n> ${value.quote.replace(/\n/g,'\n> ')}\n`).join('\n');
    const content=`# ${paper.title}\n\n`+highlights+paper.notes.map(value=>`## ${pageLabel(value.pages||[value.page])}\n\n${noteImageSources(value).map(({page,region})=>'第 '+page+' 页图表区域（页面比例）：左 '+Math.round(region.x*100)+'%，上 '+Math.round(region.y*100)+'%，宽 '+Math.round(region.width*100)+'%，高 '+Math.round(region.height*100)+'%。\n\n').join('')}${value.quote?'> '+value.quote.replace(/\n/g,'\n> ')+'\n\n':''}${value.content}\n`).join('\n');
    const url=URL.createObjectURL(new Blob([content],{type:'text/markdown;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=paper.name.replace(/\.pdf$/i,'')+'-阅读笔记.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const textTooLarge=pages.some(value=>value.text.length>100000)||pages.reduce((total,value)=>total+value.text.length,0)>2000000;
  const hasText=!textTooLarge&&pages.some(value=>value.text.trim());
  const canAnalyzeDocument=!textTooLarge&&pages.length>0&&!!file;
  const savedHighlight=matchingHighlight(paper?.highlights||[],selection);
  const canHighlight=!!paper?.pageCount&&!!selection&&!candidate&&selectionSegments(selection).every(segment=>!!segment.rects?.length);
  const readingDocument=(busy==='overview'||busy==='question')&&(documentProgress.phase==='reading'||documentProgress.phase==='preparing');
  const progressNotice=busy&&(!readingDocument||(tab!=='overview'&&tab!=='question'))?<div className="research-ai-progress" role="status"><LoaderCircle size={17} className="animate-spin"/><span>{readingDocument?'正在读取全文图文…':busy==='translate'?'正在翻译选文…':busy==='explain'?'正在解读所选内容…':busy==='overview'?'正在整理全文要点…':busy==='vision'?'正在解读图表…':'正在结合文献回答…'}</span><button onClick={cancelAI}>取消</button></div>:null;
  const errorNotice=aiError&&!(documentProgress.phase==='error'&&documentProgress.message===aiError&&(tab==='overview'||tab==='question'))?<div className="research-ai-error" role="alert">{aiError}</div>:null;
  const showImages=!selection&&Boolean(imageSelection||imageMessages.length);
  const nextImages=imageSelection?[...imageMemory.filter(image=>!sameImage(image,imageSelection)).slice(-2),imageSelection]:[];
  return <main className="research-app" onKeyDown={event=>{if(event.key!=='Escape'||settings||readingSettings||document.querySelector('[role="dialog"][data-state="open"], .rpv-more-tools[open], .rpv-outline-panel, .rpv-region-instruction'))return;if(sidebar){setSidebar(false);event.stopPropagation();}else if(assistantOpen){setAssistantOpen(false);event.stopPropagation();}}} onDragOver={event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();setDragging(true);}}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDragging(false);}} onDrop={event=>{event.preventDefault();setDragging(false);void importFiles(Array.from(event.dataTransfer.files));}}>
    <ReaderAppHeader mode="research" account={account} onSettings={()=>setReadingSettings(true)} onAI={()=>setSettings(true)} onImport={()=>inputRef.current?.click()} beforeNavigate={leaveWorkspace}/>
    <input hidden type="file" accept=".pdf,application/pdf" multiple ref={inputRef} aria-label="导入科研PDF" onChange={event=>void importFiles(Array.from(event.target.files||[]))}/>
    {error&&<div className="research-banner" role="alert"><span>{error}</span>{retryTarget&&<Button size="sm" variant="outline" disabled={opening} onClick={()=>void openPaper(retryTarget)}>重试打开</Button>}<button aria-label="关闭提示" onClick={()=>setError('')}><X size={16}/></button></div>}
    {fileTransfer&&<div className="research-file-transfer" role="status"><LoaderCircle size={15} className="animate-spin"/><span>{fileTransfer.progress.stage==='uploading'?'正在保存到本机':fileTransfer.progress.stage==='downloading'?'正在读取本机文件':'正在校验原文件'} · {fileTransfer.name}</span><progress aria-label="PDF 文件传输进度" value={fileTransfer.progress.completedBytes} max={Math.max(1,fileTransfer.progress.totalBytes)}/><small>{Math.round(fileTransfer.progress.completedBytes/Math.max(1,fileTransfer.progress.totalBytes)*100)}%</small></div>}
    {saveError&&<div className="research-banner" role="alert">本机保存未完成：{saveError}。当前草稿保留在页面中。<Button size="sm" variant="outline" onClick={()=>void retryPending()} disabled={saving>0}>重试保存</Button><Button size="sm" variant="outline" onClick={()=>void discardPending()} disabled={saving>0}>放弃未提交修改并读取本机记录</Button></div>}
    {view==='library'&&<ResearchLibrary owner={owner} papers={papers} loading={loading} opening={opening} error={libraryLoadError} onRetry={()=>{setLibraryLoadError('');setLoading(true);void refresh().catch(()=>{}).finally(()=>setLoading(false));}} onOpen={id=>void openPaper(id)} onImport={()=>inputRef.current?.click()} onDelete={setRemoveId} onRetryFile={id=>void retryFileUpload(id)} onRename={async(id,title)=>{await queuePatch(id,{userTitle:title});}}/>}
    <div ref={workspaceRef} style={{display:view==='library'?'none':undefined,'--assistant-width':assistantSize.width+'px'} as CSSProperties} className={`research-workspace ${sidebar?'':'research-library-hidden'} ${assistantOpen?'':'research-assistant-hidden'} ${translationOpen?'research-page-translation':''}`}>
      {sidebar&&<aside className="research-library" aria-label="文献库"><div className="research-library-heading"><div><small>MY RESEARCH</small><h1>我的文献 <span>{papers.length}</span></h1></div><button aria-label="收起文献库" onClick={()=>setSidebar(false)}><PanelLeftClose size={18}/></button></div><p className="research-local-note">PDF、笔记和高亮保存在此设备。</p><div className="research-paper-list">{papers.map(value=><article key={value.id} className={value.id===activeId?'active':''}><button className="research-paper-open" onClick={()=>void openPaper(value.id)} disabled={opening}><FileText size={18}/><span><strong>{value.title}</strong><small>{value.pageCount?`${value.pageCount} 页 · 上次第 ${value.page} 页`:'PDF 原版文献'}</small><small>{formatSize(value.size)}</small></span></button><button className="research-paper-delete" aria-label={`删除文献 ${value.title}`} onClick={()=>setRemoveId(value.id)}><Trash2 size={13}/></button></article>)}</div><button className="research-library-import" onClick={()=>inputRef.current?.click()} disabled={importing||!owner}><Upload size={16}/> 添加 PDF 文献</button><div className="research-library-tip"><FileSearch size={18}/><p>保留双栏、公式与图表。<br/>在原页拖选文字即可翻译。</p></div></aside>}
      <section className="research-document" aria-label="论文原文"><div className="research-document-inner"><div className="research-original">
        {(loading||opening)&&!file?<div className="research-loading"><LoaderCircle className="animate-spin"/><p>{fileTransfer?(fileTransfer.progress.stage==='uploading'?'正在保存 PDF…':fileTransfer.progress.stage==='downloading'?'正在读取本机文件 PDF…':'正在校验 PDF…'):loading?'正在读取文献库…':'正在打开 PDF…'}</p></div>:file?<ResearchPdfViewer key={activeId} file={file} requestedOcrPage={requestedOcrPage} onRequestedOcrComplete={finishTranslationOcr} translationBlocks={translationSnapshot.blocks} onTranslationPreparationReady={onTranslationPreparationReady} translationBusy={translationBusy} onRetranslatePassage={id=>void translationActions.current?.retranslatePassage(id)} translationMode={translationOpen?translationMode:'original'} onTranslationModeChange={setTranslationMode} translationTools={<button disabled={!pages.length} aria-label={translationOpen?'关闭全文翻译':'全文翻译与双语对照'} aria-pressed={translationOpen} onClick={()=>{setTranslationOpen(value=>!value);if(!translationOpen){setTranslationMode('translation');setAssistantOpen(false);}}}><Languages size={15}/><span>全文翻译</span></button>} translationControls={paper&&<ResearchTranslationPanel owner={owner} accountId={account?.id} paperId={activeId} title={paper.title} pages={translationPages} pageCount={paper.pageCount||pages.length} currentPage={visiblePage} active={translationOpen&&view==='reader'} mode={translationMode} onModeChange={setTranslationMode} onSnapshot={setTranslationSnapshot} onBusyChange={setTranslationBusy} onActionsReady={onTranslationActionsReady} onRecognizePage={requestTranslationOcr} onPreparePage={prepareTranslationPage} onCancelRecognition={cancelTranslationOcr} onClose={()=>setTranslationOpen(false)}/>} defaultFit={preferences.research.defaultFit} pageBrightness={preferences.research.pageBrightness} initialZoom={paper?.zoom} initialRelativeTop={paper?.relativeTop} onViewChange={state=>{if(activeRef.current)void queuePatch(activeRef.current,state).catch(()=>{});}} navigationTools={<><button className="research-return-library" aria-label="返回文献库" onClick={()=>void returnToLibrary()}>‹ 文献库</button><button aria-label={sidebar?'收起文献切换':'切换文献'} onClick={()=>setSidebar(value=>!value)}><PanelLeftOpen size={16}/></button><span className="research-toolbar-title" title={paper?.title}>{paper?.title}</span><span className="research-save-status" role="status">{saveError?'保存失败':paper?.fileUploading?'原文件保存中…':paper?.fileSyncError?'请补充原文件':saving?'正在保存…':'本机已保存'}</span></>} assistantTools={<><button onClick={()=>{setTab('notes');setAssistantOpen(value=>tab==='notes'?!value:true);}} aria-pressed={assistantOpen&&tab==='notes'}><NotebookPen size={15}/><span>笔记</span></button><button onClick={()=>setAssistantOpen(value=>!value)} aria-pressed={assistantOpen}><Sparkles size={15}/><span>AI 助读</span></button></>} highlights={paper?.highlights||[]} highlightTool={<ResearchHighlightTools color={highlightColor} onColor={setHighlightColor} onSave={createdAt=>void saveHighlight(createdAt)} disabled={!canHighlight||!!saving||!!saveError||(translationOpen&&translationMode!=='original')} savedColor={savedHighlight?.color} hint={translationOpen&&translationMode!=='original'?'切换到原文后添加高亮':candidate?'请先加入或取消待选段落':!canHighlight?'先拖选原文，再点击高亮':undefined}/>} ownerId={owner} paperId={activeId} initialPage={paper?.page||1} onReady={onReady} onPageChange={onPageChange} onSelection={onSelection} onImageSelection={onImageSelection} requestedPage={requestedPage}/>:paper?<div className="research-empty research-remote-paper" aria-label="本机未导入原始 PDF"><FileText size={44}/><h2>{paper.title}</h2><p>笔记与高亮保存在本机。<br/>本机未找到原始 PDF，请重新选择同一份原文件。</p><Button onClick={()=>inputRef.current?.click()} disabled={importing}><Upload size={17}/>导入原始 PDF</Button><Button variant="outline" onClick={()=>{setTab('notes');setAssistantOpen(true);}}>查看本机笔记</Button><Button variant="ghost" onClick={()=>void returnToLibrary()}>返回文献库</Button></div>:<div className="research-empty"><div className="research-empty-icon"><FileText size={44}/><span><Sparkles size={20}/></span></div><small>TRANSIGHT RESEARCH</small><h2>读原文，也读懂研究。</h2><p>导入英文论文，保留原始排版。<br/>从一句话的理解，走向整篇研究的脉络。</p><Button disabled={!owner||importing} onClick={()=>inputRef.current?.click()}><Upload size={17}/>选择 PDF 文献</Button><span className="research-drop-hint">也可以将 PDF 拖到此处 · 单篇最大 60 MB</span>{!owner&&<Link href="/login">登录后建立自己的文献库</Link>}<div className="research-empty-features"><span><Languages size={18}/>选文翻译</span><span><FileSearch size={18}/>论文概览</span><span><MessageSquare size={18}/>原文问答</span></div></div>}
      </div></div></section>
      {assistantOpen&&view==='reader'&&<PanelResizeHandle panel={assistantSize} label="调整科研助手宽度" className="research-assistant-resize-handle"/>}
      <aside className="research-assistant" aria-label="科研助手" hidden={!assistantOpen}><div className="research-assistant-heading"><FlaskConical size={20}/><strong>科研助手</strong><span>原文为据</span><button aria-label="收起科研助手" onClick={()=>setAssistantOpen(false)}><X size={17}/></button></div><div className="research-assistant-tabs" role="tablist" aria-label="科研辅助功能">{([['selection','选文'],['overview','概览'],['question','问答'],['notes','笔记']] as const).map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>{setTab(id);setAIError('');}} className={tab===id?'active':''}>{label}{id==='notes'&&paper?.notes.length?<small>{paper.notes.length}</small>:null}</button>)}</div><div className={`research-assistant-body ${tab==='question'?'research-assistant-body-question':''}`} role="tabpanel">
        {(tab==='overview'||tab==='question')&&paper&&<ResearchDocumentStatus {...documentProgress} total={pages.length||paper.pageCount} onCancel={readingDocument?cancelAI:undefined} onRetry={!busy&&canAnalyzeDocument?()=>void runAI(lastDocumentAction.current):undefined} onTextOnly={!busy&&hasText?()=>void runAI(lastDocumentAction.current,true):undefined}/>}
        {tab==='selection'&&<>
          <div className="research-section-heading">{showImages?<ScanEye size={17}/>:<Languages size={17}/>}<h2>{showImages?'看懂图片与图表':'理解选中的原文'}</h2></div>
          {showImages?<>
            <p className="research-tab-description">翻页后回答继续保留。框选其他页的图表，即可在当前对话中对照追问。</p>
            {imageSelection&&<div className="research-image-selection"><div><button className="research-image-current-source" onClick={()=>locate(imageSelection.page,imageSelection.region)}>第 {imageSelection.page} 页 · 当前图像选区 <ChevronRight size={12}/></button><button aria-label="清除图像选区" onClick={detachImage}><X size={14}/></button></div><Image src={imageSelection.dataUrl} width={imageSelection.width} height={imageSelection.height} alt={`论文第 ${imageSelection.page} 页选中的图表`} unoptimized/><p>可翻页框选其他图表，在当前对话中继续追问。</p></div>}
            <div className="research-image-conversation">{imageMessages.map(message=><article className="research-image-message" key={message.id}><p className="research-user-message">{message.question}</p><div className="research-image-message-sources" aria-label="本轮图像来源">{message.sources.map((source,index)=><button key={index} onClick={()=>locate(source.page,source.region)}>图 {index+1} · 第 {source.page} 页 <ChevronRight size={12}/></button>)}</div><ResearchAnswer value={message.result} sources={message.sources} onLocate={locate}/><Button className="research-image-message-save research-save-quote" variant="outline" disabled={!!saving||!!saveError} onClick={()=>void saveImageNote(message,Date.now())}><BookmarkPlus size={16}/>保存图表解读</Button></article>)}</div>
            <div className="research-image-context" aria-label="本次图表问答范围">{imageSelection?<><strong>本轮附图 · {nextImages.length} 张</strong><div>{nextImages.map((image,index)=><button key={index} onClick={()=>locate(image.page,image.region)}>图 {index+1} · 第 {image.page} 页 <ChevronRight size={12}/></button>)}</div><p>每次最多发送最近 3 张图。更早回答仍保留；需重新对照的旧图可再次框选加入。</p></>:<p>历史回答已保留。请框选一张图表，继续当前对话。</p>}</div>
            <form className="research-question-form" onSubmit={event=>{event.preventDefault();void runVision();}}><label htmlFor="research-image-question">{imageMessages.length?'继续追问或对照图表':'关于这张图，想了解什么？'}</label><textarea id="research-image-question" value={imageQuestion} maxLength={2000} onChange={event=>editImageQuestion(event.target.value)} placeholder="例如：这张图与上一页的表格说明了什么？" rows={3}/><Button className="research-full-button" type="submit" disabled={!!busy||!imageSelection}><ScanEye size={16}/>{imageMessages.length?'发送图表追问':'解读这张图表'}</Button></form>
            {imageMessages.length>0&&<button className="research-text-button" aria-label="清空图表对话" onClick={clearImage}>清空图表对话</button>}
          </>:selection?<>
            {(imageSelection||imageMessages.length>0)&&<button className="research-return-images" onClick={clearSelection}><ScanEye size={14}/>返回图表对话（{imageMessages.length} 轮）</button>}
            <div className="research-selected">
              <div><span>{pageLabel(selectedPages(selection))} · {selection.text.length} 字符</span><button aria-label="清除选文" onClick={clearSelection}><X size={14}/></button></div>
              <blockquote>{selection.text}</blockquote>
            </div>
            <div className={`research-continuation ${collecting?'is-collecting':''}`}>
              {collecting?<>
                <div className="research-continuation-heading"><span><Layers size={14}/>已保留 {selectionSegments(selection).length} 段</span><button onClick={finishCollecting} disabled={!!candidate}>结束接续</button></div>
                <p>可以翻页继续选择，点击“加入选文”后一起翻译、高亮或收藏。</p>
                {candidate&&<div className="research-candidate">
                  <span>待加入 · 第 {candidate.page} 页</span>
                  <blockquote>{candidate.text}</blockquote>
                  <div><Button size="sm" onClick={addCandidate}><Plus size={13}/>加入选文</Button><button onClick={()=>{setCandidate(null);setAIError('');}}>取消本段</button></div>
                </div>}
              </>:<><button className="research-continue-button" onClick={startCollecting}><Layers size={15}/>跨页接续选文</button><p>句子延续到下一页？先保留这段，再翻页接续。</p></>}
            </div>
            <div className="research-action-row"><Button disabled={!!busy||!hasText||!!candidate} onClick={()=>void runAI('translate')}><Languages size={16}/>翻译选文</Button><Button variant="outline" disabled={!!busy||!hasText||!!candidate} onClick={()=>void runAI('explain')}><Sparkles size={16}/>深入解读</Button></div>
            {candidate&&<p className="research-pending-hint">请先加入或取消待选段落，再翻译或保存。</p>}
            {result&&<ResearchAnswer value={result} onLocate={locate}/>}
            {result?<Button className="research-save-quote" variant="outline" disabled={!!saving||!!saveError||!!candidate} onClick={()=>void saveNote(Date.now(),true)}><BookmarkPlus size={16}/>保存选文与解读</Button>:<Button className="research-save-quote" variant="outline" disabled={!!saving||!!saveError||!!candidate} onClick={()=>void saveNote(Date.now(),false,true)}><BookmarkPlus size={16}/>收藏选文</Button>}
          </>:<div className="research-hint-card"><span className="research-hint-icon"><Languages size={27}/></span><h3>从一段原文开始</h3><p>拖选英文，可添加高亮、翻译或深入解读。扫描页可先识别文字；局部图表仍可框选细读。</p><div><span>拖选原文</span><ChevronRight size={13}/><span>理解与记录</span></div><button className="research-selection-overview" onClick={()=>setTab('overview')}>想先读懂整篇？查看全文图文概览 <ChevronRight size={14}/></button></div>}
          <p className="research-footnote">{showImages?'临时对话在本次标签页内保留；刷新后清空，需要长期保留的回答可保存到笔记。具体数值与推断请结合原图核对。':'保留英文术语与数值，译文可与原页对照。'}</p>
        </>}
        {tab==='overview'&&<><div className="research-section-heading"><FileSearch size={17}/><h2>快速建立论文全貌</h2></div><p className="research-tab-description">结合正文、图片与表格，梳理研究问题、方法、发现和局限。每条依据可返回原页。</p><Button className="research-full-button" disabled={!canAnalyzeDocument||!!busy} onClick={()=>void runAI('overview')}><Sparkles size={16}/>{overview?'重新提取要点':'生成论文概览'}</Button>{overview?<ResearchAnswer value={overview} onLocate={locate}/>:<div className="research-overview-outline">{['这项研究想解决什么问题？','作者采用了什么方法？','图表与实验支持哪些发现？','结论有哪些边界与局限？'].map((value,index)=><div key={value}><span>0{index+1}</span><p>{value}</p></div>)}</div>}</>}
        {tab==='question'&&<>
          {!messages.length&&!pendingQuestion&&<><div className="research-section-heading"><MessageSquare size={17}/><h2>围绕论文继续追问</h2></div><p className="research-tab-description">正文和全文图表一起作为依据，无须逐张框选。点击回答中的页码可回到原文。</p></>}
          <div className="research-conversation">
            {!messages.length&&!pendingQuestion&&<div className="research-question-examples">{['全文图表共同支持了哪些结论？','研究采用了什么方法？','作者讨论了哪些局限？'].map(value=><button key={value} onClick={()=>editQuestion(value)} disabled={!canAnalyzeDocument}>{value}<ChevronRight size={14}/></button>)}</div>}
            {messages.map(message=><div key={message.id}><p className="research-user-message">{message.question}</p><ResearchAnswer value={message.result} onLocate={locate}/></div>)}
            {pendingQuestion&&<p className="research-user-message research-user-message-pending">{pendingQuestion}</p>}
            {progressNotice}{errorNotice}<div ref={chatEnd}/>
          </div>
          <form className="research-question-form" onSubmit={event=>{event.preventDefault();void runAI('question');}}><label htmlFor="research-question">提问或继续追问</label><textarea id="research-question" value={question} maxLength={2000} onChange={event=>editQuestion(event.target.value)} placeholder="例如：图 2 和表 1 分别支持了什么结论？" rows={3} disabled={!canAnalyzeDocument}/><div><small>{messages.length?`${messages.length} 轮对话 · 当前文献`:'结合全文文字与图表'}</small><Button type="submit" size="sm" disabled={!canAnalyzeDocument||!!busy||!question.trim()}><Send size={14}/>发送</Button></div>{messages.length>0&&<button type="button" className="research-text-button" onClick={()=>{cancelAI();setMessages([]);}}>清空本次对话</button>}</form>
        </>}
        {tab==='notes'&&<>
          <div className="research-section-heading"><NotebookPen size={17}/><h2>把阅读留下来</h2></div><p className="research-tab-description">保存高亮、选文、解读和自己的想法，按页码回到出处。</p>
          {paper&&<>
            <ResearchHighlightsList highlights={paper.highlights||[]} disabled={!!saving||!!saveError} onLocate={locate} onDelete={id=>void queuePatch(paper.id,{highlights:(paper.highlights||[]).filter(value=>value.id!==id)}).catch(()=>{})}/>
            <div className="research-note-editor">{candidate&&<p className="research-pending-hint">还有待加入的段落。<button onClick={()=>setTab('selection')}>返回选文处理</button></p>}{selection&&<><small className="research-note-source">{pageLabel(selectedPages(selection))}</small><blockquote>{selection.text}</blockquote></>}<textarea aria-label="阅读笔记内容" placeholder="记下问题、启发或需要进一步核实的内容…" value={note} maxLength={6000} onChange={event=>setNote(event.target.value)} rows={3}/><Button size="sm" disabled={!!saving||!!saveError||!!candidate||(!note.trim()&&!selection)} onClick={()=>void saveNote(Date.now())}><BookmarkPlus size={15}/>保存笔记</Button></div>
            <div className="research-notes-toolbar"><span>{paper.notes.length} 条笔记</span><button disabled={!paper.notes.length&&!paper.highlights?.length} onClick={exportNotes}><Download size={14}/>导出 Markdown</button></div>
            {paper.notes.map(entry=><article className="research-note" key={entry.id}><div><div className="research-note-pages">{noteImageSources(entry).length?noteImageSources(entry).map((source,index)=><button key={index} onClick={()=>locate(source.page,source.region)}>第 {source.page} 页 <ChevronRight size={13}/>图表{noteImageSources(entry).filter(value=>value.page===source.page).length>1?` ${index+1}`:''}</button>):(entry.pages||[entry.page]).map(page=><button key={page} onClick={()=>locate(page)}>第 {page} 页 <ChevronRight size={13}/></button>)}</div><div className="research-note-actions"><button aria-label="编辑这条笔记" disabled={!!saving||!!saveError} onClick={()=>setEditingNote({entry:structuredClone(entry),content:entry.content,base:structuredClone(paper) as ResearchCloudPaper})}>编辑</button><button aria-label="删除这条笔记" disabled={!!saving||!!saveError} onClick={()=>void queuePatch(paper.id,{notes:paper.notes.filter(value=>value.id!==entry.id)}).catch(()=>{})}><Trash2 size={13}/></button></div></div>{entry.quote&&<blockquote>{entry.quote}</blockquote>}{editingNote?.entry.id===entry.id?<div className="research-note-edit"><textarea aria-label="编辑已保存笔记" value={editingNote.content} maxLength={50000} rows={5} onChange={event=>setEditingNote({...editingNote,content:event.target.value})}/><Button size="sm" onClick={()=>void saveEditedNote()} disabled={!!saving||!!saveError}>保存修改</Button><Button variant="ghost" size="sm" onClick={()=>setEditingNote(null)}>取消编辑</Button></div>:entry.content&&<p>{entry.content}</p>}</article>)}
          </>}{!paper&&<p className="research-footnote">导入文献后即可添加笔记。</p>}
        </>}
        {tab!=='question'&&<>{progressNotice}{errorNotice}</>}{textTooLarge&&<p className="research-ai-error">论文文字量超过 AI 分析上限，请拆分 PDF 后分析；原页仍可正常阅读。</p>}{tab==='selection'&&paper&&pages.length>0&&!hasText&&!textTooLarge&&!imageSelection&&<p className="research-footnote">这是没有文字层的页面。使用“识别本页文字”后可拖选翻译；也可直接前往概览或问答，自动读取全文图文。</p>}
      </div><div className="research-assistant-footer">AI 辅助解读 · 请结合原文核对</div></aside>
    </div>
    <ReadingSettings ownerId={owner} mode="research" open={readingSettings} onOpenChange={setReadingSettings}/>
    <Sheet open={settings} onOpenChange={setSettings}><SheetContent className="overflow-y-auto p-6"><SheetHeader className="p-0"><SheetTitle>科研阅读 · AI 接口</SheetTitle><SheetDescription>选择用于翻译、问答和图表解读的 AI 服务。</SheetDescription></SheetHeader>{settings&&account&&<AIConnectionSettings ownerId={account.id} mode="research"/>}</SheetContent></Sheet>
    <AlertDialog open={!!removeId} onOpenChange={open=>{if(!open)setRemoveId('');}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>从本机文献库删除？</AlertDialogTitle><AlertDialogDescription>将删除本机资料库内这篇文献的 PDF、笔记、高亮和阅读位置。请先备份需要保留的内容，电脑文件夹中的原始文件不受影响。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={()=>void removePaper()}>移除文献</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    {dragging&&<div className="research-drop-overlay"><Upload size={40}/><strong>松开鼠标，导入 PDF 文献</strong></div>}{toast&&<div className="research-toast" role="status">{toast}</div>}
  </main>;
}
