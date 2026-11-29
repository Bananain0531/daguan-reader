import {z} from 'zod/v3';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH,notifyAIConnectionRevision} from '../ai-connection-events';
import {activeLocalWorkspace} from '../local-data/database';

// Official catalogs may add effort values; accept only a bounded identifier and
// offer only the values reported for the selected model.
export const reasoningSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
export type ReasoningEffort = z.infer<typeof reasoningSchema>;
export const connectionSchema = z.object({
  id:z.string().regex(/^[a-z0-9-]{1,48}$/), kind:z.enum(['deepseek','openai','codex','kimi']),
  name:z.string().trim().min(1).max(60), endpoint:z.string().max(500),
  model:z.string().regex(/^[A-Za-z0-9._:/+@-]{1,120}$/),
  vision:z.boolean(), jsonMode:z.boolean(), reasoningEffort:reasoningSchema.default('default'),
}).strict();
export type AIConnection = z.infer<typeof connectionSchema>;
export type AgentModel = {id:string; name:string; efforts:string[]; vision:boolean};
export const aiSelectionScopes=['translation','english-chat','chinese-chat','research-chat','english-preprocess','chinese-preprocess','research-preprocess'] as const;
export type AISelectionScope=typeof aiSelectionScopes[number];
export const connectionPresets:AIConnection[] = [
  {id:'deepseek',kind:'deepseek',name:'DeepSeek',endpoint:'https://api.deepseek.com/chat/completions',model:'deepseek-flash',vision:true,jsonMode:true,reasoningEffort:'default'},
  {id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:'default',vision:false,jsonMode:false,reasoningEffort:'default'},
  {id:'kimi',kind:'kimi',name:'Kimi Code',endpoint:'',model:'default',vision:false,jsonMode:false,reasoningEffort:'default'},
  {id:'doubao',kind:'openai',name:'豆包 · 火山方舟',endpoint:'https://ark.cn-beijing.volces.com/api/v3/chat/completions',model:'your-model-id',vision:false,jsonMode:true,reasoningEffort:'default'},
];
const key='daguan:device-ai-connections:v2';
const choiceSchema=connectionSchema.pick({model:true,vision:true,jsonMode:true,reasoningEffort:true});
type AIModelChoice=z.infer<typeof choiceSchema>;
const scopeSchema=z.object({active:z.string().max(48),choices:z.record(choiceSchema).refine(value=>Object.keys(value).length<=20)});
type AIScopeChoices=z.infer<typeof scopeSchema>;
const stateSchema=z.object({active:z.string(),connections:z.array(connectionSchema).max(20),selections:z.object({translation:scopeSchema.optional(),'english-chat':scopeSchema.optional(),'chinese-chat':scopeSchema.optional(),'research-chat':scopeSchema.optional(),'english-preprocess':scopeSchema.optional(),'chinese-preprocess':scopeSchema.optional(),'research-preprocess':scopeSchema.optional()}).optional()});
const legacyStateSchema=stateSchema.omit({selections:true});
type ConnectionState={active:string;connections:AIConnection[];selections:Record<AISelectionScope,AIScopeChoices>};
const choiceOf=(c:AIConnection):AIModelChoice=>({model:c.model,vision:c.vision,jsonMode:c.jsonMode,reasoningEffort:c.reasoningEffort});
function normalizedState(state:z.infer<typeof stateSchema>):ConnectionState {
  const fallback=state.connections.find(c=>c.id===state.active)||state.connections[0]||connectionPresets[0];
  const choices=Object.fromEntries(state.connections.map(c=>[c.id,choiceOf(c)]));
  if(!choices[fallback.id])choices[fallback.id]=choiceOf(fallback);
  const selections=Object.fromEntries(aiSelectionScopes.map(scope=>[scope,state.selections?.[scope]||{active:fallback.id,choices:{...choices}}])) as Record<AISelectionScope,AIScopeChoices>;
  // Existing libraries inherit the corresponding chat choice once. Every save
  // persists all scopes before changing one, so subsequent choices stay separate.
  for(const shelf of ['english','chinese','research'] as const){
    const scope=`${shelf}-preprocess` as const;
    if(!state.selections?.[scope]){
      const source=selections[`${shelf}-chat`];
      selections[scope]={active:source.active,choices:{...source.choices}};
    }
  }
  return {active:selections.translation.active,connections:state.connections,selections};
}
const catalogs=new Map<string,AgentModel[]>();
export function readConnections():ConnectionState {
  try {const raw=JSON.parse(localStorage.getItem(key)||'null'),parsed=stateSchema.safeParse(raw);if(parsed.success)return normalizedState(parsed.data);const legacy=legacyStateSchema.safeParse(raw);if(legacy.success)return normalizedState(legacy.data);}catch{}
  return normalizedState({active:'deepseek',connections:[connectionPresets[0]]});
}
function scopedConnection(state:ConnectionState,id:string,scope:AISelectionScope):AIConnection {
  const base=state.connections.find(c=>c.id===id)||connectionPresets.find(c=>c.id===id)||connectionPresets[0];
  return {...base,...state.selections[scope].choices[base.id]};
}
export function activeConnection(scope:AISelectionScope='translation'):AIConnection {const s=readConnections();return scopedConnection(s,s.selections[scope].active,scope);}
export function savedConnection(id:string,scope:AISelectionScope='translation'):AIConnection {return scopedConnection(readConnections(),id,scope);}
/** Per-provider remembered models remain selectable when a different scope
 * changes its default. No credential is duplicated into these choices. */
export function savedModelChoices(id:string):AIConnection[] {const state=readConnections(),values=[...aiSelectionScopes.map(scope=>scopedConnection(state,id,scope))];return values.filter((c,index)=>values.findIndex(other=>other.model===c.model)===index);}
export function saveConnection(connection:AIConnection,scope:AISelectionScope='translation') {
  const next=connectionSchema.parse(connection),state=readConnections();
  const previous=connectionRevision(scopedConnection(state,state.selections.translation.active,'translation'));
  // Normalize all existing choices before editing any one of them. The first
  // save therefore cannot silently replace another shelf's legacy selection.
  const frozen=Object.fromEntries(aiSelectionScopes.map(name=>[name,{...state.selections[name],choices:{...state.selections[name].choices,[next.id]:state.selections[name].choices[next.id]||choiceOf(next)}}])) as Record<AISelectionScope,AIScopeChoices>;
  const selections={...frozen,[scope]:{active:next.id,choices:{...frozen[scope].choices,[next.id]:choiceOf(next)}}};
  const updated={active:selections.translation.active,connections:[...state.connections.filter(c=>c.id!==next.id),next],selections};
  stateSchema.parse(updated);
  localStorage.setItem(key,JSON.stringify(updated));
  if(typeof window==='undefined')return;
  window.dispatchEvent(new CustomEvent(AI_CONNECTION_REFRESH,{detail:{scope}}));
  // Chat choices do not invalidate translation jobs or broadcast a new global
  // translation identity. A shared endpoint change still refreshes its users.
  if(previous===connectionRevision(scopedConnection(updated,updated.active,'translation')))return;
  void import('./connection').then(async ({localConnectionInfo,clearAgentStatus})=>{clearAgentStatus();const owner=activeLocalWorkspace();const detail=await localConnectionInfo(owner);window.dispatchEvent(new CustomEvent(AI_CONNECTION_CHANGED,{detail}));notifyAIConnectionRevision(owner,detail.revision);}).catch(()=>window.dispatchEvent(new Event(AI_CONNECTION_REFRESH)));
}
export const isAgentConnection=(c:AIConnection)=>c.kind==='codex'||c.kind==='kimi';
export function connectionRevision(c:AIConnection){const value=JSON.stringify([c.kind,c.id,c.endpoint,c.model,c.vision,c.jsonMode,c.reasoningEffort]);let a=2166136261,b=5381;for(const char of value){a=Math.imul(a^char.charCodeAt(0),16777619);b=Math.imul(b,33)^char.charCodeAt(0);}return `${c.kind}-v2:${(a>>>0).toString(16)}${(b>>>0).toString(16)}`;}
export function rememberAgentModels(kind:string,models:AgentModel[]) {const changed=JSON.stringify(catalogs.get(kind))!==JSON.stringify(models);catalogs.set(kind,models);if(changed&&typeof window!=='undefined')window.dispatchEvent(new Event(AI_CONNECTION_REFRESH));}
export function getAgentModels(kind:string) {return catalogs.get(kind)||[];}
const labels:Record<string,string>={default:'默认',off:'关闭',none:'关闭',on:'开启',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'更高',max:'最高',ultra:'极高'};
export function getReasoningOptions(c:AIConnection) {
  const models=getAgentModels(c.kind);
  const modelEfforts=(models.find(m=>m.id===c.model)||(c.model==='default'?models[0]:undefined))?.efforts;
  const efforts=c.kind==='deepseek'||c.kind==='openai'?['low','medium','high']:(modelEfforts?.length?modelEfforts:['low','medium','high']);
  return ['default',...efforts.filter((v,i,a)=>v!=='default'&&v!=='off'&&v!=='none'&&a.indexOf(v)===i&&reasoningSchema.safeParse(v).success)].map(value=>({value:value as ReasoningEffort,label:labels[value]||value}));
}
export function setReasoningEffort(value:string,scope:AISelectionScope='translation') {
  const c=activeConnection(scope);if(!getReasoningOptions(c).some(o=>o.value===value))return;
  saveConnection({...c,reasoningEffort:reasoningSchema.parse(value)},scope);
}
