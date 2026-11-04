"use client";
import {BookOpen,Download,Ellipsis,Library,Palette,Plug,Settings2,Upload,Bookmark,UserRound} from 'lucide-react';
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Button} from '@/components/ui/button';
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import type {ReaderAccount} from '@/lib/account-types';
import AccountMenu from './account-menu';
import ReadingModeNav from './reading-mode-nav';
import LocalDataManager from './local-data-manager';
import ReaderAppearance from './reader-appearance';
import {useReaderSkinAppearance} from './use-reader-skin-appearance';
import {useDiskLibraryState} from './library-access';
import {activeLocalWorkspace,setActiveLocalWorkspace} from '@/lib/local-data/database';
import {createReaderSaveBarrier,registerReaderSaveBarrier} from '@/lib/reader-save-lifecycle';
import {flushReadingPreferences} from '@/lib/reading-preferences-client';
import {flushLocalReaderSessions} from '@/lib/local-data/reader-session';
import './reader-app-header.css';
export type ReadingMode='english'|'chinese'|'research';
function subscribeWorkspace(changed:()=>void){window.addEventListener('transight-workspace-changed',changed);window.addEventListener('storage',changed);return()=>{window.removeEventListener('transight-workspace-changed',changed);window.removeEventListener('storage',changed);};}
type Props={mode:ReadingMode;account:ReaderAccount|null;onSettings:()=>void;onAI:()=>void;onImport:()=>void;beforeNavigate?:()=>Promise<boolean>;onFavorites?:()=>void;onDictionary?:()=>void;disabled?:boolean};
export default function ReaderAppHeader({mode,account,onSettings,onAI,onImport,beforeNavigate,onFavorites,onDictionary,disabled=false}:Props){
  const finish=beforeNavigate||(()=>Promise.resolve(true));
  const [tools,setTools]=useState(false),[intent,setIntent]=useState<'manage'|'preprocess'|'import'>('manage');
  const [appearanceOpen,setAppearanceOpen]=useState(false);
  const disk=useDiskLibraryState();
  const storedWorkspace=useSyncExternalStore(subscribeWorkspace,activeLocalWorkspace,()=> 'local-default'),owner=disk.id||account?.id||storedWorkspace;
  const appearance=useReaderSkinAppearance(account?.id,owner);
  const closeState=useRef({owner,disabled,beforeNavigate});
  useLayoutEffect(()=>{closeState.current={owner,disabled,beforeNavigate};},[owner,disabled,beforeNavigate]);
  useLayoutEffect(()=>registerReaderSaveBarrier(createReaderSaveBarrier(()=>closeState.current,{preferences:flushReadingPreferences,sessions:flushLocalReaderSessions})),[]);
  useEffect(()=>{if(disk.status==='browser'&&!disk.id&&account?.id)setActiveLocalWorkspace(account.id);},[account?.id,disk.status,disk.id]);
  function openTools(value:'manage'|'preprocess'|'import'){setIntent(value);setTools(true);}
  function importChoice(){if(mode==='research'){onImport();return;}openTools('import');}
  useEffect(()=>{const show=()=>openTools('import');window.addEventListener('transight-open-import-options',show);return()=>window.removeEventListener('transight-open-import-options',show);},[]);
  useEffect(()=>{const show=()=>openTools('preprocess');window.addEventListener('transight-open-preprocessing',show);return()=>window.removeEventListener('transight-open-preprocessing',show);},[]);
  useEffect(()=>{const changed=(event:Event)=>{const detail=(event as CustomEvent<{workspace:string;key:string}>).detail;if(detail?.workspace===owner&&/^(english|chinese):entry:/.test(detail.key)&&sessionStorage.getItem('transight-deep-import:'+owner)){sessionStorage.removeItem('transight-deep-import:'+owner);openTools('preprocess');}};window.addEventListener('transight-local-data-changed',changed);return()=>window.removeEventListener('transight-local-data-changed',changed);},[owner]);
  return <header className="reader-app-header">
    <div className="app-brand"><span className="app-brand-mark" aria-hidden="true"><BookOpen size={21}/></span><span>Transight</span></div>
    <ReadingModeNav active={mode} beforeNavigate={finish}/>
    <div className="app-header-actions">
      <Button variant="ghost" className="app-settings-trigger" onClick={onSettings} aria-label="阅读设置" title="阅读设置"><Settings2 size={16}/><span>阅读设置</span></Button>
      <Button variant="ghost" className="app-desktop-action app-ai-trigger" onClick={onAI} aria-label="AI 接口" title="AI 接口"><Plug size={16}/><span>AI 接口</span></Button>
      <Button className="app-desktop-action app-import-trigger" onClick={importChoice} disabled={disabled} title={mode==='research'?'导入文献':'导入书籍'}><Upload size={16}/><span className="app-web-import-label">{mode==='research'?'导入文献':'导入书籍'}</span><span className="app-native-import-label">导入</span></Button>
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" className="app-more-trigger" aria-label="更多操作"><Ellipsis size={19}/><span>更多</span></Button></DropdownMenuTrigger><DropdownMenuContent align="end" className="app-more-menu">
        <DropdownMenuItem className="app-mobile-action" onSelect={onAI}><Plug size={16}/>AI 接口</DropdownMenuItem>
        <DropdownMenuItem className="app-mobile-action app-mobile-import" disabled={disabled} onSelect={importChoice}><Upload size={16}/>{mode==='research'?'导入文献':'导入书籍'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={()=>setAppearanceOpen(true)}><Palette size={16}/>外观</DropdownMenuItem>
        {typeof document!=='undefined'&&document.documentElement.classList.contains('transight-native')&&<DropdownMenuItem onSelect={()=>window.dispatchEvent(new Event('transight:native-settings'))}><Settings2 size={16}/>App 设置与更新</DropdownMenuItem>}
        <DropdownMenuItem onSelect={()=>openTools('manage')}><Library size={16}/>本机资料与备份</DropdownMenuItem>
        {mode!=='research'&&<DropdownMenuItem onSelect={()=>openTools('preprocess')}><BookOpen size={16}/>AI 深度预处理</DropdownMenuItem>}
        {onFavorites&&<DropdownMenuItem onSelect={onFavorites}><Bookmark size={16}/>我的收藏</DropdownMenuItem>}
        {onDictionary&&<DropdownMenuItem onSelect={onDictionary}><Library size={16}/>词典管理</DropdownMenuItem>}
        {mode==='english'&&<><DropdownMenuSeparator/><DropdownMenuItem asChild><a href="/samples/the-letter.epub" download><Download size={16}/>下载 EPUB 示例</a></DropdownMenuItem><DropdownMenuItem asChild><a href="/samples/the-letter.pdf" download><Download size={16}/>下载 PDF 示例</a></DropdownMenuItem></>}
      </DropdownMenuContent></DropdownMenu>
      <div className="app-account-slot">{account?<AccountMenu account={account} disabled={disabled} beforeSignOut={finish}/>:<a href="/login" className="app-login-link" aria-label="登录 AI 服务" title="登录 AI 服务"><UserRound size={16} aria-hidden="true"/><span>登录 AI 服务</span></a>}</div>
    </div>
    {tools&&<LocalDataManager owner={owner} open={tools} onOpenChange={setTools} intent={intent} onImport={onImport} onManage={()=>setIntent('manage')} beforeLibraryChange={beforeNavigate}/>}
    {appearanceOpen&&<ReaderAppearance key={account?.id??'guest'} accountId={account?.id} appearance={appearance} onClose={()=>setAppearanceOpen(false)}/>}
  </header>;
}
