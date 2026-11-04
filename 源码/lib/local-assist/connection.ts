'use client';
import {localGet,localSet,activeLocalWorkspace} from '../local-data/database';
import type {AccountAIConnection} from '../ai-connection-types';
import {readerJSON} from '../reader-json';
let account:string|null|undefined;
const identityKey='ai:server-connection-identity';
export async function cachedLocalConnection(workspace=activeLocalWorkspace()){return await localGet<{profileId:string;revision:string}|null>(workspace,identityKey)||undefined;}
function clearLegacyKeys(){if(typeof sessionStorage==='undefined')return;for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key?.startsWith('transight-ai-key:'))sessionStorage.removeItem(key);}}
export function setLocalAIAccount(value:string|null){account=value;clearLegacyKeys();}
export async function localConnectionInfo(workspace=activeLocalWorkspace(),signal?:AbortSignal|null):Promise<AccountAIConnection>{
 clearLegacyKeys();signal?.throwIfAborted();
 let data:Record<string,unknown>;
 try{data=await readerJSON(await fetch('/api/analysis/provider',{cache:'no-store',signal}),'AI 接口设置暂时无法读取，请重试。');}
 catch(error){signal?.throwIfAborted();if(error instanceof TypeError)throw new Error('AI 服务暂时无法连接，请检查网络后重试。');throw error;}
 signal?.throwIfAborted();
 const connection=data.connection as AccountAIConnection|undefined;
 if(!connection||!['platform','custom'].includes(connection.source)||typeof connection.configured!=='boolean'||typeof connection.model!=='string'||!connection.model||typeof connection.revision!=='string'||!connection.revision)throw Object.assign(new Error('AI 接口设置返回无效，请重试。'),{status:502});
 await localSet(workspace,identityKey,connection.source==='custom'?{profileId:connection.service||'generic',revision:connection.revision}:null);
 signal?.throwIfAborted();return connection;
}
export async function getLocalConnection(workspace?:string,signal?:AbortSignal|null){const profile=await localConnectionInfo(workspace,signal);return profile.source==='custom'?{profileId:profile.service||'generic',revision:profile.revision}:undefined;}
export async function withLocalConnection<T extends object>(payload:T,owner=activeLocalWorkspace(),signal?:AbortSignal|null){return {...payload,connection:await getLocalConnection(owner,signal)};}
export async function connectionRequest(url:string,init?:RequestInit):Promise<Response>{clearLegacyKeys();const headers=new Headers(init?.headers);if(account)headers.set('X-Reading-Owner',account);const response=await fetch(url,{...init,headers});if(response.ok&&init?.method&&init.method!=='GET')await localConnectionInfo(undefined,init.signal);return response;}
