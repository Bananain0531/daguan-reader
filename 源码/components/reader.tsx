"use client";
import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {BookOpen,ChevronLeft,ChevronRight,Library,List,Languages,Bookmark,BookmarkCheck,Search,LoaderCircle,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {bookLayout,bookNavigation} from '@/lib/book-content';
import {sampleBook,type ReaderBook} from '@/lib/sample-book';
import {usePersistedDictionary} from '@/components/use-persisted-dictionary';
import {useReaderDictionary} from '@/components/use-reader-dictionary';
import WordDictionaryDefinition from '@/components/word-dictionary-definition';
import WordContextPreview from '@/components/word-context-preview';
import {lookupFavoriteDictionary,favoriteDictionaryNeedsRefresh} from '@/lib/favorite-dictionary';
import {wordLexemeResolved} from '@/lib/word-lexeme';
import {flushSync} from 'react-dom';
import Bookshelf from '@/components/bookshelf';
import ReaderAppHeader from '@/components/reader-app-header';
import ReadingSettings from '@/components/reading-settings';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import {useReaderWorkspace} from '@/components/use-reader-workspace';
import {getWorkspaceSession,setWorkspaceSession,workspaceBookRevision} from '@/lib/reading-workspace-session';
import './book-workspace.css';
import BookNavigation from '@/components/book-navigation';
import BookIllustrations from '@/components/book-illustrations';
import {useBookshelf} from '@/components/use-bookshelf';
import {useBookViewHistory} from '@/components/use-book-view-history';
import {useResizablePanel,PanelResizeHandle} from '@/components/use-resizable-panel';

import type {ReaderAccount} from '@/lib/account-types';
import AnalysisPanel from '@/components/analysis-panel';
import AIConnectionSettings from '@/components/ai-connection-settings';
import ImportProgressNotice from '@/components/import-progress';
import BookPreparationStatus,{useBookPreparation} from '@/components/book-preparation-status';
import FavoritesPanel from '@/components/favorites-panel';
import {useFavorites} from '@/components/use-favorites';
import type {Favorite,FavoriteInput,FavoriteWordAnalysis,FavoriteDetails} from '@/lib/favorite-types';
import {captureTextAnchor,readingTokens} from '@/lib/reader-selection';
import type {TextAnchor,ReadingCutoff} from '@/lib/analysis-types';
type Panel='word'|'sentence'|'summary';
type ViewAnchor={paragraph:number;fraction:number};
type EnglishUI={word:string;sentence:string;anchor:TextAnchor|null;panel:Panel;assistantOpen:boolean;query:string;viewAnchor?:ViewAnchor};
const englishRevision=workspaceBookRevision;
export default function Reader({account = null}: {account?: ReaderAccount | null}){
const [ready,setReady]=useState(false);
const owner=useReaderWorkspace(account?.id);
const readingPreferences=useReadingPreferences(owner);
const assistantResize=useResizablePanel({ownerId:owner,mode:'english',defaultWidth:350});
const prefs=readingPreferences.preferences.english;
const [book,setBook]=useState<ReaderBook>(sampleBook),[chapter,setChapter]=useState(0),[page,setPage]=useState(0);
const shelf=useBookshelf((next,position)=>{window.getSelection()?.removeAllRanges();const layout=bookLayout(next),index=layout.kinds[position.chapter]==='content'?position.chapter:(layout.kinds[position.chapter]==='heading'?layout.sections.find(s=>s.index>position.chapter)?.index:undefined)??layout.sections[0]?.index??position.chapter;setBook(next);setChapter(index);setPage(index===position.chapter?position.page:0);const saved=getWorkspaceSession<EnglishUI>(owner,'english',next.id,englishRevision(next));setWord(saved?.word||'');setSentence(saved?.sentence||'');setAnchor(saved?.anchor||null);setPanel(saved?.panel||'word');setAssistantOpen(saved?.assistantOpen||false);setQuery(saved?.query||'');viewportPoint.current=saved?.viewAnchor||null;setSourceFocus(null);setContents(false);},owner);
const preparation=useBookPreparation(book.id,shelf.view==='reader'&&shelf.access==='ready');
const [word,setWord]=useState('bank'),[sentence,setSentence]=useState('');
const [anchor,setAnchor]=useState<TextAnchor|null>(null);
const [sourceFocus,setSourceFocus]=useState<ReadingCutoff|null>(null);
const [panel,setPanel]=useState<Panel>('word');
const [compact,setCompact]=useState(false),[assistantOpen,setAssistantOpen]=useState(false);
const [settings,setSettings]=useState(false),[aiSettings,setAISettings]=useState(false),[dictionarySettings,setDictionarySettings]=useState(false),[contents,setContents]=useState(false),[bookInformation,setBookInformation]=useState(false),[query,setQuery]=useState(''),[notice,setNotice]=useState('');
const busy=shelf.busy;
useBookViewHistory({path:'/',ready:shelf.access==='ready',activeId:shelf.view==='reader'?book.id:null,onOpen:async id=>!!await shelf.openBook(id),onShelf:shelf.showShelf,onError:setNotice});
const favorites=useFavorites(shelf.access),[favoritesOpen,setFavoritesOpen]=useState(false);
const importRef=useRef<HTMLInputElement>(null),dictionaryRef=useRef<HTMLInputElement>(null),textRef=useRef<HTMLDivElement>(null),paperRef=useRef<HTMLElement>(null);
const assistantRef=useRef<HTMLElement>(null),assistantTriggerRef=useRef<HTMLButtonElement>(null),assistantCloseRef=useRef<HTMLButtonElement>(null);
const selectionPointer=useRef(false),viewportPoint=useRef<ViewAnchor|null>(null);
const paragraphs=book.chapters[chapter]?.paragraphs??[],pages=Math.max(1,Math.ceil(paragraphs.length/3)),displayed=paragraphs.slice(page*3,page*3+3);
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
const layout=bookLayout(book),bodyOrdinal=layout.sections.findIndex(s=>s.index===chapter),currentSection=layout.sections[bodyOrdinal];
const navigation=bookNavigation(book),navigationCurrent=navigation.sections.find(section=>section.index===chapter);
const navigationPrevious=[...navigation.sections].reverse().find(section=>section.index<chapter)?.index,navigationNext=navigation.sections.find(section=>section.index>chapter)?.index;
const navigationGroup=navigation.sections.filter(section=>!section.auxiliary&&section.groupId===navigationCurrent?.groupId),navigationOrdinal=navigationGroup.findIndex(section=>section.index===chapter);
const navigationEyebrow=navigationCurrent?.group&&!navigationCurrent.range?navigationCurrent.group:currentSection?`CHAPTER ${String(navigationCurrent?.chapterNumber??bodyOrdinal+1).padStart(2,'0')}`:'BOOK INFORMATION';
const navigationPosition=navigationCurrent?.auxiliary?navigationCurrent.group:navigationCurrent?.range&&navigationCurrent.chapterNumber!==undefined?`第 ${navigationCurrent.chapterNumber} / ${navigation.bodyCount} 章`:navigationOrdinal>=0?`第 ${navigationOrdinal+1} / ${navigationGroup.length} 节`:'书籍信息';
const progress=Math.round((Math.max(0,bodyOrdinal)+(page+1)/pages)/Math.max(1,layout.sections.length)*100);
useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)setReady(true);});return()=>{active=false;};},[]);
const bookRevision=useMemo(()=>englishRevision(book),[book]);
useEffect(()=>{if(shelf.view==='reader')setWorkspaceSession<EnglishUI>(owner,'english',book.id,bookRevision,{word,sentence,anchor,panel,assistantOpen,query,viewAnchor:viewportPoint.current||undefined});},[owner,book.id,bookRevision,word,sentence,anchor,panel,assistantOpen,query,shelf.view]);
useEffect(()=>{const media=window.matchMedia('(max-width: 640px)'),update=()=>setCompact(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
useEffect(()=>{if(compact&&assistantOpen)assistantCloseRef.current?.focus({preventScroll:true});},[compact,assistantOpen]);
useEffect(()=>{if(!compact||!assistantOpen)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.querySelector('[data-slot="sheet-content"][data-state="open"]'))closeAssistant();};document.addEventListener('keydown',close);return()=>document.removeEventListener('keydown',close);},[compact,assistantOpen]);
useEffect(()=>{if(notice){const id=setTimeout(()=>setNotice(''),5000);return()=>clearTimeout(id);}},[notice]);
useEffect(()=>{const context=(document as Document&{modelContext?:{registerTool:(tool:object,options:{signal:AbortSignal})=>void|Promise<void>}}).modelContext;if(!context?.registerTool)return;const lifecycle=new AbortController();const tool={name:'navigate_reader',title:'切换阅读位置',description:'切换当前书籍的章节与文字页，序号从 1 开始。',inputSchema:{type:'object',properties:{chapter:{type:'integer',minimum:1},page:{type:'integer',minimum:1}},required:['chapter'],additionalProperties:false},annotations:{readOnlyHint:false,untrustedContentHint:false},execute:(input:unknown)=>{if(shelf.view!=='reader')throw new Error('请先从书架打开书籍。');if(!input||typeof input!=='object')throw new Error('需要章节序号。');const v=input as {chapter?:unknown;page?:unknown};if(!Number.isInteger(v.chapter)||Number(v.chapter)<1||Number(v.chapter)>book.chapters.length)throw new Error('章节不存在。');const index=Number(v.chapter)-1,p=Number(v.page??1),count=Math.max(1,Math.ceil(book.chapters[index].paragraphs.length/3));if(!Number.isInteger(p)||p<1||p>count)throw new Error('页码不存在。');flushSync(()=>{selectChapter(index);setPage(p-1);});return {book:book.title,chapter:index+1,page:p,totalPages:count};}};try{void Promise.resolve(context.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{});}catch{}return()=>lifecycle.abort();},[book,shelf.view]);
async function importDictionary(file:File){await savedDictionary.importFile(file);if(dictionaryRef.current)dictionaryRef.current.value='';}
useLayoutEffect(()=>{const paper=paperRef.current;if(!paper)return;const point=viewportPoint.current,target=point?textRef.current?.querySelector<HTMLElement>('[data-paragraph="'+point.paragraph+'"]'):null;if(target&&point){const bounds=target.getBoundingClientRect();paper.scrollTop+=bounds.top-paper.getBoundingClientRect().top+Math.max(0,point.fraction)*bounds.height;}else paper.scrollTop=0;},[book.id,chapter,page,prefs.font,prefs.fontSize,prefs.lineHeight,assistantOpen,assistantResize.width]);
useEffect(()=>{if(!sourceFocus||sourceFocus.chapter!==chapter)return;const frame=requestAnimationFrame(()=>{const paper=paperRef.current,target=textRef.current?.querySelector<HTMLElement>('[data-paragraph="'+sourceFocus.paragraph+'"]');if(paper&&target)paper.scrollTo({top:paper.scrollTop+target.getBoundingClientRect().top-paper.getBoundingClientRect().top-paper.clientHeight/4,behavior:'smooth'});});return()=>cancelAnimationFrame(frame);},[sourceFocus,chapter,page]);
function locateSource(point:ReadingCutoff){if(book.chapters[point.chapter]?.paragraphs[point.paragraph]===undefined)return;setAssistantOpen(false);setChapter(point.chapter);setPage(Math.floor(point.paragraph/3));setSourceFocus(point);window.getSelection()?.removeAllRanges();}
function selectChapter(index:number){viewportPoint.current=null;setSourceFocus(null);window.getSelection()?.removeAllRanges();setChapter(index);setPage(0);setContents(false);setSentence('');setWord('');setAnchor(null);}
function turn(direction:number){viewportPoint.current=null;setSourceFocus(null);setSentence('');setWord('');setAnchor(null);window.getSelection()?.removeAllRanges();if(direction>0){if(page+1<pages)setPage(page+1);else if(navigationNext!==undefined){setChapter(navigationNext);setPage(0);}}else{if(page>0)setPage(page-1);else if(navigationPrevious!==undefined){setChapter(navigationPrevious);setPage(Math.max(0,Math.ceil(book.chapters[navigationPrevious].paragraphs.length/3)-1));}}}
function selectWord(value:string,index:number,offset:number,keyboard=false){if(!keyboard&&window.getSelection()?.toString().trim())return;setSentence('');setWord(value.toLowerCase());setAnchor({start:{chapter,paragraph:index,offset},end:{chapter,paragraph:index,offset:offset+value.length}});setPanel('word');setAssistantOpen(true);}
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
function openAssistant(){captureSelection();setAssistantOpen(true);assistantRef.current?.scrollTo({top:0,behavior:'instant'});}
function closeAssistant(){setAssistantOpen(false);assistantTriggerRef.current?.focus({preventScroll:true});}
function captureSelection(){const selection=window.getSelection(),value=selection?.toString().trim();if(!value||!textRef.current)return;const location=captureTextAnchor(textRef.current);if(!location)return;if(value.length>2000){setNotice('请选中 2000 字符以内的短语或句子。');return;}if(JSON.stringify(anchor)===JSON.stringify(location)&&(value===sentence||value.toLowerCase()===word))return;setAnchor(location);setAssistantOpen(true);if(panel==='summary'){setWord('');setSentence(value);return;}if(/^[A-Za-z]+(?:['’\-][A-Za-z]+)*$/.test(value)){setWord(value.toLowerCase());setSentence('');setPanel('word');}else{setWord('');setSentence(value);setPanel('sentence');}}
useEffect(()=>{
  // Capture keyboard/accessibility selections too, but defer pointer drags until
  // release so the assistant switches only after the selected range is final.
  const down=(event:PointerEvent)=>{selectionPointer.current=!!textRef.current?.contains(event.target as Node);};
  const up=()=>{if(selectionPointer.current){selectionPointer.current=false;captureSelection();}};
  const changed=()=>{if(!selectionPointer.current)captureSelection();};
  document.addEventListener('pointerdown',down);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',up);document.addEventListener('selectionchange',changed);
  return()=>{document.removeEventListener('pointerdown',down);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',up);document.removeEventListener('selectionchange',changed);};
},[book,anchor,word,sentence,panel]);
function chooseExampleSentence(value:string,location:TextAnchor){window.getSelection()?.removeAllRanges();setSentence(value);setAnchor(location);setWord('');if(panel!=='summary')setPanel('sentence');}
async function importBooks(files:File[]){if(busy)return;setNotice('');const result=await shelf.importBooks(files);setNotice([result.count?`已添加 ${result.count} 本书到书架`:'',result.error].filter(Boolean).join('；'));if(importRef.current)importRef.current.value='';}
async function deleteBook(id:string){const title=shelf.entries.find(item=>item.id===id)?.title;const result=await shelf.removeBook(id);if(result.ok){setNotice(`已删除《${title||'书籍'}》，收藏词句仍保留。`);void favorites.refresh();}return result;}
useEffect(()=>{if(shelf.view==='reader')shelf.trackPosition(book,{chapter,page});},[book,chapter,page,shelf.view,shelf.access]);
useEffect(()=>{const model=(document as Document&{modelContext?:{registerTool:(tool:object,options:{signal:AbortSignal})=>void|Promise<void>}}).modelContext;if(!model?.registerTool)return;const lifecycle=new AbortController();const tools=[{name:'open_reader_book',title:'打开书架书籍',description:'根据书架中的书籍 ID 打开书籍，继续上次的阅读位置。',inputSchema:{type:'object',properties:{bookId:{type:'string',enum:shelf.entries.map(item=>item.id)}},required:['bookId'],additionalProperties:false},execute:async(input:unknown)=>{const id=(input as {bookId?:unknown})?.bookId;if(typeof id!=='string'||!shelf.entries.some(item=>item.id===id))throw new Error('这本书不在当前书架中。');const entry=await shelf.openBook(id);if(!entry)throw new Error('书籍暂时无法打开。');return {book:entry.title,chapter:entry.chapter+1,page:entry.page+1};}},{name:'show_bookshelf',title:'返回书架',description:'返回选书首页并保存当前阅读位置。',inputSchema:{type:'object',properties:{},additionalProperties:false},execute:async()=>{if(!await shelf.showShelf())throw new Error('阅读位置尚未保存，请重试。');return {view:'bookshelf',books:shelf.entries.map(item=>({id:item.id,title:item.title}))};}}];for(const tool of tools){try{void Promise.resolve(model.registerTool(tool,{signal:lifecycle.signal})).catch(()=>{});}catch{}}return()=>lifecycle.abort();},[shelf.entries]);
async function locateFavorite(item:Favorite){
  if(!item.anchor||!item.available)throw new Error('原书已移除，收藏文字仍保留。');
  const opened=await shelf.openBook(item.bookId);if(!opened)throw new Error('原书暂时无法打开，请重试。');
  const point=item.anchor.start;setChapter(point.chapter);setPage(Math.floor(point.paragraph/3));setSourceFocus(point);setAnchor(item.anchor);
  if(item.kind==='word'){setWord(item.text.toLowerCase());setSentence('');setPanel('word');}else{setSentence(item.text);setWord('');setPanel('sentence');}
}
function chapterNavigation(){return <><div className="book-info"><div className="book-cover"><BookOpen size={24}/></div><div><strong title={book.title}>{book.title}</strong><small title={book.format}>{book.format.split(' · ')[0]}</small></div></div><BookPreparationStatus progress={preparation.progress} onRetry={()=>void preparation.retry()} compact/><BookNavigation bookId={book.id} sections={navigation.sections} informationCount={navigation.information.length} currentChapter={chapter} onSelect={selectChapter} onOpenInformation={()=>{setContents(false);setBookInformation(true);}}/></>;}
return <main className={`reader-app ${shelf.view==='shelf'?'bookshelf-app':''}`} data-reader-ready={ready}  style={{'--shelf-font-family':'Georgia, serif','--shelf-font-scale':1,'--shelf-title-leading':1.3,'--shelf-copy-leading':1.9} as CSSProperties}><ReaderAppHeader mode="english" account={account} onSettings={()=>setSettings(true)} onAI={()=>setAISettings(true)} onImport={()=>importRef.current?.click()} beforeNavigate={shelf.finishPending} disabled={busy} onFavorites={()=>setFavoritesOpen(true)} onDictionary={()=>setDictionarySettings(true)}/><input ref={importRef} type="file" accept=".epub,.pdf,.txt,.mobi,.azw3" multiple hidden aria-label="导入书籍文件" onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void importBooks(files);}}/>
<ImportProgressNotice progress={shelf.importProgress}/>
{shelf.view==='reader'&&shelf.saveError&&<div className="book-save-error" role="alert"><span>{shelf.saveError}</span><Button variant="ghost" size="sm" onClick={()=>void shelf.finishPending()}>重试保存</Button></div>}
{shelf.view==='shelf'?<Bookshelf ownerId={owner} entries={shelf.entries} access={shelf.access} error={shelf.error} busy={busy} saving={shelf.saving} saveError={shelf.saveError} onImport={()=>window.dispatchEvent(new Event('transight-open-import-options'))} onOpen={id=>void shelf.openBook(id)} onRetry={()=>void shelf.refresh()} onRetrySave={shelf.flushProgress} onDelete={deleteBook} onFavorites={()=>setFavoritesOpen(true)} onDictionary={()=>setDictionarySettings(true)} onExample={()=>void shelf.openExample()}/>:<>
<div className="book-reader-toolbar"><div><Button variant="ghost" aria-label="返回书架" onClick={()=>{void shelf.finishPending().then(saved=>{if(saved)shelf.showShelf();});}}><ChevronLeft size={17}/>返回书架</Button><Button variant="ghost" aria-label="章节目录" onClick={()=>setContents(true)}><List size={17}/>目录</Button><span title={book.title}>{book.title}</span></div><div><Button variant="ghost" aria-label="打开我的收藏" onClick={()=>setFavoritesOpen(true)}><Bookmark size={16}/><span>收藏</span></Button><Button ref={assistantTriggerRef} variant="ghost" aria-label={assistantOpen?'收起阅读助手':'打开阅读助手'} aria-pressed={assistantOpen} onClick={()=>assistantOpen?closeAssistant():openAssistant()}><Languages size={17}/><span>AI 助读</span></Button></div></div><div className={'workspace book-workspace '+(assistantOpen?'has-assistant':'')} style={{'--assistant-width':`${assistantResize.width}px`} as CSSProperties}><section className="reading-area" aria-label="阅读区"><article className="reader-paper" ref={paperRef} onScroll={event=>{const paper=event.currentTarget,top=paper.getBoundingClientRect().top,paragraph=[...(textRef.current?.querySelectorAll<HTMLElement>('p[data-paragraph]')||[])].find(element=>element.getBoundingClientRect().bottom>top+2);if(paragraph){const rect=paragraph.getBoundingClientRect();viewportPoint.current={paragraph:Number(paragraph.dataset.paragraph),fraction:Math.max(0,Math.min(1,(top-rect.top)/Math.max(1,rect.height)))};setWorkspaceSession<EnglishUI>(owner,'english',book.id,bookRevision,{word,sentence,anchor,panel,assistantOpen,query,viewAnchor:viewportPoint.current});}}} tabIndex={0} aria-label="书籍正文"><div className="chapter-eyebrow">{navigationEyebrow}</div><h1>{navigationCurrent?.title||currentSection?.title||book.chapters[chapter]?.title}</h1><div className="chapter-rule"/><div className="reading-text" lang="en" ref={textRef} onMouseUp={captureSelection} onTouchEnd={captureSelection} style={{fontSize:prefs.fontSize,lineHeight:prefs.lineHeight,fontFamily:prefs.font==='sans'?'Arial, sans-serif':'Georgia, "Times New Roman", serif'}}>{displayed.map((paragraph,i)=><Fragment key={`${book.id}-${chapter}-${page}-${i}`}><BookIllustrations book={book} chapter={chapter} beforeParagraph={page*3+i}/><p className={sourceFocus?.chapter===chapter&&sourceFocus.paragraph===page*3+i?'reader-source-focus':undefined} data-chapter={chapter} data-paragraph={page*3+i} key={`${book.id}-${chapter}-${page}-${i}`}>{readingTokens(paragraph).map(({text:part,offset},j)=>/^[A-Za-z]/.test(part)?<span className={`word ${part.toLowerCase()===word&&(!anchor||(anchor.start.chapter===chapter&&anchor.start.paragraph===page*3+i&&anchor.start.offset===offset))?'selected':''}`} key={j} role="button" tabIndex={0} aria-label={`查词 ${part}`} onClick={()=>selectWord(part,page*3+i,offset)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectWord(part,page*3+i,offset,true);}}}>{part}</span>:part)}</p></Fragment>)}{page===pages-1&&<BookIllustrations book={book} chapter={chapter} beforeParagraph={paragraphs.length}/>}</div></article>
<div className="mobile-assistant-entry"><Button ref={assistantTriggerRef} className="mobile-assistant-trigger" aria-label="打开翻译与解析" aria-controls="reader-assistant" aria-expanded={compact&&assistantOpen} onPointerDown={captureSelection} onClick={openAssistant}><Languages size={18}/>{anchor?'解析选文':'翻译 / 解析'}</Button>{preparation.progress&&preparation.progress.status!=='ready'?<BookPreparationStatus progress={preparation.progress} onRetry={()=>void preparation.retry()} compact/>:<span>{anchor?'已保留选文，可查看词义、解析或深度解读':'点选单词，或长按选择短语与句子'}</span>}</div>
<footer className="page-footer"><div aria-label="阅读位置"><span>{progress}%</span><div className="progress-track"><div style={{width:`${progress}%`}}/></div></div><div className="page-controls"><Button variant="ghost" size="icon-sm" aria-label="上一页" disabled={navigationPrevious===undefined&&page===0} onClick={()=>turn(-1)}><ChevronLeft/></Button><span>{page+1} / {pages}</span><Button variant="ghost" size="icon-sm" aria-label="下一页" disabled={navigationNext===undefined&&page===pages-1} onClick={()=>turn(1)}><ChevronRight/></Button></div><span>{navigationPosition}</span></footer></section>
{assistantOpen&&<PanelResizeHandle panel={assistantResize} label="调整英语阅读助手宽度"/>}<aside id="reader-assistant" ref={assistantRef} className={`assistant-panel ${assistantOpen?'assistant-open':''}`} aria-label="阅读助手" hidden={!assistantOpen} aria-hidden={!assistantOpen} inert={!assistantOpen}><div className="assistant-head"><Languages size={19}/>阅读助手<small>词典 + AI</small><Button ref={assistantCloseRef} className="book-assistant-close" variant="ghost" size="icon-sm" aria-label="收起阅读助手" onClick={closeAssistant}><X size={18}/></Button></div><div className="assistant-tabs">{([['word','单词'],['sentence','短语与句子'],['summary','内容梳理']] as const).map(([id,label])=><button key={id} className={panel===id?'active':''} onClick={()=>setPanel(id)}>{label}</button>)}</div>
{panel==='word'?<><form className="dictionary-search" onSubmit={e=>{e.preventDefault();setWord(query.trim().toLowerCase());setSentence('');setAnchor(null);}}><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="查找一个单词" aria-label="查询单词"/><Button type="submit" variant="ghost" size="icon" aria-label="查询"><Search size={17}/></Button></form>{word?<><div className="word-heading"><h2>{word}</h2><Button variant="ghost" size="icon" aria-label={favorites.find(wordFavorite)?"取消单词收藏":"收藏单词"} aria-pressed={!!favorites.find(wordFavorite)} disabled={favorites.busy||lookupBusy||dictionaryBusy||favoriteLookupBusy||shelf.access!=='ready'} onClick={()=>void toggleWordFavorite()}>{favorites.find(wordFavorite)?<BookmarkCheck size={19}/>:<Bookmark size={19}/>}</Button></div>{dictionaryBusy&&<p className="text-sm text-muted-foreground" role="status">{savedDictionary.status}</p>}{savedDictionary.error&&<p className="text-sm text-muted-foreground" role="alert">{savedDictionary.error}</p>}<WordDictionaryDefinition result={dictionaryBusy?{...dictionaryResult,definition:null,busy:true,error:''}:dictionaryResult} dictionaryName={dictionaryName} imported={!!dictionary}/><WordContextPreview book={book} anchor={anchor} word={word}/></>:<div className="empty-insight"><BookOpen size={32}/><p>点击书中的一个单词，查看词典释义。</p></div>}</>:null}<AnalysisPanel ownerId={owner} accountId={account?.id} key={`${account?.id||"guest"}:${book.id}`} onWordMeaning={setWordMeaning} panel={panel} book={book} chapter={chapter} page={page} word={word} sentence={sentence} anchor={anchor} onExample={chooseExampleSentence} favoriteSentence={!!favorites.find(sentenceFavorite)} favoriteBusy={favorites.busy||shelf.access!=='ready'} onFavoriteSentence={meaning=>void favorites.toggle({...sentenceFavorite,meaning:meaning||''})} onLocate={locateSource} onOpenExample={()=>void shelf.openExample().then(opened=>{if(opened)selectChapter(0);})}/></aside></div></>}
<FavoritesPanel open={favoritesOpen} onOpenChange={setFavoritesOpen} favorites={favorites} onLocate={locateFavorite} dictionary={dictionary}/><input ref={dictionaryRef} type="file" accept=".mdx,.csv,.json" hidden aria-label="导入词典文件" onChange={e=>{const f=e.target.files?.[0];if(f)void importDictionary(f);}}/>
<ReadingSettings ownerId={owner} mode="english" open={settings} onOpenChange={setSettings}/>
<Sheet open={aiSettings} onOpenChange={setAISettings}><SheetContent className="overflow-y-auto p-6"><SheetHeader className="p-0"><SheetTitle>AI 接口</SheetTitle><SheetDescription>各阅读模式共用当前账号的服务配置。</SheetDescription></SheetHeader>{aiSettings&&account&&<AIConnectionSettings ownerId={account.id}/>}</SheetContent></Sheet>
<Sheet open={dictionarySettings} onOpenChange={setDictionarySettings}><SheetContent className="overflow-y-auto p-6"><SheetHeader className="p-0"><SheetTitle>词典与示例</SheetTitle><SheetDescription>管理英语词典，或打开示例材料。</SheetDescription></SheetHeader><div className="setting-section"><h3>当前词典</h3><p>{dictionaryName}</p><p role="status">{savedDictionary.status}</p><Button variant="outline" disabled={dictionaryBusy} onClick={()=>dictionaryRef.current?.click()}><Library/>导入 MDX / CSV / JSON</Button>{savedDictionary.error&&<p role="alert">{savedDictionary.error}<Button variant="ghost" onClick={savedDictionary.retry}>重试恢复</Button></p>}<Button variant="ghost" disabled={savedDictionary.phase==='clearing'} onClick={()=>void savedDictionary.useBuiltIn()}>使用内置词典</Button><p className="book-settings-note">自定义词典按账号保存在当前浏览器。</p></div><div className="setting-section"><h3>示例材料</h3><Button variant="outline" onClick={()=>{void shelf.openExample();setDictionarySettings(false);}}>打开内置示例</Button><div className="book-sample-links"><a href="/samples/the-letter.epub" download>EPUB 示例</a><a href="/samples/the-letter.pdf" download>PDF 示例</a><a href="/samples/sample-dictionary.mdx" download>MDX 词典</a></div></div></SheetContent></Sheet>
<Sheet open={contents} onOpenChange={setContents}><SheetContent side="left" className="overflow-y-auto p-6"><SheetHeader className="p-0 mb-6"><SheetTitle>章节目录</SheetTitle><SheetDescription>{book.author}</SheetDescription></SheetHeader>{chapterNavigation()}<Button variant="outline" disabled={dictionaryBusy} onClick={()=>{setContents(false);dictionaryRef.current?.click();}}><Library/>{dictionaryBusy?savedDictionary.status:'导入词典'}</Button></SheetContent></Sheet>
<Sheet open={bookInformation} onOpenChange={setBookInformation}><SheetContent side="left" className="overflow-y-auto p-6 book-information-sheet"><SheetHeader className="p-0"><SheetTitle>书籍信息</SheetTitle><SheetDescription>封面、出版说明、作者资料等集中保留在这里。导读与附录可在目录分组中打开。</SheetDescription></SheetHeader>{navigation.information.map(({chapter:section,index})=><section key={index}><h3>{section.title}</h3>{section.paragraphs.map((text,i)=><Fragment key={i}><BookIllustrations book={book} chapter={index} beforeParagraph={i}/><p>{text}</p></Fragment>)}<BookIllustrations book={book} chapter={index} beforeParagraph={section.paragraphs.length}/></section>)}</SheetContent></Sheet>
{favorites.status&&!favoritesOpen&&<div className="notice favorite-status" role="status"><LoaderCircle className="animate-spin" size={17}/>{favorites.status}</div>}{favorites.error&&shelf.view==='reader'&&!favoritesOpen&&<div className="favorite-inline-error" role="alert">{favorites.error}<Button variant="ghost" size="sm" disabled={favorites.busy} onClick={()=>void (favorites.failedId?favorites.translate(favorites.failedId):favorites.refresh())}>{favorites.failedId?'重试翻译':'重新读取'}</Button></div>}{notice&&<div className="notice" role="status">{notice}</div>}</main>;
}




