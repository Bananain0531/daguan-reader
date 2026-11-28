import {ChevronDown} from 'lucide-react';
import type {ResearchDocumentProgress} from '@/lib/research-document-client';
import type {ResearchActivityTrace} from '@/lib/research-activity-trace';
import {ModelMark} from './model-mark';
import './research-thinking-status.css';

export function ResearchThinkingStatus({trace,pending,progress,outcome}:{
  trace:ResearchActivityTrace;
  pending:boolean;
  progress?:ResearchDocumentProgress;
  outcome?:'failed'|'cancelled';
}) {
  const reading=progress?.phase==='reading'||progress?.phase==='preparing';
  const summaries=trace.entries.filter(entry=>entry.kind==='summary');
  const latest=trace.entries.at(-1);
  const label=pending?(reading?progress.phase==='preparing'?'正在准备文献…':'正在阅读文献…':latest?.kind==='summary'?'正在思考…':latest?.text||'正在等待模型…')
    :outcome==='cancelled'?'已停止':outcome==='failed'?'处理未完成':summaries.length?'思考摘要':'处理记录';
  const pageCount=pending&&reading&&progress.total>0?`${Math.min(progress.completed,progress.total)} / ${progress.total} 页`:'';
  return <details className="research-thinking-status" data-pending={pending||undefined}>
    <summary title={trace.model}>
      <span className="research-thinking-mark" aria-hidden="true"><ModelMark kind={trace.connection.kind} connection={trace.connection} size={16}/></span>
      <span className="research-thinking-label" role={pending?'status':undefined} aria-label={`${trace.model}：${label}${pageCount}`}>{label}</span>
      {pageCount&&<span className="research-thinking-pages" aria-hidden="true">{pageCount}</span>}
      <ChevronDown className="research-thinking-chevron" size={13}/>
    </summary>
    <div className="research-thinking-details">
      {trace.entries.map(entry=><p key={entry.kind+entry.id} className={entry.kind==='summary'?'research-thinking-summary':'research-thinking-stage'}>{entry.text}</p>)}
    </div>
  </details>;
}
