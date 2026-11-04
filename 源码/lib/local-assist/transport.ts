import {beginUpdateSensitiveActivity} from '../app-update/activity';
import {withLocalConnection,localConnectionInfo,cachedLocalConnection} from './connection';
import {localGet,localSet,activeLocalWorkspace} from '../local-data/database';
import {hashContent} from '../content-index';
import {defaultAnalysisSettings,analysisSettingsSchema} from '../analysis-types';
export async function localAssistSettingsRequest(url:string,init?:RequestInit,owner=activeLocalWorkspace()):Promise<Record<string,unknown>>{
 const connection=await localConnectionInfo(owner,init?.signal);
 if(url==='/api/analysis/provider')return {connection};
 if(url==='/api/analysis/settings'){
  if(init?.method==='PUT'){const settings=analysisSettingsSchema.parse(JSON.parse(String(init.body)));await localSet(owner,'assist:settings',settings);return {settings,connection};}
  return {settings:await localGet(owner,'assist:settings')||defaultAnalysisSettings,connection};
 }
 throw new Error('旧云端任务已停用，请重新发起本地分析。');
}
/** Keep the low-priority scheduler paused until the actual response is consumed. */
export async function assistFetch(payload:Record<string,unknown>,init:RequestInit={},owner=activeLocalWorkspace()){
 const releaseUpdate=payload.task==='preprocess'?beginUpdateSensitiveActivity():()=>{};
 const interactive=payload.task!=='preprocess'&&payload.task!=='research-identity';
 if(interactive&&typeof window!=='undefined')window.dispatchEvent(new Event('transight-assist-start'));
 let ended=false;const finish=()=>{if(ended)return;ended=true;releaseUpdate();if(interactive&&typeof window!=='undefined')window.dispatchEvent(new Event('transight-assist-end'));};
 try{init.signal?.throwIfAborted();const cacheable=['reading','dictionary'].includes(String(payload.task));
  const identity=await cachedLocalConnection(owner)||{};
  let cacheKey=cacheable?'assist:result:'+await hashContent({...payload,stream:false,connection:identity}):null;
  if(cacheKey){const cached=await localGet<{result:Record<string,unknown>}>(owner,cacheKey);init.signal?.throwIfAborted();if(cached?.result){finish();return Response.json({result:{...cached.result,cached:true}});}}
  const wire=await withLocalConnection(payload,owner,init.signal);
  cacheKey=cacheable?'assist:result:'+await hashContent({...payload,stream:false,connection:wire.connection||{}}):null;
  if(cacheKey){const cached=await localGet<{result:Record<string,unknown>}>(owner,cacheKey);init.signal?.throwIfAborted();if(cached?.result){finish();return Response.json({result:{...cached.result,cached:true}});}}
  init.signal?.throwIfAborted();
  const response=await fetch('/api/assist/v2',{...init,method:'POST',headers:{'Content-Type':'application/json',...(payload.stream===true?{'x-transight-assist-stream':'1'}:{})},body:JSON.stringify(wire)});
  if(!response.body){finish();return response;}const reader=response.body.getReader();
  const decoder=new TextDecoder();let saved='',bytes=0;
  const save=()=>{if(!cacheKey||!response.ok||bytes>1000000)return;try{let final:Record<string,unknown>|undefined;for(const line of saved.split('\n'))if(line.trim()){const value=JSON.parse(line) as Record<string,unknown>;if(value.result)final=value;}if(final?.result)void localSet(owner,cacheKey,{result:final.result}).catch(()=>{});}catch{}};
  const body=new ReadableStream<Uint8Array>({async pull(controller){try{const next=await reader.read();if(next.done){saved+=decoder.decode();save();finish();controller.close();}else {if(cacheKey&&bytes<=1000000){bytes+=next.value.byteLength;saved+=decoder.decode(next.value,{stream:true});}controller.enqueue(next.value);}}catch(error){finish();controller.error(error);}},async cancel(){finish();await reader.cancel();}});
  return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
 }catch(error){finish();throw error;}
}
