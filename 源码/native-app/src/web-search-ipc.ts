import {invoke,isTauri} from '@tauri-apps/api/core';
import {previewAgentRpc,supportsPreviewProvider} from './preview-agent-ipc';
import type {ReadingWebRequest,ReadingWebWireResult} from '../../lib/reading-web-search-types';

/** Independent retrieval, not an agent tool or a model completion. */
export async function requestReadingWeb(body:ReadingWebRequest, signal?:AbortSignal):Promise<ReadingWebWireResult>{
  signal?.throwIfAborted();
  const requestId=crypto.randomUUID(),native=isTauri();
  if(!native&&!supportsPreviewProvider())throw new Error('web-search-unavailable');
  const stop=()=>{void (native?invoke('provider_cancel',{requestId}):previewAgentRpc('cancel',{requestId})).catch(()=>{});};
  signal?.addEventListener('abort',stop,{once:true});
  try{
    signal?.throwIfAborted();
    const result=native?await invoke<ReadingWebWireResult>('provider_web_request',{requestId,body}):await previewAgentRpc<ReadingWebWireResult>('web-request',{requestId,body},undefined,signal);
    signal?.throwIfAborted();return result;
  }finally{signal?.removeEventListener('abort',stop);}
}
