import {Channel, invoke, isTauri} from '@tauri-apps/api/core';
import type {AIConnection,AgentModel} from '../../lib/local-assist/connections';
import {previewAgentRpc,supportsPreviewAgent,supportsPreviewProvider} from './preview-agent-ipc';
import type {ProviderActivity} from '../../lib/local-assist/provider-activity';

export type CompletionImage = {context: string; dataUrl: string};
export type ProviderBalance = {
  isAvailable: boolean;
  balanceInfos: {
    currency: 'CNY' | 'USD';
    totalBalance: string;
    grantedBalance: string;
    toppedUpBalance: string;
  }[];
};

export type CompletionRequest = {
  /** Only explicit background book preprocessing has the longer provider deadline. */
  task?: 'preprocess';
  connection?: AIConnection;
  model: string;
  system: string;
  prompt: string;
  images: CompletionImage[];
  thinking: boolean;
  stream: boolean;
};

export type ProviderEvent =
  | {type: 'started'}
  | {type: 'headers'; status: number; contentType: string; retryAfter: string | null; requestId: string | null}
  | {type: 'chunk'; bytes: number[]}
  | ({type: 'activity'} & ProviderActivity)
  | {type: 'finished'; error: string | null};

export const supportsProviderKeyStorage = () => isTauri() || supportsPreviewProvider();
export const supportsAgentConnections = (kind='codex') => isTauri() || supportsPreviewAgent(kind);

const privateEdition = import.meta.env?.MODE === 'huacan' || import.meta.env?.MODE === 'zhidu';
const editionOptOut = import.meta.env?.MODE === 'zhidu' ? 'daguan.zhidu.ai.disabled' : 'daguan.huacan.ai.disabled';

function useEditionPreset() {
  return privateEdition && localStorage.getItem(editionOptOut) !== '1';
}

export async function providerKeyStatus(profile='deepseek') {
  return isTauri() ? invoke<boolean>('provider_key_status', {profile,useEditionPreset: profile==='deepseek'&&useEditionPreset()}) : supportsPreviewProvider() ? previewAgentRpc<boolean>('key-status',{profile}) : false;
}

export async function providerBalance() {
  if (!supportsProviderKeyStorage()) throw 'native-required';
  return isTauri() ? invoke<ProviderBalance>('provider_balance', {useEditionPreset: useEditionPreset()}) : previewAgentRpc<ProviderBalance>('balance',{});
}

export async function providerKeySave(key: string,profile='deepseek') {
  if (!supportsProviderKeyStorage()) throw 'native-required';
  if(isTauri())await invoke('provider_key_save', {key,profile});else await previewAgentRpc<void>('key-save',{key,profile});
}

export async function providerKeyRemove(profile='deepseek') {
  if (!supportsProviderKeyStorage()) throw 'native-required';
  if(isTauri())await invoke('provider_key_remove',{profile});else await previewAgentRpc<void>('key-remove',{profile});
  if (privateEdition&&profile==='deepseek') localStorage.setItem(editionOptOut, '1');
}

export function startProviderRequest(requestId: string, body: CompletionRequest, receive: (event: ProviderEvent) => void) {
  if (!isTauri()) {
    if (!supportsPreviewProvider() || body.connection && !['codex','kimi','openai'].includes(body.connection.kind)) return Promise.reject('native-required');
    return previewAgentRpc<void,ProviderEvent>('request',{requestId,body},receive);
  }
  const onEvent = new Channel<ProviderEvent>();
  onEvent.onmessage = receive;
  return invoke<void>('provider_request', {requestId, body, onEvent, useEditionPreset: useEditionPreset()});
}

export function cancelProviderRequest(requestId: string) {
  if (!isTauri()) return supportsPreviewAgent() ? previewAgentRpc<void>('cancel',{requestId}) : Promise.resolve();
  return invoke<void>('provider_cancel', {requestId});
}

export type AgentStatus={installed:boolean;authenticated:boolean;models:AgentModel[]};
export type AgentLoginEvent={type:'link';url:string;code:string|null}|{type:'finished';error:string|null};
export const providerAgentStatus=(kind:string,model?:string)=>isTauri()?invoke<AgentStatus>('provider_agent_status',{kind,model}):supportsPreviewAgent(kind)?previewAgentRpc<AgentStatus>('agent-status',{kind,model}):Promise.resolve({installed:false,authenticated:false,models:[]} as AgentStatus);
export const providerAgentLogout=(kind:string)=>isTauri()?invoke<void>('provider_agent_logout',{kind}):supportsPreviewAgent(kind)?previewAgentRpc<void>('agent-logout',{kind}):Promise.reject('native-required');
export function providerAgentLogin(kind:string,requestId:string,receive:(event:AgentLoginEvent)=>void){
  if(!isTauri())return supportsPreviewAgent(kind)?previewAgentRpc<void,AgentLoginEvent>('agent-login',{kind,requestId},receive):Promise.reject('native-required');
  const onEvent=new Channel<AgentLoginEvent>();onEvent.onmessage=receive;return invoke<void>('provider_agent_login',{kind,requestId,onEvent});
}
export async function providerAgentOpenUrl(kind:string,url:string){
  if(isTauri())return invoke<void>('provider_agent_open_url',{kind,url});
  const target=new URL(url);
  const install=kind==='codex'&&url==='https://developers.openai.com/codex/cli/'||kind==='kimi'&&url==='https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html';
  const hosts=kind==='codex'?['auth.openai.com','chatgpt.com']:kind==='kimi'?['auth.kimi.com','auth.kimi.ai','www.kimi.com','www.kimi.ai']:[];
  if(!supportsPreviewAgent(kind)||target.protocol!=='https:'||target.username||target.password||(!install&&!hosts.includes(target.hostname)))throw 'invalid-request';
  window.open(url,'_blank','noopener,noreferrer');
}
