import {useEffect,useState} from 'react';
import type {ReaderBook} from '@/lib/sample-book';
import type {PreparedBook,PreprocessTask} from '@/lib/local-assist/preprocessing';
import {preprocessFailureDiagnostic} from '@/lib/local-assist/preprocessing-diagnostic';
import {readPreprocessBatchDiagnostics,type PreprocessBatchDiagnostic} from '@/lib/local-assist/preprocessing-batch-diagnostics';
import {localIndexDuration} from './book-local-index-status';

export default function PreprocessTaskDetails({task,owner,book,prepared}:{task:PreprocessTask;owner?:string;book?:ReaderBook;prepared?:PreparedBook}){
  const [opened,setOpened]=useState(false);
  const [batches,setBatches]=useState<{key:string;rows?:PreprocessBatchDiagnostic[];error?:boolean}>();
  const batchKey=JSON.stringify([owner,book?.id,task.revision,task.spec,task.updatedAt]);
  useEffect(()=>{
    if(!opened||!owner||!book||!prepared)return;
    let active=true;
    void readPreprocessBatchDiagnostics(owner,book,prepared,task).then(rows=>{if(active)setBatches({key:batchKey,rows});}).catch(()=>{if(active)setBatches({key:batchKey,error:true});});
    return()=>{active=false;};
  },[opened,owner,book,prepared,task.revision,task.spec,batchKey]);
  const timing=task.timings;
  const diagnostic=task.lastFailure&&preprocessFailureDiagnostic(task.lastFailure,task.lastFailure.elapsedMs);
  const outcome={completed:'已返回',rejected:'请求被拒绝',unknown:'结果未确认'};
  const currentBatches=batches?.key===batchKey?batches:undefined;
  return <details className="local-preprocess-details" onToggle={event=>setOpened(event.currentTarget.open)}><summary>用量与耗时</summary><div className="local-preprocess-detail-lines">
    {timing&&<>
      {timing.activeWallMs!==undefined&&(timing.completedAt!==undefined||timing.activeWallMs>0)&&<span>实际处理用时：{localIndexDuration(timing.activeWallMs)}{!timing.completedAt?'（此前记录）':''}</span>}
      <span>已完成请求累计：{localIndexDuration(timing.requestMs)}</span>
    </>}
    <span>{task.usageEstimated?'估算用量':'累计用量'}：输入 {task.input.toLocaleString()} / 输出 {task.output.toLocaleString()} tokens</span>
    {diagnostic&&<div className="local-preprocess-diagnostic" aria-label="最近一次处理诊断">
      <span>诊断：{diagnostic.code}{diagnostic.status?` · HTTP ${diagnostic.status}`:''}{diagnostic.providerStatus&&diagnostic.providerStatus!==diagnostic.status?` · 服务商 ${diagnostic.providerStatus}`:''}</span>
      <span>{outcome[diagnostic.providerOutcome]} · 本次等待 {localIndexDuration(diagnostic.elapsedMs)}</span>
    </div>}
    {opened&&owner&&book&&prepared&&<>
      {!currentBatches&&<span>正在读取待补批次…</span>}
      {currentBatches?.error&&<span>待补批次读取失败，请收起后重新展开。</span>}
      {!!currentBatches?.rows?.length&&<div className="local-preprocess-batch-diagnostics" aria-label="待补批次诊断"><strong>待补批次</strong><ul>{currentBatches.rows.map(batch=><li key={batch.batchNumber}>
        <strong>第 {batch.batchNumber} 批 · {batch.chapterTitle||`第 ${batch.chapterNumber} 章`}</strong>
        <span>{batch.status==='partial'?'部分结果已保存':'本批待补'} · {batch.attempts===null?'尝试次数未记录':`累计尝试 ${batch.attempts} 次`}</span>
        {batch.issues.map(issue=><span key={issue.code}>{issue.code} · {issue.message}</span>)}
      </li>)}</ul></div>}
    </>}
  </div></details>;
}
