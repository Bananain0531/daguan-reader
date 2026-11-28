"use client";
import {useEffect,useState} from 'react';
import {Button} from './ui/button';
import type {BookPreparationProgress} from '@/lib/book-preparation-types';
import {activeLocalWorkspace,subscribeLocalData} from '@/lib/local-data/database';
import {preprocessingTarget, preprocessTaskKey} from '@/lib/local-assist/preprocessing-target';
import {getPreprocessTask} from '@/lib/local-assist/preprocessing';
export function useBookPreparation(id:string,enabled:boolean){
  const [state,setState]=useState<{id:string;progress:BookPreparationProgress}|null>(null);
  useEffect(()=>{if(!enabled)return;let active=true;const owner=activeLocalWorkspace();const read=()=>void preprocessingTarget(owner,'english',id).then(target=>getPreprocessTask(owner,target)).then(task=>{if(!active)return;if(!task||task.status!=='running'){setState(null);return;}setState({id,progress:{status:'building',completed:task.completed,total:task.total,message:'正在本机保存深度索引，可继续阅读。',retryAfterMs:0}});});read();const stop=subscribeLocalData(event=>{if(event.workspace===owner&&(event.key===preprocessTaskKey(id)||event.key===preprocessTaskKey('english:'+id)))read();});return()=>{active=false;stop();};},[id,enabled]);
  async function retry(){window.dispatchEvent(new Event('transight-open-preprocessing'));}
  const progress=state?.id===id?state.progress:null;
  return {progress,retry};
}
export default function BookPreparationStatus({progress,onRetry,compact=false}:{progress:BookPreparationProgress|null;onRetry?:()=>void;compact?:boolean}){
  if(!progress||progress.status==='ready')return null;
  const percent=progress.total?Math.floor(progress.completed/progress.total*100):null;
  return <div className={`book-preparation ${compact?'compact':''}`} role="status"><span>{progress.status==='failed'?'检索准备未完成':percent===null?'后台检索准备中…':`检索准备 ${percent}% · ${progress.completed} / ${progress.total}`}</span>{progress.total>0&&<progress value={progress.completed} max={progress.total} aria-label="检索准备进度"/>}{!compact&&<small>{progress.message}</small>}{progress.status==='failed'&&onRetry&&<Button size="sm" variant="outline" onClick={onRetry}>重新准备</Button>}</div>;
}
