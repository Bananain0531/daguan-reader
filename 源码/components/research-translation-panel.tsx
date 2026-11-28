"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import {Pause,Play,RefreshCw,LoaderCircle,CircleAlert} from 'lucide-react';
import {AlertDialog,AlertDialogAction,AlertDialogCancel,AlertDialogContent,AlertDialogDescription,AlertDialogFooter,AlertDialogHeader,AlertDialogTitle} from './ui/alert-dialog';
import {useResearchPreparationSnapshot} from './research-preparation';
import {startResearchPreparation,pauseResearchPreparation} from '@/lib/research-preparation-service';
import {getResearchPaper} from '@/lib/research-storage';
import {assistResearchFetch} from '@/lib/local-assist/research-client';
import {subscribeLocalData} from '@/lib/local-data/database';
import {translationCachePrefix} from '@/lib/local-data/cache-coordination';
import {activeConnection,connectionRevision} from '@/lib/local-assist/connections';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import {Popover,PopoverContent,PopoverTrigger} from './ui/popover';
import {createResearchTranslationJob} from '@/lib/research-translation-client';
import {createResearchTranslationWorkflow,type ResearchTranslationWorkflowState,type ResearchTranslationPreparationActions} from '@/lib/research-translation-workflow';
import type {ResearchTranslationSnapshot,ResearchTranslationPage} from '@/lib/research-translation-types';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH,watchAIConnectionRevision} from '@/lib/ai-connection-events';
import './reading-settings.css';
import './research-translation-panel.css';

export type ResearchTranslationDisplayMode='original'|'comparison'|'reflow'|'translation';
export type ResearchTranslationActions={retranslatePassage:(id:string)=>Promise<void>;openReparseDialog:()=>void;canReparse:boolean};
type Props = {
  mobile?: boolean; owner: string; paperId: string; title: string; pages: ResearchTranslationPage[];
  pageCount: number; currentPage: number; active: boolean; expanded: boolean; mode: ResearchTranslationDisplayMode;
  onModeChange: (mode: ResearchTranslationDisplayMode) => void;
  onSnapshot: (snapshot: ResearchTranslationSnapshot) => void;
  onBusyChange?: (busy:boolean) => void;
  onActionsReady?: (actions: ResearchTranslationActions|null) => void;
  onPreparePage: ResearchTranslationPreparationActions['preparePage'];
  onClose: () => void;
};
const initial:ResearchTranslationSnapshot={phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''};
/** Display choices share one local translation job; folding the comparison leaves this job active. */
export default function ResearchTranslationPanel({mobile=false,owner,paperId,title,pages,pageCount,currentPage,active,expanded,mode,onSnapshot,onBusyChange,onActionsReady,onPreparePage,onClose}: Props) {
  const background=useResearchPreparationSnapshot(owner,paperId);
  const [confirmReparse,setConfirmReparse]=useState(false),[actioned,setActioned]=useState(false);
  const [taskOpen,setTaskOpen]=useState(false);
  const [scope,setScope]=useState<'page'|'document'>('page');
  const [snapshot,setSnapshot]=useState<ResearchTranslationSnapshot>(initial);
  const [preparation,setPreparation]=useState<ResearchTranslationWorkflowState>({running:false,checked:0,total:pageCount,page:0,progress:0,stage:'',finished:false,failures:[]});
  const workflow=useRef<ReturnType<typeof createResearchTranslationWorkflow>|null>(null),prepareCallback=useRef(onPreparePage);
  const job=useRef<ReturnType<typeof createResearchTranslationJob>|null>(null),latestPages=useRef(pages),appliedPages=useRef(pages),latestTitle=useRef(title),snapshotCallback=useRef(onSnapshot);
  useEffect(()=>{latestPages.current=pages;latestTitle.current=title;snapshotCallback.current=onSnapshot;prepareCallback.current=onPreparePage;},[pages,title,onSnapshot,onPreparePage]);
  useEffect(()=>{let alive=true;const instance=createResearchTranslationJob({owner,paperId,title:latestTitle.current,pages:latestPages.current,pageCount,fetcher:(url,init)=>assistResearchFetch(url,init,undefined,{scope:'research-preprocess'}),onChange:value=>{if(alive){setSnapshot(value);snapshotCallback.current(value);}}});const pipeline=createResearchTranslationWorkflow({job:instance,pageCount,preparePage:(...args)=>prepareCallback.current(...args),onChange:value=>{if(alive)setPreparation(value);}});job.current=instance;workflow.current=pipeline;appliedPages.current=latestPages.current;queueMicrotask(()=>{if(alive)setPreparation(pipeline.getState());});return()=>{alive=false;pipeline.dispose();instance.dispose();if(job.current===instance)job.current=null;if(workflow.current===pipeline)workflow.current=null;};},[owner,paperId,pageCount]);
  useEffect(()=>{if(active&&job.current&&appliedPages.current!==pages){appliedPages.current=pages;if(!workflow.current?.isRunning())void job.current.updatePages(pages);}},[pages,active]);
  useEffect(()=>{
    let revision=connectionRevision(activeConnection('research-preprocess'));
    const changed=()=>{const next=connectionRevision(activeConnection('research-preprocess'));if(next===revision)return;revision=next;workflow.current?.pause();void job.current?.load();};
    window.addEventListener(AI_CONNECTION_CHANGED,changed);window.addEventListener(AI_CONNECTION_REFRESH,changed);
    const stop=watchAIConnectionRevision(owner,changed);
    return()=>{window.removeEventListener(AI_CONNECTION_CHANGED,changed);window.removeEventListener(AI_CONNECTION_REFRESH,changed);stop();};
  },[owner]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const refresh=()=>{if(timer)clearTimeout(timer);timer=setTimeout(()=>void job.current?.refreshCachedTranslations(),160);};
    const stop=subscribeLocalData(event=>{if(event.workspace===owner&&event.key.startsWith(translationCachePrefix(paperId)))refresh();});
    return()=>{stop();if(timer)clearTimeout(timer);};
  },[owner,paperId]);
  useEffect(()=>{if(background?.running)workflow.current?.pause();if(background?.phase&&background.phase!=='idle'&&background.phase!=='complete')setScope('document');},[background?.running,background?.phase]);
  useEffect(()=>{if(active){appliedPages.current=latestPages.current;void job.current?.updatePages(latestPages.current);}else{workflow.current?.pause();}},[active,owner,paperId,pageCount]);
  useEffect(()=>{job.current?.prioritizePage(currentPage);workflow.current?.prioritizePage(currentPage);},[currentPage]);
  const busy=!!background?.running||preparation.running||snapshot.phase==='translating',loading=snapshot.phase==='loading';
  useEffect(()=>{onActionsReady?.({retranslatePassage:async id=>{if(!active||busy||workflow.current?.isRunning())return;await job.current?.retranslatePassage(id);},openReparseDialog:()=>setConfirmReparse(true),canReparse:active&&!busy&&!loading&&!!pages.length&&pageCount>0});return()=>onActionsReady?.(null);},[onActionsReady,active,owner,paperId,pageCount,busy,loading,pages.length]);
  useEffect(()=>{onBusyChange?.(active&&(busy||loading));return()=>onBusyChange?.(false);},[onBusyChange,active,busy,loading]);
  const targetPage=busy&&preparation.scopePage?preparation.scopePage:currentPage;
  const counts=useMemo(()=>{
    if(background?.running)return {completed:background.translatedBlocks,total:background.totalBlocks};
    if(scope==='document')return {completed:snapshot.completed,total:snapshot.total};
    const blocks=snapshot.blocks.filter(block=>block.page===targetPage);
    return {completed:blocks.filter(block=>block.status==='complete').length,total:blocks.length};
  },[scope,targetPage,snapshot,background]);
  const preparingSource=!pages.length||!pageCount;
  const backgroundIncomplete=scope==='document'&&(background?.phase==='paused'||background?.phase==='failed');

  const progressLabel=background?.running||backgroundIncomplete?background!.status:busy?'翻译中':loading?'读取中':preparation.failures.length?'待重试':
    counts.total&&counts.completed===counts.total?(scope==='page'?'本页已译完':'全文已译完'):snapshot.phase==='paused'&&counts.completed?'已暂停':'翻译进度';
  const [actionError,setActionError]=useState('');
  const pageFailures=preparation.failures.filter(item=>!snapshot.confirmedEmptyPages.includes(item.page));
  const issues=[...pageFailures.slice(0,2).map(item=>'第 '+item.page+' 页：'+item.message),actioned?snapshot.error:undefined,background?.failure,snapshot.cacheWarning,actionError].filter(Boolean);
  const canConfirmBlank=!busy&&snapshot.blockedPages.includes(currentPage)&&pageFailures.some(item=>item.page===currentPage);
  async function confirmBlank() {
    setActionError('');
    try{await job.current?.confirmEmptyPage(currentPage);}
    catch{setActionError('空白页状态保存失败，请重试。');}
  }
  if(!active||!expanded)return null;
  async function runBackground(reparse=false) {
    setActioned(true);setScope('document');setActionError('');
    try{const paper=await getResearchPaper(owner,paperId);await startResearchPreparation(owner,paper,{reparse});}
    catch(error){setActionError(error instanceof Error?error.message:'处理未能开始，请重试。');}
  }
  function run() {
    setActioned(true);
    if(busy){
      if(background?.running)pauseResearchPreparation(owner,paperId);else workflow.current?.pause();return;
    }
    if(scope==='page')void workflow.current?.startPage(currentPage);
    else void runBackground();
  }
  return <><Popover open={taskOpen} onOpenChange={setTaskOpen}>
    <PopoverTrigger asChild><button type="button" className="research-document-reparse" aria-label="翻译任务" title={issues.length?issues.join(' · '):busy?'查看翻译进度':'翻译与重新解析'} data-running={busy||undefined} data-issue={issues.length>0||undefined}>
      {busy?<LoaderCircle size={16} className="research-translation-spinner"/>:issues.length?<CircleAlert size={16}/>:<RefreshCw size={16}/>}
    </button></PopoverTrigger>
    <PopoverContent className={'research-translation-menu'+(mobile?' is-phone':'')} align="end" sideOffset={8} collisionPadding={10} aria-label="翻译任务控制">
    <div className="research-translation-menu-status" role="status">{progressLabel}<span>{counts.completed}/{counts.total} 段</span></div>
    <progress className="research-translation-progress" aria-label={progressLabel} value={counts.completed} max={Math.max(1,counts.total)}/>
    <div className="research-translation-menu-actions">
      <Select value={scope} disabled={busy} onValueChange={value=>{if(value==='page'||value==='document')setScope(value);}}>
        <SelectTrigger className="reading-choice-trigger research-translation-choice" aria-label="翻译范围" title={scope==='page'?'翻译第 '+targetPage+' 页':'翻译整篇文献'}><SelectValue>{background?.running||scope==='document'?'全文':'第 '+targetPage+' 页'}</SelectValue></SelectTrigger>
        <SelectContent className="reading-choice-menu" position="popper" align="start" sideOffset={4} collisionPadding={8}>
          <SelectItem value="page">本页</SelectItem><SelectItem value="document">全文</SelectItem>
        </SelectContent>
      </Select>
      {(busy||backgroundIncomplete||!counts.total||counts.completed<counts.total)&&<button type="button" className="research-translation-run" disabled={!busy&&(loading||preparingSource)} onClick={run}>
        {busy?<Pause size={15}/>:<Play size={15}/>}<span>{background?.running?'暂停处理':backgroundIncomplete?'继续处理':busy?'暂停翻译':issues.length?'重试翻译':counts.completed?'继续翻译':scope==='document'?'开始处理':'开始翻译'}</span>
      </button>}
    </div>
    {issues.length>0&&<div className="research-translation-issue" role="status">{issues.join(' · ')}
      {canConfirmBlank&&<button type="button" onClick={()=>void confirmBlank()}>确认本页无可译文字</button>}
    </div>}
    <button type="button" className="research-translation-reparse-action" aria-label="重新解析翻译全文" disabled={busy||loading||preparingSource} onClick={()=>{setTaskOpen(false);setConfirmReparse(true);}}><RefreshCw size={15}/>重新解析翻译全文</button>
    </PopoverContent>
  </Popover><AlertDialog open={confirmReparse} onOpenChange={setConfirmReparse}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>重新解析并翻译全文？</AlertDialogTitle><AlertDialogDescription>将在后台重新识别这篇论文，并使用科研预处理模型翻译全文、整理图文，可能产生接口费用。旧译文会保留到新段落成功返回；失败或取消时，未完成段落继续显示旧译文。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={()=>{void runBackground(true);}}>重新解析翻译</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog></>;
}
