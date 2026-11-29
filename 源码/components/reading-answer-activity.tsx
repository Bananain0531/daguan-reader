'use client';
import {ChevronDown,LoaderCircle,ListChecks} from 'lucide-react';
import type {ProviderActivity} from '@/lib/local-assist/provider-activity';
import './reading-answer-activity.css';

export type ReadingActivityEntry={id:string;kind:'stage'|'summary';text:string};

/** Only real request stages and public provider summaries enter the UI record. */
export function appendReadingActivity(entries:ReadingActivityEntry[],event:ProviderActivity):ReadingActivityEntry[]{
  if(!event||!['stage','summary'].includes(event.kind)||!['append','replace'].includes(event.operation)||
    typeof event.id!=='string'||!/^[a-zA-Z0-9:_-]{1,160}$/.test(event.id)||typeof event.text!=='string')return entries;
  const index=entries.findIndex(entry=>entry.id===event.id&&entry.kind===event.kind);
  const text=((event.operation==='append'&&index>=0?entries[index].text:'')+event.text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').slice(0,8000);
  if(!text.trim()||index===entries.length-1&&index>=0&&entries[index].text===text)return entries;
  const next=[...entries],entry={id:event.id,kind:event.kind,text};
  if(index>=0)next.splice(index,1);
  next.push(entry);
  while(next.length>24||next.length>1&&next.reduce((total,value)=>total+value.text.length,0)>24000)next.shift();
  return next;
}

export function restoreReadingActivity(value:unknown):ReadingActivityEntry[]{
  if(!Array.isArray(value))return [];
  return value.slice(-24).reduce<ReadingActivityEntry[]>((entries,event)=>event&&typeof event==='object'
    ?appendReadingActivity(entries,{...event,operation:'replace'}):entries,[]);
}

export function ReadingAnswerActivity({entries,pending=false,outcome}:{entries?:ReadingActivityEntry[];pending?:boolean;outcome?:'failed'|'cancelled'}){
  if(!entries?.length)return null;
  const latest=entries.at(-1)!;
  const label=pending?(latest.kind==='stage'?latest.text:'正在思考…')
    :outcome==='cancelled'?'已停止':outcome==='failed'?'处理未完成':'处理记录';
  return <details className="reading-answer-activity" data-pending={pending||undefined}>
    <summary><span aria-hidden="true">{pending?<LoaderCircle size={14}/>:<ListChecks size={14}/>}</span>
      <span className="reading-answer-activity-label" role={pending?'status':undefined}>{label}</span><ChevronDown size={13}/></summary>
    <div className="reading-answer-activity-entries">{entries.map(entry=><p key={entry.kind+':'+entry.id} data-kind={entry.kind}>{entry.text}</p>)}</div>
  </details>;
}
