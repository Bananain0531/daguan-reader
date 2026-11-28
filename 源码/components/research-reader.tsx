"use client";
import {AIConfigurationAction} from './ai-configuration-action';
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,type CSSProperties} from 'react';
import {ArrowLeft, Maximize2, Minimize2, FileText, Upload, FlaskConical, Languages, Sparkles, MessageSquare, NotebookPen, Trash2, Download, X, LoaderCircle, Bookmark, BookmarkCheck, Send, Square, BookmarkPlus, ChevronRight, FileSearch, Layers, Plus, ScanEye} from 'lucide-react';
import Link from 'next/link';
import {ReaderSelectionActions} from './reader-selection-actions';
import {clearPaperSelection} from '@/lib/paged-reader';
import {copyReadingText} from '@/lib/reader-selection';
import {ResearchFigureImage} from './research-figure-image';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from './ui/dialog';
import './english-notes.css';
import {Sheet, SheetContent, SheetTitle} from '@/components/ui/sheet';
import {AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction} from '@/components/ui/alert-dialog';
import ReaderAppHeader, {DesktopReadingSettingsButton} from '@/components/reader-app-header';
import ReadingSettings, {type ReadingSettingsTab} from '@/components/reading-settings';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import ResearchLibrary from '@/components/research-library';
import {researchShelf} from '@/lib/shelf-catalog';
import {getWorkspaceSession,setWorkspaceSession,clearWorkspaceMaterial} from '@/lib/reading-workspace-session';
import ResearchPdfViewer, {type ResearchPositionControls, type ResearchReadingPosition} from '@/components/research-pdf-viewer';
import {ReadingJumpActions} from './reading-jump-actions';
import {PreprocessButton} from './preprocess-button';
import {ResearchFigureDirectory, useResearchGuide} from './research-preparation';
import type {IndexedFigure} from '@/lib/research-guide';
import {buildResearchQuestionRequest} from '@/lib/research-question';
import {activeReadingConversation, addReadingConversation, createReadingConversations, deleteReadingConversation, renameReadingConversation, selectReadingConversation, updateReadingConversation, type ReadingConversations} from '@/lib/reading-conversations';
import {ReadingConversationMenu} from './reading-conversation-menu';
import {ChatInput, keepChatInputFocus} from './chat-input';
import {ReasoningSelect} from './reasoning-select';
import {ResearchThinkingStatus} from './research-thinking-status';
import {connectionModelName} from './model-mark';
import {activeConnection,connectionRevision} from '@/lib/local-assist/connections';
import {appendResearchActivity,restoreResearchActivity,type ResearchActivityTrace} from '@/lib/research-activity-trace';
import type {ProviderActivity} from '@/lib/local-assist/provider-activity';
import {ChatHistory, ChatTurnQuoteButton} from './chat-history';
import {ComposerQuote, chatQuoteLabel, type ChatQuote} from './question-source';
import {useResearchFigureLinks, type FigureCitation} from './use-research-figure-links';
import ResearchDocumentStatus from '@/components/research-document-status';
import ResearchTranslationPanel, {type ResearchTranslationDisplayMode,type ResearchTranslationActions} from '@/components/research-translation-panel';
import type {ResearchTranslationSnapshot,ResearchTranslationPage} from '@/lib/research-translation-types';
import type {ResearchTranslationPreparationActions} from '@/lib/research-translation-workflow';
import {PanelResizeHandle,useResizablePanel} from '@/components/use-resizable-panel';
import {deleteResearchTranslationCache} from '@/lib/research-translation-cache';
import {ResearchSavedRecords} from './research-saved-records';
import {highlightColors} from '@/components/research-highlights';
import type {ResearchHighlight, ResearchHighlightColor, ResearchHighlightRect, ResearchHighlightSegment} from '@/lib/research-highlight-types';
import {prepareResearchDocument, type ResearchDocumentProgress, type ResearchDocumentMemory} from '@/lib/research-document-client';
import {deleteResearchDocumentCache} from '@/lib/research-document-cache';
import {importResearchPaper, readResearchFile, syncResearchPaperFile, getResearchPaper, prepareResearchPaperUpdate, applyResearchPaperUpdate, type ResearchPaperUpdatePlan, deleteResearchPaper, type ResearchPaper, type ResearchNote, type ResearchImageSource, type ResearchPaperPatch} from '@/lib/research-storage';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH,watchAIConnectionRevision} from '@/lib/ai-connection-events';
import type {ResearchFileProgress} from '@/lib/research-file-client';
import {researchNoteSchema,type ResearchCloudPaper} from '@/lib/research-cloud-types';
import {readerJSON} from '@/lib/reader-json';
import {researchAnswerSchema, researchLimits, type ResearchAction, type ResearchPage, type ResearchSelection, type ResearchResult} from '@/lib/research-types';
import type {ResearchImageSelection} from '@/lib/research-ocr';
import {deleteResearchOcrCache} from '@/lib/research-ocr-cache';
import type {ResearchPdfInfo} from '@/lib/research-pdf';
import {queueResearchTextRecognition,cancelResearchTextRecognition} from '@/lib/research-import-recognition';
import {researchSelectionSchema} from '@/lib/research-types';
import {startResearchPreparation} from '@/lib/research-preparation-service';
import {archiveMergeKey,subscribeLocalData} from '@/lib/local-data/database';
import {useReaderWorkspace} from '@/components/use-reader-workspace';
import {loadLocalReaderSession,saveLocalReaderSession} from '@/lib/local-data/reader-session';
import {fileSelectionCancelled,portableFiles,savePortableBlob} from '@/lib/portable-files';
import {assistResearchFetch} from '@/lib/local-assist/research-client';
import {useMobileLayout} from './use-mobile-layout';
import {useMobileBack} from './mobile-back';
import type {RecordPreview} from './use-book-record-jump';
import {readResearchPhoneState,restoredTranslationMode,saveResearchPhoneState} from './research-phone-state';
import './research-reader.css';
import './research-mobile.css';

type SelectionMode = 'translate' | 'explain';
type Tab = 'selection' | 'overview' | 'question';
type AssistantAction = ResearchAction | 'vision';
type Message = {id:string; question:string; result:ResearchResult|null; sources?:ResearchImageSource[]; selection?:ResearchSelection; chatQuote?:ChatQuote; state?:'pending'|'failed'|'cancelled';thinking?:ResearchActivityTrace};
type ImageMessage = Message & {result:ResearchResult;sources:ResearchImageSource[]};
type MarkableSegment = {page:number;text:string;rects?:ResearchHighlightRect[]};
type MarkableSelection = Omit<ResearchSelection,'segments'> & {rects?:ResearchHighlightRect[];segments?:MarkableSegment[]};
const tabs: readonly Tab[]=['selection','overview','question'];
const emptyProgress:ResearchDocumentProgress={phase:'idle',completed:0,total:0};
type AttachedResearchFigure = {image:ResearchImageSelection; figureId?:string; label?:string; citation?:FigureCitation};
type ResearchChat = {question:string; messages:Message[]; questionSelection:ResearchSelection|null; imageSelection:ResearchImageSelection|null; figureCitation?:FigureCitation; attachedFigures?:AttachedResearchFigure[]; chatQuote?:ChatQuote|null};
const emptyResearchChat = ():ResearchChat => ({question:'',messages:[],questionSelection:null,imageSelection:null,attachedFigures:[],chatQuote:null});
type QuestionActivity = {pending?:string; error?:string; progress?:ResearchDocumentProgress;submissionId?:string;trace?:ResearchActivityTrace};
type ResearchSession={conversations?:ReadingConversations<ResearchChat>;selection:MarkableSelection|null;candidate:MarkableSelection|null;collecting:boolean;selectionMode?:SelectionMode;resultMode?:SelectionMode;tab:Tab|'figures'|'notes';questionScope?:'paper'|'figures';unifiedQuestion?:true;questionSelection?:ResearchSelection|null;figureCitation?:FigureCitation;figureListOpen?:boolean;result:ResearchResult|null;overview:ResearchResult|null;imageSelection?:ResearchImageSelection|null;imageQuestion?:string;imageMessages?:ImageMessage[];question?:string;messages?:Message[];note:string;noteAnchor?:ResearchNote;notesOpen?:boolean;documentProgress:ResearchDocumentProgress;assistantOpen:boolean;translationOpen?:boolean;translationMode?:ResearchTranslationDisplayMode;comparisonCollapsed?:boolean;stopped?:boolean};
function restoredResult(value:ResearchResult|null|undefined) {
  if(!value||typeof value!=='object')return null;
  const {scope,...answer}=value;
  const validated=researchAnswerSchema.safeParse(answer);
  return validated.success?{...validated.data,scope:typeof scope==='string'?scope:''}:null;
}
function restoreMessages<T extends Message>(value:T[]|undefined):T[] {
  if(!Array.isArray(value))return [];
  return value.flatMap(item=>{
    if(typeof item?.id!=='string'||typeof item.question!=='string')return [];
    const result=restoredResult(item.result);
    const thinking=restoreResearchActivity(item.thinking);
    return result?[{...item,result,thinking}]:item.result===null&&['pending','failed','cancelled'].includes(item.state||'')
      ?[{...item,result:null,thinking,state:item.state==='pending'?'cancelled':item.state} as T]:[];
  });
}
function sameImage(a:ResearchImageSource,b:ResearchImageSource) {return a.page===b.page&&Object.keys(a.region).every(key=>Math.round(a.region[key as keyof typeof a.region]*1e6)===Math.round(b.region[key as keyof typeof b.region]*1e6));}

function noteImageSources(note:ResearchNote):ResearchImageSource[] {return note.imageSources|| (note.imageRegion?[{page:note.page,region:note.imageRegion}]:[]);}
function errorText(error:unknown) {return error instanceof Error ? error.message : '操作未完成，请重试。';}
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
function ResearchAnswer({value, onQuote, disabled}: {value: ResearchResult; onQuote?: (quote: ChatQuote) => void; disabled?: boolean}) {
  return <div className="research-result">
    <div className="research-result-head"><h3>{value.title}</h3><ChatTurnQuoteButton role="assistant" text={[value.answer, ...value.sections.map(s => s.heading + '：' + s.content)].filter(Boolean).join('\n')} onQuote={onQuote} disabled={disabled}/></div><p className="research-answer">{value.answer}</p>
    {value.sections.map((section, index) => <section key={index}>
      <h4>{section.heading}</h4><p>{section.content}</p>
    </section>)}
  </div>;
}
const hasMobileResearchRecordSource = () => {
  if (!document.documentElement.hasAttribute('data-mobile-layout')) return false;
  const query = new URLSearchParams(window.location.search);
  return !!query.get('paper') && !!query.get('record');
};

export default function ResearchReader({recordPreview}: {recordPreview?: RecordPreview} = {}) {
  const previewing = !!recordPreview;
  const owner = useReaderWorkspace();
  const mobile=useMobileLayout();
  const [assistantExpanded,setAssistantExpanded]=useState(false);
  const [recordTarget,setRecordTarget]=useState<string|null>(null);
  const {preferences}=useReadingPreferences(owner);
  const [settingsTab,setSettingsTab]=useState<ReadingSettingsTab|null>(null),[view,setView]=useState<'library'|'reader'>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/research' &&
    new URLSearchParams(window.location.search).has('paper') ? 'reader' : 'library'
  );
  const [panel,setPanel]=useState<'assistant'|'notes'|null>(null);
  const assistantOpen=panel==='assistant', notesOpen=panel==='notes';
  const setAssistantOpen=useCallback((next:boolean|((open:boolean)=>boolean))=>{
    setPanel(current=>(typeof next==='function'?next(current==='assistant'):next)?'assistant':null);
  },[]);
  const [notesTab,setNotesTab]=useState<'notes'|'bookmarks'>('notes');
  function toggleNotes(){setPanel(current=>current==='notes'?null:'notes');}
  const [translationOpen,setTranslationOpen]=useState(false),[translationMode,setTranslationMode]=useState<ResearchTranslationDisplayMode>('comparison'),[comparisonCollapsed,setComparisonCollapsed]=useState(false),[visiblePage,setVisiblePage]=useState(1),[comparisonPage,setComparisonPage]=useState(1);
  const pdfPosition = useRef<ResearchPositionControls>(null);
  const jumpOrigin = useRef<{id: string; position: ResearchReadingPosition; mode: ResearchTranslationDisplayMode; open: boolean} | null>(null);
  const [reviewingJump, setReviewingJump] = useState(false);
  const [translationBusy,setTranslationBusy]=useState(false);
  const [footerClearance,setFooterClearance]=useState(0);
  const [translationSnapshot,setTranslationSnapshot]=useState<ResearchTranslationSnapshot>({phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''});
  const [translationPages,setTranslationPages]=useState<ResearchTranslationPage[]>([]);
  const [translationFolded,setTranslationFolded]=useState(false);
  const [translatedPaneFocused,setTranslatedPaneFocused]=useState(false);
  const translationActions=useRef<ResearchTranslationActions|null>(null);
  const onTranslationActionsReady=useCallback((actions:ResearchTranslationActions|null)=>{translationActions.current=actions;},[]);
  const translationPreparation=useRef<ResearchTranslationPreparationActions|null>(null);
  const onTranslationPreparationReady=useCallback((actions:ResearchTranslationPreparationActions|null)=>{translationPreparation.current=actions;},[]);
  const prepareTranslationPage=useCallback<ResearchTranslationPreparationActions['preparePage']>((...args)=>{
    if(!translationPreparation.current)return Promise.reject(new Error('文献正在准备，请稍后再开始翻译。'));
    return translationPreparation.current.preparePage(...args);
  },[]);
  const workspaceRef=useRef<HTMLDivElement>(null);
  const assistantSize=useResizablePanel({ownerId:owner,mode:'research',defaultWidth:360,minWidth:320,maxWidth:760,minContentWidth:420,containerRef:workspaceRef,cssWidthProperty:'--assistant-width'});

  const sessionRef=useRef<ResearchSession|null>(null),restoringSelection=useRef(false),sessionHydrating=useRef(false);
  useLayoutEffect(()=>{restoringSelection.current=true;},[assistantSize.width,panel,translationOpen,translationMode,comparisonCollapsed]);
  const [papers,setPapers] = useState<ResearchPaper[]>(()=>researchShelf.peek(owner) ?? []), [activeId,setActiveId] = useState(''), [file,setFile] = useState<Blob|null>(null);
  useLayoutEffect(()=>{
    const workspace=workspaceRef.current;
    if(view!=='reader'||!file||!workspace)return;
    const controls=[...workspace.querySelectorAll<HTMLElement>('.rpv-original-pagination,.rpv-comparison-pagination,.rpv-pane-scrollbar,.rpv-pagination')],status=workspace.querySelector<HTMLElement>('.rpv-footer');
    if(!controls.length){setFooterClearance(0);return;}
    const update=()=>{
      const bounds=workspace.getBoundingClientRect(),visible=controls.map(control=>control.getBoundingClientRect()).filter(rect=>rect.height>0&&rect.width>0);
      setFooterClearance(bounds.height>0&&visible.length?Math.max(0,Math.ceil(bounds.bottom-Math.min(...visible.map(rect=>rect.top)))):0);
    };
    update();
    const observer=new ResizeObserver(update);
    observer.observe(workspace);for(const control of controls)observer.observe(control);if(status)observer.observe(status);
    return()=>observer.disconnect();
  },[view,activeId,file,panel,translationOpen,translationMode,comparisonCollapsed,translationPages.length]);
  const [selectionToolsVisible,setSelectionToolsVisible]=useState(false);
  const [pages,setPages] = useState<ResearchPage[]>([]), [selection,setSelection] = useState<MarkableSelection|null>(null);
  const [selectionMode,setSelectionMode] = useState<SelectionMode>('translate');
  const [resultMode,setResultMode] = useState<SelectionMode>('translate');
  const [collecting,setCollecting] = useState(false), [candidate,setCandidate] = useState<MarkableSelection|null>(null);
  const [highlightColor,setHighlightColor] = useState<ResearchHighlightColor>('yellow');
  const collectingRef = useRef(false);
  const [loading,setLoading] = useState(()=>Boolean(owner)&&!researchShelf.peek(owner)), [importing,setImporting] = useState(false), [opening,setOpening] = useState(false), [error,setError] = useState('');
  const [libraryLoadError,setLibraryLoadError]=useState(''),[retryTarget,setRetryTarget]=useState('');
  const shelfItems=!loading||papers.length?papers:undefined;
  const [fileTransfer,setFileTransfer]=useState<{name:string;progress:ResearchFileProgress}|null>(null);
  const transferProgress=useCallback((name:string,progress:ResearchFileProgress)=>setFileTransfer({name,progress}),[]);
  const validURL=useRef('/research'),historyToken=useRef(0),committedHistoryIndex=useRef(0),repairingPop=useRef(false);
  const commitURL=useCallback((url:string,push:boolean)=>{validURL.current=url;if(push&&!previewing){committedHistoryIndex.current++;window.history.pushState(researchHistoryState(committedHistoryIndex.current),'',url);}},[previewing]);
  const [dragging,setDragging] = useState(false), [tab,setTab] = useState<Tab>('selection');
  const [conversations,setConversations]=useState(()=>createReadingConversations(emptyResearchChat()));
  const saveChatNow=useRef(false);
  function commitConversations(change:(store:ReadingConversations<ResearchChat>)=>ReadingConversations<ResearchChat>) {
    saveChatNow.current=true;
    setConversations(change);
  }
  const currentChat=activeReadingConversation(conversations), chatId=currentChat.id;
  const {question,messages,questionSelection,imageSelection,figureCitation,attachedFigures,chatQuote}=currentChat.data;
  const [activities,setActivities]=useState<Record<string,QuestionActivity>>({});
  const questionRequests=useRef(new Map<string,AbortController>());
  const draftRevisions=useRef(new Map<string,number>());
  const activity=activities[chatId];
  const pendingQuestion=activity?.pending||'';
  const updateChat=(change:Partial<ResearchChat>)=>{draftRevisions.current.set(chatId,(draftRevisions.current.get(chatId)||0)+1);commitConversations(store=>updateReadingConversation(store,chatId,data=>({...data,...change})));};
  const setQuestionSelection=(value:ResearchSelection|null)=>updateChat({questionSelection:value});
  const [pickingExcerpt,setPickingExcerpt] = useState(false);
  const [failure,setAIError] = useState<string|{action:AssistantAction; text:string}>('');
  const aiError = tab==='question' && activity?.error ? activity.error : typeof failure === 'string' ? failure : failure.text;
  const [analysisBusy,setBusy] = useState<AssistantAction|null>(null), [result,setResult] = useState<ResearchResult|null>(null), [overview,setOverview] = useState<ResearchResult|null>(null);
  const busy=analysisBusy || (tab==='question' && activity?.pending ? (imageSelection?'vision':'question') : null);
  const [note,setNote]=useState('');
  const [analysisProgress,setDocumentProgress] = useState<ResearchDocumentProgress>(emptyProgress);
  const documentProgress=tab==='question' ? activity?.progress??emptyProgress : analysisProgress;
  const documentMemory = useRef<ResearchDocumentMemory>(new Map());
  const activeAction = useRef<ResearchAction|'vision'|null>(null);


  const [removeId,setRemoveId] = useState(''), [saving,setSaving] = useState(0), [saveError,setSaveError] = useState(''), [toast,setToast] = useState('');
  const [requestedPage,setRequestedPage] = useState<{page:number;nonce:number;region?:ResearchImageSelection['region'];relativeTop?:number}>();
  const importPreprocess=useRef(false);
  const inputRef = useRef<HTMLInputElement>(null), openToken = useRef(0), activeRef = useRef(''), controller = useRef<AbortController|null>(null), writes = useRef<Promise<void>>(Promise.resolve()), writeFailed = useRef(false);
  const pendingPatches=useRef<Array<{id:string;plan:ResearchPaperUpdatePlan;onSaved?:(saved:ResearchCloudPaper)=>void}>>([]);
  const writeGeneration=useRef(0),resumeNavigationSync=useRef<()=>void>(()=>{}),requestNavigationSync=useRef<()=>void>(()=>{});
  const papersRef=useRef(papers),cloudOwner=useRef(owner);
  useLayoutEffect(()=>{papersRef.current=papers;cloudOwner.current=owner;},[papers,owner]);
  const [annotationEditor,setAnnotationEditor]=useState<{entry:ResearchNote;base:ResearchCloudPaper;editing:boolean;sessionDraft:boolean;highlightId?:string}|null>(null);
  const [noteAnchor,setNoteAnchor]=useState<ResearchNote>();
  const [annotationError,setAnnotationError]=useState('');
  const applyPaper=useCallback((saved:ResearchPaper)=>{papersRef.current=papersRef.current.map(value=>value.id===saved.id?((value as ResearchCloudPaper).revision>(saved as ResearchCloudPaper).revision?value:saved):value);setPapers(papersRef.current);},[]);
  const paper = papers.find(value => value.id === activeId);
  const pdfMarks=useMemo(()=>[...(paper?.highlights||[]),...(paper?.notes||[]).flatMap(entry=>
    entry.kind==='bookmark'&&entry.color&&entry.segments?.length?[{id:'note:'+entry.id,color:entry.color,segments:entry.segments,quote:entry.quote,createdAt:entry.createdAt}]:[])],
    [paper?.highlights,paper?.notes]);
  const guide = useResearchGuide(owner, activeId);
  const [figureListOpen, setFigureListOpen] = useState(false);
  const [loadingFigure, setLoadingFigure] = useState(''), [figureError, setFigureError] = useState('');

  const figureRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setFigureError(''); setLoadingFigure('');
    return () => {figureRequest.current?.abort();};
  }, [owner, activeId, view]);
  useEffect(() => {
    if (!assistantOpen) {figureRequest.current?.abort(); setLoadingFigure('');}
  }, [assistantOpen]);
  const activeFigures=useMemo<AttachedResearchFigure[]>(()=>{
    if(attachedFigures?.length)return attachedFigures;
    if(!imageSelection)return [];
    const match=guide?.figures.find(figure=>sameImage(imageSelection,figure));
    return [{image:imageSelection,figureId:match?.id,label:match?.label,citation:figureCitation}];
  },[attachedFigures,imageSelection,figureCitation,guide?.figures]);
  const hasFigures=activeFigures.length>0;
  const currentFigure = imageSelection && guide?.figures.find(figure => sameImage(imageSelection,figure));
  const cancelAI = useCallback(() => {controller.current?.abort(); controller.current=null;activeAction.current=null;setBusy(null);setDocumentProgress(value=>value.phase==='reading'||value.phase==='preparing'?{...value,phase:'cancelled',message:'已读页面已保留，下次继续。'}:value);}, []);
  const stopQuestions=useCallback(()=>{
    for(const request of questionRequests.current.values())request.abort();
    questionRequests.current.clear();setActivities({});
    setConversations(store=>({...store,threads:store.threads.map(thread=>({...thread,data:{...thread.data,messages:thread.data.messages.map(message=>message.state==='pending'?{...message,state:'cancelled' as const}:message)}}))}));
  },[]);
  function clearImage() {updateChat({imageSelection:null,figureCitation:undefined,attachedFigures:[]});setFigureError('');}
  function removeFigureAt(index:number) {
    const next=activeFigures.filter((_,i)=>i!==index);
    const last=next.at(-1);
    updateChat({attachedFigures:next,imageSelection:last?.image??null,figureCitation:last?.citation});
    setFigureError('');
  }
  function leaveChatTools() {
    if(!collectingRef.current)clearSelection();
    figureRequest.current?.abort();setLoadingFigure('');setFigureListOpen(false);setFigureError('');setPickingExcerpt(false);setAIError('');
  }
  function deleteChat(id:string) {
    questionRequests.current.get(id)?.abort();questionRequests.current.delete(id);
    setActivities(current=>{const next={...current};delete next[id];return next;});
    if(chatId===id)leaveChatTools();
    commitConversations(store=>deleteReadingConversation(store,id,emptyResearchChat));
  }
  const clearSelection = useCallback(() => {if(activeAction.current==='translate'||activeAction.current==='explain')cancelAI();collectingRef.current=false;setCollecting(false);setCandidate(null);setSelection(null);setResult(null);setAIError('');},[cancelAI]);
  const resetAI = useCallback(() => {setSelectionMode('translate');setTab('selection');setConversations(createReadingConversations(emptyResearchChat()));stopQuestions();setPickingExcerpt(false);setFigureListOpen(false);setAnnotationEditor(null);setNoteAnchor(undefined);setAnnotationError('');setPanel(null);setNotesTab('notes');cancelAI();clearSelection();setTranslationFolded(false);setTranslatedPaneFocused(false);setTranslationOpen(false);setTranslationMode('comparison');setComparisonCollapsed(false);setComparisonPage(1);setTranslationPages([]);setTranslationSnapshot({phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''});setOverview(null);setNote('');setDocumentProgress({phase:'idle',completed:0,total:0});}, [cancelAI,clearSelection,stopQuestions]);
  function editQuestion(value:string) {draftRevisions.current.set(chatId,(draftRevisions.current.get(chatId)||0)+1);setConversations(store=>updateReadingConversation(store,chatId,data=>({...data,question:value})));}
  const availableExcerpt = selection && !candidate && (
    !questionSelection || selection.text !== questionSelection.text || selection.context !== questionSelection.context ||
    selectedPages(selection).join(',') !== selectedPages(questionSelection).join(',')
  ) ? selection : null;
  function attachExcerpt(value:MarkableSelection) {
    setQuestionSelection(analysisSelection(value) ?? null);
    setPickingExcerpt(false);setTab('question');setAssistantOpen(true);
  }
  function attachChatQuote(quote:ChatQuote) {
    updateChat({chatQuote:quote});
    setPickingExcerpt(false);setFigureListOpen(false);setTab('question');setAssistantOpen(true);
    setTimeout(()=>document.getElementById('research-question')?.focus(),0);
  }
  function clearPickedExcerpt() {
    clearPaperSelection(workspaceRef.current?.querySelector<HTMLElement>('.rpv-original-viewport') ?? null);
    clearSelection();
  }
  function chooseExcerpt() {
    if(availableExcerpt) {attachExcerpt(availableExcerpt);return;}
    if(translationOpen&&translationMode==='translation')setTranslationMode('original');
    clearPickedExcerpt();
    setFigureListOpen(false);setPickingExcerpt(true);setAssistantOpen(false);
  }
  const refresh = useCallback(async (force = false) => {try{const found=await researchShelf.read(owner,force);papersRef.current=found;setPapers(found);setLibraryLoadError('');return found;}catch(failure){setLibraryLoadError(errorText(failure));throw failure;}}, [owner]);
  const queuePatch = useCallback((id:string, patch:ResearchPaperPatch, baseline?:ResearchCloudPaper, onSaved?:(saved:ResearchCloudPaper)=>void) => {
    const keepPosition = previewing || hasMobileResearchRecordSource() || jumpOrigin.current?.id === id;
    const durablePatch = keepPosition ? {...patch} : patch;
    if (keepPosition) {
      for (const field of ['lastOpenedAt','page','relativeTop','zoom','pageCount','extractedTitle'] as const) delete durablePatch[field];
      if (!Object.keys(durablePatch).length) return Promise.resolve();
    }
    const base=baseline||papersRef.current.find(value=>value.id===id) as ResearchCloudPaper|undefined;
    if(!base)return Promise.reject(new Error('文献记录尚未载入，请重新读取后保存。'));
    const entry={id,plan:prepareResearchPaperUpdate(base,durablePatch),onSaved};writeGeneration.current++;pendingPatches.current.push(entry);setSaving(value=>value+1);
    const job=writes.current.then(async()=>{
      if(writeFailed.current)throw new Error('仍有内容等待重新保存，请先处理保存提示。');
      const saved=await applyResearchPaperUpdate(owner,id,entry.plan);
      pendingPatches.current=pendingPatches.current.filter(value=>value!==entry);
      if(cloudOwner.current===owner){applyPaper(saved);entry.onSaved?.(saved);}
    });
    writes.current=job.catch(failure=>{if(cloudOwner.current===owner){writeFailed.current=true;setSaveError(errorText(failure));}}).finally(()=>{if(cloudOwner.current===owner)setSaving(value=>Math.max(0,value-1));});
    return job;
  }, [owner,applyPaper,previewing]);
  async function retryPending() {
    await writes.current;setSaving(value=>value+1);setSaveError('');writeFailed.current=false;
    const job=(async()=>{while(pendingPatches.current.length){const entry=pendingPatches.current[0];const saved=await applyResearchPaperUpdate(owner,entry.id,entry.plan);pendingPatches.current.shift();applyPaper(saved);entry.onSaved?.(saved);}})();
    writes.current=job.catch(failure=>{writeFailed.current=true;setSaveError(errorText(failure));}).finally(()=>setSaving(value=>Math.max(0,value-1)));
    await writes.current;
  }
  async function discardPending() {
    await writes.current;setSaving(value=>value+1);
    try{await refresh();pendingPatches.current=[];writeFailed.current=false;setSaveError('');setToast('已读取本机最新记录，当前笔记草稿仍保留。');}catch(failure){setSaveError(errorText(failure));}finally{setSaving(value=>Math.max(0,value-1));}
  }
  const finishPending = useCallback(async()=>{await writes.current;return !writeFailed.current;}, []);
  useLayoutEffect(()=>{sessionRef.current={selection,candidate,collecting,selectionMode,resultMode,tab,unifiedQuestion:true,conversations,figureListOpen,result,overview,note,noteAnchor,notesOpen,documentProgress:analysisProgress,assistantOpen,...(!mobile?{translationOpen,translationMode,comparisonCollapsed}:{})};},[selection,candidate,collecting,selectionMode,resultMode,tab,conversations,figureListOpen,result,overview,note,noteAnchor,notesOpen,analysisProgress,assistantOpen,mobile,translationOpen,translationMode,comparisonCollapsed]);
  const storeSession=useCallback((remember=true)=>{const id=activeRef.current,current=sessionRef.current;if(previewing||!id||!current||sessionHydrating.current)return;const stopped=!!controller.current||questionRequests.current.size>0;const snapshot:ResearchSession={...current,...(stopped?{stopped:true}:{})};if(remember)setWorkspaceSession(owner,'research',id,id,snapshot);void saveLocalReaderSession(owner,'research',id,id,snapshot).catch(()=>setSaveError('问答草稿暂未保存到本机，请检查存储空间。'));},[owner,previewing]);
  // Commit completed answers, thread actions and attachments before painting
  // them. Subsequent typing or opening a panel must not postpone these writes.
  useLayoutEffect(()=>{
    if(saveChatNow.current){saveChatNow.current=false;storeSession(false);}
  });
  useEffect(()=>{
    const save=()=>storeSession(false);
    const hidden=()=>{if(document.visibilityState==='hidden')save();};
    document.addEventListener('visibilitychange',hidden);
    window.addEventListener('pagehide',save);
    return()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',save);};
  },[storeSession]);
  useEffect(()=>{const timer=setTimeout(()=>storeSession(false),500);return()=>clearTimeout(timer);},[storeSession,activeId,selection,candidate,collecting,selectionMode,resultMode,tab,conversations,figureListOpen,result,overview,note,noteAnchor,notesOpen,assistantOpen,translationOpen,translationMode,comparisonCollapsed]);
  const restoreSession=useCallback(async(id:string)=>{
    if(previewing)return;
    type SavedSession=Partial<ResearchSession>&{text?:unknown};
    sessionHydrating.current=true;
    const saved=getWorkspaceSession<SavedSession>(owner,'research',id,id)
      ||await loadLocalReaderSession<SavedSession>(owner,'research',id,id).catch(()=>undefined);
    sessionHydrating.current=false;
    if(activeRef.current!==id)return;
    if(mobile){
      const layout=readResearchPhoneState(owner,id,'layout');
      setTranslationOpen(layout?.open??!!saved?.translationOpen);
      setTranslationMode(layout?.mode==='comparison'?'original':layout?.mode??'original');
      setComparisonCollapsed(!!layout?.collapsed);
    }
    if(!saved||typeof saved!=='object')return;

    // A portable v1 session can have only a draft. Restore each optional
    // field without replacing the reader's arrays and progress with undefined.
    restoringSelection.current=true;
    const restoredSelection=typeof saved.selection?.text==='string'?saved.selection:null;
    setSelection(restoredSelection);
    setSelectionToolsVisible(false);
    setCandidate(restoredSelection&&typeof saved.candidate?.text==='string'?saved.candidate:null);
    collectingRef.current=saved.collecting===true;
    setCollecting(collectingRef.current);
    // Legacy figure conversations used either their own tab or the selection tab.
    const legacyFigure = saved.tab === 'figures' || (!saved.unifiedQuestion && !saved.questionScope && saved.tab === 'selection' &&
      !restoredSelection && Boolean(saved.imageSelection || saved.imageMessages?.length));
    setTab(legacyFigure ? 'question' : saved.tab && saved.tab !== 'figures' && saved.tab !== 'notes' && tabs.includes(saved.tab) ? saved.tab : 'selection');
    const wasFigureChat=legacyFigure || saved.questionScope==='figures';
    setFigureListOpen(saved.questionScope==='paper' ? false : saved.figureListOpen===true);
    setSelectionMode(saved.selectionMode==='explain'?'explain':'translate');
    setResultMode((saved.resultMode??saved.selectionMode)==='explain'?'explain':'translate');
    setResult(restoredResult(saved.result));
    setOverview(restoredResult(saved.overview));
    const existing=saved.conversations;
    if(existing?.threads?.length && existing.threads.some(thread=>thread.id===existing.activeId)){
      setConversations({...existing,threads:existing.threads.map(thread=>({...thread,data:{
        ...emptyResearchChat(),...thread.data,messages:restoreMessages(thread.data?.messages),
      }}))});
    } else {
      const excerpt=researchSelectionSchema.safeParse(saved.questionSelection);
      const drafts=wasFigureChat ? [saved.imageQuestion,saved.question] : [saved.question,saved.imageQuestion];
      const paperHistory=restoreMessages(saved.messages), figureHistory=restoreMessages(saved.imageMessages);
      const prior=wasFigureChat ? [...paperHistory,...figureHistory] : [...figureHistory,...paperHistory];
      setConversations(createReadingConversations({
        messages:prior,question:[...new Set(drafts.filter((draft):draft is string=>typeof draft==='string' && !!draft.trim()))].join('\n\n'),
        imageSelection:saved.questionScope==='paper'?null:saved.imageSelection??null,
        figureCitation:saved.figureCitation,questionSelection:excerpt.success?excerpt.data:null,
      },prior[0]?.question));
    }
    setNote(typeof saved.note==='string'?saved.note:typeof saved.text==='string'?saved.text:'');
    setDocumentProgress(saved.documentProgress?{...emptyProgress,...saved.documentProgress}:emptyProgress);
    const anchor=researchNoteSchema.safeParse(saved.noteAnchor);
    setNoteAnchor(anchor.success && !anchor.data.kind ? anchor.data : undefined);
    setPanel(saved.notesOpen || (saved.tab==='notes' && saved.assistantOpen) ? 'notes' : saved.assistantOpen ? 'assistant' : null);
    if(!mobile){
      setTranslationOpen(saved.translationOpen===true);
      setTranslationMode(restoredTranslationMode(saved.translationMode,'comparison'));
      setComparisonCollapsed(saved.comparisonCollapsed===true);
    }
    if(saved.stopped)setAIError('上次操作已停止，已完成的内容和草稿仍保留。');
  },[owner,mobile,previewing]);
  useEffect(()=>{
    if(!previewing&&!jumpOrigin.current&&mobile&&view==='reader'&&activeId&&!opening&&!sessionHydrating.current){
      saveResearchPhoneState(owner,activeId,'layout',{open:translationOpen,mode:translationMode,collapsed:comparisonCollapsed});
    }
  },[previewing,mobile,view,activeId,owner,opening,translationOpen,translationMode,comparisonCollapsed]);
  const returnFromJump = useCallback(() => {
    const origin = jumpOrigin.current;
    if (!origin) return;
    pdfPosition.current?.restore(origin.position);
    setTranslationMode(origin.mode);
    setTranslationOpen(origin.open);
    jumpOrigin.current = null;
    setReviewingJump(false);
  }, []);
  const leaveWorkspace=useCallback(async()=>{if(!await finishPending())return false;returnFromJump();storeSession();++openToken.current;cancelAI();stopQuestions();setOpening(false);return true;},[finishPending,returnFromJump,storeSession,cancelAI,stopQuestions]);
  const openPaper = useCallback(async(id:string,push=true,fromHistory=false)=>{
    if(!previewing&&hasMobileResearchRecordSource())return false;
    if(!await leaveWorkspace())return false;
    if(!previewing&&hasMobileResearchRecordSource())return false;
    const destination='/research?paper='+encodeURIComponent(id);
    const token=++openToken.current;setError('');setRetryTarget('');setOpening(true);
    const route=new URLSearchParams(window.location.search);
    const record=!push&&route.get('paper')===id?route.get('record'):null;
    try {const current=await getResearchPaper(owner,id);if(token!==openToken.current||window.location.pathname!=='/research')return false;if(id===activeRef.current&&file){applyPaper(current);setRecordTarget(record);setView('reader');void queuePatch(id,{lastOpenedAt:Date.now()}).catch(()=>{});commitURL(destination,push);return true;}let blob:Blob|null=null;try{blob=await readResearchFile(owner,id,{onProgress:progress=>{if(token===openToken.current)transferProgress(current.title,progress);}});}catch(failure){if(current.fileAvailable||current.localFileAvailable!==false)throw failure;}if(token!==openToken.current||window.location.pathname!=='/research')return false;resetAI();applyPaper(current);setPages([]);setRequestedPage(undefined);activeRef.current=id;setActiveId(id);setFile(blob);await restoreSession(id);if(token!==openToken.current)return false;setRecordTarget(record);if(!blob)setPanel('notes');setView('reader');void queuePatch(id,{lastOpenedAt:Date.now()}).catch(()=>{});commitURL(destination,push);return true;}
    catch(failure){if(token===openToken.current&&window.location.pathname==='/research'){setError(errorText(failure));setRetryTarget(id);if(!fromHistory&&!previewing)window.history.replaceState(researchHistoryState(committedHistoryIndex.current),'',validURL.current);}return false;}
    finally{if(token===openToken.current){setOpening(false);setFileTransfer(null);}}
  },[owner,resetAI,leaveWorkspace,restoreSession,queuePatch,commitURL,applyPaper,file,transferProgress,previewing]);
  const openPaperRef=useRef(openPaper);useEffect(()=>{openPaperRef.current=openPaper;},[openPaper]);
  const invalidateOpening=useCallback(()=>{++openToken.current;},[]);
  useEffect(() => {
    if (!owner) return;
    let alive = true;
    const target = new URLSearchParams(window.location.search).get('paper');
    async function loadInitialView() {
      try {
        const found = await researchShelf.read(owner);
        if (!alive || window.location.pathname !== '/research') return;
        papersRef.current = found;
        setPapers(found);
        setLibraryLoadError('');
        if (!target || new URLSearchParams(window.location.search).get('paper') !== target || !previewing&&hasMobileResearchRecordSource()) return;
        if (found.some(paper => paper.id === target)) {
          const opened = await openPaperRef.current(target, false);
          if (alive && !opened && window.location.pathname === '/research') setView('library');
          return;
        }
        setError('本机文献库中未找到这篇文献，请重新导入原始 PDF。');
        setRetryTarget(target);
        if(!previewing)window.history.replaceState({}, '', '/research');
        setView('library');
      } catch (failure) {
        if (!alive) return;
        setLibraryLoadError(errorText(failure));
        if (target) setView('library');
      } finally {
        if (alive) setLoading(false);
      }
    }
    void loadInitialView();
    return () => {
      alive = false;
      invalidateOpening();
      controller.current?.abort();
    };
  }, [owner, invalidateOpening, previewing]);
  const leaveRef=useRef(leaveWorkspace);useEffect(()=>{leaveRef.current=leaveWorkspace;},[leaveWorkspace]);
  const storeSessionRef=useRef(storeSession);useEffect(()=>{storeSessionRef.current=storeSession;},[storeSession]);
  useEffect(()=>()=>{storeSessionRef.current();controller.current?.abort();for(const request of questionRequests.current.values())request.abort();},[owner]);
  useEffect(()=>{if(previewing)return;committedHistoryIndex.current=researchHistoryIndex(window.history.state)??0;window.history.replaceState(researchHistoryState(committedHistoryIndex.current),'',window.location.href);const back=async(event:Event)=>{if(repairingPop.current){repairingPop.current=false;return;}if(window.location.pathname!=='/research'||hasMobileResearchRecordSource())return;const token=++historyToken.current,id=new URLSearchParams(window.location.search).get('paper'),previousIndex=committedHistoryIndex.current,targetIndex=researchHistoryIndex(event instanceof PopStateEvent?event.state:window.history.state),previousURL=validURL.current;const restorePrevious=()=>{if(targetIndex!==null&&targetIndex!==previousIndex){repairingPop.current=true;window.history.go(previousIndex-targetIndex);}else window.history.replaceState(researchHistoryState(previousIndex),'',previousURL);};if(!await leaveRef.current()){if(token===historyToken.current&&window.location.pathname==='/research'&&!(hasMobileResearchRecordSource())){restorePrevious();setError('阅读记录尚未保存，请重试保存后再切换页面。');}return;}if(token!==historyToken.current||window.location.pathname!=='/research'||hasMobileResearchRecordSource())return;if(id){if(!await openPaperRef.current(id,false,true)){if(!(hasMobileResearchRecordSource()))restorePrevious();return;}}else{restoringSelection.current=true;setView('library');setError('');setRetryTarget('');validURL.current='/research';requestNavigationSync.current();}committedHistoryIndex.current=targetIndex??previousIndex;};window.addEventListener('popstate',back);window.addEventListener('transight:native-route',back);return()=>{window.removeEventListener('popstate',back);window.removeEventListener('transight:native-route',back);};},[previewing]);
  useEffect(()=>{
    if(!owner)return;let alive=true,refreshing=false,requested=false,libraryRequested=false,timer:ReturnType<typeof setTimeout>|undefined;
    const available=()=>alive&&document.visibilityState==='visible'&&window.location.pathname==='/research'&&(previewing||!hasMobileResearchRecordSource());
    const blocked=()=>pendingPatches.current.length>0||writeFailed.current;
    const removed=()=>{const id=activeRef.current;if(id)clearWorkspaceMaterial(owner,'research',id);++openToken.current;resetAI();activeRef.current='';setActiveId('');setFile(null);setPages([]);setView('library');validURL.current='/research';if(!previewing)window.history.replaceState({},'','/research');setToast('这篇文献已在另一标签页移除。');libraryRequested=true;requested=true;};
    // Focus and visibility often arrive together. One short, event-only delay
    // combines them without scheduling any reads while the reader sits idle.
    const schedule=()=>{if(!requested||refreshing||timer!==undefined||!available()||blocked())return;timer=setTimeout(()=>{timer=undefined;void synchronize();},150);};
    const synchronize=async()=>{
      if(refreshing||!requested||!available()||blocked())return;
      refreshing=true;requested=false;const readLibrary=libraryRequested;libraryRequested=false;const id=new URLSearchParams(window.location.search).get('paper')||'',generation=writeGeneration.current,openingToken=openToken.current;
      const current=()=>alive&&cloudOwner.current===owner&&available()&&generation===writeGeneration.current&&!blocked()&&openingToken===openToken.current&&id===(new URLSearchParams(window.location.search).get('paper')||'');
      try{if(id&&!readLibrary){const saved=await getResearchPaper(owner,id);if(!current()){requested=true;return;}applyPaper(saved);}else{const found=await researchShelf.read(owner);if(!current()){requested=true;libraryRequested ||= readLibrary;return;}papersRef.current=found;setPapers(found);if(id){const saved=found.find(paper=>paper.id===id);if(saved)applyPaper(saved);else removed();}}setLibraryLoadError('');}catch(failure){if(current()){if(id&&(failure as {status?:number}).status===404)removed();else setLibraryLoadError(errorText(failure));}}finally{refreshing=false;schedule();}
    };
    const changed=()=>{requested=true;schedule();};
    const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('transight-research-library'):null;
    if(channel)channel.onmessage=event=>{const change=event.data as {owner?:string;id?:string;deleted?:boolean;revision?:number};if(change.owner!==owner||!change.id)return;const known=papersRef.current.find(paper=>paper.id===change.id) as ResearchCloudPaper|undefined;if(!change.deleted&&Number.isSafeInteger(change.revision)&&known&&known.revision>=change.revision!)return;libraryRequested=true;changed();};
    const stopMerge=subscribeLocalData(event=>{if(event.workspace===owner&&(event.key===archiveMergeKey||(!activeRef.current&&(event.key.startsWith('research:paper:')||event.key.startsWith('research:file:'))))){libraryRequested=true;changed();}});
    resumeNavigationSync.current=schedule;requestNavigationSync.current=changed;
    window.addEventListener('focus',changed);window.addEventListener('online',changed);document.addEventListener('visibilitychange',changed);
    return()=>{alive=false;if(timer!==undefined)clearTimeout(timer);resumeNavigationSync.current=()=>{};requestNavigationSync.current=()=>{};stopMerge();channel?.close();window.removeEventListener('focus',changed);window.removeEventListener('online',changed);document.removeEventListener('visibilitychange',changed);};
  },[owner,resetAI,applyPaper,previewing]);
  // An event received during a queued write remains requested until the write
  // finishes. Conflicts stay blocked until the user resolves the saved draft.
  useEffect(()=>{resumeNavigationSync.current();},[saving,saveError]);
  async function returnToLibrary(){if(!await leaveWorkspace())return;if(recordPreview){recordPreview.onExit();return;}restoringSelection.current=true;setView('library');setError('');setRetryTarget('');commitURL('/research',true);void refresh().catch(()=>{});}
  useMobileBack(mobile&&(view==='reader'||previewing)?()=>{
    if(panel){setPanel(null);return true;}
    const close=Array.from(document.querySelectorAll<HTMLButtonElement>('.research-app [data-research-back-close]')).find(button=>button.getClientRects().length>0);
    if(close){close.click();return true;}
    if(collecting){finishCollecting();return true;}
    void returnToLibrary();
    return true;
  }:undefined);
  useEffect(()=>{
    let translation=connectionRevision(activeConnection('translation')),chat=connectionRevision(activeConnection('research-chat'));
    const changed=()=>{
      const nextTranslation=connectionRevision(activeConnection('translation')),nextChat=connectionRevision(activeConnection('research-chat'));
      if(nextTranslation!==translation){translation=nextTranslation;if(activeAction.current==='translate'||activeAction.current==='explain')cancelAI();setResult(null);}
      if(nextChat!==chat){chat=nextChat;if(activeAction.current==='overview')cancelAI();stopQuestions();setOverview(null);}
    };
    window.addEventListener(AI_CONNECTION_CHANGED,changed);window.addEventListener(AI_CONNECTION_REFRESH,changed);window.addEventListener('storage',changed);
    const stop=watchAIConnectionRevision(owner,changed);
    return()=>{window.removeEventListener(AI_CONNECTION_CHANGED,changed);window.removeEventListener(AI_CONNECTION_REFRESH,changed);window.removeEventListener('storage',changed);stop();};
  },[owner,cancelAI,stopQuestions]);

  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),3500);return()=>clearTimeout(timer);},[toast]);
  useEffect(()=>{const beforeUnload=(event:BeforeUnloadEvent)=>{if(saving||saveError){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',beforeUnload);return()=>window.removeEventListener('beforeunload',beforeUnload);},[saving,saveError]);
  useEffect(()=>{const input=inputRef.current,clear=()=>{importPreprocess.current=false;};input?.addEventListener('cancel',clear);return()=>{clear();input?.removeEventListener('cancel',clear);};},[owner]);
  async function importFiles(files:File[],preprocess=false) {
    if(importing||!owner||!files.length)return;setImporting(true);setError('');let first='';const failures:string[]=[];
    for(const document of files){try{const saved=await importResearchPaper(owner,document,{onProgress:progress=>transferProgress(document.name,progress)});queueResearchTextRecognition(document,owner,saved.id);if(preprocess)void startResearchPreparation(owner,saved);first ||= saved.id;}catch(failure){failures.push(`${document.name}：${errorText(failure)}`);}}
    try{await refresh();if(first)await openPaper(first);}catch(failure){failures.push(errorText(failure));}
    setError(failures.join('\n'));setFileTransfer(null);setImporting(false);if(inputRef.current)inputRef.current.value='';if(first&&preprocess)setToast('已加入书架，正在后台处理。可在 AI 深度预处理中查看进度。');
  }
  async function retryFileUpload(id:string){
    const current=papersRef.current.find(value=>value.id===id);if(!current)return;
    try{setError('');await syncResearchPaperFile(owner,id,{onProgress:progress=>transferProgress(current.title,progress)});await refresh();setToast('PDF 原文件已保存在本机。');}catch(failure){setError(errorText(failure));}finally{setFileTransfer(null);}
  }
  const onReady=useCallback((info:ResearchPdfInfo)=>{
    setPages(info.pages);
    setTranslationPages(info.translationPages||info.pages);
    const id=activeRef.current,stored=papersRef.current.find(item=>item.id===id);
    const title=info.title&&info.title!=='科研文献'?info.title:undefined;
    if(stored&&(stored.pageCount!==info.pageCount||(title&&title!==stored.extractedTitle))){
      void queuePatch(id,{...(title?{extractedTitle:title}:{}),pageCount:info.pageCount}).catch(()=>{});
    }
  },[queuePatch]);
  const onPageChange=useCallback((page:number,resetPosition=false)=>{setVisiblePage(page);const id=activeRef.current;if(id)void queuePatch(id,mobile&&resetPosition?{page,relativeTop:0}:{page}).catch(()=>{});},[queuePatch,mobile]);
  const onSelection=useCallback((value:MarkableSelection|null)=>{
    // A pinned excerpt survives page rendering. New drag events only replace
    // the candidate; committing is explicit so one drag never adds many copies.
    if(restoringSelection.current&&!value)return;
    if(value){restoringSelection.current=false;setSelectionToolsVisible(true);}
    if(collectingRef.current&&!value)return;
    if(!value&&!selection)return;
    if(activeAction.current==='translate'||activeAction.current==='explain')cancelAI();setResult(null);
    if(collectingRef.current&&selection)setCandidate(value);else{setSelection(value);setCandidate(null);}
    if(value){
      figureRequest.current?.abort();setLoadingFigure('');setAIError('');
    }
  },[cancelAI,selection]);
  async function openFigure(figure: IndexedFigure, citation?: FigureCitation) {
    if (!file || !paper) return;
    figureRequest.current?.abort();
    const existingIndex = activeFigures.findIndex(item => item.figureId === figure.id || sameImage(item.image, figure));
    if (existingIndex >= 0) {
      if (!citation && figureListOpen) {
        removeFigureAt(existingIndex);
        return;
      }
      const next = activeFigures.map((item, idx) => idx === existingIndex ? {...item, citation: citation ?? item.citation} : item);
      const last = next.at(-1);
      updateChat({attachedFigures: next, imageSelection: last?.image ?? null, figureCitation: last?.citation});
      setPickingExcerpt(false); setTab('question'); setAssistantOpen(true);
      if (citation) setFigureListOpen(false);
      return;
    }
    if (activeFigures.length >= 9) {
      setFigureError('一次最多同时选择 9 张图表进行提问。');
      setToast('一次最多同时选择 9 张图表');
      return;
    }
    const request = new AbortController();
    figureRequest.current = request;
    setPickingExcerpt(false); setTab('question'); setAssistantOpen(true); setFigureError(''); setLoadingFigure(figure.id);
    try {
      const {renderResearchFigure} = await import('@/lib/research-figures');
      const image = await renderResearchFigure(file, figure, request.signal);
      if (request.signal.aborted || activeRef.current !== paper.id) return;
      const next = [...activeFigures, {image, figureId: figure.id, label: figure.label, citation}];
      updateChat({attachedFigures: next, imageSelection: image, figureCitation: citation});
      if (citation) setFigureListOpen(false);
    } catch (error) {
      if (!request.signal.aborted) {setFigureError(errorText(error)); setFigureListOpen(true);}
    } finally {
      if (!request.signal.aborted) setLoadingFigure('');
    }
  }
  useResearchFigureLinks(workspaceRef, guide?.figures, visiblePage,
    view === 'reader' && !!file && (!translationOpen || translationMode === 'original' || translationMode === 'comparison'), openFigure);
  const locate=useCallback((page:number,region?:ResearchImageSelection['region'],relativeTop?:number)=>{if(!file){setToast('请先导入同一份原始 PDF，再定位这条笔记的原文。');return;}setRequestedPage(previous=>({page,region,relativeTop,nonce:(previous?.nonce||0)+1}));if(mobile)setPanel(null);},[file,mobile]);
  function saveReadingPosition(id: string, position: ResearchReadingPosition) {
    const {page, relativeTop, zoom} = position;
    return queuePatch(id, mobile ? {page, relativeTop} : {page, relativeTop, zoom});
  }
  function beginSourceVisit() {
    if (previewing || jumpOrigin.current) return true;
    const position = pdfPosition.current?.capture();
    if (!position) {setToast('原文正在载入，请稍后再定位。'); return false;}
    void saveReadingPosition(activeId, position).catch(() => {});
    jumpOrigin.current = {id: activeId, position, mode: translationMode, open: translationOpen};
    setReviewingJump(true);
    return true;
  }
  function visitNote(page: number, region?: ResearchImageSelection['region'], relativeTop?:number) {
    if (previewing || !file) {locate(page, region, relativeTop); return;}
    if (!beginSourceVisit()) return;
    pdfPosition.current?.goToSource(page, region, relativeTop);
    if (mobile) setPanel(null);
  }
  function visitNoteText(entry: ResearchNote) {
    const source = noteImageSources(entry)[0];
    const segment=entry.segments?.[0];
    visitNote(source?.page ?? segment?.page ?? entry.page, source?.region ?? segment?.rects[0],entry.relativeTop);
  }
  function confirmJump() {
    const position = pdfPosition.current?.capture();
    if (!jumpOrigin.current || !position) return;
    pdfPosition.current?.clearLocationHint();
    jumpOrigin.current = null;
    setReviewingJump(false);
    void saveReadingPosition(activeId, position).catch(() => {});
  }
  useEffect(()=>{
    if(!recordTarget||!paper||paper.id!==activeId||view!=='reader'||opening)return;
    const highlight=paper.highlights?.find(entry=>entry.id===recordTarget)?.segments[0];
    const note=paper.notes.find(entry=>entry.id===recordTarget);
    const source=note&&noteImageSources(note)[0];
    if(highlight)locate(highlight.page,highlight.rects[0]);
    else if(note)locate(source?.page??note.segments?.[0]?.page??note.page,source?.region??note.segments?.[0]?.rects[0],note.relativeTop);
    else setToast('这条记录已移除或无法定位。');
    setRecordTarget(null);
  },[recordTarget,paper,activeId,view,opening,locate]);
  function startCollecting() {
    if(!selection)return;
    collectingRef.current=true;setCollecting(true);setCandidate(null);setAIError('');
    setSelection({...selection,segments:selectionSegments(selection)});
    window.getSelection()?.removeAllRanges();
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
  function openSelectionMode(mode:SelectionMode) {
    if(mode!==selectionMode){
      if(activeAction.current==='translate'||activeAction.current==='explain')cancelAI();
      setSelectionMode(mode);setAIError('');
    }
    setPickingExcerpt(false);setTab('selection');setAssistantOpen(true);
  }
  async function copyExcerpt() {
    if(!selection)return;
    try {await copyReadingText(selection.text);setToast('原文已复制');}
    catch {setToast('复制失败，请重试');}
  }
  async function runAI(action:ResearchAction,textOnly=false) {
    if(!paper||(!pages.length&&!hasFigures)||busy)return;
    if((action==='translate'||action==='explain')&&(!selection||candidate))return;
    const asking=action==='question', asked=question.trim();
    if(asking&&(!asked||loadingFigure||questionRequests.current.has(chatId)))return;
    const withFigure=asking&&hasFigures;
    const savedEvidence=guide?.pageEvidence;
    const wholeDocument=(action==='overview'&&savedEvidence?.length!==pages.length)||(asking&&!withFigure&&!questionSelection&&!hasText&&!savedEvidence?.length);
    const currentPaper=paper.id, abort=new AbortController();
    const submissionId=crypto.randomUUID(),draftRevision=draftRevisions.current.get(chatId)||0;
    let answered=false;
    const current=()=>!abort.signal.aborted&&activeRef.current===currentPaper&&
      (asking?questionRequests.current.get(chatId)===abort:controller.current===abort);
    const connection=activeConnection(asking||action==='overview'?'research-chat':'translation');
    let trace:ResearchActivityTrace={model:connectionModelName(connection),connection:{id:connection.id,kind:connection.kind,name:connection.name,model:connection.model},entries:[]};
    let activityTimer:ReturnType<typeof setTimeout>|undefined;
    const updateActivity=(event:ProviderActivity)=>{
      if(!asking||!current())return;
      trace=appendResearchActivity(trace,event);
      if(activityTimer)return;
      activityTimer=setTimeout(()=>{activityTimer=undefined;if(current())setActivities(all=>({...all,[chatId]:{...all[chatId],trace}}));},100);
    };
    const updateProgress=(progress:ResearchDocumentProgress)=>{
      if(!current())return;
      if(asking&&['preparing','reading','ready'].includes(progress.phase))updateActivity({kind:'stage',id:'document',operation:'replace',text:
        progress.phase==='preparing'?'正在准备本次提问需要的文献。':progress.phase==='reading'?`正在读取文献：${progress.completed} / ${progress.total} 页。`:`本次文献材料已准备：${progress.completed} 页。`});
      if(asking)setActivities(all=>({...all,[chatId]:{...all[chatId],progress}}));else setDocumentProgress(progress);
    };
    if(asking) {
      questionRequests.current.set(chatId,abort);
      trace=appendResearchActivity(trace,{kind:'stage',id:'request',operation:'replace',text:'正在准备本次提问。'});
      setActivities(all=>({...all,[chatId]:{pending:asked,submissionId,trace}}));
      const submission:Message={id:submissionId,question:asked,result:null,state:'pending',thinking:trace,
        ...(hasFigures?{sources:activeFigures.map(item=>({page:item.image.page,region:{...item.image.region}}))}:{}),
        ...(questionSelection?{selection:questionSelection}:{}),
        ...(chatQuote?{chatQuote}:{})};
      commitConversations(store=>updateReadingConversation(store,chatId,data=>({...data,
        messages:[...data.messages,submission].slice(-40),question:'',questionSelection:null,imageSelection:null,figureCitation:undefined,attachedFigures:[],chatQuote:null,
      }),asked));
      clearPickedExcerpt();
      setFigureListOpen(false);
    } else {
      controller.current?.abort();controller.current=abort;activeAction.current=action;setBusy(action);
    }
    setAIError('');
    if(wholeDocument&&textOnly)updateProgress({...emptyProgress,phase:'text-only'});
    try {
      const visual=wholeDocument&&!textOnly&&file?await prepareResearchDocument({owner,paperId:currentPaper,title:paper.title,file,pageCount:pages.length,nativePages:pages,signal:abort.signal,memory:documentMemory.current,onProgress:updateProgress}):undefined;
      if(!current())return;
      const askedForModel=chatQuote?`【引用此前${chatQuote.role==='user'?'我的提问':'AI的回答'}】：“${chatQuote.text.slice(0,800)}”\n追问：${asked}`.slice(0,2000):asked;
      const figureAttachments=activeFigures.map(item=>({
        image:item.image,
        entry:guide?.figures.find(f=>(item.figureId&&f.id===item.figureId)||sameImage(item.image,f))||undefined,
        citation:item.citation,
      }));
      const request=asking ? buildResearchQuestionRequest({
        title:paper.title,pages,question:askedForModel,messages:messages.filter((message):message is Message & {result:ResearchResult}=>!!message.result),selection:questionSelection??undefined,visualPages:textOnly ? [] : visual?.pages,guide,
        figures:figureAttachments.length?figureAttachments:undefined,
      }) : {path:'/api/research',body:{action,title:paper.title,pages,
        ...(action==='overview'?{visualPages:textOnly ? undefined : visual?.pages ?? savedEvidence, ...(!textOnly&&!visual&&savedEvidence?.length?{visualSource:'saved-guide'}:{})}:{selection:analysisSelection(selection)})}};
      const body=JSON.stringify(request.body);
      if(!withFigure && new TextEncoder().encode(body).length>researchLimits.requestBytes)throw new Error('本次文献内容超过分析容量，请拆分文献后重试。已读取的图文信息仍保留。');
      updateActivity({kind:'stage',id:'request',operation:'replace',text:'正在连接模型…'});
      const response=await assistResearchFetch(request.path,{method:'POST',headers:{'Content-Type':'application/json','X-Reading-Owner':owner,...(visual?{'X-Research-Cache-Key':visual.cacheKey}:{})},signal:abort.signal,body},asking?updateActivity:undefined);
      const data=await readerJSON(response,'AI 未返回有效结果，请重试。') as {result?:ResearchResult;error?:string};
      if(!response.ok||!data.result)throw new Error(data.error||'AI 未返回有效结果，请重试。');
      if(!current())return;
      if(asking){
        answered=true;
        commitConversations(store=>updateReadingConversation(store,chatId,chat=>({...chat,
          messages:chat.messages.map(message=>message.id===submissionId?{...message,result:data.result!,state:undefined,thinking:trace}:message),
        }),asked));
      }else if(action==='overview')setOverview(data.result);else {setResultMode(action==='explain'?'explain':'translate');setResult(data.result);}
    }catch(failure){
      if(!current())return;
      if(asking)setActivities(all=>({...all,[chatId]:{...all[chatId],error:errorText(failure)}}));
      else setAIError({action,text:errorText(failure)});
    }finally{
      clearTimeout(activityTimer);
      if(asking && questionRequests.current.get(chatId)===abort){
        if(!answered)commitConversations(store=>updateReadingConversation(store,chatId,chat=>({...chat,
          messages:chat.messages.map(message=>message.id===submissionId?{...message,state:abort.signal.aborted?'cancelled' as const:'failed' as const,thinking:trace}:message),
          ...((draftRevisions.current.get(chatId)||0)===draftRevision&&!chat.question&&!chat.questionSelection&&!chat.imageSelection&&!chat.attachedFigures?.length&&!chat.chatQuote
            ?{question,questionSelection,imageSelection,figureCitation,attachedFigures:activeFigures,chatQuote}:{}),
        })));
        questionRequests.current.delete(chatId);setActivities(all=>({...all,[chatId]:{...all[chatId],pending:undefined,trace,
          ...(abort.signal.aborted&&all[chatId]?.progress?{progress:{...all[chatId].progress!,phase:'cancelled' as const}}:{}),
        }}));
      }else if(controller.current===abort){controller.current=null;activeAction.current=null;setBusy(null);}
    }
  }
  async function saveHighlight(color:ResearchHighlightColor) {
    if(!paper||!paper.pageCount||!selection||candidate||saving||saveError)return;
    const segments=selectionSegments(selection);
    if(segments.some(segment=>!segment.rects?.length))return;
    const existing=matchingHighlight(paper.highlights||[],selection);
    if(existing?.color===color){editHighlight(existing);return;}
    if(!existing&&(paper.highlights?.length||0)>=2000){setAIError('当前文献已保存 2000 条高亮，请在笔记中删除部分标记后再添加。');return;}
    const nativeSelection=window.getSelection();
    const ranges=Array.from({length:nativeSelection?.rangeCount||0},(_,index)=>{
      const range=nativeSelection!.getRangeAt(index);
      return {start:range.startContainer,startOffset:range.startOffset,end:range.endContainer,endOffset:range.endOffset};
    });
    setHighlightColor(color);
    const highlight:ResearchHighlight=existing ? {...existing,color} : {id:crypto.randomUUID(),color,quote:selection.text,createdAt:Date.now(),segments:segments.map(segment=>({...segment,rects:segment.rects!.map(rect=>({...rect}))})) as ResearchHighlightSegment[]};
    const highlights=existing?(paper.highlights||[]).map(value=>value.id===existing.id?highlight:value):[highlight,...(paper.highlights||[])];
    await queuePatch(paper.id,{highlights},paper as ResearchCloudPaper,saved=>{
      if(activeRef.current!==saved.id)return;
      const current=window.getSelection();
      if(ranges.length&&current?.rangeCount===ranges.length&&ranges.every((saved,index)=>{
        const range=current.getRangeAt(index);
        return range.startContainer===saved.start&&range.startOffset===saved.startOffset&&range.endContainer===saved.end&&range.endOffset===saved.endOffset;
      }))current.removeAllRanges();
      const stored=saved.highlights?.find(mark=>mark.id===highlight.id);
      if(stored)editHighlight(stored,saved);
    }).catch(()=>{});
  }
  function makeNote(source:MarkableSelection|null, fallbackPage:number):ResearchNote {
    const pages=source?selectedPages(source):[fallbackPage];
    const parts=source?selectionSegments(source):[];
    const segments=parts.flatMap(({page,text,rects})=>rects?.length?[{page,text,rects:rects.map(rect=>({...rect}))}]:[]);
    return {id:crypto.randomUUID(),page:pages[0],...(pages.length>1?{pages}:{}),
      quote:source?.text||'',content:'',createdAt:Date.now(),
      ...(segments.length && segments.length===parts.length?{segments}:{})};
  }
  function editHighlight(mark:ResearchHighlight, base=paper as ResearchCloudPaper|undefined) {
    if(!base || saving || saveError)return;
    const pages=[...new Set(mark.segments.map(segment=>segment.page))].sort((a,b)=>a-b);
    const entry: ResearchNote={id:mark.id, page:pages[0], pages, quote:mark.quote, content:mark.note??'', createdAt:mark.createdAt};
    setAnnotationError('');
    setAnnotationEditor({entry, base, editing:true, sessionDraft:false, highlightId:mark.id});
  }
  function openAnnotation(){
    const mark=matchingHighlight(paper?.highlights||[], selection);
    if(mark) editHighlight(mark);
    else openNoteEditor(false);
  }
  function openNoteEditor(resume:boolean) {
    if(!paper||!paper.pageCount||candidate||annotationEditor)return;
    const useDraft=resume && !!note.trim();
    const source=resume&&!useDraft?null:selection;
    const entry=useDraft&&noteAnchor?noteAnchor:makeNote(source,pdfPosition.current?.capture()?.page??paper.page);
    const sessionDraft=useDraft||!note.trim();
    if(sessionDraft)setNoteAnchor(entry);
    setAnnotationError('');
    setAnnotationEditor({entry:{...entry,content:useDraft?note:''},base:paper as ResearchCloudPaper,editing:false,sessionDraft});
  }
  function editRecord(entry:ResearchNote) {
    if(!paper)return;
    setAnnotationError('');
    setAnnotationEditor({entry:{...entry},base:paper as ResearchCloudPaper,editing:true,sessionDraft:false});
  }
  async function saveAnnotation() {
    if(!annotationEditor||saving||saveError)return;
    const {entry,base,editing,highlightId}=annotationEditor;
    if(!editing&&base.notes.length>=2000){setAnnotationError('本篇文献已保存 2000 条记录，请先移除不需要的记录。');return;}
    const updated={...entry,content:entry.content.trim()};
    if(updated.kind!=='bookmark')delete updated.color;
    const patch:ResearchPaperPatch=highlightId
      ? {highlights:base.highlights?.map(mark=>mark.id===highlightId ? {...mark,note:updated.content} : mark)}
      : {notes:editing ? base.notes.map(record=>record.id===entry.id?updated:record) : [updated,...base.notes]};
    try{
      await queuePatch(base.id,patch,base);
      if(activeRef.current!==base.id)return;
      if(annotationEditor.sessionDraft){setNote('');setNoteAnchor(undefined);}
      if(!editing||highlightId){clearSelection();window.getSelection()?.removeAllRanges();}
      setAnnotationEditor(null);setToast(entry.kind==='bookmark'?'书签名称已保存':highlightId?'批注已保存':'笔记已保存');
    }catch(failure){setAnnotationError(errorText(failure));}
  }
  async function saveSelectionResult(includeAnalysis:boolean) {
    if(!paper||!selection||candidate||saving||saveError)return;
    const entry=makeNote(selection,paper.page);
    if(includeAnalysis && result)entry.content=[result.answer,...result.sections.map(section=>section.heading+'\n'+section.content+(section.pages.length?'\n原文：第 '+section.pages.join('、')+' 页':''))].join('\n\n');
    try{await queuePatch(paper.id,{notes:[entry,...paper.notes]});setToast('已加入阅读笔记');}catch(failure){setAIError(errorText(failure));}
  }

  async function saveImageNote(message:ImageMessage,createdAt:number) {
    if(!paper)return;
    const sources=message.sources, sourcePages=[...new Set(sources.map(source=>source.page))].sort((a,b)=>a-b);
    const content=['提问：'+message.question,...(message.selection?['引用选文（'+pageLabel(selectedPages(message.selection))+'）\n'+message.selection.text]:[]),message.result.answer,...message.result.sections.map(section=>section.heading+'\n'+section.content),message.result.scope].join('\n\n');
    const entry:ResearchNote={id:crypto.randomUUID(),page:sourcePages[0],...(sourcePages.length>1?{pages:sourcePages}:{}),quote:(guide?.figures.find(figure=>sources.length===1&&sameImage(figure,sources[0]))?.label||'图表')+' · '+pageLabel(sourcePages),...(sources.length===1?{imageRegion:{...sources[0].region}}:{}),imageSources:sources.map(source=>({page:source.page,region:{...source.region}})),content,createdAt};
    try {await queuePatch(paper.id,{notes:[entry,...paper.notes]});setToast('图表解读已加入阅读笔记');}catch{}
  }
  async function removePaper() {
    if(!removeId)return;const id=removeId;setRemoveId('');
    try{await writes.current;if(writeFailed.current)return;if(id===activeRef.current)cancelAI();if(id===activeRef.current){setTranslationOpen(false);}await deleteResearchPaper(owner,id,(papersRef.current.find(value=>value.id===id) as ResearchCloudPaper|undefined)?.revision);cancelResearchTextRecognition(owner,id);await deleteResearchTranslationCache(owner,id);await deleteResearchOcrCache(owner,id);await deleteResearchDocumentCache(owner,id);for(const key of documentMemory.current.keys()){const scope=JSON.parse(key) as string[];if(scope[0]===owner&&scope[1]===id)documentMemory.current.delete(key);}clearWorkspaceMaterial(owner,'research',id);if(id===activeRef.current){++openToken.current;resetAI();activeRef.current='';setActiveId('');setFile(null);setPages([]);}await refresh();if(id===activeId){setView('library');validURL.current='/research';window.history.replaceState({},'','/research');}}
    catch(failure){setError(errorText(failure));}
  }
  const comparisonVisible=translationOpen&&translationMode==='comparison';
  const readingTranslatedPane=false;
  const readingPage=visiblePage;
  const isBookmarked=!!paper?.notes.some(entry=>entry.kind==='bookmark'&&entry.page===readingPage);
  async function toggleBookmark() {
    const position=pdfPosition.current?.capture();
    if(!paper||!position||saving||saveError)return;
    const translated=readingTranslatedPane?position.translation:undefined;
    const page=translated?.page??position.page, relativeTop=translated?.top??position.relativeTop;
    const onThisPage=(entry:ResearchNote)=>entry.kind==='bookmark'&&entry.page===page;
    const existing=paper.notes.find(onThisPage);
    const bookmark:ResearchNote={id:crypto.randomUUID(),kind:'bookmark',page,relativeTop,content:'',createdAt:Date.now(),
      quote:pages.find(value=>value.page===page)?.text.trim().slice(0,240)||''};
    try {
      const notes=existing?paper.notes.filter(entry=>entry.id!==existing.id):[bookmark,...paper.notes];
      await queuePatch(paper.id,{notes});setToast(existing?'书签已移除':'已添加第 '+page+' 页书签');
    } catch(failure){setToast(errorText(failure));}
  }
  async function exportNotes() {
    if(!paper)return;
    const highlights=(paper.highlights||[]).map(value=>`## 高亮 · ${pageLabel([...new Set(value.segments.map(segment=>segment.page))])} · ${highlightColors.find(color=>color.value===value.color)?.label}\n\n> ${value.quote.replace(/\n/g,'\n> ')}\n${value.note?'\n'+value.note+'\n':''}`).join('\n');
    const content=`# ${paper.title}\n\n`+highlights+paper.notes.map(value=>`## ${value.kind==='bookmark'?'书签':'笔记'} · ${pageLabel(value.pages||[value.page])}\n\n${noteImageSources(value).map(({page,region})=>'第 '+page+' 页图表区域（页面比例）：左 '+Math.round(region.x*100)+'%，上 '+Math.round(region.y*100)+'%，宽 '+Math.round(region.width*100)+'%，高 '+Math.round(region.height*100)+'%。\n\n').join('')}${value.quote?'> '+value.quote.replace(/\n/g,'\n> ')+'\n\n':''}${value.content}\n`).join('\n');
    const blob=new Blob([content],{type:'text/markdown;charset=utf-8'});
    const name=paper.name.replace(/\.pdf$/i,'')+'-阅读笔记.md';
    if(mobile&&portableFiles()){
      try{const saved=await savePortableBlob(blob,name);setToast('已保存 '+saved.name);}
      catch(failure){if(!fileSelectionCancelled(failure))setToast(errorText(failure));}
      return;
    }
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const textTooLarge=pages.some(value=>value.text.length>100000)||pages.reduce((total,value)=>total+value.text.length,0)>2000000;
  const hasText=!textTooLarge&&pages.some(value=>value.text.trim());
  const canAnalyzeDocument=!textTooLarge&&pages.length>0&&!!file;
  const savedHighlight=matchingHighlight(paper?.highlights||[],selection);
  const canHighlight=!!paper?.pageCount&&!!selection&&!candidate&&selectionSegments(selection).every(segment=>!!segment.rects?.length);
  const readingDocument=(busy==='overview'||busy==='question')&&(documentProgress.phase==='reading'||documentProgress.phase==='preparing');
  const paperQuestion=tab==='question';
  const showDocumentStatus=tab==='overview'||(paperQuestion&&Boolean(activity?.progress)&&!activity?.pending);
  const stopActive=()=>{if(activity?.pending&&paperQuestion)questionRequests.current.get(chatId)?.abort();else cancelAI();};
  const matchesView=(action:AssistantAction)=>action==='vision'||action==='question'?paperQuestion:
    action==='overview'?tab==='overview':tab==='selection';
  const progressNotice=busy&&!paperQuestion&&matchesView(busy)&&!readingDocument?<div className="research-ai-progress" role="status"><LoaderCircle size={17} className="animate-spin"/><span>{readingDocument?'正在读取全文图文…':busy==='translate'?'正在翻译选文…':busy==='explain'?'正在解读所选内容…':busy==='overview'?'正在整理全文要点…':busy==='vision'?'正在解读图表…':'正在结合文献回答…'}</span><button onClick={stopActive}>取消</button></div>:null;
  const errorNotice=aiError&&(!!activity?.error&&paperQuestion||typeof failure==='string'||matchesView(failure.action))&&!(documentProgress.phase==='error'&&documentProgress.message===aiError&&showDocumentStatus)?<div className="research-ai-error" role="alert">{aiError}<AIConfigurationAction error={aiError}/></div>:null;
  const displayOverview=overview||guide?.overview;
  const questionReady=hasFigures||canAnalyzeDocument;
  const sourceCitation=figureCitation||currentFigure?.references[0];

  const visibleResult=resultMode===selectionMode?result:null;
  const visibleSelection=selection && selectionSegments(selection).findLast(segment=>segment.page===visiblePage);
  const selectionAnchor=candidate||visibleSelection;
  const crossPageButton=<button type="button" className="research-cross-page-button" aria-pressed={collecting}
            aria-label={collecting?'结束接续':'跨页选择'} title={collecting?'已保留的选文不会因翻页丢失':'保留选文后继续翻页选择'}
            disabled={!!candidate} onPointerDown={event=>event.preventDefault()} onClick={collecting?finishCollecting:startCollecting}><Layers size={14}/><span>{collecting?'结束接续':'跨页选择'}</span></button>;

  const libraryMessages = <>
    {error&&<div className="research-banner" role="alert"><span>{error}</span>{retryTarget&&<Button size="sm" variant="outline" disabled={opening} onClick={()=>void openPaper(retryTarget)}>重试打开</Button>}<button aria-label="关闭提示" onClick={()=>setError('')}><X size={16}/></button></div>}
    {fileTransfer&&<div className="research-file-transfer" role="status"><LoaderCircle size={15} className="animate-spin"/><span>{fileTransfer.progress.stage==='uploading'?'正在保存到本机':fileTransfer.progress.stage==='downloading'?'正在读取本机文件':'正在校验原文件'} · {fileTransfer.name}</span><progress aria-label="PDF 文件传输进度" value={fileTransfer.progress.completedBytes} max={Math.max(1,fileTransfer.progress.totalBytes)}/><small>{Math.round(fileTransfer.progress.completedBytes/Math.max(1,fileTransfer.progress.totalBytes)*100)}%</small></div>}
    {saveError&&<div className="research-banner" role="alert">本机保存未完成：{saveError}。当前草稿保留在页面中。<Button size="sm" variant="outline" onClick={()=>void retryPending()} disabled={saving>0}>重试保存</Button><Button size="sm" variant="outline" onClick={()=>void discardPending()} disabled={saving>0}>放弃未提交修改并读取本机记录</Button></div>}
  </>;
  const assistantPanel=<><div className="research-assistant-heading"><FlaskConical size={20}/><strong>科研助手</strong><PreprocessButton research inReader disabled={!owner||!file}/>{mobile&&<button type="button" className="research-assistant-expand" aria-label={assistantExpanded?'还原助读面板':'全屏显示助读'} onClick={()=>setAssistantExpanded(value=>!value)}>{assistantExpanded?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>}<button aria-label="收起科研助手" onClick={()=>setAssistantOpen(false)}><X size={17}/></button></div><div className="research-assistant-tabs reader-assistant-nav" role="tablist" aria-label="科研辅助功能">{([['selection','翻译与解读'],['overview','概览'],['question','问答']] as const).map(([id,label])=><button key={id} role="tab" aria-selected={tab===id} onClick={()=>{figureRequest.current?.abort();setLoadingFigure('');setTab(id);setAIError('');}} className={tab===id?'active':''}>{label}</button>)}</div><div className={`research-assistant-body ${paperQuestion?'research-assistant-body-question':''}`} role="tabpanel">
        {showDocumentStatus&&paper&&<ResearchDocumentStatus {...documentProgress} total={pages.length||paper.pageCount} onCancel={readingDocument?stopActive:undefined} onRetry={!busy&&canAnalyzeDocument?()=>void runAI(paperQuestion?'question':'overview'):undefined} onTextOnly={!busy&&hasText?()=>void runAI(paperQuestion?'question':'overview',true):undefined}/>}

        {tab==='selection'&&(selection?<>
            <div className="research-selected">
              <div><span>{pageLabel(selectedPages(selection))} · {selection.text.length} 字符</span><button aria-label="清除选文" onClick={clearSelection}><X size={14}/></button></div>
              <blockquote>{selection.text}</blockquote>
            </div>
            {collecting&&<div className="research-continuation is-collecting">
              <>
                <div className="research-continuation-heading"><span><Layers size={14}/>已保留 {selectionSegments(selection).length} 段</span></div>
                <p>跨页选取后，点击「加入选文」。</p>
                {candidate&&<div className="research-candidate">
                  <span>待加入 · 第 {candidate.page} 页</span>
                  <blockquote>{candidate.text}</blockquote>
                  <div><Button size="sm" onClick={addCandidate}><Plus size={13}/>加入选文</Button><button onClick={()=>{setCandidate(null);setAIError('');}}>取消本段</button></div>
                </div>}
              </>
            </div>}
            <div className="summary-mode-choices research-selection-modes" role="group" aria-label="选文助读方式">
              <button type="button" className={selectionMode==='translate'?'active':''} aria-pressed={selectionMode==='translate'} onClick={()=>openSelectionMode('translate')}>翻译 / 解析</button>
              <button type="button" className={selectionMode==='explain'?'active':''} aria-pressed={selectionMode==='explain'} onClick={()=>openSelectionMode('explain')}>深度解读</button>
            </div>
            <div className="research-action-row"><Button disabled={!!busy||!hasText||!!candidate} onClick={()=>void runAI(selectionMode)}>
              {selectionMode==='translate'?<><Languages size={16}/>翻译选文</>:<><Sparkles size={16}/>解读选文</>}
            </Button></div>
            {candidate&&<p className="research-pending-hint">请先加入或取消待选段落，再翻译或保存。</p>}
            {visibleResult&&<ResearchAnswer value={visibleResult} onQuote={attachChatQuote} disabled={!!busy}/>}
            {visibleResult?<Button className="research-save-quote" variant="outline" disabled={!!saving||!!saveError||!!candidate} onClick={()=>void saveSelectionResult(true)}><BookmarkPlus size={16}/>保存选文与解读</Button>:<Button className="research-save-quote" variant="outline" disabled={!!saving||!!saveError||!!candidate} onClick={()=>void saveSelectionResult(false)}><BookmarkPlus size={16}/>收藏选文</Button>}
          </>:<div className="assistant-empty"><Languages size={24} aria-hidden="true"/><h3>{collecting?'选择起始段落':'选择一段原文'}</h3>
            <p>{collecting?'跨页选取后，点击「加入选文」。':mobile?'长按原文选取段落，即可翻译或解读。':'拖选原文中的段落，即可翻译或解读。'}</p>
          </div>)}
        {tab==='overview'&&<><div className="research-section-heading"><FileSearch size={17}/><h2>论文概览</h2></div><Button className="research-full-button" disabled={!canAnalyzeDocument||!!busy} onClick={()=>void runAI('overview')}><Sparkles size={16}/>{displayOverview?'重新提取要点':'生成论文概览'}</Button>{displayOverview&&<ResearchAnswer value={displayOverview} onQuote={attachChatQuote} disabled={!!busy}/>}</>}
        {paperQuestion&&<>
          <div className="chat-thread-heading"><ReadingConversationMenu conversations={conversations}
            onCreate={()=>{leaveChatTools();commitConversations(store=>addReadingConversation(store,emptyResearchChat()));}}
            onSelect={id=>{leaveChatTools();commitConversations(store=>selectReadingConversation(store,id));}}
            onRename={(id,title)=>commitConversations(store=>renameReadingConversation(store,id,title))}
            onDelete={deleteChat} getPreview={chat=>chat.question||chat.messages.at(-1)?.question}/>
            {messages.length>0&&<button type="button" className="chat-clear" title="清空这段对话" aria-label="清空本次对话" disabled={!!busy} onClick={()=>updateChat({messages:[]})}><Trash2 size={15}/></button>}
          </div>


            {figureListOpen?<div className="research-conversation"><ResearchFigureDirectory guide={guide} onChoose={openFigure} loadingId={loadingFigure} error={figureError} selectedIds={activeFigures.map(item=>item.figureId||(guide?.figures.find(f=>sameImage(item.image,f))?.id)||'').filter(Boolean)} onDone={()=>setFigureListOpen(false)}/></div>:<ChatHistory key={conversations.activeId} className="research-conversation" label="科研阅读问答记录" onQuote={attachChatQuote}>
              {messages.map(message=><article className="research-chat-turn" key={message.id}>
                <div className="research-user-turn">
                <div className="research-turn-head"><ChatTurnQuoteButton role="user" text={message.question} onQuote={attachChatQuote} disabled={!!busy}/></div>
                <p className="research-user-message">{message.question}</p>
                <div className="research-image-message-sources">
                  {message.sources?.map((source,index)=><button key={index} onClick={()=>locate(source.page,source.region)}>附图 · 第 {source.page} 页 <ChevronRight size={12}/></button>)}
                </div>
                {message.chatQuote&&<details className="research-turn-excerpt"><summary>{chatQuoteLabel(message.chatQuote)}</summary>
                  <blockquote>{message.chatQuote.text}</blockquote>
                </details>}
                {message.selection&&<details className="research-turn-excerpt"><summary>引用选文 · {pageLabel(selectedPages(message.selection))}</summary>
                  <blockquote>{message.selection.text}</blockquote><button type="button" onClick={()=>locate(message.selection!.page)}>查看原页 <ChevronRight size={12}/></button>
                </details>}
                {message.state==='failed'||message.state==='cancelled'?<small className="research-message-status">{message.state==='failed'?'未完成':'已取消'}</small>:null}
                </div>
                {(message.thinking||(activity?.submissionId===message.id&&activity.trace))&&<ResearchThinkingStatus
                  trace={(activity?.submissionId===message.id?activity.trace:undefined)||message.thinking!}
                  pending={message.state==='pending'&&activity?.submissionId===message.id}
                  progress={activity?.submissionId===message.id?activity.progress:undefined}
                  outcome={message.state==='failed'||message.state==='cancelled'?message.state:undefined}/>}
                {message.result&&<ResearchAnswer value={message.result} onQuote={attachChatQuote} disabled={!!busy}/>}
                {message.result&&!!message.sources?.length&&<Button className="research-image-message-save research-save-quote" variant="outline" disabled={!!saving||!!saveError} onClick={()=>void saveImageNote({...message,result:message.result!,sources:message.sources!},Date.now())}><BookmarkPlus size={16}/>保存图表解读</Button>}
              </article>)}
              {!messages.length&&!pendingQuestion&&<p className="chat-history-empty">有什么想聊的？</p>}
              {progressNotice}{errorNotice}
            </ChatHistory>}
          <form className="research-question-form research-paper-composer" onPointerDown={keepChatInputFocus} data-choosing-figure={figureListOpen||undefined} onSubmit={event=>{event.preventDefault();void runAI('question');}}>
            {hasFigures&&<section className="research-question-attachments" aria-label="本次提问附件">
              {activeFigures.map((item,index)=>{
                const figEntry=guide?.figures.find(f=>(item.figureId&&f.id===item.figureId)||sameImage(item.image,f));
                const figLabel=figEntry?.label||item.label||`图表 ${index+1}`;
                const figCite=item.citation||figEntry?.references[0];
                return <div key={(item.figureId||item.image.page)+':'+index} className="research-attached-source-item">
                  <div className="research-attached-source">
                    <ResearchFigureImage image={item.image} label={figLabel}/>
                    <div><strong>{figLabel}</strong><button className="research-attachment-origin" type="button" onClick={()=>visitNote(item.image.page,item.image.region)}>查看原页 · 第 {item.image.page} 页 <ChevronRight size={12}/></button></div>
                    <button className="research-attachment-remove" type="button" aria-label={'移除 '+figLabel} disabled={!!busy} onClick={()=>removeFigureAt(index)}><X size={15}/></button>
                  </div>
                  {figCite&&<details className="research-figure-citation"><summary>正文引用 · 第 {figCite.page} 页</summary><p>{figCite.text}</p></details>}
                </div>;
              })}
            </section>}
            {!hasFigures&&!questionSelection&&!hasText&&!guide?.pageEvidence?.length&&canAnalyzeDocument&&<p className="research-scan-hint">这篇论文没有可提取的文字。发送问题时，AI 会读取扫描页。</p>}
            <label htmlFor="research-question" className="sr-only">向科研助手提问</label>
            <ChatInput context={(questionSelection||availableExcerpt||chatQuote)?(<>
              {(questionSelection||availableExcerpt)&&<ComposerQuote attached={questionSelection && {text:questionSelection.text,location:pageLabel(selectedPages(questionSelection)),
              clearLabel:'移除引用选文',onClear:()=>{setQuestionSelection(null);if(!availableExcerpt&&!collecting)clearSelection();}}}
              candidate={!pickingExcerpt&&availableExcerpt?{text:availableExcerpt.text,location:pageLabel(selectedPages(availableExcerpt)),
                attachLabel:questionSelection?'更换引用':'引用选文',onAttach:()=>attachExcerpt(availableExcerpt)}:null}
              onPick={!availableExcerpt&&!candidate&&file?chooseExcerpt:undefined} disabled={!!busy} onDismiss={clearSelection}/>}
              {chatQuote&&<ComposerQuote attached={{text:chatQuote.text,location:chatQuoteLabel(chatQuote),clearLabel:'移除对话引用',onClear:()=>updateChat({chatQuote:null})}} disabled={!!busy}/>}
            </>):null} id="research-question" value={question} maxLength={2000} onChange={editQuestion} disabled={!questionReady} onDesktopEnter={()=>{if(questionReady&&!busy&&!loadingFigure&&question.trim())void runAI('question');}}/>
            <footer className="research-question-tools">
              <ReasoningSelect scope="research-chat" disabled={!!busy}/>
              <button type="button" aria-label={figureListOpen?'收起图表目录':hasFigures?`添加或管理图表（已选 ${activeFigures.length} 张）`:'选择图表'} title={figureListOpen?'收起图表目录':hasFigures?`已选 ${activeFigures.length} 张图表，点击可继续添加或取消`:'选择图表'} aria-expanded={figureListOpen} disabled={!!busy||!file} onClick={()=>{figureRequest.current?.abort();setLoadingFigure('');setFigureError('');setFigureListOpen(value=>!value);}}><ScanEye size={15}/><span className="research-figure-tool-label">{figureListOpen?'收起图表目录':hasFigures?`图表 (${activeFigures.length})`:'选择图表'}</span></button>
              <Button type={activity?.pending?'button':'submit'} size="sm" className={activity?.pending?'research-stop-response':undefined}
                aria-label={activity?.pending?'停止回答':'发送'} title={activity?.pending?'停止回答':undefined}
                disabled={!activity?.pending&&(!questionReady||!!busy||!!loadingFigure||!question.trim()||question.trim().length>2000)}
                onClick={activity?.pending?(event)=>{event.preventDefault();stopActive();}:undefined}>{activity?.pending?<><Square size={14} fill="currentColor"/>停止</>:<><Send size={14}/>发送</>}</Button>
            </footer>
            {question.trim().length>2000&&<p role="alert">请将本次问题缩短至 2000 字以内。</p>}
          </form>
        </>}
        {!paperQuestion&&<>{progressNotice}{errorNotice}</>}{textTooLarge&&!(paperQuestion&&imageSelection)&&<p className="research-ai-error">论文文字量超过 AI 分析上限，请拆分 PDF 后分析；原页仍可正常阅读。</p>}{tab==='selection'&&paper&&pages.length>0&&!hasText&&!textTooLarge&&<p className="research-footnote">此页没有文字层。打开「翻译」，选择「翻译本页」可识别并翻译。</p>}
      </div></>;
  const notesPanel=<aside className="research-assistant research-notes-panel" aria-label="科研笔记与书签">
    <div className="en-notes-heading"><h2><NotebookPen size={18}/>阅读记录</h2>
      <div>{mobile&&<button type="button" aria-label={assistantExpanded?'还原笔记面板':'全屏显示笔记'} onClick={()=>setAssistantExpanded(value=>!value)}>{assistantExpanded?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>}
        <button type="button" aria-label="收起阅读记录" onClick={()=>setPanel(null)}><X size={17}/></button></div>
    </div>
    <div className="en-notes-tabs">
      <button type="button" aria-pressed={notesTab==='notes'} className={notesTab==='notes'?'active':''} onClick={()=>setNotesTab('notes')}>划线与笔记</button>
      <button type="button" aria-pressed={notesTab==='bookmarks'} className={notesTab==='bookmarks'?'active':''} onClick={()=>setNotesTab('bookmarks')}>书签</button>
      <button type="button" aria-label="导出阅读笔记" disabled={!paper?.notes.length&&!paper?.highlights?.length} onClick={()=>void exportNotes()}><Download size={15}/></button>
    </div>
    <div className="en-notes-list">
      {paper&&<ResearchSavedRecords key={paper.id+':'+notesTab}
        notes={paper.notes.filter(entry=>(entry.kind==='bookmark')===(notesTab==='bookmarks'))}
        highlights={notesTab==='notes'?paper.highlights||[]:[]} disabled={!!saving||!!saveError}
        locate={visitNote} locateNote={visitNoteText} imageSources={noteImageSources} onEdit={editRecord} onAnnotateHighlight={editHighlight}
        onDelete={entry=>void queuePatch(paper.id,{notes:paper.notes.filter(value=>value.id!==entry.id)}).catch(()=>{})}
        onDeleteHighlight={mark=>void queuePatch(paper.id,{highlights:(paper.highlights||[]).filter(value=>value.id!==mark.id)}).catch(()=>{})}
        empty={<p className="en-notes-empty">{notesTab==='bookmarks'?'点击正文上方的书签按钮，保存当前阅读位置。':'在原文中选中文字，可以划线或添加批注。'}</p>}/>}
    </div>
    {paper&&notesTab==='notes'&&<div className="research-new-note"><Button variant="outline" size="sm" disabled={!paper.pageCount||!!candidate||!!saving||!!saveError} onClick={()=>openNoteEditor(true)}><NotebookPen size={15}/>{note?'继续草稿':'写笔记'}</Button></div>}
  </aside>;
  const bookmarkEditor=annotationEditor?.entry.kind==='bookmark';
  const desktopSettings = <DesktopReadingSettingsButton onClick={()=>setSettingsTab('reading')}/>;
  return <main data-reader-view={view==='reader'?'reader':'shelf'} className={'research-app'+(view==='reader'&&file&&!mobile&&translationOpen&&translationMode==='comparison'?' research-comparison-reading':'')} onKeyDown={event=>{if(event.key!=='Escape'||settingsTab||document.querySelector('[role="dialog"][data-state="open"], .rpv-more-tools[open], .reader-directory, .rpv-region-instruction'))return;if(panel){setPanel(null);event.stopPropagation();}}} onDragOver={event=>{if(event.dataTransfer.types.includes('Files')){event.preventDefault();setDragging(true);}}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setDragging(false);}} onDrop={event=>{event.preventDefault();setDragging(false);void importFiles(Array.from(event.dataTransfer.files),false);}}>
    <ReaderAppHeader currentBookId={view==='reader'?activeId:undefined} onAskResearch={async id=>{
      if ((view!=='reader'||activeId!==id)&&!await openPaper(id))return false;
      setFigureListOpen(false);setTab('question');setAssistantOpen(true);return true;
    }} mode="research" shelfView={view!=='reader'} owner={owner} onSettings={()=>setSettingsTab('reading')} onImport={options=>{importPreprocess.current=options.preprocess;inputRef.current?.click();}} beforeNavigate={leaveWorkspace}/>
    <input hidden type="file" accept=".pdf,application/pdf" multiple ref={inputRef} aria-label="导入科研PDF" onChange={event=>{const preprocess=importPreprocess.current;importPreprocess.current=false;void importFiles(Array.from(event.target.files||[]),preprocess);}}/>
    {recordPreview&&(view==='library'||!file&&!paper)&&<Button variant="ghost" onClick={()=>void returnToLibrary()}><ArrowLeft size={18}/>返回阅读记录</Button>}
    {view==='reader'&&libraryMessages}
    {view==='library'&&<ResearchLibrary owner={owner} papers={shelfItems} loading={loading} opening={opening} error={libraryLoadError} messages={(error||fileTransfer||saveError) ? libraryMessages : undefined} onRetry={()=>{setLibraryLoadError('');setLoading(true);void refresh(true).catch(()=>{}).finally(()=>setLoading(false));}} onOpen={id=>void openPaper(id)} onImport={()=>window.dispatchEvent(new Event('transight-open-import-options'))} onDelete={setRemoveId} onRetryFile={id=>void retryFileUpload(id)} onRename={async(id,title)=>{await queuePatch(id,{userTitle:title});}}/>}
    <div ref={workspaceRef} style={{display:view==='library'?'none':undefined,'--assistant-width':assistantSize.width+'px','--research-footer-clearance':footerClearance+'px'} as CSSProperties} className={`research-workspace research-library-hidden ${panel?'':'research-assistant-hidden'} ${translationOpen?'research-page-translation':''}`}>
      {!mobile && !file && view === 'reader' && <div className="rpv-toolbar research-reading-toolbar" aria-label="科研阅读工具栏">{desktopSettings}</div>}
      <section className="research-document" aria-label="论文原文">{pickingExcerpt&&<div className="research-excerpt-picker" role="region" aria-label="选取引用原文">
        <div className="research-excerpt-preview">
          <strong role="status">{selection&&!candidate?'待引用 · '+pageLabel(selectedPages(selection)):mobile?'长按选择原文':'拖选一段原文'}</strong>
          {selection&&!candidate&&<blockquote tabIndex={0} aria-label="待引用原文内容">{selection.text}</blockquote>}
        </div>
        <div className="research-excerpt-actions"><button type="button" disabled={!selection||!!candidate} onPointerDown={event=>event.preventDefault()} onClick={()=>{if(selection)attachExcerpt(selection);}}>使用这段选文</button>
          <button type="button" onClick={()=>{clearPickedExcerpt();setPickingExcerpt(false);setTab('question');setAssistantOpen(true);}}>取消</button></div>
      </div>}<div className="research-document-inner"><div className="research-original">
        {(loading||opening)&&!file?<div className="research-loading"><LoaderCircle className="animate-spin"/><p>{fileTransfer?(fileTransfer.progress.stage==='uploading'?'正在保存 PDF…':fileTransfer.progress.stage==='downloading'?'正在读取本机文件 PDF…':'正在校验 PDF…'):loading?'正在读取文献库…':'正在打开 PDF…'}</p></div>:file?<ResearchPdfViewer
          key={activeId}
          positionControls={pdfPosition}
          jumpActions={reviewingJump && <ReadingJumpActions onReturn={returnFromJump} onConfirm={confirmJump}/>}
          persistViewState={!previewing && !reviewingJump}
          file={file}
          mobile={mobile}
          settingsTool={desktopSettings}
          documentActions={paper&&<ResearchTranslationPanel
            mobile={mobile}
            owner={owner}
            paperId={activeId}
            title={paper.title}
            pages={translationPages}
            pageCount={paper.pageCount||pages.length}
            currentPage={readingPage}
            active={view==='reader'}
            mode={translationMode}
            expanded={!pickingExcerpt}
            onModeChange={mode=>{
              setTranslationMode(mode);
              if(mode==='comparison')setComparisonCollapsed(false);
            }}
            onSnapshot={setTranslationSnapshot}
            onBusyChange={setTranslationBusy}
            onActionsReady={onTranslationActionsReady}
            onPreparePage={prepareTranslationPage}
            onClose={()=>setTranslationFolded(true)}
          />}
          selectionAnchor={selectionAnchor?{...selectionAnchor,keepToolsVisible:collecting}:undefined}
          selectionTools={(!mobile||!assistantOpen)&&!annotationEditor&&!pickingExcerpt&&((visibleSelection&&selectionToolsVisible)||collecting)?<div
            className="research-selection-actions" role="toolbar" aria-label="科研选文操作"
            data-reader-selection-actions={collecting?undefined:''} onPointerDown={event=>event.preventDefault()}>
            {collecting?<>{crossPageButton}
              <span role="status">{candidate?'已选续段':mobile?'翻页后长按选取续段':'翻页后拖选续段'}</span>
              {candidate&&!assistantOpen&&<><button type="button" onClick={addCandidate}>加入选文</button><button type="button" onClick={()=>setCandidate(null)}>取消本段</button></>}
            </>:selection&&<ReaderSelectionActions color={highlightColor} savedColor={savedHighlight?.color} onExtend={startCollecting}
              key={mobile&&selectionAnchor?JSON.stringify([selectionAnchor.page,selectionAnchor.rects?.[0],selectionAnchor.rects?.at(-1),selectionAnchor.text.length]):undefined}
              onHighlight={saveHighlight} highlightDisabled={!canHighlight||!!saving||!!saveError}
              onNote={openAnnotation} noteDisabled={!!saving||!!saveError} onAsk={()=>attachExcerpt(selection)}
              onTranslate={()=>openSelectionMode('translate')} onExplain={()=>openSelectionMode('explain')}
              onCopy={()=>void copyExcerpt()} onClose={clearSelection}/>}
          </div>:null}
          translationBlocks={translationSnapshot.blocks}
          indexedFigures={guide?.figures}
          onTranslationPreparationReady={onTranslationPreparationReady}
          translationBusy={translationBusy}
          onRetranslatePassage={id=>void translationActions.current?.retranslatePassage(id)}
          comparisonMode={comparisonVisible}
          onPaneFocus={setTranslatedPaneFocused}
          comparisonCollapsed={comparisonCollapsed}
          onComparisonCollapsedChange={setComparisonCollapsed}
          onComparisonPageChange={setComparisonPage}
          translationMode="original"
          readingMode={translationOpen?translationMode:'original'}
          onReadingModeChange={mode=>{setTranslationMode(mode);setTranslationOpen(true);setTranslationFolded(false);setComparisonCollapsed(false);}}
          onTranslationModeChange={setTranslationMode}
          translationOpen={translationOpen&&!translationFolded}
          onOpenTranslation={()=>{
            if(translationOpen)setTranslationFolded(value=>!value);
            else {setTranslationMode('original');setTranslationOpen(true);setTranslationFolded(false);}
            setAssistantOpen(false);
          }}
          defaultFit={preferences.research.defaultFit}
          pageBrightness={preferences.research.pageBrightness}
          initialZoom={mobile?undefined:paper?.zoom}
          initialRelativeTop={paper?.relativeTop}
          onViewChange={state=>{if(activeRef.current)void queuePatch(activeRef.current,mobile?{relativeTop:state.relativeTop}:state).catch(()=>{});}}
          documentTitle={paper?.title || ''}
          sidePanelOpen={!!panel}
          onShowDirectory={()=>{if(mobile)setPanel(null);}}
          onBeforeSearchJump={beginSourceVisit}
          navigationTools={<button type="button" className="research-return-library" aria-label={previewing?'返回阅读记录':'返回文献库'} onClick={()=>void returnToLibrary()}>
            <ArrowLeft size={18}/>{!mobile && <span>{previewing?'返回阅读记录':'返回书架'}</span>}
          </button>}
          assistantTools={<>
            {!mobile&&<>
              <button type="button" aria-label={isBookmarked?'移除书签':'添加书签'} aria-pressed={isBookmarked} disabled={!paper||!!saving||!!saveError} onClick={()=>void toggleBookmark()}>
                {isBookmarked?<BookmarkCheck size={17}/>:<Bookmark size={17}/>}<span>书签</span>
              </button>
              <button type="button" aria-label="阅读笔记" aria-pressed={notesOpen} onClick={toggleNotes}><NotebookPen size={17}/><span>笔记</span></button>
            </>}
            <button type="button" aria-label="AI 助读" aria-pressed={assistantOpen} onClick={()=>setAssistantOpen(value=>!value)}><Sparkles size={17}/><span>AI 助读</span></button>
          </>}
          mobileActions={[
            {label:isBookmarked?'移除书签':'添加书签',disabled:!paper||!!saving||!!saveError,run:()=>void toggleBookmark()},
            {label:'笔记与书签',run:toggleNotes},
            {label:'阅读设置',run:()=>setSettingsTab('reading')},
          ]}
          highlights={pdfMarks}
          onSelectHighlight={collecting||pickingExcerpt?undefined:id=>{
            const mark=paper?.highlights?.find(value=>value.id===id);
            if(mark)onSelection({text:mark.quote,page:mark.segments[0].page,segments:mark.segments});
          }}
          ownerId={owner}
          paperId={activeId}
          initialPage={paper?.page||1}
          onReady={onReady}
          onPageChange={onPageChange}
          onSelection={onSelection}
          onDismissSelectionTools={()=>setSelectionToolsVisible(false)}
          requestedPage={requestedPage}
        />:paper?<div className="research-empty research-remote-paper" aria-label="本机未导入原始 PDF"><FileText size={44}/><h2>{paper.title}</h2><p>笔记与高亮保存在本机。<br/>本机未找到原始 PDF，请重新选择同一份原文件。</p><Button onClick={()=>inputRef.current?.click()} disabled={importing}><Upload size={17}/>导入原始 PDF</Button><Button variant="outline" onClick={()=>setPanel('notes')}>查看本机笔记</Button><Button variant="ghost" onClick={()=>void returnToLibrary()}>{previewing?"返回阅读记录":"返回文献库"}</Button></div>:<div className="research-empty"><div className="research-empty-icon"><FileText size={44}/><span><Sparkles size={20}/></span></div><small>大观科研阅读</small><h2>读原文，也读懂研究。</h2><p>导入英文论文，保留原始排版。<br/>从一句话的理解，走向整篇研究的脉络。</p><Button disabled={!owner||importing} onClick={()=>inputRef.current?.click()}><Upload size={17}/>选择 PDF 文献</Button><span className="research-drop-hint">也可以将 PDF 拖到此处 · 单篇最大 60 MB</span>{!owner&&<Link href="/login">登录后建立自己的文献库</Link>}<div className="research-empty-features"><span><Languages size={18}/>选文翻译</span><span><FileSearch size={18}/>论文概览</span><span><MessageSquare size={18}/>原文问答</span></div></div>}
      </div></div></section>
      {!mobile&&panel&&view==='reader'&&<PanelResizeHandle panel={assistantSize} label={notesOpen?'调整科研笔记宽度':'调整科研助手宽度'} className="research-assistant-resize-handle"/>}
      {mobile?<Sheet open={view==='reader'&&!!panel} onOpenChange={open=>{if(!open)setPanel(null);}}>
        <SheetContent side="bottom" showCloseButton={false} className={assistantExpanded?'research-phone-assistant is-expanded':'research-phone-assistant'} aria-describedby={undefined}
          onEscapeKeyDown={event=>{
            const back = document.querySelector<HTMLButtonElement>('.research-phone-assistant[data-state="open"] .panel-record-back');
            if (back) {event.preventDefault(); back.click();}
          }}>
          <SheetTitle className="sr-only">{notesOpen?'阅读记录':'科研助手'}</SheetTitle>
          {notesOpen?notesPanel:<aside className="research-assistant reader-assistant" aria-label="科研助手">{assistantPanel}</aside>}
        </SheetContent>
      </Sheet>:notesOpen?notesPanel:<aside className="research-assistant reader-assistant" aria-label="科研助手" hidden={!assistantOpen}>{assistantPanel}</aside>}
    </div>
    <Dialog open={!!annotationEditor} onOpenChange={open=>{if(!open&&!saving)setAnnotationEditor(null);}}>
      <DialogContent className="en-note-dialog research-note-dialog"><DialogHeader>
        <DialogTitle>{bookmarkEditor?'重命名书签':annotationEditor?.highlightId?'划线批注':annotationEditor?.editing?'编辑笔记':'添加笔记'}</DialogTitle>
        <DialogDescription>{annotationEditor&&pageLabel(annotationEditor.entry.pages??[annotationEditor.entry.page])}</DialogDescription>
      </DialogHeader>
        {annotationEditor&&<>
          {annotationEditor.entry.quote&&<blockquote>{annotationEditor.entry.quote}</blockquote>}
          <textarea autoFocus aria-label={bookmarkEditor?'书签名称':'科研阅读笔记'} value={annotationEditor.entry.content} maxLength={annotationEditor.editing?50000:6000}
            rows={bookmarkEditor?2:5} placeholder={bookmarkEditor?'填写书签名称':annotationEditor.highlightId?'写下批注（可留空）':'写下笔记…'} disabled={!!saving}
            onChange={event=>{const content=event.target.value;setAnnotationEditor({...annotationEditor,entry:{...annotationEditor.entry,content}});if(annotationEditor.sessionDraft)setNote(content);}}/>
          {(annotationError||saveError)&&<p role="alert">{saveError||annotationError}</p>}
          {saveError?<Button disabled={!!saving} onClick={async()=>{
            await retryPending();
            const entry=annotationEditor.entry;
            const saved=papersRef.current.find(value=>value.id===annotationEditor.base.id);
            const persisted=annotationEditor.highlightId
              ? saved?.highlights?.some(mark=>mark.id===entry.id&&mark.note===entry.content.trim())
              : saved?.notes.some(value=>value.id===entry.id&&value.content===entry.content.trim());
            if(!writeFailed.current&&persisted){
              if(annotationEditor.sessionDraft){setNote('');setNoteAnchor(undefined);}
              if(!annotationEditor.editing||annotationEditor.highlightId)clearSelection();
              setAnnotationEditor(null);setToast('笔记已保存');
            }
          }}>重试保存</Button>:<Button disabled={!!saving||(!bookmarkEditor&&!annotationEditor.entry.quote&&!annotationEditor.entry.content.trim())} onClick={()=>void saveAnnotation()}>{saving?'正在保存…':bookmarkEditor?'保存名称':annotationEditor.highlightId?'保存批注':'保存笔记'}</Button>}
        </>}
      </DialogContent>
    </Dialog>
    <ReadingSettings ownerId={owner} researchPaperId={view==='reader'?activeId:undefined} mode="research" tab={settingsTab} onTabChange={setSettingsTab}/>
    <AlertDialog open={!!removeId} onOpenChange={open=>{if(!open)setRemoveId('');}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>从本机文献库删除？</AlertDialogTitle><AlertDialogDescription>将删除本机资料库内这篇文献的 PDF、科研导读、图表目录、笔记、高亮和阅读位置。请先备份需要保留的内容，电脑文件夹中的原始文件不受影响。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={()=>void removePaper()}>移除文献</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    {dragging&&<div className="research-drop-overlay"><Upload size={40}/><strong>松开鼠标，导入 PDF 文献</strong></div>}{toast&&<div className="research-toast" role="status">{toast}</div>}
  </main>;
}
