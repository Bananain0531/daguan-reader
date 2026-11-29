"use client";
import {ReaderSelect} from './reader-select';
import {Fragment,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {ArrowLeft,ArrowUpLeft,BookOpen,BookText,Bookmark,Check,ChevronLeft,ChevronRight,Download,LoaderCircle,NotebookPen,Pencil,Search,Sparkles,Trash2,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useRouter} from 'next/navigation';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {AlertDialog,AlertDialogContent,AlertDialogHeader,AlertDialogTitle,AlertDialogDescription,AlertDialogFooter,AlertDialogCancel,AlertDialogAction} from '@/components/ui/alert-dialog';
import MobileBookToolbar,{MobilePanelExpand,useMobileBookChromeGesture} from '@/components/mobile-book-toolbar';
import MobileScrollReader from '@/components/mobile-scroll-reader';
import {useBookReadingMode, type BookReadingMode} from '@/components/use-book-reading-mode';
import {useMobileLayout} from '@/components/use-mobile-layout';
import {ReaderSelectionActions} from './reader-selection-actions';
import {BookTextSearch} from './mobile-book-search';
import {DirectoryButton, ReaderDirectory} from './reader-directory';
import {ReaderSelectionToolbar} from '@/components/reader-selection-toolbar';
import {copyReadingText} from '@/lib/reader-selection';
import {BookAnnotationList} from './book-annotation-list';
import {useMobileBack} from '@/components/mobile-back';
import {exportBookNotes} from '@/lib/book-note-export';
import {fileSelectionCancelled} from '@/lib/portable-files';
import {useBookRecordJump,type RecordPreview} from '@/components/use-book-record-jump';
import {comparePagedPosition} from '@/lib/paged-reader';
import {PreprocessButton} from './preprocess-button';
import {createTextImportIntent,queueImportedTextBook,type TextImportIntent} from '@/lib/local-assist/preprocessing-import-intent';
import {useLocalBookIndex} from './book-local-index-status';
import type {LibraryImportOptions} from './local-data-manager';
import ReaderAppHeader, {DesktopReadingSettingsButton} from '@/components/reader-app-header';
import ReadingSettings, {type ReadingSettingsTab} from '@/components/reading-settings';
import {ReadingJumpActions} from './reading-jump-actions';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import {getWorkspaceSession,setWorkspaceSession} from '@/lib/reading-workspace-session';
import BookIllustrations from '@/components/book-illustrations';
import BookShelfCover from '@/components/book-shelf-cover';
import {getShelfView,ReadingShelf,ShelfAdd,ShelfContinue, ShelfBookGrid, ShelfBookCard, ShelfBookSummary, ShelfBookActions,ShelfRestoringBook,ShelfViewToggle} from '@/components/reading-shelf';
import ChineseImportPreview from '@/components/chinese-import-preview';
import {useChineseLibrary} from '@/components/use-chinese-library';
import {useBookViewHistory} from '@/components/use-book-view-history';
import {useResizablePanel,PanelResizeHandle} from '@/components/use-resizable-panel';
import {chineseProgress,findPageBookmark,sameTextRange as sameRange,textAnnotationColor,withTextNote,type ChineseAnnotation,type ChineseColor,type ChinesePosition,type ChineseRange} from '@/lib/chinese-types';
import {chineseTextPieces,exportChineseNotes} from '@/lib/chinese-reader-dom';
import PagedReader,{type PagedReaderHandle,type PagedSelectionMeta,type PageInfo,type PageFragment} from '@/components/paged-reader';
import {runChineseAnalysis} from '@/lib/chinese-analysis-client';
import ChineseLexicalPanel from '@/components/chinese-lexical-panel';
import ChineseContentPanel,{type ChineseContentView,type ChineseContentTurn,type ChineseStoppedAnswer} from '@/components/chinese-content-panel';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH,watchAIConnectionRevision} from '@/lib/ai-connection-events';
import {activeConnection,connectionRevision} from '@/lib/local-assist/connections';
import type {ChineseAnalysisProgress} from '@/lib/chinese-analysis-types';
import type {ReaderBook} from '@/lib/sample-book';
import {useReaderWorkspace} from '@/components/use-reader-workspace';
import {loadLocalReaderSession,saveLocalReaderSession} from '@/lib/local-data/reader-session';
import {ReadingConversationMenu} from './reading-conversation-menu';
import {restoreChineseConversations, useChineseQuestionConversations, type ChineseConversations} from './use-chinese-question-conversations';
import './chinese-reader.css';

type Panel='contents'|'notes'|'ai'|null;
type Chat=ChineseContentTurn;
type ChineseSession={aiMode?:'lexical'|'content';contentView?:ChineseContentView;summaryCharacters?:boolean;conversations?:ChineseConversations;messages:Chat[];question?:string;selected:ChineseRange|null;panel:Panel;scope:'read'|'chapter'|'book';noteEditor:{range:ChineseRange;id?:string;note:string}|null;stopped?:ChineseStoppedAnswer;color:ChineseColor};
const errorText=(error:unknown)=>error instanceof Error?error.message:'操作未完成，请稍后重试。';

function hasReadingHistory(entry:{lastReadAt?:number;progress:number;version:number}){
  return (entry.lastReadAt??0)>0||entry.progress>0||entry.version>1;
}

function openShelfImport() {
  window.dispatchEvent(new Event('transight-open-import-options'));
}

export default function ChineseReader({recordPreview}: {recordPreview?: RecordPreview} = {}){
  const previewing = !!recordPreview;
  const router=useRouter();
  const owner=useReaderWorkspace(),library=useChineseLibrary(owner,{sharedPreferences:true,recordPreview:previewing}),active=library.opened,book=active?.book,state=active?.state;
  useLocalBookIndex(owner,book,'chinese',!previewing);
  const readingPreferences=useReadingPreferences(owner),prefs=readingPreferences.preferences.chinese;
  const assistantResize=useResizablePanel({ownerId:owner,mode:'chinese',defaultWidth:350});
  const mobile=useMobileLayout();
  const [readingMode, setReadingMode] = useBookReadingMode(mobile);
  const scrolling = readingMode === 'scroll';
  const TextSurface = scrolling ? MobileScrollReader : PagedReader;
  const [rangeStage, setRangeStage] = useState<'idle' | 'start' | 'end' | 'confirm'>('idle');
  const [hydratedBook, setHydratedBook] = useState<string|null>(null);
  const [exportingNotes,setExportingNotes]=useState(false);
  const [immersive,setImmersive]=useState(false),[showPagePosition,setShowPagePosition]=useState(false);
  const [panel,setPanel]=useState<Panel>(null),[chapter,setChapter]=useState(0),[selected,setSelected]=useState<ChineseRange|null>(null);
  const [selectionBox,setSelectionBox]=useState<{x:number;y:number}|null>(null),[color,setColor]=useState<ChineseColor>('yellow');
  const [noteEditor,setNoteEditor]=useState<{range:ChineseRange;id?:string;note:string}|null>(null),[noteSaving,setNoteSaving]=useState(false),[noteError,setNoteError]=useState('');
  const [shelfDefaults]=useState(()=>getShelfView(owner,'chinese'));
  const [notesTab,setNotesTab]=useState<'notes'|'bookmarks'>('notes'),[settingsTab,setSettingsTab]=useState<ReadingSettingsTab|null>(null),[previewFiles,setPreviewFiles]=useState<{file:File;intent:TextImportIntent}[]>([]);
  const importFile=previewFiles[0]?.file||null;
  const [importing,setImporting]=useState(false),[importStatus,setImportStatus]=useState(''),[notice,setNotice]=useState(''),[localError,setLocalError]=useState('');
  const [shelfQuery,setShelfQuery]=useState(shelfDefaults?.query||''),[sort,setSort]=useState(shelfDefaults?.sort||'recent'),[removeId,setRemoveId]=useState('');
  const [renamingId,setRenamingId]=useState(''),[renameTitle,setRenameTitle]=useState(''),[renameBusy,setRenameBusy]=useState(false),[renameError,setRenameError]=useState('');
  async function saveChineseTitle(id:string){
    if(!renameTitle.trim()||renameBusy)return;
    setRenameBusy(true);setRenameError('');
    try{await library.rename(id,renameTitle.trim());setRenamingId('');}
    catch(failure){setRenameError(failure instanceof Error?failure.message:'标题未保存，请重试。');}
    finally{setRenameBusy(false);}
  }
  const [search,setSearch]=useState(''),[contentsTab,setContentsTab]=useState<'chapters'|'search'>('chapters');
  const [aiMode,setAIMode]=useState<'lexical'|'content'>('content');
  const [contentView,setContentView]=useState<ChineseContentView>('question'),[summaryCharacters,setSummaryCharacters]=useState(false);
  const [scope,setScope]=useState<'read'|'chapter'|'book'>('read'),[messages,setMessages]=useState<Chat[]>([]);
  const sessionSaver=useRef<(persistToDisk?:boolean)=>void>(()=>{}),sessionHydrating=useRef(false),hydratedScope=useRef('');
  const lastSavedSessionJson=useRef(''),seedCleanSession=useRef(false);
  const saveQuestionChange=useCallback(()=>sessionSaver.current(),[]);
  const questions=useChineseQuestionConversations(owner,book?.id,state?.contentRevision,saveQuestionChange);
  const {store:questionStore,current:questionRef,restore:restoreQuestions,stopAll:stopQuestions}=questions;
  const asking=contentView==='question',chat=questions.thread.data;
  const [aiBusy,setAIBusy]=useState(false),[aiError,setAIError]=useState(''),[primary,setPrimary]=useState<string|null>(null),[progress,setProgress]=useState<ChineseAnalysisProgress|null>(null),[pendingQuestion,setPendingQuestion]=useState('');
  const [stoppedAnswer,setStoppedAnswer]=useState<ChineseSession['stopped']>();
  const [focusPoint,setFocusPoint]=useState<ChinesePosition|null>(null),[returnPoint,setReturnPoint]=useState<ChinesePosition|null>(null),[locate,setLocate]=useState<{point:ChinesePosition;nonce:number}|null>(null);
  // A visit owns only the displayed anchor; the library keeps the original reading position.
  const visitOrigin = useRef<ChinesePosition | null>(null);
  const [visitPosition, setVisitPosition] = useState<ChinesePosition | null>(null);
  const displayedPosition = visitPosition ?? state?.position;
  const visibleRange=useRef<{start:ChinesePosition;end:ChinesePosition} | null>(null);
  const [pageBookmarked,setPageBookmarked]=useState(false);
  const bookmarks=useMemo(()=>state?.annotations.filter(item=>item.kind==='bookmark' && item.contentRevision===state.contentRevision) ?? [],[state?.annotations,state?.contentRevision]);
  const bookmarkInView=useCallback(()=>{
    const range=visibleRange.current;
    return range && book ? findPageBookmark(bookmarks,book,range) : undefined;
  },[book,bookmarks]);
  useLayoutEffect(()=>setPageBookmarked(!!bookmarkInView()),[bookmarkInView]);
  const [bookInfo,setBookInfo]=useState(false),[titleDraft,setTitleDraft]=useState(''),[authorDraft,setAuthorDraft]=useState('');
  const inputRef=useRef<HTMLInputElement>(null),pagedRef=useRef<PagedReaderHandle>(null);
  const importIntent=useRef<TextImportIntent|null>(null);
  useEffect(()=>{importIntent.current=null;setPreviewFiles([]);},[owner]);
  useEffect(()=>{const input=inputRef.current,cancel=()=>{importIntent.current=null;};input?.addEventListener('cancel',cancel);return()=>input?.removeEventListener('cancel',cancel);},[]);
  function chooseBookImport(options:LibraryImportOptions){if(importing||library.busy)return;importIntent.current=createTextImportIntent(owner,'chinese',options.preprocess);inputRef.current?.click();}
  const readingCovered = mobile && (!!panel || !!noteEditor || !!settingsTab || bookInfo);
  const hideMobileNativeSelection = useCallback(() => mobile ? pagedRef.current?.hideNativeSelection() : null, [mobile]);
  useLayoutEffect(() => {
    if (readingCovered) hideMobileNativeSelection();
  }, [readingCovered, hideMobileNativeSelection]);
  const current=useRef(active),positionRef=useRef<ChinesePosition>({chapter:0,paragraph:0,offset:0}),positionTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const controller=useRef<AbortController|null>(null),actionToken=useRef(0),opening=useRef(false);
  const {patch,flush:flushLibrary}=library;
  useLayoutEffect(()=>{
    const ready=!previewing&&!!book&&!!state&&!sessionHydrating.current&&hydratedScope.current===JSON.stringify([owner,book.id,state.contentRevision]);
    const buildSnapshot=():ChineseSession=>({aiMode,contentView,summaryCharacters,messages,conversations:questionRef.current,selected,panel,scope,noteEditor,color,
      stopped:aiBusy?{question:pendingQuestion,text:primary||'',view:contentView}:stoppedAnswer});
    if(ready&&seedCleanSession.current){
      seedCleanSession.current=false;
      lastSavedSessionJson.current=JSON.stringify(buildSnapshot());
    }
    sessionSaver.current=(persistToDisk=true)=>{
      if(!ready)return;
      const snapshot=buildSnapshot();
      setWorkspaceSession(owner,'chinese',book.id,state.contentRevision,snapshot);
      if(!persistToDisk)return;
      const serialized=JSON.stringify(snapshot);
      if(serialized===lastSavedSessionJson.current)return;
      lastSavedSessionJson.current=serialized;
      void saveLocalReaderSession(owner,'chinese',book.id,state.contentRevision,snapshot).catch(()=>{
        if(lastSavedSessionJson.current===serialized)lastSavedSessionJson.current='';
        setLocalError('问答草稿暂未保存到本机，请检查存储空间。');
      });
    };
  },[owner,book,state,previewing,aiMode,contentView,summaryCharacters,messages,questionRef,selected,panel,scope,noteEditor,color,aiBusy,pendingQuestion,primary,stoppedAnswer]);
  useEffect(()=>{const timer=setTimeout(()=>sessionSaver.current(!aiBusy&&!questions.busy),450);return()=>clearTimeout(timer);},[book?.id,aiMode,contentView,summaryCharacters,messages,questionStore,selected,panel,scope,noteEditor,color,aiBusy,questions.busy,stoppedAnswer]);
  useEffect(()=>()=>sessionSaver.current(),[]);

  useLayoutEffect(()=>{current.current=active;},[active]);
  const activeAnnotation=state?.annotations.find(annotation=>sameRange(annotation.range,selected||undefined));
  const cancelAI=useCallback(()=>{actionToken.current++;controller.current?.abort();controller.current=null;setAIBusy(false);setPrimary(null);setPendingQuestion('');},[]);
  useEffect(()=>()=>{controller.current?.abort();clearTimeout(positionTimer.current);},[]);
  useEffect(()=>{
    let revision=connectionRevision(activeConnection('chinese-chat'));
    const changed=()=>{const next=connectionRevision(activeConnection('chinese-chat'));if(next===revision)return;revision=next;cancelAI();stopQuestions();setProgress(null);setAIError('AI 接口已更新，可以继续提问。');};
    const unwatch=watchAIConnectionRevision(owner,changed);window.addEventListener(AI_CONNECTION_CHANGED,changed);window.addEventListener(AI_CONNECTION_REFRESH,changed);window.addEventListener('storage',changed);
    return()=>{unwatch();window.removeEventListener(AI_CONNECTION_CHANGED,changed);window.removeEventListener(AI_CONNECTION_REFRESH,changed);window.removeEventListener('storage',changed);};
  },[owner,cancelAI,stopQuestions]);
  useEffect(()=>{
    let live=true;
    visitOrigin.current=null;setVisitPosition(null);
    sessionHydrating.current=true;queueMicrotask(async()=>{if(!live)return;const value=current.current;
      cancelAI();setSelected(null);setSelectionBox(null);setPanel(null);setImmersive(false);setRangeStage('idle');setSearch('');setReturnPoint(null);setAIError('');setProgress(null);setScope('read');
      if(value){
        const position=value.state.position;
        const memorySession=previewing?undefined:getWorkspaceSession<ChineseSession>(owner,'chinese',value.book.id,value.state.contentRevision);
        const diskSession=previewing||memorySession?undefined:await loadLocalReaderSession<ChineseSession>(owner,'chinese',value.book.id,value.state.contentRevision).catch(()=>undefined);
        const saved=memorySession||diskSession;
        if(!live)return;
        lastSavedSessionJson.current='';
        seedCleanSession.current=!memorySession;
        positionRef.current=position;setChapter(position.chapter);setLocate(previous=>({point:position,nonce:(previous?.nonce||0)+1}));
        setMessages((saved?.messages||[]).filter(turn=>(turn.view||'question')!=='question'));restoreQuestions(restoreChineseConversations(saved));
        setSelected(saved?.selected||null);setPanel(mobile?null:saved?.panel||null);setScope(saved?.scope||'read');setAIMode(saved?.aiMode||'content');setContentView('question');setSummaryCharacters(saved?.summaryCharacters||false);setNoteEditor(saved?.noteEditor||null);setColor(saved?.color||'yellow');setStoppedAnswer(saved?.stopped?.view==='question'?undefined:saved?.stopped);
      }else {setMessages([]);restoreQuestions(restoreChineseConversations());}
      hydratedScope.current=value?JSON.stringify([owner,value.book.id,value.state.contentRevision]):'';
      sessionHydrating.current=false;
      setHydratedBook(value?.book.id||null);
    });
    return()=>{live=false;};
  },[book?.id,state?.contentRevision,cancelAI,owner,previewing,restoreQuestions]);
  useEffect(()=>{if(!notice)return;const timeout=setTimeout(()=>setNotice(''),4000);return()=>clearTimeout(timeout);},[notice]);
  const syncPosition=useCallback(()=>{clearTimeout(positionTimer.current);if(!previewing&&!visitOrigin.current&&current.current&&comparePagedPosition(positionRef.current,current.current.state.position)!==0)patch({position:positionRef.current});},[patch,previewing]);
  const finishPending=useCallback(async()=>{window.dispatchEvent(new Event('transight-reader-exiting'));cancelAI();stopQuestions();sessionSaver.current();syncPosition();return await flushLibrary();},[cancelAI,flushLibrary,syncPosition,stopQuestions]);
  const restoringBook=useBookViewHistory({path:'/chinese',mobile,recordPreview:previewing,ready:!library.loading&&!!owner,activeId:book?.id||null,onOpen:async id=>{if(!await finishPending())return false;return library.open(id);},onShelf:async()=>{if(!await finishPending())return false;return library.showShelf();},onError:setNotice});
  useEffect(()=>{
    const hidden=()=>{if(document.visibilityState==='hidden')syncPosition();};
    document.addEventListener('visibilitychange',hidden);return()=>document.removeEventListener('visibilitychange',hidden);
  },[syncPosition]);
  const onPagePosition=useCallback((position:ChinesePosition,end:ChinesePosition,_info:PageInfo,start:ChinesePosition)=>{
    visibleRange.current={start,end};
    setPageBookmarked(!!bookmarkInView());
    if(!current.current||sessionHydrating.current)return;positionRef.current=position;if(scrolling)setChapter(position.chapter);if(!mobile)setSelectionBox(null);if(visitOrigin.current||previewing){setVisitPosition(position);return;}clearTimeout(positionTimer.current);positionTimer.current=setTimeout(syncPosition,300);},[mobile,scrolling,previewing,syncPosition,bookmarkInView]);
  async function openBook(id:string){if(opening.current)return;opening.current=true;clearTimeout(positionTimer.current);try{sessionSaver.current();syncPosition();await library.open(id);}finally{opening.current=false;}}
  async function showShelf(){if(!await finishPending())return;if(recordPreview){recordPreview.onExit();return;}setSelected(null);setPanel(null);setImmersive(false);setShowPagePosition(false);await library.showShelf();}
  function jump(point:ChinesePosition, remember=true) {
    if (book?.chapters[point.chapter]?.paragraphs[point.paragraph] === undefined) return;
    if (visitOrigin.current || previewing) {
      setVisitPosition(point);
    } else {
      if (remember) setReturnPoint({...positionRef.current});
      patch({position:point});
    }
    positionRef.current=point;
    setChapter(point.chapter);
    setLocate(previous=>({point,nonce:(previous?.nonce||0)+1}));
    setFocusPoint(point);setSelected(null);setSelectionBox(null);
    window.getSelection()?.removeAllRanges();
    if(panel==='contents')setPanel(null);
    setTimeout(()=>setFocusPoint(null),2500);
  }

  function visiblePosition() {
    const point = pagedRef.current?.getPosition();
    return point && (scrolling || point.chapter === chapter) ? point : positionRef.current;
  }

  function visitPassage(point: ChinesePosition) {
    if (book?.chapters[point.chapter]?.paragraphs[point.paragraph] === undefined) return;
    if (!previewing && !visitOrigin.current) {
      const origin = visiblePosition();
      clearTimeout(positionTimer.current);
      if (state && comparePagedPosition(origin, state.position) !== 0) patch({position: origin});
      visitOrigin.current = origin;
      setReturnPoint(null);
    }
    setPanel(null);
    jump(point, false);
  }

  function returnFromVisit() {
    const origin = visitOrigin.current;
    if (!origin) return;
    visitOrigin.current = null;
    setVisitPosition(null);
    jump(origin, false);
  }

  function confirmVisit() {
    if (!visitOrigin.current) return;
    const point = visiblePosition();
    positionRef.current = point;
    visitOrigin.current = null;
    setVisitPosition(null);
    patch({position: point});
    void flushLibrary();
  }

  function switchReadingMode(next: BookReadingMode) {
    if (next === readingMode) return;
    const point = pagedRef.current?.getPosition() || positionRef.current;
    pagedRef.current?.dismissSelection();
    positionRef.current = point;
    setChapter(point.chapter);
    setLocate(previous => ({point, nonce: (previous?.nonce || 0) + 1}));
    setRangeStage('idle');
    setShowPagePosition(false);
    setSelected(null);
    setSelectionBox(null);
    setReadingMode(next);
  }
  const chromeGesture = useMobileBookChromeGesture(
    mobile && !!book && !readingCovered && !selectionBox && rangeStage === 'idle',
    () => setImmersive(value => !value),
  );
  useMobileBack(mobile&&(book||previewing)?()=>{
    if(panel){setPanel(null);return true;}
    if(pagedRef.current?.dismissSelection()||selectionBox){setSelected(null);setSelectionBox(null);return true;}
    if(immersive){setImmersive(false);return true;}
    void showShelf();return true;
  }:undefined);
  useBookRecordJump('/chinese',book?.id===hydratedBook?hydratedBook:null,state?.annotations,point=>{setPanel(null);jump(point, false);},()=>setNotice('这条阅读记录在当前资料库中找不到。'),undefined,!mobile||previewing);
  function selectChapter(index:number){jump({chapter:index,paragraph:0,offset:0},false);setPanel(null);}
  function capture(value:ChineseRange|null,meta?:PagedSelectionMeta){
    setRangeStage(meta?.phase==='extending'?'start':'idle');
    if(meta?.phase==='extending'){if(value)setSelected(value);setSelectionBox(null);return;}
    if(!value){if(meta?.phase==='cleared'||!window.getSelection()?.toString().trim()){setSelected(null);setSelectionBox(null);}return;}
    if(value.text.length>12000){setSelected(null);setSelectionBox(null);setNotice('请一次选择不超过 12000 字符的原文。');return;}
    setSelected(value);let rect=meta?.rect;
    if(!rect){const selection=window.getSelection();if(selection?.rangeCount){const range=selection.getRangeAt(0),rects=[...range.getClientRects()].filter(r=>r.bottom>100&&r.top<window.innerHeight-50);rect=rects.at(-1)||range.getBoundingClientRect();}}
    if(!rect){const host=document.querySelector('.zh-reading-area :is(.paged-reader-viewport,.mobile-scroll-reader-viewport)')?.getBoundingClientRect();if(host)rect={left:host.left+host.width/2,top:host.top+80,right:host.left+host.width/2,bottom:host.top+100,width:0,height:20};}
    const x=rect?rect.left+rect.width/2-175:window.innerWidth/2-175,footer=document.querySelector('.zh-reading-area :is(.paged-reader-footer,.zh-reading-footer)')?.getBoundingClientRect();
    const bottomLimit=Math.min(window.innerHeight-66,(footer?.top??window.innerHeight)-58);
    let y=rect?rect.bottom+9:bottomLimit;if(y>bottomLimit&&rect)y=rect.top-56;
    setSelectionBox({x:Math.max(12,Math.min(window.innerWidth-370,x)),y:Math.max(108,Math.min(bottomLimit,y))});
  }
  function chooseAnnotation(annotation:ChineseAnnotation,event:React.MouseEvent){if(window.getSelection()?.toString().trim()||!annotation.range)return;setSelected(annotation.range);if(annotation.kind==='highlight'&&annotation.color)setColor(annotation.color);const rect=event.currentTarget.getBoundingClientRect();setSelectionBox({x:Math.max(12,Math.min(window.innerWidth-320,rect.left)),y:Math.max(108,Math.min((document.querySelector('.zh-reading-area :is(.paged-reader-footer,.zh-reading-footer)')?.getBoundingClientRect().top??window.innerHeight)-58,rect.top-56))});}
  // eslint-disable-next-line react-hooks/purity -- Timestamps are generated only after a user invokes the highlight action.
  async function mark(nextColor=color){
    if(!selected||!state||noteSaving)return;
    const now=Date.now();
    const annotation:ChineseAnnotation=activeAnnotation
      ? {...activeAnnotation,kind:'highlight',color:nextColor,updatedAt:now}
      : {id:crypto.randomUUID(),kind:'highlight',contentRevision:state.contentRevision,range:selected,color:nextColor,note:'',createdAt:now,updatedAt:now};
    setColor(nextColor);
    setSelectionBox(null);
    if(mobile)pagedRef.current?.dismissSelection();
    setNoteError('');
    setNoteEditor({range:selected,id:annotation.id,note:annotation.note});
    if(activeAnnotation?.kind==='highlight'&&activeAnnotation.color===nextColor)return;
    setNoteSaving(true);
    library.patch({annotations:[...state.annotations.filter(item=>item.id!==annotation.id),annotation]});
    if(!await library.flush())setNoteError('划线尚未保存，点「保存批注」可重试。');
    setNoteSaving(false);
  }
  async function deleteAnnotation(id:string){if(!state)return;library.patch({annotations:state.annotations.filter(item=>item.id!==id)});if(await library.flush()){setNotice('标记已删除');if(activeAnnotation?.id===id){setSelected(null);setSelectionBox(null);}}}
  async function downloadNotes(){
    if(!book||exportingNotes)return;
    setExportingNotes(true);
    const title=state?.title||book.title;
    try{if(await exportBookNotes(exportChineseNotes({...book,title},state?.annotations||[]),title+'_阅读笔记.md',mobile))setNotice('笔记已导出');}
    catch(error){if(!fileSelectionCancelled(error))setNotice(error instanceof Error?error.message:'笔记导出失败，请重试。');}
    finally{setExportingNotes(false);}
  }
  function editNote(range?:ChineseRange,annotation=activeAnnotation){const live=hideMobileNativeSelection(),source=range||annotation?.range||live||selected;if(!source)return;setNoteError('');setNoteEditor({range:source,id:annotation?.id,note:annotation?.note||''});if(!mobile)setSelectionBox(null);}
  async function saveNote(){
    if(!state||!noteEditor||noteSaving)return;
    setNoteSaving(true);
    setNoteError('');
    const original=state.annotations.find(item=>item.id===noteEditor.id);
    const annotation=withTextNote(original,noteEditor.range,noteEditor.note,state.contentRevision);
    if(original?.kind!=='highlight'||original.note!==annotation.note)
      library.patch({annotations:[...state.annotations.filter(item=>item.id!==annotation.id),annotation]});
    if(await (noteError?library.retrySave():library.flush())){
      if(mobile){pagedRef.current?.dismissSelection();setSelected(null);setSelectionBox(null);}
      setNoteEditor(current=>current&&current.note!==noteEditor.note?{...current,id:annotation.id}:null);
      setNotice('批注已保存');
    }else{
      setNoteEditor(current=>current?{...current,id:annotation.id}:null);
      setNoteError('批注尚未保存，内容已保留，请重试。');
    }
    setNoteSaving(false);
  }
  async function toggleBookmark() {
    if (!state) return;
    const now=Date.now();
    const currentBookmark=bookmarkInView();
    const next:ChineseAnnotation[]=currentBookmark ? state.annotations.filter(item=>item.id!==currentBookmark.id) :
      [...state.annotations,{id:crypto.randomUUID(),kind:'bookmark',contentRevision:state.contentRevision,
        position:{...visiblePosition()},note:'',createdAt:now,updatedAt:now}];
    library.patch({annotations:next});
    if(await library.flush()) setNotice(currentBookmark?'已取消本页书签':'书签已保存');
  }
  async function copy(){if(!selected)return;try{await copyReadingText(selected.text);setNotice('原文已复制');}catch{setNotice(mobile?'复制失败，请重试':'请使用系统复制菜单复制原文');}}
  async function importFiles(files:File[]) {
    const intent=importIntent.current??createTextImportIntent(owner,'chinese',false);importIntent.current=null;
    if(importing||!files.length)return;
    if(intent.owner!==owner)return;
    setImporting(true);setLocalError('');setNotice('');
    const pending:{file:File;intent:TextImportIntent}[]=[], failures:string[]=[];let queued=0;
    try {
      const {importChineseBookFile}=await import('@/lib/chinese-import');
      for(const [index,file] of files.entries()) {
        try {
          setImportStatus(`正在解析 ${file.name}（${index+1}/${files.length}）`);
          const parsed=await importChineseBookFile(file,undefined,(completed,total)=>setImportStatus(`正在解析 ${file.name}${total?` · ${completed}/${total}`:''}`));
          if(parsed.needsPreview&&/\.txt$/i.test(file.name)){pending.push({file,intent});continue;}
          setImportStatus(`正在保存 ${file.name}`);
          const saved=await library.importBook(parsed.book,file);
          try{if(await queueImportedTextBook(intent,saved))queued++;}catch(error){failures.push(`${file.name}：书籍已保存，${errorText(error)}`);}
          if(parsed.warnings.length)setNotice(parsed.warnings.join(' '));
        } catch(error){failures.push(`${file.name}：${errorText(error)}`);}
      }
      setPreviewFiles(files=>[...files,...pending]);
      if(queued)setNotice(`${queued} 本已加入后台处理`);
      if(failures.length)setLocalError(failures.join('；'));
    } catch(error){setLocalError(errorText(error));}
    finally{setImporting(false);setImportStatus('');if(inputRef.current)inputRef.current.value='';}
  }
  function nextPreview(){setPreviewFiles(files=>files.slice(1));}
  async function confirmPreview(parsed:ReaderBook){
    const pending=previewFiles[0];if(!pending)return;
    if(pending.intent.owner!==owner){nextPreview();return;}
    const saved=await library.importBook(parsed,pending.file);
    try{const queued=await queueImportedTextBook(pending.intent,saved);setNotice(queued?'书籍已导入并加入后台处理':'书籍已导入，本地检索将在后台准备');}catch(error){setLocalError('书籍已保存，'+errorText(error));}
    nextPreview();
  }
  function openLexicalSelection() {
    hideMobileNativeSelection();
    cancelAI();
    setAIMode('lexical');
    setPanel('ai');
    if (!mobile) setSelectionBox(null);
  }
  async function analyze(action: 'explain'|'summarize'){
    if(!book||!state||questions.busy)return;
    const quote=hideMobileNativeSelection()||selected;
    if(action==='explain'&&!quote)return;
    setPanel('ai');setAIMode('content');setContentView('question');setSelectionBox(null);
    if(action==='explain'&&quote)questions.setSelection(quote);
    await questions.send(pagedRef.current?.getVisibleEnd()||positionRef.current,scope,chapter,action==='explain'?'depth':'book');
  }
  function askAboutSelection(){
    const quote=hideMobileNativeSelection()||selected;
    if(!quote)return;
    questions.setSelection(quote);setSelectionBox(null);setAIMode('content');changeContentView('question');setPanel('ai');
  }
  function stopContent(){if(aiBusy)setStoppedAnswer({question:pendingQuestion,text:primary||'',view:contentView});cancelAI();}
  function changeContentView(_view:ChineseContentView){stopContent();setContentView('question');setAIError('');setProgress(null);}
  function currentSentence(){
    if(!book)return;const start=pagedRef.current?.getPosition()||positionRef.current,end=pagedRef.current?.getVisibleEnd()||start;
    const original=book.chapters[start.chapter]?.paragraphs[start.paragraph]||'',part=original.slice(start.offset,end.chapter===start.chapter&&end.paragraph===start.paragraph?end.offset:undefined);
    const sentence=(part.match(/^.*?[。！？!?](?:[”’」』])?/u)?.[0]||part).slice(0,12000),text=sentence.trim(),offset=start.offset+sentence.indexOf(text);
    if(!text)return;setSelected({start:{...start,offset},end:{...start,offset:offset+text.length},text});setSelectionBox(null);
  }
  function saveAnswer(chat:Chat){if(!book||!state)return;const source=chat.result.citations[0];const range=chat.selection||(source?{start:{chapter:source.chapter,paragraph:source.paragraph,offset:source.start},end:{chapter:source.chapter,paragraph:source.paragraph,offset:source.end},text:book.chapters[source.chapter]?.paragraphs[source.paragraph]?.slice(source.start,source.end)||''}:null);if(!range?.text){setNotice('这条回答没有可关联的原文，请先选择一段原文');return;}setNoteError('');setNoteEditor({range,note:`AI 解读｜${chat.result.title}\n\n${chat.result.primary}\n\n${chat.result.sections.map(section=>section.heading+'\n'+section.content).join('\n\n')}`.slice(0,5000)});}
  const shelfItems = !library.loading || library.entries.length ? library.entries : undefined;
  const entries = shelfItems ?? [];
  const shelfLoading = library.loading && shelfItems === undefined;
  const filterEntries=entries.filter(entry=>`${entry.title} ${entry.author}`.toLowerCase().includes(shelfQuery.toLowerCase())).sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,'zh-CN'):sort==='imported'?b.importedAt-a.importedAt:b.updatedAt-a.updatedAt);
  const recent=entries.filter(hasReadingHistory).sort((a,b)=>(b.lastReadAt??b.updatedAt)-(a.lastReadAt??a.updatedAt))[0];
  const annotations=state?.annotations||[],displayNotes=annotations.filter(item=>notesTab==='bookmarks'?item.kind==='bookmark':item.kind!=='bookmark').sort((a,b)=>{const x=a.range?.start||a.position!,y=b.range?.start||b.position!;return x.chapter-y.chapter||x.paragraph-y.paragraph||x.offset-y.offset;});
  const bodyStyle={'--assistant-width':`${assistantResize.width}px`,'--zh-font-size':`${prefs.fontSize}px`,'--zh-mobile-font-size':`${prefs.fontSize===20?18:prefs.fontSize}px`,'--zh-line-height':prefs.lineHeight,'--zh-width':`${prefs.width}px`,'--zh-font':prefs.font==='song'?'"Songti SC", "Noto Serif CJK SC", SimSun, serif':'"PingFang SC", "Microsoft YaHei", sans-serif'} as CSSProperties;
  const selectedParagraphs=selected&&book?book.chapters.slice(selected.start.chapter,selected.end.chapter+1).reduce((count,item,index)=>count+(selected.start.chapter+index===selected.end.chapter?selected.end.paragraph+1:item.paragraphs.length)-(index===0?selected.start.paragraph:0),0):0;
  const renderText=useCallback((fragment:PageFragment)=>{
    const original=book!.chapters[fragment.chapter].paragraphs[fragment.paragraph];
    return chineseTextPieces(original,fragment.chapter,fragment.paragraph,annotations,state!.contentRevision).flatMap(piece=>{
      const start=Math.max(fragment.start,piece.start),end=Math.min(fragment.end,piece.start+piece.text.length);if(end<=start)return [];
      const focusStart=focusPoint&&focusPoint.chapter===fragment.chapter&&focusPoint.paragraph===fragment.paragraph?Math.max(0,Math.min(focusPoint.offset,original.length-48)):-1,focusEnd=focusStart+48;
      const cuts=[...new Set([start,end,...(focusStart>start&&focusStart<end?[focusStart]:[]),...(focusEnd>start&&focusEnd<end?[focusEnd]:[])])].sort((a,b)=>a-b);
      const text=cuts.slice(0,-1).map((at,index)=>at>=focusStart&&at<focusEnd&&focusStart>=0?<span key={at} className="zh-source-focus">{original.slice(at,cuts[index+1])}</span>:<Fragment key={at}>{original.slice(at,cuts[index+1])}</Fragment>);return [piece.annotations.length?<mark key={start} data-annotation-id={piece.annotations[0].id} data-kind={piece.annotations[0].kind} data-color={textAnnotationColor(piece.annotations[0])} title={piece.annotations.map(item=>item.note).filter(Boolean).join('\n')||(piece.annotations[0].kind==='highlight'?'点击编辑划线':'点击编辑批注')} onClick={event=>chooseAnnotation(piece.annotations[0],event)}>{text}</mark>:<Fragment key={start}>{text}</Fragment>];
    });
  },[book,annotations,state?.contentRevision,focusPoint]);
  const renderChapterHeading = useCallback((index: number) =>
    <div className="zh-chapter-heading"><p>第 {index + 1} / {book?.chapters.length} 章</p><h1>{book?.chapters[index]?.title}</h1><span/></div>, [book]);
  const renderHeading = useCallback(() => renderChapterHeading(chapter), [renderChapterHeading, chapter]);
  const renderChapterIllustration = useCallback((index: number, paragraph: number) =>
    book?.chapters[index]?.illustrations?.length
      ? <BookIllustrations book={book} chapter={index} beforeParagraph={paragraph}/>
      : null, [book]);
  const renderIllustrations = useCallback((paragraph: number) =>
    renderChapterIllustration(chapter, paragraph), [chapter, renderChapterIllustration]);
  const shelfMessages = <>
    {(library.error||localError)&&<div className="zh-error" role="alert">{localError||library.error}<button onClick={()=>{setLocalError('');void library.refresh();}}>重新载入</button></div>}
    {library.saveError&&<div className="zh-error" role="alert">{library.saveError}<button onClick={()=>{void library.retrySave();}}>重试保存</button></div>}
    {importStatus&&<div className="zh-import-status" role="status"><LoaderCircle size={16} className="animate-spin"/>{importStatus}</div>}
  </>;
  const jumpActions = !previewing && visitPosition && <ReadingJumpActions onReturn={returnFromVisit} onConfirm={confirmVisit}/>;
  const directoryButton = <DirectoryButton open={panel==='contents'} onClick={()=>{hideMobileNativeSelection();setPanel(value=>value==='contents'?null:'contents');}}/>;
  return <main className={`chinese-app ${book?'is-reading':'is-shelf'}`} data-reader-view={book?'reader':'shelf'} data-book-immersive={mobile&&immersive} data-book-mode={readingMode} {...chromeGesture} style={bodyStyle}>
    {recordPreview&&!book&&<Button variant="ghost" onClick={()=>void showShelf()}><ArrowLeft size={17}/>返回阅读记录</Button>}
    <ReaderAppHeader mode="chinese" shelfView={!book} owner={owner} currentBookId={book?.id} currentChapter={chapter} onSettings={()=>setSettingsTab('reading')} onImport={chooseBookImport} beforeNavigate={finishPending} disabled={importing||library.busy}/><input ref={inputRef} type="file" accept=".epub,.txt,.mobi,.azw3,.pdf" multiple hidden aria-label="导入中文书籍文件" onChange={event=>{void importFiles(Array.from(event.target.files||[]));}}/>
    {book && shelfMessages}
    {!book?restoringBook?<ShelfRestoringBook/>:<ReadingShelf className="zh-shelf" owner={owner} mode="chinese" view={{query:shelfQuery,sort}} items={shelfItems}
      title="中文书架" onImport={openShelfImport} importDisabled={importing || library.busy}
      loading={shelfLoading} messages={(library.error || localError || library.saveError || importStatus) ? shelfMessages : undefined}>
      {shelfItems !== undefined && <>
        <ShelfContinue empty={!entries.length} className="zh-continue" title={recent?.title} detail={recent?`第 ${recent.position.chapter+1} 章 · 已读约 ${recent.progress}%`:undefined} onOpen={recent?()=>{void openBook(recent.id);}:undefined} disabled={library.busy}/>
        <div className="reading-shelf-tools"><label className="zh-search"><Search size={16}/><input aria-label="搜索中文书架" placeholder="搜索书名或作者" value={shelfQuery} onChange={event=>setShelfQuery(event.target.value)}/></label><ShelfViewToggle/><ReaderSelect label="书架排序" value={sort} onChange={setSort} options={[{value: 'recent', label: '最近阅读'}, {value: 'imported', label: '最近导入'}, {value: 'title', label: '书名排序'}]}/><div aria-hidden="true"/></div>
        {!!entries.length&&!filterEntries.length&&<div className="reading-shelf-empty"><p>没有找到相关书籍。</p><Button variant="ghost" onClick={()=>setShelfQuery('')}>清除搜索</Button></div>}
        <ShelfBookGrid key={shelfQuery+'|'+sort} owner={owner} mode="chinese" items={filterEntries} renderCard={entry=><ShelfBookCard key={entry.id} bookId={entry.id} className="zh-book-card" table={{title:entry.title,author:entry.author,format:entry.format.split(' · ')[0],progress:hasReadingHistory(entry)?`${entry.progress}%`:'尚未开始',disabled:library.busy,onOpen:()=>{void openBook(entry.id);}}}><button className="zh-book-cover reading-shelf-open" disabled={library.busy} onClick={()=>{void openBook(entry.id);}} aria-label={`阅读 ${entry.title}`}><BookShelfCover format={entry.format.split(' · ')[0]} title={entry.title} author={entry.author} seed={entry.id} language="zh-CN"/><ShelfBookSummary title={entry.title} author={entry.author}/><div className="reading-shelf-detail"><span>{entry.chapterCount} 个章节</span><strong><BookOpen size={16}/>{hasReadingHistory(entry)?'继续阅读':'开始阅读'}</strong></div><div className="zh-book-meta reading-shelf-position"><span>第 {entry.position.chapter+1} 章</span><span>{entry.progress}%</span></div><div className="zh-book-progress reading-shelf-progress"><span style={{width:`${entry.progress}%`}}/></div></button><ShelfBookActions title={entry.title} actions={[
          {label:'AI 预处理',icon:<BookOpen size={16}/>,disabled:library.busy,onClick:()=>window.dispatchEvent(new CustomEvent('transight-open-preprocessing',{detail:{bookId:entry.id}}))},
          {label:'重命名',ariaLabel:'重命名书籍 '+entry.title,icon:<Pencil size={16}/>,disabled:library.busy,onClick:()=>{setRenamingId(entry.id);setRenameTitle(entry.title);setRenameError('');}},
          {label:'删除',ariaLabel:'删除书籍 '+entry.title,icon:<Trash2 size={16}/>,disabled:library.busy,destructive:true,onClick:()=>setRemoveId(entry.id)},
        ]}/>{renamingId===entry.id&&<form className="research-shelf-rename" onSubmit={event=>{event.preventDefault();void saveChineseTitle(entry.id);}}><input aria-label="书籍显示标题" autoFocus maxLength={500} value={renameTitle} onChange={event=>setRenameTitle(event.target.value)}/><Button size="sm" disabled={renameBusy||!renameTitle.trim()}>保存</Button><button type="button" aria-label="取消重命名" onClick={()=>setRenamingId('')}><X size={17}/></button>{renameError&&<p role="alert">{renameError}</p>}</form>}</ShelfBookCard>}><ShelfAdd onImport={openShelfImport} disabled={importing||library.busy||!owner} busy={importing} ariaLabel="添加中文书籍到书架"/></ShelfBookGrid>

      </>}
    </ReadingShelf>:hydratedBook!==book.id?<ShelfRestoringBook/>:<>
      {mobile&&<MobileBookToolbar directoryButton={directoryButton} jumpActions={jumpActions} title={state?.title||book.title} backLabel={previewing?'返回阅读记录':undefined} onBack={()=>void showShelf()} onAssist={()=>{if(panel!=='ai')hideMobileNativeSelection();setPanel(panel==='ai'?null:'ai');}} assistantOpen={panel==='ai'} immersive={immersive} onImmersiveChange={setImmersive}
        mode={readingMode}
        progress={{chapterLabel:book.chapters[chapter]?.title || '',percent:chineseProgress(book,displayedPosition!)}}
        onOpenContents={()=>{hideMobileNativeSelection();setContentsTab('chapters');setPanel('contents');}}
        onOpenSettings={()=>{hideMobileNativeSelection();setSettingsTab('reading');}}
        onOpenMore={hideMobileNativeSelection}
        actions={[
        {label:pageBookmarked?'取消书签':'添加书签',run:()=>void toggleBookmark()},
        {label:'笔记与书签',run:()=>setPanel('notes')},
        {label:'搜索书中原文',run:()=>{setContentsTab('search');setPanel('contents');}},
        {label:'阅读设置',run:()=>setSettingsTab('reading')},
        ...(!scrolling?[{label:showPagePosition?'收起页面位置':'调整页面位置',run:()=>setShowPagePosition(!showPagePosition)}]:[]),
        {label:'书籍信息',run:()=>{setTitleDraft(state?.title||book.title);setAuthorDraft(state?.author||book.author);setBookInfo(true);}},
        ...(returnPoint?[{label:'返回刚才位置',run:()=>{setReturnPoint(null);jump(returnPoint,false);}}]:[]),
      ]}/>}
      <div className="zh-reader-toolbar"><div className="zh-toolbar-left reader-nav-start"><button onClick={()=>{void showShelf();}} aria-label={previewing?'返回阅读记录':'返回中文书架'}><ArrowLeft size={18}/><span>{previewing?'返回阅读记录':'返回书架'}</span></button>{directoryButton}{jumpActions || <button className="zh-toolbar-title" onClick={()=>{setTitleDraft(state?.title||book.title);setAuthorDraft(state?.author||book.author);setBookInfo(true);}} title="书籍信息">{state?.title||book.title}</button>}</div><div className="zh-toolbar-actions"><button aria-label={pageBookmarked?'取消书签':'添加书签'} aria-pressed={pageBookmarked} className={pageBookmarked?'is-active':''} onClick={()=>void toggleBookmark()}><Bookmark size={17} fill={pageBookmarked?'currentColor':'none'}/><span>书签</span></button><button className={panel==='notes'?'is-active':''} aria-label="打开笔记" onClick={()=>setPanel(value=>value==='notes'?null:'notes')}><NotebookPen size={17}/><span>笔记</span>{annotations.length>0&&<small>{annotations.length}</small>}</button><button className={panel==='ai'?'is-active':''} aria-label="打开AI助手" onClick={()=>setPanel(value=>value==='ai'?null:'ai')}><Sparkles size={17}/><span>AI 助读</span></button>
        <DesktopReadingSettingsButton onClick={()=>setSettingsTab('reading')}/>
      </div></div>
      <div className={`zh-workspace ${panel?'has-panel':''}`}>
        {mobile&&panel&&<button className="mobile-book-panel-shade" aria-label="关闭阅读面板" onClick={()=>setPanel(null)}/>}
        {panel==='contents'&&<ReaderDirectory mobile={mobile} tab={contentsTab} onTab={setContentsTab} onClose={()=>setPanel(null)}>
          {contentsTab==='chapters'?<ol className="directory-sections">{book.chapters.map((item,index)=><li key={item.id}><button aria-current={chapter===index?'location':undefined} onClick={()=>selectChapter(index)}><small>{String(index+1).padStart(2,'0')}</small><span>{item.title}</span></button></li>)}</ol>
            :<BookTextSearch book={book} query={search} onQuery={setSearch} onLocate={visitPassage}/>}
        </ReaderDirectory>}
        <section className="zh-reading-area" inert={mobile&&!!panel}>
          <TextSurface ref={pagedRef} key={book.id} persistViewState={!previewing} book={book} chapter={chapter} position={displayedPosition!} location={locate} ariaLabel="中文正文" mobile={mobile} immersive={immersive} showHorizontal={showPagePosition} onOpenContents={()=>{setContentsTab('chapters');setPanel(panel==='contents'?null:'contents');}} progressText={'第 '+(chapter+1)+' 章 · 全书约 '+chineseProgress(book,displayedPosition!)+'%'} maxWidth={prefs.width} indent={prefs.indent}
            contentClassName="zh-prose" contentStyle={{fontFamily:'var(--zh-font)',fontSize:prefs.fontSize,lineHeight:prefs.lineHeight,fontWeight:prefs.bold?700:400}} paddingX={mobile?prefs.mobileMargin:prefs.margin} onPositionChange={onPagePosition} onSelection={capture}
            onChapterChange={(index,edge)=>{const paragraphs=book.chapters[index]?.paragraphs||[],paragraph=edge==='end'?Math.max(0,paragraphs.length-1):0;jump({chapter:index,paragraph,offset:edge==='end'?(paragraphs[paragraph]?.length||0):0},false);}}
            renderHeading={renderHeading}
            renderBeforeParagraph={renderIllustrations}
            externalSelectionControls
            {...(scrolling?{renderChapterHeading,renderChapterBeforeParagraph:renderChapterIllustration,onRangeStage:setRangeStage}:{})}
            renderParagraph={renderText}/>
          <footer className="zh-reading-footer"><span>{library.saveError?'有更改待保存':visitPosition||previewing?'回看中':library.saving?'正在保存…':'阅读位置已保存'}</span><button onClick={()=>setPanel('contents')}>{book.chapters[chapter]?.title}</button><span>全书约 {chineseProgress(book,displayedPosition!)}%</span>{returnPoint&&<button className="zh-return" onClick={()=>{const point=returnPoint;setReturnPoint(null);jump(point,false);}}><ArrowUpLeft size={14}/>返回刚才位置</button>}</footer></section>
        {panel==='notes'&&<aside className="zh-side-panel zh-drawer" aria-label="阅读笔记"><div className="zh-panel-heading"><h2>阅读笔记 <small>{annotations.length}</small></h2>{mobile&&<MobilePanelExpand/>}<button aria-label="关闭笔记" onClick={()=>setPanel(null)}><X size={18}/></button></div><div className="zh-panel-tabs" role="tablist"><button role="tab" aria-selected={notesTab==='notes'} onClick={()=>setNotesTab('notes')}>摘录与批注</button><button role="tab" aria-selected={notesTab==='bookmarks'} onClick={()=>setNotesTab('bookmarks')}>书签</button></div><div className="zh-notes-list"><BookAnnotationList key={notesTab} book={book} annotations={displayNotes} busy={library.saving} onLocate={visitPassage} editLabel="编辑批注" onEdit={item=>editNote(item.range,item)} onDelete={id=>void deleteAnnotation(id)}/>{!displayNotes.length&&<div className="zh-panel-empty"><NotebookPen size={30}/><p>{notesTab==='bookmarks'?'在工具栏添加书签，记住这一页的停留。':'选中文字，留下划线或自己的理解。'}</p></div>}</div><button className="zh-export" aria-label="导出笔记" disabled={exportingNotes||!annotations.length} onClick={()=>void downloadNotes()}><Download size={15}/>导出笔记</button></aside>}
        {!mobile&&(panel==='ai'||panel==='notes')&&<PanelResizeHandle panel={assistantResize} label={panel==='notes'?'调整中文笔记宽度':'调整中文AI助手宽度'}/>}
        {panel==='ai'&&<aside className="zh-side-panel zh-ai zh-drawer reader-assistant" aria-label="中文AI助手">
          <div className="assistant-head zh-assistant-head"><Sparkles size={19}/>阅读助手<PreprocessButton inReader/>{mobile&&<MobilePanelExpand/>}<Button variant="ghost" size="icon-sm" aria-label="关闭AI助手" onClick={()=>setPanel(null)}><X size={18}/></Button></div>
          <div className="assistant-tabs zh-assist-tabs reader-assistant-nav" role="tablist" aria-label="中文AI助读模式"><button role="tab" className={aiMode==='lexical'?'active':''} aria-selected={aiMode==='lexical'} onClick={()=>{stopContent();setAIMode('lexical');}}>字词释义</button><button role="tab" className={aiMode==='content'?'active':''} aria-selected={aiMode==='content'} onClick={()=>setAIMode('content')}>内容梳理</button>{mobile&&<button type="button" role="tab" aria-selected={false} aria-label="笔记与书签" onClick={()=>setPanel('notes')}>笔记</button>}</div>
          {aiMode==='lexical'?<ChineseLexicalPanel owner={owner} book={book} selected={selected} onSave={(text,range)=>{setNoteError('');setNoteEditor({range,note:text.slice(0,5000)});}}/>:<ChineseContentPanel book={book} chapter={chapter} revision={state!.contentRevision} boundary={pagedRef.current?.getVisibleEnd()||positionRef.current}
            view={contentView} onView={changeContentView} selected={asking?chat.selection:selected} onClearSelection={()=>{questions.setSelection(null);setSelected(null);setSelectionBox(null);}} characters={summaryCharacters} onCharacters={setSummaryCharacters} spoilerFree={scope==='read'} onSpoilerFree={value=>{stopContent();stopQuestions();setScope(value?'read':'book');setAIError('');}}
            availableExcerpt={selectionBox&&!sameRange(selected??undefined,chat.selection??undefined)?selected:null} onAttachExcerpt={askAboutSelection}
            chatQuote={asking?chat.chatQuote??null:null} onChatQuote={questions.setChatQuote}
            conversationId={questionStore.activeId} conversationMenu={<ReadingConversationMenu conversations={questionStore} {...questions.menu} getPreview={data=>data.draft || data.turns.at(-1)?.question}/>}
            question={chat.draft} onQuestion={questions.setDraft} turns={asking?chat.turns:messages} busy={asking?questions.busy:aiBusy} error={asking?chat.error||'':aiError}
            primary={asking?chat.interrupted?.text||null:primary} progress={asking?null:progress} pendingQuestion={asking?chat.interrupted?.question||'':pendingQuestion}
            stopped={asking?chat.interrupted:stoppedAnswer} onClearStopped={asking?questions.clearInterrupted:()=>setStoppedAnswer(undefined)}
            onSummary={summary=>{void questions.send(pagedRef.current?.getVisibleEnd()||positionRef.current,scope,chapter,summary);}}
            onRun={()=>{void analyze(contentView==='depth'?'explain':'summarize');}} onSend={()=>{void questions.send(pagedRef.current?.getVisibleEnd()||positionRef.current,scope,chapter);}} onStop={asking?questions.stop:stopContent}
            onClear={questions.clear} onExample={currentSentence} onLocate={point=>jump(point)} onSave={saveAnswer}/>}
        </aside>}
      </div>
      {selected&&selectionBox&&!readingCovered&&<ReaderSelectionToolbar className="zh-selection-tools" role="toolbar"
        data-reader-selection-actions="" aria-label="选文操作" box={selectionBox} mobileSelection={mobile?selected:undefined}
        onPointerDown={event=>event.preventDefault()}>
        <ReaderSelectionActions lexical color={color} savedColor={activeAnnotation&&textAnnotationColor(activeAnnotation)}
          onExtend={()=>pagedRef.current?.toggleRangeExtension(selected)} onHighlight={mark} onNote={()=>editNote()}
          onAsk={askAboutSelection} onTranslate={openLexicalSelection} onExplain={()=>{
            hideMobileNativeSelection();setAIMode('content');changeContentView('depth');setPanel('ai');if(!mobile)setSelectionBox(null);
          }} onCopy={()=>void copy()} onClose={()=>{pagedRef.current?.dismissSelection();setSelected(null);setSelectionBox(null);}}/>
        <span className="sr-only">选中 {selectedParagraphs} 段</span>
      </ReaderSelectionToolbar>}
    </>}
    {(library.busy||importing)&&!importStatus&&<div className="zh-busy" role="status"><LoaderCircle size={17} className="animate-spin"/>正在准备书籍…</div>}{notice&&<div className="zh-toast" role="status">{notice}</div>}
    <Dialog open={!!noteEditor} onOpenChange={open=>{if(!open&&!noteSaving){if(noteEditor&&noteEditor.note.trim()!==(state?.annotations.find(item=>item.id===noteEditor.id)?.note||'')&&!window.confirm('关闭批注编辑？当前输入尚未确认保存。'))return;setNoteEditor(null);}}}><DialogContent className="zh-note-dialog"><DialogHeader><DialogTitle>添加批注</DialogTitle><DialogDescription className="sr-only">为所选原文添加批注</DialogDescription></DialogHeader><blockquote>{noteEditor?.range.text}</blockquote><textarea autoFocus aria-label="批注内容" placeholder="写下批注，也可以留空" value={noteEditor?.note||''} maxLength={5000} rows={6} onChange={event=>setNoteEditor(value=>value?{...value,note:event.target.value}:null)}/>{noteError&&<p role="alert">{noteError}</p>}<Button disabled={noteSaving} onClick={()=>{void saveNote();}}>{noteSaving?<LoaderCircle size={15} className="animate-spin"/>:<Check size={15}/>}保存批注</Button></DialogContent></Dialog>
    <Dialog open={bookInfo} onOpenChange={setBookInfo}><DialogContent className="zh-info-dialog"><DialogHeader><DialogTitle>书籍信息</DialogTitle><DialogDescription className="sr-only">编辑书名与作者</DialogDescription></DialogHeader><label>书名<input value={titleDraft} maxLength={200} onChange={event=>setTitleDraft(event.target.value)}/></label><label>作者<input value={authorDraft} maxLength={200} onChange={event=>setAuthorDraft(event.target.value)}/></label><p>{book?.format} · {book?.chapters.length} 章{state?.sourceLanguage?` · ${state.sourceLanguage}`:''}</p>{book?.format.startsWith('PDF')&&<a href="/research" onClick={async event=>{event.preventDefault();if(await finishPending())router.push('/research');}}>使用原版 PDF 阅读（需要在科研模式导入原文件）</a>}<Button disabled={!titleDraft.trim()} onClick={async()=>{library.patch({title:titleDraft.trim(),author:authorDraft.trim()});if(await library.flush())setBookInfo(false);}}>保存书籍信息</Button></DialogContent></Dialog>
    <ReadingSettings ownerId={owner} mode="chinese" tab={settingsTab} onTabChange={setSettingsTab} onBookModeChange={book ? switchReadingMode : undefined}/>
    <ChineseImportPreview file={importFile} onCancel={nextPreview} onConfirm={confirmPreview}/>
    <AlertDialog open={!!removeId} onOpenChange={open=>{if(!open)setRemoveId('');}}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除这本书？</AlertDialogTitle><AlertDialogDescription>书籍原文及相关记录将被删除。需要保留的笔记请先导出。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={async event=>{event.preventDefault();if(await library.remove(removeId))setRemoveId('');}}>删除书籍</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </main>;
}
