import {useEffect,useState} from 'react';
import {BookOpenCheck,LoaderCircle} from 'lucide-react';
import {activeLocalWorkspace,subscribeLocalData} from '@/lib/local-data/database';
import {preprocessTasks,resumeInterruptedPreprocessing} from '@/lib/local-assist/preprocessing';
import {listBookLocalIndexTasks,resumeInterruptedLocalIndexes,subscribeBookLocalIndex} from '@/lib/local-assist/book-local-index';
import './preprocess-button.css';

export function useBackgroundProcessingSummary(ownerId?:string,enabled=true){
  const [summary,setSummary]=useState<{activeCount:number;badgeText:string}>({activeCount:0,badgeText:''});
  useEffect(()=>{
    if(!enabled)return;
    let live=true;
    const owner=ownerId||activeLocalWorkspace();
    const refresh=async()=>{
      try{
        const [aiTasks,localTasks]=await Promise.all([
          preprocessTasks(owner).catch(()=>[]),
          listBookLocalIndexTasks(owner).catch(()=>[]),
        ]);
        if(!live)return;
        const runningAI=aiTasks.filter(t=>t&&(t.status==='running'||t.queueId));
        const runningLocal=localTasks.filter(t=>t&&['queued','indexing','waiting-model','embedding'].includes(t.status));
        const activeCount=runningAI.length+runningLocal.length;
        let badgeText='';
        if(runningAI.length){
          const first=runningAI[0];
          badgeText=`深度 ${first.completed}/${first.total}`;
        }else if(runningLocal.length){
          const first=runningLocal[0];
          const percent=first.total?Math.round((first.completed/first.total)*100):0;
          badgeText=`普通 ${percent}%`;
        }
        setSummary({activeCount,badgeText});
      }catch{/* Ignore transient read errors. */}
    };
    let refreshTimer:ReturnType<typeof setTimeout>|undefined;
    const scheduleRefresh=()=>{
      if(refreshTimer)return;
      refreshTimer=setTimeout(()=>{refreshTimer=undefined;void refresh();},250);
    };
    void refresh();
    const resume=()=>{
      void resumeInterruptedLocalIndexes(owner).catch(()=>{});
      void resumeInterruptedPreprocessing(owner).catch(()=>{});
    };
    const resumeTimer=setTimeout(resume,4000);
    const onOnline=()=>{resume();scheduleRefresh();};
    const onPreprocess=()=>scheduleRefresh();
    window.addEventListener('online',onOnline);
    window.addEventListener('transight-preprocess-changed',onPreprocess);
    const unsubLocal=subscribeBookLocalIndex(onPreprocess);
    const unsubData=subscribeLocalData(event=>{
      if(event.workspace===owner&&(event.key.startsWith('preprocess:task:')||event.key.startsWith('local-index:task:')))scheduleRefresh();
    });
    return()=>{
      live=false;clearTimeout(resumeTimer);clearTimeout(refreshTimer);
      window.removeEventListener('online',onOnline);
      window.removeEventListener('transight-preprocess-changed',onPreprocess);
      unsubLocal();unsubData();
    };
  },[ownerId,enabled]);
  return summary;
}

export function PreprocessButton({inReader = false, disabled = false, research = false, owner}: {inReader?: boolean; disabled?: boolean; research?: boolean; owner?: string}) {
  const summary = useBackgroundProcessingSummary(owner, !research && !disabled);
  const active = !research && summary.activeCount > 0;
  return <button type="button" className={`preprocess-button ${active?'is-processing':''}`} disabled={disabled}
    aria-label="AI 深度预处理" title={inReader ? '为本书进行 AI 深度预处理' : 'AI 深度预处理'} aria-haspopup="dialog"
    onClick={() => window.dispatchEvent(new Event(research ? 'transight-research-preparation' : 'transight-open-preprocessing'))}>
    {active?<LoaderCircle size={17} className="animate-spin" aria-hidden="true"/>:<BookOpenCheck size={17} aria-hidden="true"/>}<span>{inReader ? '预处理' : 'AI 深度预处理'}</span>{active&&summary.badgeText&&<small className="preprocess-button-badge" aria-hidden="true">{summary.badgeText}</small>}
  </button>;
}
