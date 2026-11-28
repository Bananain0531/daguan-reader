import type {AIConnection} from './local-assist/connections';
import type {ProviderActivity} from './local-assist/provider-activity';

export type ResearchActivityEntry={id:string;kind:'stage'|'summary';text:string};
export type ResearchActivityTrace={model:string;connection:Pick<AIConnection,'kind'|'id'|'name'|'model'>;entries:ResearchActivityEntry[]};
const maxEntries=24,maxText=8000,maxTotal=24000;
const clean=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'');

/** Only public provider summaries and actual request stages enter this record. */
export function appendResearchActivity(trace:ResearchActivityTrace,event:ProviderActivity):ResearchActivityTrace {
  if(!event||!['stage','summary'].includes(event.kind)||typeof event.id!=='string'||typeof event.text!=='string')return trace;
  const id=event.id.slice(0,160),index=trace.entries.findIndex(entry=>entry.id===id&&entry.kind===event.kind);
  const text=clean((event.operation==='append'&&index>=0?trace.entries[index].text:'')+event.text).slice(0,maxText);
  if(!text.trim()||index>=0&&trace.entries[index].text===text)return trace;
  let entries=[...trace.entries];const entry:ResearchActivityEntry={id,kind:event.kind,text};
  if(index<0)entries.push(entry);else entries[index]=entry;
  entries=entries.slice(-maxEntries);
  while(entries.length>1&&entries.reduce((sum,item)=>sum+item.text.length,0)>maxTotal)entries.shift();
  return {...trace,entries};
}

export function restoreResearchActivity(value:unknown):ResearchActivityTrace|undefined {
  if(!value||typeof value!=='object')return;
  const v=value as ResearchActivityTrace,c=v.connection;
  if(typeof v.model!=='string'||!c||!['codex','kimi','deepseek','openai'].includes(c.kind)||!Array.isArray(v.entries))return;
  if(![c.id,c.name,c.model].every(item=>typeof item==='string'))return;
  let result:ResearchActivityTrace={model:v.model.slice(0,240),connection:{kind:c.kind,id:c.id.slice(0,120),name:c.name.slice(0,240),model:c.model.slice(0,240)},entries:[]};
  for(const entry of v.entries.slice(-maxEntries))result=appendResearchActivity(result,{...entry,operation:'replace'});
  return result;
}
