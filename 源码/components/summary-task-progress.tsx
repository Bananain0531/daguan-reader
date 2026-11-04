"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import type {SummaryProgress} from '@/lib/summary-progress';

export default function SummaryTaskProgress({progress,onPause}:{progress:SummaryProgress|null;onPause:()=>void}){
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{if(progress?.phase!=='waiting'){setSeconds(0);return;}const deadline=Date.now()+progress.retryAfterMs,update=()=>setSeconds(Math.max(0,Math.ceil((deadline-Date.now())/1000)));update();const timer=setInterval(update,1000);return()=>clearInterval(timer);},[progress]);
  return <div className="summary-task-progress" aria-live="polite">
    <p role="status">{progress?progress.phase==='waiting'?(progress.background?progress.message:seconds>0?`正在等待调用额度，约 ${seconds} 秒后自动继续。`:'正在继续处理总结…'):progress.message:'正在准备正文并读取已保存的分段笔记…'}</p>
    {progress&&progress.phase!=='searching'&&<><small>分段笔记：{progress.completed} / {progress.total} 已完成{progress.phase==='merging'?' · 正在合并总结':''}</small><progress max={progress.total} value={progress.completed} aria-label="正文分段笔记进度"/></>}
    <Button variant="outline" size="sm" disabled={!progress} onClick={onPause}>暂停总结</Button>
    <small>{progress?.background?'关闭页面后后台仍会继续；主动暂停后可从已保存的笔记接着处理。':'再次生成时复用已保存的笔记。'}</small>
  </div>;
}
