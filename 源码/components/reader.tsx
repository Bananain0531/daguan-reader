"use client";
import {Fragment,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {BookOpen,ArrowLeft,ChevronLeft,ChevronRight,Library,Languages,Bookmark,BookmarkCheck,Search,LoaderCircle,NotebookPen,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {bookLayout,bookNavigation} from '@/lib/book-content';
import type {ReaderBook} from '@/lib/sample-book';
import {usePersistedDictionary} from '@/components/use-persisted-dictionary';
import {useReaderDictionary} from '@/components/use-reader-dictionary';
import WordDictionaryDefinition from '@/components/word-dictionary-definition';
import WordContextPreview from '@/components/word-context-preview';
import {lookupFavoriteDictionary,favoriteDictionaryNeedsRefresh} from '@/lib/favorite-dictionary';
import {wordLexemeResolved} from '@/lib/word-lexeme';
import {flushSync} from 'react-dom';
import Bookshelf from '@/components/bookshelf';
import {ShelfRestoringBook} from '@/components/reading-shelf';
import {BookTextSearch} from './mobile-book-search';
import {DirectoryButton, ReaderDirectory, type DirectoryTab} from './reader-directory';
import MobileBookToolbar,{MobilePanelExpand,useMobileBookChromeGesture} from '@/components/mobile-book-toolbar';
import MobileScrollReader from '@/components/mobile-scroll-reader';
import {useBookReadingMode, type BookReadingMode} from '@/components/use-book-reading-mode';
import {useMobileLayout} from '@/components/use-mobile-layout';
import {useMobileBack} from '@/components/mobile-back';
import {ReadingJumpActions} from './reading-jump-actions';
import {bookEntry} from '@/lib/library-types';
import {useBookRecordJump,type RecordPreview} from '@/components/use-book-record-jump';
import {PreprocessButton} from './preprocess-button';
import {createTextImportIntent,queueImportedTextBook,type TextImportIntent} from '@/lib/local-assist/preprocessing-import-intent';
import {useLocalBookIndex} from './book-local-index-status';
import type {LibraryImportOptions} from './local-data-manager';
import ReaderAppHeader, {DesktopReadingSettingsButton} from '@/components/reader-app-header';
import ReadingSettings, {type ReadingSettingsTab} from '@/components/reading-settings';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import {useReaderWorkspace} from '@/components/use-reader-workspace';
import {getWorkspaceSession,setWorkspaceSession,workspaceBookRevision} from '@/lib/reading-workspace-session';
import './book-workspace.css';
import BookNavigation from '@/components/book-navigation';
import BookIllustrations from '@/components/book-illustrations';
import {useBookshelf} from '@/components/use-bookshelf';
import {useBookViewHistory} from '@/components/use-book-view-history';
import {useResizablePanel,PanelResizeHandle} from '@/components/use-resizable-panel';

import AnalysisPanel from '@/components/analysis-panel';
import ImportProgressNotice from '@/components/import-progress';
import BookPreparationStatus,{useBookPreparation} from '@/components/book-preparation-status';
import FavoritesPanel from '@/components/favorites-panel';
import {useFavorites} from '@/components/use-favorites';
import {favoriteSchema,type Favorite,type FavoriteInput,type FavoriteWordAnalysis,type FavoriteDetails} from '@/lib/favorite-types';
import {localFavoriteRequest} from '@/lib/local-data/favorites';
import {copyReadingText,readingTokens} from '@/lib/reader-selection';
import PagedReader,{type PagedReaderHandle,type PagedSelection,type PageFragment,type PagedPosition,type PageInfo} from '@/components/paged-reader';
import {useEnglishAnnotations} from '@/components/use-english-annotations';
import {ReaderSelectionToolbar} from './reader-selection-toolbar';
import {ReaderSelectionActions} from './reader-selection-actions';
import {EnglishNotesPanel,EnglishNoteDialog,type EnglishNoteEditor} from '@/components/english-notes-panel';
import {compareChinesePosition,findPageBookmark,sameTextRange,textAnnotationColor,validateChinesePosition,withTextNote,type ChineseAnnotation,type ChineseColor} from '@/lib/chinese-types';
import {chineseTextPieces} from '@/lib/chinese-reader-dom';
import './english-notes.css';
import type {TextAnchor,ReadingCutoff} from '@/lib/analysis-types';
import {normalizeAnalysisReadingBoundary} from '@/lib/analysis-material';
type Panel='word'|'sentence'|'summary';
type ViewAnchor={paragraph:number;fraction:number;offset?:number};
type EnglishUI={word:string;sentence:string;anchor:TextAnchor|null;panel:Panel;assistantOpen:boolean;query:string;viewAnchor?:ViewAnchor};
const englishRevision=workspaceBookRevision;
const isSelectionWord = (text: string) => /^[A-Za-z]+(?:['’\-][A-Za-z]+)*$/.test(text);
export default function Reader({recordPreview}: {recordPreview?: RecordPreview} = {}){
const [externalFavoritePreview, setExternalFavoritePreview] = useState(false);
const externalFavoriteRef = useRef(false);
const setExternalFavorite = useCallback((value: boolean) => {
  externalFavoriteRef.current = value;
  setExternalFavoritePreview(value);
}, []);
const previewing = !!recordPreview || externalFavoritePreview;
const [ready,setReady]=useState(false);
const mobile=useMobileLayout();
const [readingMode, setReadingMode] = useBookReadingMode(mobile);
const scrolling = readingMode === 'scroll';
const TextSurface = scrolling ? MobileScrollReader : PagedReader;
const [rangeStage, setRangeStage] = useState<'idle' | 'start' | 'end' | 'confirm'>('idle');
const [immersive,setImmersive]=useState(false),[showPagePosition,setShowPagePosition]=useState(false),[contentsTab,setContentsTab]=useState<DirectoryTab>('chapters'),[bookSearch,setBookSearch]=useState('');
const owner=useReaderWorkspace();
const readingPreferences=useReadingPreferences(owner);
const assistantResize=useResizablePanel({ownerId:owner,mode:'english',defaultWidth:350});
const prefs=readingPreferences.preferences.english;
const [book,setBook]=useState<ReaderBook>(() => ({id:'',title:'',author:'',format:'',chapters:[]})),[chapter,setChapter]=useState(0),[page,setPage]=useState(0);
const currentBook=useRef(book);currentBook.current=book;
const jumpOrigin = useRef<PagedPosition | null>(null);
const [reviewingJump, setReviewingJump] = useState(false);
const shelf=useBookshelf((next,position)=>{jumpOrigin.current=null;setReviewingJump(false);window.getSelection()?.removeAllRanges();const layout=bookLayout(next),index=layout.kinds[position.chapter]==='content'?position.chapter:(layout.kinds[position.chapter]==='heading'?layout.sections.find(s=>s.index>position.chapter)?.index:undefined)??layout.sections[0]?.index??0;const savedPoint={chapter:index,paragraph:index===position.chapter?position.paragraph??Math.max(0,Math.min((next.chapters[index]?.paragraphs.length||1)-1,position.page*3)):0,offset:index===position.chapter?position.offset||0:0};const point=normalizeAnalysisReadingBoundary(next,savedPoint)??{chapter:index,paragraph:0,offset:0};setBook(next);setChapter(point.chapter);setPage(0);setVisiblePage(null);readingPosition.current=point;setLocation(previous=>({point,nonce:(previous?.nonce||0)+1}));setSelectionRequest(null);const saved=getWorkspaceSession<EnglishUI>(owner,'english',next.id,englishRevision(next));setWord(saved?.word||'');setSentence(saved?.sentence||'');setAnchor(saved?.anchor||null);setPanel(saved?.panel||'word');setAssistantOpen(!mobile && !!saved?.assistantOpen);setQuery(saved?.query||'');setSelectedRange(null);setSelectionBox(null);setNotesOpen(false);setNoteEditor(null);setSourceFocus(null);setContents(false);setContentsTab('chapters');setBookSearch('');setImmersive(false);setRangeStage('idle');setShowPagePosition(false);},owner,previewing);
const preparation=useBookPreparation(book.id,shelf.view==='reader'&&shelf.access==='ready');
useLocalBookIndex(owner,book,'english',!previewing&&shelf.view==='reader'&&shelf.access==='ready');
const [word,setWord]=useState(''),[sentence,setSentence]=useState('');
const [anchor,setAnchor]=useState<TextAnchor|null>(null);
const [selectionRequest,setSelectionRequest]=useState<{view:'question'|'depth';id:number} | null>(null);
function clearQuestionSelection(){pagerRef.current?.dismissSelection();setSentence('');setWord('');setAnchor(null);setSelectedRange(null);setSelectionBox(null);}
function openSummarySelection(view:'question'|'depth'){
  const selected=hideMobileNativeSelection()||selectedRange;
  if(!selected)return;
  setSentence(selected.text);setWord('');setAnchor({start:selected.start,end:selected.end});
  setPanel('summary');setSelectionRequest(previous=>({view,id:(previous?.id??0)+1}));
  setNotesOpen(false);setSelectionBox(null);setAssistantOpen(true);
}
const [sourceFocus,setSourceFocus]=useState<ReadingCutoff|null>(null);
const [panel,setPanel]=useState<Panel>('word');
const [compact,setCompact]=useState(false),[assistantOpen,setAssistantOpen]=useState(false);
const [settingsTab,setSettingsTab]=useState<ReadingSettingsTab|null>(null),[dictionarySettings,setDictionarySettings]=useState(false),[contents,setContents]=useState(false),[bookInformation,setBookInformation]=useState(false),[query,setQuery]=useState(''),[notice,setNotice]=useState('');
const busy=shelf.busy;
const shelfItems=shelf.access==='ready'||shelf.entries.length?shelf.entries:undefined;
const restoringBook=useBookViewHistory({path:'/',mobile,recordPreview:previewing,ready:shelf.access==='ready',activeId:shelf.view==='reader'?book.id:null,onOpen:async id=>await finishPending()&&!!await shelf.openBook(id),onShelf:async()=>await finishPending()&&await shelf.showShelf(),onError:setNotice});
const [favoritesOpen,setFavoritesOpen]=useState(false);
const favorites=useFavorites(shelf.view==='reader'||favoritesOpen ? shelf.access : 'idle');
const importRef=useRef<HTMLInputElement>(null),dictionaryRef=useRef<HTMLInputElement>(null),textRef=useRef<HTMLDivElement>(null);
const importIntent=useRef<TextImportIntent|null>(null);
useEffect(()=>{importIntent.current=null;},[owner]);
useEffect(()=>{const input=importRef.current,cancel=()=>{importIntent.current=null;};input?.addEventListener('cancel',cancel);return()=>input?.removeEventListener('cancel',cancel);},[]);
function chooseBookImport(options:LibraryImportOptions){if(busy)return;importIntent.current=createTextImportIntent(owner,'english',options.preprocess);importRef.current?.click();}
const assistantRef=useRef<HTMLElement>(null),assistantTriggerRef=useRef<HTMLButtonElement>(null),assistantCloseRef=useRef<HTMLButtonElement>(null);
const workspaceRef=useRef<HTMLDivElement>(null),[notesFooterClearance,setNotesFooterClearance]=useState(80);
const pagerRef=useRef<PagedReaderHandle>(null),readingPosition=useRef<PagedPosition>({chapter:0,paragraph:0,offset:0});
const [pages,setPages]=useState(1),[location,setLocation]=useState<{point:PagedPosition;nonce:number}|null>(null);
const [visiblePage,setVisiblePage]=useState<{bookId:string;book:ReaderBook;anchor:PagedPosition;start:PagedPosition;end:PagedPosition}|null>(null);
// A late page report from the previous book (or its older contents) is not
// a reading boundary for the book that has just opened.
const visibleRange=useMemo(()=>visiblePage?.book===book ? {start:visiblePage.anchor,end:visiblePage.end}:null,[visiblePage,book]);
const annotations=useEnglishAnnotations(owner,book,shelf.view==='reader');
const bookmarkReady=!!annotations.state && annotations.state.bookId===book.id && visiblePage?.bookId===book.id && !annotations.busy;
const pageBookmark=useMemo(()=>annotations.state?.bookId===book.id && visiblePage?.bookId===book.id
  ? findPageBookmark(annotations.state.annotations,book,visiblePage) : undefined,[annotations.state,book,visiblePage]);
const bookmarkLabel=pageBookmark?'取消书签':'添加书签';
const [notesOpen,setNotesOpen]=useState(false),[notesTab,setNotesTab]=useState<'notes'|'bookmarks'>('notes'),[noteEditor,setNoteEditor]=useState<EnglishNoteEditor|null>(null),[selectedRange,setSelectedRange]=useState<PagedSelection|null>(null),[selectionBox,setSelectionBox]=useState<{x:number;y:number}|null>(null),[noteColor,setNoteColor]=useState<ChineseColor>('yellow');
const readingCovered = mobile && (assistantOpen || notesOpen || !!settingsTab || dictionarySettings ||
  contents || bookInformation || favoritesOpen || !!noteEditor);
const hideMobileNativeSelection = useCallback(() => mobile ? pagerRef.current?.hideNativeSelection() : null, [mobile]);
useLayoutEffect(() => {
  if (readingCovered) hideMobileNativeSelection();
}, [readingCovered, hideMobileNativeSelection]);
const selectedAnnotation=annotations.state?.annotations.find(item=>sameTextRange(item.range,selectedRange));
useLayoutEffect(()=>{const workspace=workspaceRef.current,footer=workspace?.querySelector<HTMLElement>('.paged-reader-footer,.en-reading-progress');if(!workspace||!footer)return;const measure=()=>setNotesFooterClearance(Math.max(44,Math.ceil(workspace.getBoundingClientRect().bottom-footer.getBoundingClientRect().top)));measure();const observer=new ResizeObserver(measure);observer.observe(workspace);observer.observe(footer);return()=>observer.disconnect();},[shelf.view,book.id,notesOpen,scrolling]);
const savedDictionary=usePersistedDictionary(owner);
const dictionary=savedDictionary.dictionary,dictionaryBusy=savedDictionary.busy;
const dictionaryName=dictionary?.name||(dictionaryBusy?'正在载入词典…':'内置示例词典');
const [favoriteLookupBusy,setFavoriteLookupBusy]=useState(false),favoriteLookup=useRef(false);
const [wordMeaning,setWordMeaning]=useState<{bookId:string;word:string;anchor:TextAnchor|null;meaning:string;analysis:FavoriteWordAnalysis}|null>(null);
const selectedWordMeaning=wordMeaning?.bookId===book.id&&wordMeaning.word===word&&JSON.stringify(wordMeaning.anchor)===JSON.stringify(anchor)?wordMeaning:null;
const savedWord=favorites.find({bookId:book.id,kind:'word',word,anchor,meaning:''});
const currentWordAnalysis=selectedWordMeaning?.analysis||savedWord?.details.ai;
const currentWordMeaning=selectedWordMeaning?.meaning||currentWordAnalysis?.primary||'';
const dictionaryResult=useReaderDictionary(dictionary,word,JSON.stringify([book.id,word,anchor]),currentWordAnalysis);
const currentDefinition=dictionaryResult.definition,lookupBusy=dictionaryResult.busy;
const wordDetails:FavoriteDetails={...(currentDefinition?{dictionary:currentDefinition}:{}),...(currentWordAnalysis?{ai:currentWordAnalysis}:{})};
const wordFavorite:FavoriteInput={bookId:book.id,kind:'word',word,anchor,meaning:(currentWordMeaning||currentDefinition?.meaning||'').slice(0,2000),details:wordDetails};
const snapshotIdentity=JSON.stringify(wordFavorite),enrichedSnapshot=useRef('');
useEffect(()=>{
  const existing=favorites.find(wordFavorite);if(!existing||favorites.busy||lookupBusy||dictionaryBusy)return;
  const analysis=wordDetails.ai||existing.details.ai,key=existing.id+snapshotIdentity+JSON.stringify(analysis);
  if(enrichedSnapshot.current===key)return;let active=true;
  void (async()=>{
    const refresh=dictionary?favoriteDictionaryNeedsRefresh(existing.details.dictionary,dictionary,word,analysis):!existing.details.dictionary;
    const entry=refresh?(dictionary&&wordLexemeResolved(analysis,word)?await lookupFavoriteDictionary(dictionary,word,analysis):!dictionary?wordDetails.dictionary:null):null;
    if(!active)return;
    const details:FavoriteDetails={...(wordDetails.ai?{ai:wordDetails.ai}:{}),...(entry?{dictionary:entry}:{})};
    const changed=Object.entries(details).some(([field,value])=>JSON.stringify(value)!==JSON.stringify(existing.details[field as keyof FavoriteDetails]));
    enrichedSnapshot.current=key;if(changed)void favorites.enrich({...wordFavorite,details});
  })().catch(()=>{/* The saved favorite remains usable; its details can retry on expansion. */});
  return()=>{active=false;};
},[snapshotIdentity,favorites.items,favorites.busy,lookupBusy,dictionary,dictionaryBusy]);
const sentenceFavorite:FavoriteInput={bookId:book.id,kind:'sentence',anchor,meaning:''};
const layout=useMemo(()=>bookLayout(book),[book]),bodyOrdinal=layout.sections.findIndex(s=>s.index===chapter);
const navigation=useMemo(()=>bookNavigation(book),[book]),navigationCurrent=navigation.sections.find(section=>section.index===chapter);
const navigationPrevious=[...navigation.sections].reverse().find(section=>section.index<chapter)?.index,navigationNext=navigation.sections.find(section=>section.index>chapter)?.index;
const paragraphContent = useMemo(() => {
  const cache = new Map<string, {
    original: string;
    pieces: ReturnType<typeof chineseTextPieces>;
    tokens: ReturnType<typeof readingTokens>;
  }>();
  return (chapterIndex: number, paragraph: number) => {
    const key = chapterIndex + ':' + paragraph;
    const existing = cache.get(key);
    if (existing) return existing;
    const original = book.chapters[chapterIndex].paragraphs[paragraph] || '';
    const value = {
      original,
      pieces: chineseTextPieces(original, chapterIndex, paragraph, annotations.state?.annotations || [], annotations.state?.contentRevision || ''),
      tokens: mobile ? [] : readingTokens(original),
    };
    if (cache.size >= 256) cache.delete(cache.keys().next().value!);
    cache.set(key, value);
    return value;
  };
}, [book, mobile, annotations.state]);
const navigationGroup=navigation.sections.filter(section=>!section.auxiliary&&section.groupId===navigationCurrent?.groupId),navigationOrdinal=navigationGroup.findIndex(section=>section.index===chapter);
const navigationPosition=navigationCurrent?.auxiliary?navigationCurrent.group:navigationCurrent?.range&&navigationCurrent.chapterNumber!==undefined?`第 ${navigationCurrent.chapterNumber} / ${navigation.bodyCount} 章`:navigationOrdinal>=0?`第 ${navigationOrdinal+1} / ${navigationGroup.length} 节`:'书籍信息';
const progress = useMemo(() => {
  if (!scrolling) return Math.round((Math.max(0,bodyOrdinal)+(page+1)/pages)/Math.max(1,layout.sections.length)*100);
  if ((reviewingJump || previewing) && visibleRange) {
    return bookEntry(book, {...visibleRange.start, page, pageCount: pages}).progress;
  }
  return shelf.entries.find(entry => entry.id === book.id)?.progress ?? 0;
}, [scrolling, bodyOrdinal, page, pages, layout, reviewingJump, previewing, visibleRange, book, shelf.entries]);
useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)setReady(true);});return()=>{active=false;};},[]);
const bookRevision=useMemo(()=>englishRevision(book),[book]);
useEffect(()=>{if(!previewing&&!jumpOrigin.current&&shelf.view==='reader')setWorkspaceSession<EnglishUI>(owner,'english',book.id,bookRevision,{word,sentence,anchor,panel,assistantOpen,query,viewAnchor:{paragraph:readingPosition.current.paragraph,fraction:0,offset:readingPosition.current.offset}});},[owner,book.id,bookRevision,word,sentence,anchor,panel,assistantOpen,query,shelf.view,previewing]);
useEffect(()=>{const media=window.matchMedia('(max-width: 640px)'),update=()=>setCompact(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
useEffect(()=>{if((compact||mobile)&&assistantOpen)assistantCloseRef.current?.focus({preventScroll:true});},[compact,mobile,assistantOpen]);
useEffect(()=>{if(!(compact||mobile)||!assistantOpen)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.querySelector('[data-slot="sheet-content"][data-state="open"]'))closeAssistant();};document.addEventListener('keydown',close);return()=>document.removeEventListener('keydown',close);},[compact,mobile,assistantOpen]);
useEffect(()=>{if(notice){const id=setTimeout(()=>setNotice(''),5000);return()=>clearTimeout(id);}},[notice]);
useEffect(()=>{const context=(document as Document&{modelContext?:{registerTool:(tool:object,options:{signal:AbortSignal})=>void|Promise<void>}}).modelContext;if(!context?.registerTool)return;const lifecycle=new AbortController();const tool={name:'navigate_reader',title:'切换阅读位置',description:'切换当前书籍的章节与实际文字页，序号从 1 开始。',inputSchema:{type:'object',properties:{chapter:{type:'integer',minimum:1},page:{type:'integer',minimum:1}},required:['chapter'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute:async(input:unknown)=>{if(shelf.view!=='reader')throw new Error('请先从书架打开书籍。');if(!input||typeof input!=='object')throw new Error('需要章节序号。');const v=input as {chapter?:unknown;page?:unknown};if(!Number.isInteger(v.chapter)||Number(v.chapter)<1||Number(v.chapter)>book.chapters.length)throw new Error('章节不存在。');const index=Number(v.chapter)-1,p=Number(v.page??1);if(!Number.isInteger(p)||p<1)throw new Error('页码不存在。');flushSync(()=>selectChapter(index));await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));const info=pagerRef.current?.getPageInfo();if(!info||p>info.pageCount)throw new Error('页码不存在。');pagerRef.current?.turnPage(p-1-info.page);return {book:book.title,chapter:index+1,page:p,totalPages:info.pageCount};}};try{void Promise.resolve(context.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{});}catch{}return()=>lifecycle.abort();},[book,shelf.view]);
async function importDictionary(file:File){await savedDictionary.importFile(file);if(dictionaryRef.current)dictionaryRef.current.value='';}
const locateSource=useCallback((source:ReadingCutoff&{offset?:number})=>{const point={...source,offset:source.offset||0};if(book.chapters[point.chapter]?.paragraphs[point.paragraph]===undefined)return;setAssistantOpen(false);setNotesOpen(false);setChapter(point.chapter);setLocation(previous=>({point,nonce:(previous?.nonce||0)+1}));setSourceFocus(point);pagerRef.current?.dismissSelection();setSelectedRange(null);setSelectionBox(null);window.getSelection()?.removeAllRanges();},[book]);
function visitPassage(point: PagedPosition) {
  if (book.chapters[point.chapter]?.paragraphs[point.paragraph] === undefined) return;
  if (!previewing && !jumpOrigin.current) {
    const pager = pagerRef.current;
    const origin = pager?.getPosition() ?? readingPosition.current;
    const reported = readingPosition.current;
    // A manual scroll may be newer than the reader's throttled progress notification.
    if (pager && (origin.chapter !== reported.chapter || origin.paragraph !== reported.paragraph || origin.offset !== reported.offset)) {
      const info = pager.getPageInfo();
      shelf.trackPosition(book, {...origin, page: info.page, pageCount: info.pageCount});
    }
    jumpOrigin.current = origin;
    setReviewingJump(true);
  }
  locateSource(point);
}

function returnFromJump() {
  if (!jumpOrigin.current) return;
  locateSource(jumpOrigin.current);
  setSourceFocus(null);
  setReviewingJump(false);
}

// Layout effects in the reader may publish positions as it restores the origin.
useEffect(() => {
  if (!reviewingJump) jumpOrigin.current = null;
}, [reviewingJump]);

function confirmJump() {
  const pager = pagerRef.current;
  if (!jumpOrigin.current || !pager || previewing) return;
  const point = pager.getPosition(), info = pager.getPageInfo();
  shelf.trackPosition(book, {...point, page: info.page, pageCount: info.pageCount});
  shelf.flushProgress();
  jumpOrigin.current = null;
  setReviewingJump(false);
}

function selectChapter(index:number,edge:'start'|'end'='start'){const paragraphs=book.chapters[index]?.paragraphs;if(!paragraphs)return;const paragraph=edge==='end'?Math.max(0,paragraphs.length-1):0,point={chapter:index,paragraph,offset:edge==='end'?paragraphs[paragraph]?.length||0:0};readingPosition.current=point;setChapter(index);setPage(0);setLocation(previous=>({point,nonce:(previous?.nonce||0)+1}));setSourceFocus(null);setContents(false);setSelectedRange(null);setSelectionBox(null);setSentence('');setWord('');setAnchor(null);window.getSelection()?.removeAllRanges();}
function onPagePosition(anchor:PagedPosition,end:PagedPosition,info:PageInfo,start:PagedPosition) {
  if(currentBook.current!==book)return;
  readingPosition.current=anchor;
  if(scrolling)setChapter(anchor.chapter);
  setPage(info.page);setPages(info.pageCount);
  setVisiblePage(previous=>previous?.book===book && compareChinesePosition(previous.anchor,anchor)===0 &&
    compareChinesePosition(previous.start,start)===0 && compareChinesePosition(previous.end,end)===0
    ? previous : {bookId:book.id,book,anchor,start,end});
  if(!jumpOrigin.current&&shelf.view==='reader'&&shelf.access==='ready')
    shelf.trackPosition(book,{chapter:anchor.chapter,page:info.page,paragraph:anchor.paragraph,offset:anchor.offset,pageCount:info.pageCount});
  if(!mobile)setSelectionBox(null);
}
function switchReadingMode(next: BookReadingMode) {
  if (next === readingMode) return;
  const point = pagerRef.current?.getPosition() || readingPosition.current;
  pagerRef.current?.dismissSelection();
  readingPosition.current = point;
  setChapter(point.chapter);
  setLocation(previous => ({point, nonce: (previous?.nonce || 0) + 1}));
  setRangeStage('idle');
  setShowPagePosition(false);
  setSelectedRange(null);
  setSelectionBox(null);
  setReadingMode(next);
}
const chromeGesture = useMobileBookChromeGesture(
  mobile && shelf.view === 'reader' && !readingCovered && !selectionBox && rangeStage === 'idle',
  () => setImmersive(value => !value),
);
useLayoutEffect(()=>{
  if(shelf.view!=='reader')return;
  return ()=>{window.getSelection()?.removeAllRanges();};
},[shelf.view]);
async function returnToShelf(){
  window.dispatchEvent(new Event('transight-reader-exiting'));
  if(!annotations.busy&&!annotations.hasPending&&!shelf.saveError&&!recordPreview){
    setExternalFavorite(false);
    flushSync(()=>{void shelf.showShelf();});
    return;
  }
  if(!await finishPending())return;
  if(recordPreview)recordPreview.onExit();
  else{setExternalFavorite(false);await shelf.showShelf();}
}
useMobileBack(mobile&&(shelf.view==='reader'||previewing)?()=>{
  if(contents){setContents(false);return true;}
  if(assistantOpen){closeAssistant();return true;}
  if(notesOpen){setNotesOpen(false);return true;}
  if(pagerRef.current?.dismissSelection()||selectionBox){setSelectedRange(null);setSelectionBox(null);return true;}
  if(reviewingJump){returnFromJump();return true;}
  if(immersive){setImmersive(false);return true;}
  returnToShelf();return true;
}:undefined);
const resolveFavoriteSource=useCallback(async (id:string)=>{
  if(!id)return null;
  const {favorite}=await localFavoriteRequest('/api/favorites/'+encodeURIComponent(id),undefined,owner);
  const item=favoriteSchema.parse(favorite);
  return item.bookId===book.id&&item.anchor?validateChinesePosition(book,item.anchor.start):null;
},[owner,book]);
const missingRecord=useCallback(()=>setNotice('这条阅读记录在当前资料库中找不到。'),[]);
useBookRecordJump('/',shelf.view==='reader'?book.id:null,annotations.state?.bookId===book.id?annotations.state.annotations:undefined,locateSource,missingRecord,resolveFavoriteSource,!mobile||previewing);
async function finishPending(){window.dispatchEvent(new Event('transight-reader-exiting'));return await annotations.flush()&&await shelf.finishPending();}
const selectWord=useCallback((value:string,chapter:number,index:number,offset:number,keyboard=false)=>{if(!keyboard&&window.getSelection()?.toString().trim())return;setSentence('');setWord(value.toLowerCase());setAnchor({start:{chapter,paragraph:index,offset},end:{chapter,paragraph:index,offset:offset+value.length}});setPanel('word');setNotesOpen(false);setAssistantOpen(true);},[]);
async function toggleWordFavorite(){
  if(favoriteLookup.current||favorites.busy)return;
  const selected=wordFavorite,selectedDictionary=dictionary;
  if(favorites.find(selected)){await favorites.toggle(selected);return;}
  favoriteLookup.current=true;setFavoriteLookupBusy(true);
  try{
    const entry=selectedDictionary?(wordLexemeResolved(selected.details?.ai,selected.word)?await lookupFavoriteDictionary(selectedDictionary,selected.word||'',selected.details?.ai):null):selected.details?.dictionary;
    const details:FavoriteDetails={...(selected.details?.ai?{ai:selected.details.ai}:{}),...(entry?{dictionary:entry}:{})};
    const saved=await favorites.toggle({...selected,details,meaning:(details.ai?.primary||entry?.meaning||selected.meaning).slice(0,2000)});
    if(saved&&selectedDictionary&&wordLexemeResolved(saved.details.ai,saved.text)){
      const matched=await lookupFavoriteDictionary(selectedDictionary,saved.text,saved.details.ai);
      if(matched&&JSON.stringify(matched)!==JSON.stringify(saved.details.dictionary))await favorites.saveDictionary(saved.id,matched);
    }
  }catch(error){setNotice(error instanceof Error?error.message:'词典释义暂时无法读取，请重试收藏。');}
  finally{favoriteLookup.current=false;setFavoriteLookupBusy(false);}
}
function openAssistant(){setContents(false);if(mobile)hideMobileNativeSelection();else captureSelection();setNotesOpen(false);setAssistantOpen(true);assistantRef.current?.scrollTo({top:0,behavior:'instant'});}
function closeAssistant(){setAssistantOpen(false);assistantTriggerRef.current?.focus({preventScroll:true});}
const selectionBounds=useCallback((rect?:{left:number;top:number;right:number;bottom:number;width:number;height:number})=>{const range=!rect&&window.getSelection()?.rangeCount?window.getSelection()!.getRangeAt(0):null,bounds=rect||range?.getBoundingClientRect(),footer=workspaceRef.current?.querySelector('.paged-reader-footer,.en-reading-progress')?.getBoundingClientRect(),limit=Math.max(108,Math.min(window.innerHeight-66,(footer?.top??window.innerHeight)-52));if(bounds)return {x:Math.max(12,Math.min(window.innerWidth-330,bounds.left)),y:Math.max(108,Math.min(limit,bounds.bottom+9))};const host=textRef.current?.getBoundingClientRect();return host?{x:Math.max(12,Math.min(window.innerWidth-330,host.left+20)),y:Math.max(108,Math.min(limit,host.top+45))}:null;},[]);
function setAssistantSelection(value: PagedSelection, keepSummary = false) {
  const wordSelection = isSelectionWord(value.text);
  setAnchor({start:value.start,end:value.end});
  setWord(wordSelection ? value.text.toLowerCase() : '');
  setSentence(wordSelection ? '' : value.text);
  if (!keepSummary) setPanel(wordSelection ? 'word' : 'sentence');
}
function onPagedSelection(value:PagedSelection|null,meta?:{rect?:{left:number;top:number;right:number;bottom:number;width:number;height:number};crossPage:boolean;phase:'complete'|'extending'|'cleared'}){setRangeStage(meta?.phase==='extending'?'start':'idle');if(meta?.phase==='extending'){setSelectionBox(null);return;}if(!value){setSelectedRange(null);setSelectionBox(null);return;}if(value.text.length>12000){setSelectedRange(null);setSelectionBox(null);setNotice('划线与笔记支持不超过 12000 字符的选文，请缩小选择范围。');return;}setSelectedRange(value);setSelectionBox(selectionBounds(meta?.rect));setAssistantSelection(value,panel==='summary');}
function captureSelection(){pagerRef.current?.captureSelection();}
async function copySelection() {
  if (!selectedRange) return;
  try {
    await copyReadingText(selectedRange.text);
    setNotice('原文已复制');
  } catch {
    setNotice('复制失败，请重试');
  }
}
function translateSelection() {
  const selection = hideMobileNativeSelection() || selectedRange;
  if (!selection) return;
  if (selection.text.length > 2000) {
    setNotice('翻译与解析支持不超过 2000 字符的选文，请缩小选择范围；较长选文仍可保存为笔记。');
    return;
  }
  setAssistantSelection(selection);
  if (!mobile) setSelectionBox(null);
  setNotesOpen(false);
  setAssistantOpen(true);
}
async function highlight(color:ChineseColor){
  if(!selectedRange||!annotations.state)return;
  setNoteColor(color);
  const now=Date.now(),item:ChineseAnnotation=selectedAnnotation
    ? {...selectedAnnotation,kind:'highlight',color,updatedAt:now}
    : {id:crypto.randomUUID(),kind:'highlight',contentRevision:annotations.state.contentRevision,range:selectedRange,color,note:'',createdAt:now,updatedAt:now};
  setNoteEditor({range:selectedRange,id:item.id,note:item.note,highlight:item});
  setSelectionBox(null);
  if(mobile)pagerRef.current?.dismissSelection();
  if(selectedAnnotation?.kind==='highlight'&&selectedAnnotation.color===color)return;
  await annotations.update(items=>[...items.filter(old=>old.id!==item.id),item]);
}
function editNote(item=selectedAnnotation){const live=hideMobileNativeSelection(),range=item?.range||live||selectedRange;if(!range)return;setNoteEditor({range,id:item?.id,note:item?.note||''});if(!mobile)setSelectionBox(null);}
async function saveNote(){
  if(!noteEditor||!annotations.state||annotations.busy)return;
  const stored=annotations.state.annotations.find(item=>item.id===noteEditor.id);
  const item=withTextNote(noteEditor.highlight??stored,noteEditor.range,noteEditor.note,annotations.state.contentRevision);
  const unchanged=stored?.kind==='highlight'&&stored.color===item.color&&stored.note===item.note&&!annotations.hasPending;
  if(!unchanged&&!await annotations.update(items=>[...items.filter(value=>value.id!==item.id),item]))return;
  if(mobile){pagerRef.current?.dismissSelection();setSelectedRange(null);setSelectionBox(null);}
  setNoteEditor(current=>current&&current.note!==noteEditor.note?{...current,id:item.id}:null);
  setNotice('笔记已保存');
}
async function removeAnnotation(id:string){if(await annotations.update(items=>items.filter(item=>item.id!==id)))setNotice('阅读记录已删除');}
async function toggleBookmark() {
  if(!bookmarkReady || !annotations.state || !visiblePage)return;
  if(pageBookmark) {
    if(await annotations.update(items=>items.filter(item=>item.id!==pageBookmark.id)))setNotice('已取消本页书签');
    return;
  }
  const now=Date.now();
  const bookmark:ChineseAnnotation={id:crypto.randomUUID(),kind:'bookmark',contentRevision:annotations.state.contentRevision,
    position:{...(pagerRef.current?.getPosition() ?? visiblePage.anchor)},note:'',createdAt:now,updatedAt:now};
  const saved=await annotations.update(items=>findPageBookmark(items,book,visiblePage) ? items : [...items,bookmark]);
  if(saved)setNotice('书签已保存');
}
const selectAnnotation=useCallback((item:ChineseAnnotation,event:React.MouseEvent)=>{if(window.getSelection()?.toString().trim()||!item.range)return;event.stopPropagation();setSelectedRange(item.range);setAnchor({start:item.range.start,end:item.range.end});setWord('');setSentence(item.range.text);if(item.kind==='highlight'&&item.color)setNoteColor(item.color);const rect=event.currentTarget.getBoundingClientRect();setSelectionBox(selectionBounds(rect));},[selectionBounds]);
const renderParagraph = useCallback((fragment: PageFragment) => {
  const {original, pieces, tokens} = paragraphContent(fragment.chapter, fragment.paragraph);
  function renderRange(start: number, end: number) {
    return pieces.flatMap(piece => {
      const first = Math.max(start, piece.start);
      const last = Math.min(end, piece.start + piece.text.length);
      if (last <= first) return [];
      const mark = piece.annotations.at(-1);
      const value = original.slice(first, last);
      return mark
        ? <mark className="en-annotation" key={first} data-annotation-id={mark.id} data-color={textAnnotationColor(mark)} data-kind={mark.kind} onClick={event => selectAnnotation(mark, event)}>{value}</mark>
        : <Fragment key={first}>{value}</Fragment>;
    });
  }
  if (mobile) return renderRange(fragment.start, fragment.end);
  return tokens.flatMap(({text, offset}, index) => {
    const start = Math.max(offset, fragment.start);
    const end = Math.min(offset + text.length, fragment.end);
    if (end <= start) return [];
    const content = renderRange(start, end);
    if (!/^[A-Za-z]/.test(text)) return <Fragment key={index}>{content}</Fragment>;
    const selected = text.toLowerCase() === word && anchor?.start.chapter === fragment.chapter &&
      anchor.start.paragraph === fragment.paragraph && anchor.start.offset === offset;
    const open = (keyboard = false) => selectWord(text, fragment.chapter, fragment.paragraph, offset, keyboard);
    return <span className={'word ' + (selected ? 'selected' : '')} key={index} role="button" tabIndex={0}
      aria-label={'查词 ' + text} onClick={() => open()} onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {event.preventDefault();open(true);}
      }}>{content}</span>;
  });
}, [paragraphContent, mobile, word, anchor, selectAnnotation, selectWord]);
const renderChapterHeading = useCallback((index: number) => {
  const section = navigation.sections.find(item => item.index === index);
  const ordinal = layout.sections.findIndex(item => item.index === index);
  const title = section?.title || layout.sections[ordinal]?.title || book.chapters[index]?.title;
  const eyebrow = section?.group && !section.range ? section.group
    : ordinal >= 0 ? 'CHAPTER ' + String(section?.chapterNumber ?? ordinal + 1).padStart(2, '0') : 'BOOK INFORMATION';
  return <><div className="chapter-eyebrow">{eyebrow}</div><h1>{title}</h1><div className="chapter-rule"/></>;
}, [navigation, layout, book]);
const renderHeading = useCallback(() => renderChapterHeading(chapter), [renderChapterHeading, chapter]);
const renderChapterIllustration = useCallback((index: number, paragraph: number) =>
  <BookIllustrations book={book} chapter={index} beforeParagraph={paragraph}/>, [book]);
const renderBeforeParagraph = useCallback((paragraph: number) =>
  renderChapterIllustration(chapter, paragraph), [chapter, renderChapterIllustration]);
function chooseExampleSentence(value:string,location:TextAnchor){window.getSelection()?.removeAllRanges();setSentence(value);setAnchor(location);setWord('');if(panel!=='summary')setPanel('sentence');}
async function importBooks(files:File[]){const intent=importIntent.current??createTextImportIntent(owner,'english',false);importIntent.current=null;if(busy||!files.length)return;if(intent.owner!==owner)return;setNotice('');let queued=0;const result=await shelf.importBooks(files,async saved=>{if(await queueImportedTextBook(intent,saved))queued++;});setNotice([result.count?`已添加 ${result.count} 本书到书架`:'',queued?`${queued} 本已加入后台处理`:null,result.error].filter(Boolean).join('；'));if(importRef.current)importRef.current.value='';}
async function deleteBook(id:string){const title=shelf.entries.find(item=>item.id===id)?.title;const result=await shelf.removeBook(id);if(result.ok){setNotice(`已删除《${title||'书籍'}》，收藏词句仍保留。`);void favorites.refresh();}return result;}

useEffect(()=>{const model=(document as Document&{modelContext?:{registerTool:(tool:object,options:{signal:AbortSignal})=>void|Promise<void>}}).modelContext;if(!model?.registerTool)return;const lifecycle=new AbortController();const tools=[{name:'open_reader_book',title:'打开书架书籍',description:'根据书架中的书籍 ID 打开书籍，继续上次的阅读位置。',inputSchema:{type:'object',properties:{bookId:{type:'string',enum:shelf.entries.map(item=>item.id)}},required:['bookId'],additionalProperties:false},execute:async(input:unknown)=>{const id=(input as {bookId?:unknown})?.bookId;if(typeof id!=='string'||!shelf.entries.some(item=>item.id===id))throw new Error('这本书不在当前书架中。');if(!await finishPending())throw new Error('阅读记录尚未保存，请先重试。');const entry=await shelf.openBook(id);if(!entry)throw new Error('书籍暂时无法打开。');return {book:entry.title,chapter:entry.chapter+1,page:entry.page+1};}},{name:'show_bookshelf',title:'返回书架',description:'返回选书首页并保存当前阅读位置。',inputSchema:{type:'object',properties:{},additionalProperties:false},execute:async()=>{if(!await finishPending()||!await shelf.showShelf())throw new Error('阅读位置或批注尚未保存，请重试。');return {view:'bookshelf',books:shelf.entries.map(item=>({id:item.id,title:item.title}))};}}];for(const tool of tools){try{void Promise.resolve(model.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{});}catch{}}return()=>lifecycle.abort();},[shelf.entries]);
async function locateFavorite(item:Favorite){
  if(!await finishPending())throw new Error('阅读记录尚未保存，请先重试。');
  if(!item.anchor||!item.available)throw new Error('原书已移除，收藏文字仍保留。');
  const fromOutside=shelf.view!=='reader'||book.id!==item.bookId||previewing||externalFavoriteRef.current;
  if(fromOutside&&!recordPreview)setExternalFavorite(true);
  if(shelf.view!=='reader'||book.id!==item.bookId){
    const opened=await shelf.openBook(item.bookId);
    if(!opened){if(!recordPreview)setExternalFavorite(false);throw new Error('原书暂时无法打开，请重试。');}
  }
  const point=item.anchor.start;
  setFavoritesOpen(false);
  if(fromOutside){
    setChapter(point.chapter);setLocation(previous=>({point,nonce:(previous?.nonce||0)+1}));setSourceFocus(point);
  }else{
    visitPassage({...point,offset:point.offset||0});
  }
  setAnchor(item.anchor);
  if(item.kind==='word'){setWord(item.text.toLowerCase());setSentence('');setPanel('word');}else{setSentence(item.text);setWord('');setPanel('sentence');}
}
function showDirectory(tab: DirectoryTab) {
  hideMobileNativeSelection();
  setAssistantOpen(false);
  setNotesOpen(false);
  setContentsTab(tab);
  setContents(true);
}
const directoryButton = <DirectoryButton open={contents} onClick={()=>contents?setContents(false):showDirectory(contentsTab)}/>;
const jumpActions = reviewingJump ? <ReadingJumpActions onReturn={returnFromJump} onConfirm={confirmJump}/> : null;
return <main className={`reader-app ${shelf.view==='shelf'?'bookshelf-app':''}`} data-reader-ready={ready} data-reader-view={shelf.view} data-book-immersive={mobile&&immersive} data-book-mode={readingMode} {...chromeGesture} style={{'--shelf-font-family':'Georgia, serif','--shelf-font-scale':1,'--shelf-title-leading':1.3,'--shelf-copy-leading':1.9} as CSSProperties}><ReaderAppHeader mode="english" shelfView={shelf.view==='shelf'} owner={owner} currentBookId={shelf.view==='reader'?book.id:undefined} currentChapter={chapter} onSettings={()=>setSettingsTab('reading')} onImport={chooseBookImport} beforeNavigate={finishPending} disabled={busy||annotations.busy} onFavorites={()=>setFavoritesOpen(true)} onDictionary={()=>setDictionarySettings(true)}/><input ref={importRef} type="file" accept=".epub,.pdf,.txt,.mobi,.azw3" multiple hidden aria-label="导入书籍文件" onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void importBooks(files);else importIntent.current=null;}}/>
<ImportProgressNotice progress={shelf.importProgress}/>
{shelf.view==='reader'&&shelf.saveError&&<div className="book-save-error" role="alert"><span>{shelf.saveError}</span><Button variant="ghost" size="sm" onClick={()=>void shelf.finishPending()}>重试保存</Button></div>}
{recordPreview&&shelf.view==='shelf'&&<Button variant="ghost" onClick={returnToShelf}><ChevronLeft size={17}/>返回阅读记录</Button>}
{shelf.view==='shelf'?(restoringBook&&shelf.access!=='error')?<ShelfRestoringBook/>:<Bookshelf ownerId={owner} entries={shelfItems} access={shelf.access} error={shelf.error} busy={busy} saving={shelf.saving} saveError={shelf.saveError} onImport={()=>window.dispatchEvent(new Event('transight-open-import-options'))} onOpen={id=>void shelf.openBook(id)} onRetry={()=>void shelf.refresh()} onRetrySave={shelf.flushProgress} onDelete={deleteBook} onRename={async(id,title)=>{await shelf.renameBook(id,title);if(book.id===id)setBook(prev=>({...prev,title}));}} onImportDictionary={()=>dictionaryRef.current?.click()} dictionaryBusy={dictionaryBusy} onFavorites={()=>setFavoritesOpen(true)} onDictionary={()=>setDictionarySettings(true)}/>:<>
{mobile&&<MobileBookToolbar directoryButton={directoryButton} jumpActions={jumpActions} title={book.title} backLabel={previewing?'返回阅读记录':undefined} onBack={returnToShelf} onAssist={()=>assistantOpen?closeAssistant():openAssistant()} assistantOpen={assistantOpen} assistRef={assistantTriggerRef} immersive={immersive} onImmersiveChange={setImmersive}
  mode={readingMode}
  progress={{chapterLabel:book.chapters[chapter]?.title || navigationPosition || book.title,percent:progress}}
  onOpenContents={()=>showDirectory('chapters')}
  onOpenSettings={()=>{hideMobileNativeSelection();setSettingsTab('reading');}}
  onOpenMore={hideMobileNativeSelection}
  actions={[
  {label:bookmarkLabel,run:()=>void toggleBookmark(),disabled:!bookmarkReady},
  {label:'笔记与书签',run:()=>{setNotesOpen(true);setAssistantOpen(false);}},
  {label:'搜索书中原文',run:()=>showDirectory('search')},
  {label:'阅读设置',run:()=>setSettingsTab('reading')},
  ...(!scrolling?[{label:showPagePosition?'收起页面位置':'调整页面位置',run:()=>setShowPagePosition(!showPagePosition)}]:[]),
  {label:'书籍信息',run:()=>setBookInformation(true)},
]}/>}
<div className="book-reader-toolbar"><div className="reader-nav-start"><Button variant="ghost" aria-label={previewing?'返回阅读记录':'返回书架'} onClick={returnToShelf}><ArrowLeft size={18}/><span>{previewing?'返回阅读记录':'返回书架'}</span></Button>{directoryButton}{jumpActions || <span title={book.title}>{book.title}</span>}</div><div><Button variant="ghost" aria-label={bookmarkLabel} aria-pressed={!!pageBookmark} disabled={!bookmarkReady} onClick={()=>void toggleBookmark()}><Bookmark size={16} fill={pageBookmark?'currentColor':'none'}/><span>书签</span></Button><Button variant="ghost" aria-label="打开阅读记录" aria-pressed={notesOpen} onClick={()=>{setContents(false);setNotesOpen(!notesOpen);setAssistantOpen(false);}}><NotebookPen size={16}/><span>笔记</span></Button><Button ref={mobile?undefined:assistantTriggerRef} variant="ghost" aria-label={assistantOpen?'收起阅读助手':'打开阅读助手'} aria-pressed={assistantOpen} onClick={()=>assistantOpen?closeAssistant():openAssistant()}><Languages size={17}/><span>AI 助读</span></Button>
        <DesktopReadingSettingsButton onClick={()=>setSettingsTab('reading')}/>
      </div></div>
<div ref={workspaceRef} className={'workspace book-workspace '+(assistantOpen?'has-assistant':notesOpen?'has-notes':'')} style={{'--assistant-width':`${assistantResize.width}px`,'--notes-footer-clearance':`${notesFooterClearance}px`} as CSSProperties}>
{contents&&<ReaderDirectory mobile={mobile} tab={contentsTab} onTab={setContentsTab} onClose={()=>setContents(false)}>
  {contentsTab==='chapters'?<>
    <BookPreparationStatus progress={preparation.progress} onRetry={()=>void preparation.retry()} compact/>
    <BookNavigation bookId={book.id} sections={navigation.sections} informationCount={navigation.information.length} currentChapter={chapter} onSelect={selectChapter} onOpenInformation={()=>{setContents(false);setBookInformation(true);}}/>
    <Button className="directory-footer" variant="outline" disabled={dictionaryBusy} onClick={()=>{setContents(false);dictionaryRef.current?.click();}}><Library size={16}/>{dictionaryBusy?savedDictionary.status:'导入词典'}</Button>
  </>:<BookTextSearch book={book} query={bookSearch} onQuery={setBookSearch} onLocate={point=>{setContents(false);visitPassage(point);}}/>}
</ReaderDirectory>}
<section className="reading-area" aria-label="阅读区" inert={mobile&&(contents||notesOpen||assistantOpen)}><TextSurface ref={pagerRef} key={book.id} persistViewState={!previewing} book={book} chapter={chapter} position={readingPosition.current} location={location} contentRef={textRef} ariaLabel="书籍正文" mobile={mobile} immersive={immersive} showHorizontal={showPagePosition} onOpenContents={()=>showDirectory('chapters')} progressText={navigationPosition+' · 全书约 '+progress+'%'} contentClassName="reading-text en-paged-prose" contentStyle={{fontSize:prefs.fontSize,lineHeight:prefs.lineHeight,fontWeight:prefs.bold?700:400,fontFamily:prefs.font==='sans'?'Arial, sans-serif':'Georgia, "Times New Roman", serif'}} maxWidth={prefs.width} paddingX={mobile?prefs.mobileMargin:prefs.margin} renderParagraph={renderParagraph} renderHeading={renderHeading} renderBeforeParagraph={renderBeforeParagraph}
  externalSelectionControls
  {...(scrolling?{renderChapterHeading,renderChapterBeforeParagraph:renderChapterIllustration,onRangeStage:setRangeStage}:{})}
  onPositionChange={onPagePosition} onSelection={onPagedSelection} hasPreviousChapter={navigationPrevious!==undefined} hasNextChapter={navigationNext!==undefined} onChapterChange={(_index,edge)=>{const next=edge==='end'?navigationPrevious:navigationNext;if(next!==undefined)selectChapter(next,edge);}}/>
<div className="mobile-assistant-entry"><Button ref={mobile?undefined:assistantTriggerRef} className="mobile-assistant-trigger" aria-label="打开翻译与解析" aria-controls="reader-assistant" aria-expanded={compact&&assistantOpen} onPointerDown={captureSelection} onClick={openAssistant}><Languages size={18}/>{anchor?'解析选文':'翻译 / 解析'}</Button>{preparation.progress&&preparation.progress.status!=='ready'?<BookPreparationStatus progress={preparation.progress} onRetry={()=>void preparation.retry()} compact/>:<span>{anchor?'已保留选文，可查看词义、解析或深度解读':'点选单词，或长按选择短语与句子'}</span>}</div>
<div className="en-reading-progress"><span>{progress}%</span><span>{navigationPosition}</span></div></section>
{notesOpen&&<EnglishNotesPanel onExportMessage={setNotice} book={book} annotations={annotations.state?.annotations||[]} tab={notesTab} onTab={setNotesTab} onClose={()=>setNotesOpen(false)} onLocate={visitPassage} onEdit={editNote} onDelete={id=>void removeAnnotation(id)} busy={annotations.busy}/>}
{mobile&&(contents||notesOpen||assistantOpen)&&<button className="mobile-book-panel-shade" aria-label="关闭阅读面板" onClick={()=>{setContents(false);setNotesOpen(false);setAssistantOpen(false);}}/>}
{!mobile&&(assistantOpen||notesOpen)&&<PanelResizeHandle panel={assistantResize} label={notesOpen?'调整英语笔记宽度':'调整英语阅读助手宽度'}/>}
<aside id="reader-assistant" ref={assistantRef} className={`assistant-panel reader-assistant ${assistantOpen?'assistant-open':''}`} aria-label="阅读助手" hidden={!assistantOpen} aria-hidden={!assistantOpen} inert={!assistantOpen}><div className="assistant-head"><Languages size={19}/>阅读助手<PreprocessButton inReader/>{mobile&&<MobilePanelExpand/>}<Button ref={assistantCloseRef} className="book-assistant-close" variant="ghost" size="icon-sm" aria-label="收起阅读助手" onClick={closeAssistant}><X size={18}/></Button></div><div className="assistant-tabs reader-assistant-nav">{([['word','单词'],['sentence','短语与句子'],['summary','内容梳理']] as const).map(([id,label])=><button key={id} className={panel===id?'active':''} onClick={()=>setPanel(id)}>{label}</button>)}{mobile&&<button type="button" aria-label="笔记与书签" onClick={()=>{setNotesOpen(true);setAssistantOpen(false);}}>笔记</button>}</div>
{panel==='word'?<><form className="dictionary-search" onSubmit={e=>{e.preventDefault();setWord(query.trim().toLowerCase());setSentence('');setAnchor(null);}}><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="查找一个单词…" aria-label="查询单词"/><Button type="submit" variant="ghost" size="icon-sm" className="dictionary-search-submit" aria-label="查询"><Search size={16}/></Button></form>{word?<><div className="word-lookup-overview"><div className="word-heading"><h2>{word}</h2><Button variant="ghost" size="icon-sm" className="word-favorite-toggle" aria-label={favorites.find(wordFavorite)?"取消单词收藏":"收藏单词"} aria-pressed={!!favorites.find(wordFavorite)} disabled={favorites.busy||lookupBusy||dictionaryBusy||favoriteLookupBusy||shelf.access!=='ready'} onClick={()=>void toggleWordFavorite()}>{favorites.find(wordFavorite)?<BookmarkCheck size={18}/>:<Bookmark size={18}/>}</Button></div>{dictionaryBusy&&<p className="text-sm text-muted-foreground" role="status">{savedDictionary.status}</p>}{savedDictionary.error&&<p className="text-sm text-muted-foreground" role="alert">{savedDictionary.error}</p>}<WordDictionaryDefinition surfaceWord={word} result={dictionaryBusy?{...dictionaryResult,definition:null,busy:true,error:''}:dictionaryResult} dictionaryName={dictionaryName} imported={!!dictionary}/><WordContextPreview book={book} anchor={anchor} word={word}/></div></>:<div className="assistant-selection-empty"><span className="assistant-selection-empty-icon"><BookOpen size={20}/></span><div className="assistant-selection-empty-copy"><strong>未选中单词</strong><p>点击正文中的单词，或在上方搜索框输入单词，即可查看词典释义与 AI 语境解析。</p></div></div>}</>:null}<AnalysisPanel readOnlyPreview={previewing} questionSelection={selectedRange?.text} selectionRequest={selectionRequest} onClearSelection={clearQuestionSelection} ownerId={owner} key={book.id} onWordMeaning={setWordMeaning} panel={panel} book={book} chapter={chapter} page={page} visibleRange={visibleRange||undefined} word={word} sentence={sentence} anchor={anchor} onExample={chooseExampleSentence} favoriteSentence={!!favorites.find(sentenceFavorite)} favoriteBusy={favorites.busy||shelf.access!=='ready'} onFavoriteSentence={meaning=>void favorites.toggle({...sentenceFavorite,meaning:meaning||''})} onLocate={locateSource}/></aside></div></>}
{shelf.view==='reader'&&selectedRange&&selectionBox&&!readingCovered&&<ReaderSelectionToolbar className="en-selection-tools" role="toolbar"
  data-reader-selection-actions="" aria-label="英文选文操作" box={selectionBox} mobileSelection={mobile?selectedRange:undefined}
  onPointerDown={event=>event.preventDefault()}>
  <ReaderSelectionActions color={noteColor} savedColor={selectedAnnotation&&textAnnotationColor(selectedAnnotation)}
    onExtend={()=>pagerRef.current?.toggleRangeExtension(selectedRange)} onHighlight={highlight}
    onNote={()=>editNote()} onAsk={()=>openSummarySelection('question')} onTranslate={translateSelection}
    onExplain={()=>openSummarySelection('depth')} onCopy={()=>void copySelection()}
    onClose={()=>{pagerRef.current?.dismissSelection();setSelectedRange(null);setSelectionBox(null);}}
    highlightDisabled={annotations.busy||!annotations.state} noteDisabled={annotations.busy||!annotations.state}/>
</ReaderSelectionToolbar>}
<EnglishNoteDialog editor={noteEditor} onChange={note=>setNoteEditor(value=>value?{...value,note}:value)} onClose={()=>setNoteEditor(null)} onSave={()=>void saveNote()} busy={annotations.busy} error={annotations.error}/>
{annotations.error&&!noteEditor&&shelf.view==='reader'&&<div className="favorite-inline-error" role="alert">{annotations.error}<Button variant="ghost" onClick={()=>void annotations.refresh()}>{annotations.hasPending?'重试保存批注':'重新读取批注'}</Button></div>}
<FavoritesPanel open={favoritesOpen} onOpenChange={setFavoritesOpen} favorites={favorites} onLocate={locateFavorite} dictionary={dictionary}/><input ref={dictionaryRef} type="file" accept=".mdx,.csv,.json" hidden aria-label="导入词典文件" onChange={e=>{const f=e.target.files?.[0];if(f)void importDictionary(f);}}/>
<ReadingSettings ownerId={owner} mode="english" tab={settingsTab} onTabChange={setSettingsTab} onBookModeChange={shelf.view==='reader' ? switchReadingMode : undefined}/>
<Sheet open={dictionarySettings} onOpenChange={setDictionarySettings}><SheetContent className="overflow-y-auto p-6 dictionary-settings-sheet"><SheetHeader className="p-0"><SheetTitle>词典</SheetTitle><SheetDescription>管理用于英语阅读的本地词典。</SheetDescription></SheetHeader><div className="setting-section dictionary-setting-section"><div className="dictionary-status-card"><div className="dictionary-status-head"><span className="dictionary-status-icon"><Library size={18}/></span><div className="dictionary-status-copy"><div className="dictionary-status-title-row"><strong>{dictionaryName}</strong><span className="dictionary-status-badge">{savedDictionary.saved?'已导入':dictionary?'当前会话':'系统默认'}</span></div><p role="status">{savedDictionary.status&&savedDictionary.status!==dictionaryName?savedDictionary.status:dictionary?'已加载自定义词典，查词与收藏将优先匹配该词库':'内置基础示例词库，可导入离线词典扩展完整词汇量'}</p></div></div>{savedDictionary.error&&<p className="dictionary-status-error" role="alert">{savedDictionary.error}<Button variant="ghost" size="sm" onClick={savedDictionary.retry}>重试恢复</Button></p>}<div className="dictionary-status-actions"><Button variant="outline" className="dictionary-import-btn" disabled={dictionaryBusy} onClick={()=>dictionaryRef.current?.click()}><Library size={16}/>导入 MDX / CSV / JSON</Button>{(dictionary||savedDictionary.saved)&&<Button variant="ghost" disabled={savedDictionary.phase==='clearing'} onClick={()=>void savedDictionary.useBuiltIn()}>恢复内置词典</Button>}</div></div><p className="book-settings-note">导入的自定义词典保存在当前本机资料库中，离线可用。</p></div></SheetContent></Sheet>
<Sheet open={bookInformation} onOpenChange={setBookInformation}><SheetContent side="left" className="overflow-y-auto p-6 book-information-sheet"><SheetHeader className="p-0"><SheetTitle>书籍信息</SheetTitle><SheetDescription className="sr-only">封面、出版说明与作者资料</SheetDescription></SheetHeader>{navigation.information.map(({chapter:section,index})=><section key={index}><h3>{section.title}</h3>{section.paragraphs.map((text,i)=><Fragment key={i}><BookIllustrations book={book} chapter={index} beforeParagraph={i}/><p>{text}</p></Fragment>)}<BookIllustrations book={book} chapter={index} beforeParagraph={section.paragraphs.length}/></section>)}</SheetContent></Sheet>
{favorites.status&&!favoritesOpen&&<div className="notice favorite-status" role="status"><LoaderCircle className="animate-spin" size={17}/>{favorites.status}</div>}{favorites.error&&shelf.view==='reader'&&!favoritesOpen&&<div className="favorite-inline-error" role="alert">{favorites.error}<Button variant="ghost" size="sm" disabled={favorites.busy} onClick={()=>void (favorites.failedId?favorites.translate(favorites.failedId):favorites.refresh())}>{favorites.failedId?'重试翻译':'重新读取'}</Button></div>}{(notice||(!favoritesOpen&&!settingsTab&&!dictionarySettings&&favorites.keyNotice))&&<div className="notice" role="status">{notice||favorites.keyNotice}</div>}</main>;
}
