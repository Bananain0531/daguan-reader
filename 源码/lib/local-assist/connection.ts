import {activeLocalWorkspace} from '../local-data/database';
import type {DeepSeekConfig} from '../deepseek-client';
import {providerKeyStatus,providerAgentStatus,type AgentStatus} from '../../native-app/src/provider-ipc';
import {nativeCompletion,providerError} from './provider';
import {DEEPSEEK_MODEL,readAISettings,settingsRevision,type AISettings} from './settings';
import {activeConnection,connectionRevision,isAgentConnection,rememberAgentModels,type AIConnection,type AISelectionScope} from './connections';
import type {ProviderActivity} from './provider-activity';

/** In-memory task configuration only; credentials stay in the native provider. */
export type AssistModelSnapshot=Readonly<{workspace:string;scope:AISelectionScope;connection:AIConnection;settings:AISettings}>;
export async function captureAssistModelSnapshot(workspace:string,scope:AISelectionScope):Promise<AssistModelSnapshot>{
  const connection={...activeConnection(scope)};
  const settings=structuredClone(await readAISettings(workspace));
  return Object.freeze({workspace,scope,connection:Object.freeze(connection),settings});
}

const statuses=new Map<string,{until:number;value:Promise<AgentStatus>}>();
export function clearAgentStatus(){statuses.clear();}
export function agentConnectionStatus(kind:string,model=activeConnection().model){const cacheKey=kind+':'+model,cached=statuses.get(cacheKey);if(cached&&cached.until>Date.now())return cached.value;const value=providerAgentStatus(kind,model).then(status=>{rememberAgentModels(kind,status.models);return status;}).catch(error=>{statuses.delete(cacheKey);throw error;});statuses.set(cacheKey,{until:Date.now()+30000,value});return value;}
function localRevision(c:AIConnection,settings:AISettings){return c.kind==='deepseek'?settingsRevision({...settings,thinking:c.reasoningEffort==='default'?settings.thinking:c.reasoningEffort!=='off'}):connectionRevision(c)+':'+settingsRevision(settings);}
export function assistSnapshotRevision(snapshot:AssistModelSnapshot){return localRevision(snapshot.connection,snapshot.settings);}
export async function cachedLocalConnection(workspace=activeLocalWorkspace(),scope:AISelectionScope='translation') {const c=activeConnection(scope);return {profileId:c.id,revision:localRevision(c,await readAISettings(workspace))};}
export async function localConnectionInfo(workspace=activeLocalWorkspace(),signal?:AbortSignal|null,scope:AISelectionScope='translation',snapshot?:AssistModelSnapshot){
  signal?.throwIfAborted();if(snapshot&&snapshot.workspace!==workspace)throw new Error('AI 配置不属于当前资料库。');
  const settings=snapshot?.settings??await readAISettings(workspace),c=snapshot?.connection??activeConnection(scope);
  const configured=await (isAgentConnection(c)?agentConnectionStatus(c.kind,c.model).then(s=>s.authenticated):providerKeyStatus(c.id)).catch(error=>{throw providerError(error)});
  signal?.throwIfAborted();return {source:'custom' as const,service:c.kind,configured,hasKey:configured,keyHint:configured?'••••••••':undefined,model:c.kind==='deepseek'?settings.model:c.model,baseUrl:c.endpoint||undefined,revision:localRevision(c,settings),visionModel:c.vision?(c.kind==='deepseek'?DEEPSEEK_MODEL:c.model):undefined};
}
export async function localProviderConfig(workspace:string,task:string,bookId?:string,snapshot?:AISettings,onActivity?:(activity:ProviderActivity)=>void,scope:AISelectionScope='translation',modelSnapshot?:AssistModelSnapshot):Promise<DeepSeekConfig>{
  if(modelSnapshot&&modelSnapshot.workspace!==workspace)throw new Error('AI 配置不属于当前资料库。');
  const settings=modelSnapshot?.settings??snapshot??await readAISettings(workspace),c:AIConnection={...(modelSnapshot?.connection??activeConnection(scope))};
  const revision=localRevision(c,settings),logicalTaskId=crypto.randomUUID();
  return {owner:workspace,model:c.kind==='deepseek'?settings.model:c.model,revision,cacheIdentity:revision,provider:'custom',url:c.endpoint,service:c.kind,
    ...(task==='preprocess'?{task:'preprocess' as const}:{}),
    thinking:c.reasoningEffort==='default'?settings.thinking:!['off','minimal','low'].includes(c.reasoningEffort),visionRevision:revision,
    request:(body,signal)=>nativeCompletion({...body,...(c.kind==='deepseek'?{}:{connection:c})},signal,{workspace,settings,task,bookId,logicalTaskId,connection:c,onActivity}),
  };
}
