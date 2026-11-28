"use client";
import {BookOpen,Ellipsis,KeyRound,Library,Settings2,Upload,Bookmark,NotebookPen,Sparkles,ArrowUpRight,X} from 'lucide-react';
import {useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {readerName} from '@/lib/reader-brand';
import {dismissReaderUpdateBanner,triggerReaderUpdateDownload,useReaderUpdateState} from '@/lib/reader-update-state';
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import ReadingModeNav from './reading-mode-nav';
import {PreprocessButton} from './preprocess-button';
import LocalDataManager, {type LibraryImportOptions} from './local-data-manager';
export type {LibraryImportOptions} from './local-data-manager';
import AIConnectionSettings from './ai-connection-settings';
import {OPEN_AI_CONFIGURATION} from './ai-configuration-action';
import {useResearchPreparation} from './research-preparation';
import {useReaderSkinAppearance} from './use-reader-skin-appearance';
import {createReaderSaveBarrier,registerReaderSaveBarrier} from '@/lib/reader-save-lifecycle';
import {flushReadingPreferences} from '@/lib/reading-preferences-client';
import {flushLocalReaderSessions} from '@/lib/local-data/reader-session';
import {useRouter,useSearchParams} from 'next/navigation';
import {useMobileLayout} from './use-mobile-layout';
import MobileReadingHub from './mobile-reading-hub';
import {MobileRecordNavigation} from './mobile-record-navigation';
import './reader-app-header.css';
import './reader-interactions.css';
import './reader-assistant.css';
export type ReadingMode='english'|'chinese'|'research';
export function DesktopReadingSettingsButton({onClick}: {onClick: () => void}) {
  const mobile = useMobileLayout();
  if (mobile) return null;
  return <Button type="button" variant="ghost" className="desktop-reading-settings"
    aria-label="阅读设置" title="阅读设置" onClick={onClick}>
    <Settings2 size={16}/><span>阅读设置</span>
  </Button>;
}

type Props={mode:ReadingMode;owner:string;shelfView:boolean;onSettings:()=>void;onImport:(options:LibraryImportOptions)=>void;beforeNavigate?:()=>Promise<boolean>;onFavorites?:()=>void;onDictionary?:()=>void;disabled?:boolean;currentBookId?:string;currentChapter?:number;onAskResearch?:(id:string)=>Promise<boolean>};
export default function ReaderAppHeader({mode,owner,shelfView,onSettings,onImport,beforeNavigate,onFavorites,onDictionary,disabled=false,currentBookId,currentChapter,onAskResearch}:Props){
  const researchPreparation = useResearchPreparation(owner);
  const [aiSettingsOpen, setAISettingsOpen] = useState(false);
  const openAISettings = () => setAISettingsOpen(true);
  useEffect(() => {
    const show = () => setAISettingsOpen(true);
    window.addEventListener(OPEN_AI_CONFIGURATION, show);
    return () => window.removeEventListener(OPEN_AI_CONFIGURATION, show);
  }, []);
  const recordNavigation=useContext(MobileRecordNavigation);
  const [recordsOpen,setRecordsOpen]=useState(!!recordNavigation?.returnList);
  const finish=beforeNavigate||(()=>Promise.resolve(true));
  const [preprocessBook,setPreprocessBook]=useState<string|undefined>(),[preprocessChapter,setPreprocessChapter]=useState<number|undefined>();
  const [tools, setTools] = useState<'closed' | 'open' | 'closing'>('closed');
  const [intent,setIntent]=useState<'manage'|'preprocess'|'import'>('manage');
  useReaderSkinAppearance(owner);
  useEffect(()=>{
    let pressed:HTMLButtonElement|null=null;
    function release(){pressed?.removeAttribute('data-touch-pressed');pressed=null;}
    function start(event:PointerEvent){
      if(event.pointerType==='mouse'||!event.isPrimary||!(event.target instanceof Element))return;
      release();
      pressed=event.target.closest<HTMLButtonElement>('[data-reader-view] button:enabled');
      pressed?.setAttribute('data-touch-pressed','');
    }
    function end(event:PointerEvent){if(event.isPrimary&&event.pointerType!=='mouse')release();}
    // Let scrolling cancel the press through the browser's native pointercancel.
    document.addEventListener('pointerdown',start,{capture:true,passive:true});
    window.addEventListener('pointerup',end,true);
    window.addEventListener('pointercancel',end,true);
    window.addEventListener('blur',release);
    return ()=>{
      release();
      document.removeEventListener('pointerdown',start,true);
      window.removeEventListener('pointerup',end,true);
      window.removeEventListener('pointercancel',end,true);
      window.removeEventListener('blur',release);
    };
  },[]);
  const mobile=useMobileLayout();
  const router=useRouter();
  const query=useSearchParams();
  const tool=query?.get('tool');
  useEffect(()=>{
    if(!mobile||mode!=='english')return;
    const open=tool==='favorites'?onFavorites:tool==='dictionary'?onDictionary:undefined;
    if(!open)return;
    const url=new URL(window.location.href);
    url.searchParams.delete('tool');
    router.replace(url.pathname+url.search+url.hash);
    open();
  },[mobile,mode,tool,onFavorites,onDictionary,router]);
  const closeState=useRef({owner,disabled,beforeNavigate});
  useLayoutEffect(()=>{closeState.current={owner,disabled,beforeNavigate};},[owner,disabled,beforeNavigate]);
  useLayoutEffect(()=>registerReaderSaveBarrier(createReaderSaveBarrier(()=>closeState.current,{preferences:flushReadingPreferences,sessions:flushLocalReaderSessions})),[]);
  function openTools(value:'manage'|'preprocess'|'import'){if(value==='preprocess'){setPreprocessBook(currentBookId);setPreprocessChapter(currentChapter);}setIntent(value);setTools('open');}
  function importChoice(){openTools('import');}
  useEffect(()=>{const show=()=>openTools('import');window.addEventListener('transight-open-import-options',show);return()=>window.removeEventListener('transight-open-import-options',show);},[]);
  useEffect(()=>{const show=(event:Event)=>{const detail=(event as CustomEvent<{bookId?:string;chapter?:number}>).detail;setPreprocessBook(detail?.bookId||currentBookId);setPreprocessChapter(detail?.chapter??(currentBookId&&(!detail?.bookId||detail.bookId===currentBookId)?currentChapter:undefined));setIntent('preprocess');setTools('open');};window.addEventListener('transight-open-preprocessing',show);window.addEventListener('transight-research-preparation',show);return()=>{window.removeEventListener('transight-open-preprocessing',show);window.removeEventListener('transight-research-preparation',show);};},[currentBookId,currentChapter]);
  const showAbout=()=>window.dispatchEvent(new Event('transight:native-settings'));
  const updateState=useReaderUpdateState();
  const hasUpdate=Boolean(updateState.available);
  const showUpdateBanner=hasUpdate&&!updateState.bannerDismissed;
  const mobileSettings=[
    {label:'阅读设置',open:onSettings},
    {label:'AI 设置',open:openAISettings},
    {label:'本机资料与备份',open:()=>openTools('manage')},
    {label:'AI 深度预处理',open:()=>mode==='research'?window.dispatchEvent(new Event('transight-research-preparation')):openTools('preprocess')},
    ...(onDictionary?[{label:'词典管理',open:onDictionary}]:[]),
    {label:'关于'+readerName,open:showAbout,badge:hasUpdate},
  ];
  return <>
    {showUpdateBanner&&updateState.available&&<div className="reader-update-top-banner" role="status" aria-live="polite">
      <Sparkles size={15} className="reader-update-banner-icon" aria-hidden="true"/>
      <span className="reader-update-banner-text">发现新版本 <strong>v{updateState.available.version}</strong> 可供更新</span>
      <button type="button" className="reader-update-banner-action" onClick={()=>triggerReaderUpdateDownload(updateState.available!.download)}>
        <span>立即更新</span><ArrowUpRight size={14}/>
      </button>
      <button type="button" className="reader-update-banner-close" aria-label="关闭更新提示" title="稍后在「关于」中更新" onClick={dismissReaderUpdateBanner}>
        <X size={14}/>
      </button>
    </div>}
    {shelfView&&<header className="reader-app-header is-library">
    <div className="library-brand"><BookOpen size={28} strokeWidth={1.6}/><span><strong>大观</strong><small>{readerName.slice(2)}</small></span></div>
    <ReadingModeNav active={mode} beforeNavigate={finish}/>
    <div className="app-header-actions">
      {!mobile&&<Button variant="ghost" className="app-records-trigger" aria-label="笔记与摘录" aria-pressed={recordsOpen} onClick={()=>setRecordsOpen(value=>!value)}><NotebookPen size={18}/><span>笔记与摘录</span></Button>}
      {!mobile && <PreprocessButton research={mode === 'research'} disabled={disabled || !owner}/>}
      <Button variant="ghost" className="app-settings-trigger" onClick={onSettings} aria-label="阅读设置" title="阅读设置"><Settings2 size={16}/><span>阅读设置</span></Button>
      {!mobile && <Button variant="ghost" className="app-ai-config-trigger" onClick={openAISettings} title="AI 设置" aria-label="AI 设置"><KeyRound size={16}/><span>AI 设置</span></Button>}
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" className="app-more-trigger" aria-label={hasUpdate?'更多操作（有新版本可更新）':'更多操作'}><Ellipsis size={19}/><span>更多</span>{hasUpdate&&<i className="reader-update-red-dot" aria-hidden="true"/>}</Button></DropdownMenuTrigger><DropdownMenuContent align="end" className="app-more-menu">
        <DropdownMenuItem className="app-mobile-action app-mobile-import" disabled={disabled} onSelect={importChoice}><Upload size={16}/>{mode==='research'?'导入文献':'导入书籍'}</DropdownMenuItem>
        {typeof document!=='undefined'&&document.documentElement.classList.contains('transight-native')&&<DropdownMenuItem className="app-more-about-item" onSelect={showAbout}><Settings2 size={16}/><span>关于{readerName}</span>{hasUpdate&&<span className="reader-update-menu-badge"><i className="reader-update-red-dot" aria-hidden="true"/>新版本</span>}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={()=>openTools('manage')}><Library size={16}/>本机资料与备份</DropdownMenuItem>
        {onFavorites&&<DropdownMenuItem onSelect={onFavorites}><Bookmark size={16}/>我的收藏</DropdownMenuItem>}
        {onDictionary&&<DropdownMenuItem onSelect={onDictionary}><Library size={16}/>词典管理</DropdownMenuItem>}
      </DropdownMenuContent></DropdownMenu>
    </div>
    </header>}
    <AIConnectionSettings key={'ai-settings:'+owner} ownerId={owner} open={aiSettingsOpen} onOpenChange={setAISettingsOpen}/>
    {tools !== 'closed' && <LocalDataManager key={owner} researchPreparation={researchPreparation} onAskResearch={onAskResearch} onConfigureAI={openAISettings} owner={owner} open={tools === 'open'} onOpenChange={open=>setTools(open?'open':'closing')} onAfterClose={()=>setTools(state=>state==='closing'?'closed':state)} intent={intent} initialBookId={preprocessBook} initialChapter={preprocessChapter} mode={mode} onImport={onImport} onManage={()=>setIntent('manage')} beforeLibraryChange={beforeNavigate}/>}
    {shelfView&&(mobile||recordsOpen)&&<MobileReadingHub desktop={!mobile} onClose={()=>setRecordsOpen(false)} mode={mode} owner={owner} settings={mobileSettings} beforeNavigate={finish}/>}
  </>;
}
