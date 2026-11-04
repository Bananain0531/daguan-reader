// Only a revision invalidation crosses tabs. Each receiving tab reloads its
// authenticated connection; credentials and endpoint details stay off-channel.
export const AI_CONNECTION_CHANGED='transight-ai-connection-changed';
export const AI_CONNECTION_REFRESH='transight-ai-connection-refresh';
// Worker modules are evaluated outside a request, where random sources are
// unavailable. A tab identity is needed only when browser messaging starts.
let senderId:string|undefined;
function browserSenderId(){return senderId ||= globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2);}
const channelName=(owner:string)=>`transight-ai-provider:${owner}`;
export function notifyAIConnectionRevision(owner:string|undefined,revision:string|undefined){
  if(typeof window==='undefined'||!owner||!revision||typeof BroadcastChannel==='undefined')return;
  try{const id=browserSenderId(),channel=new BroadcastChannel(channelName(owner));channel.postMessage({kind:'changed',revision,senderId:id});channel.close();}catch{}
}
export function watchAIConnectionRevision(owner:string|undefined,changed:()=>void){
  if(typeof window==='undefined'||!owner||typeof BroadcastChannel==='undefined')return()=>{};
  try{const id=browserSenderId(),channel=new BroadcastChannel(channelName(owner));channel.onmessage=event=>{const value=event.data;if(value?.senderId!==id&&value?.kind==='changed'&&typeof value.revision==='string'&&value.revision.length<=160)changed();};return()=>channel.close();}catch{return()=>{};}
}
export function refreshAIConnectionOnConflict(error:unknown){
  if(typeof window!=='undefined'&&error&&typeof error==='object'&&'status' in error&&error.status===409)window.dispatchEvent(new Event(AI_CONNECTION_REFRESH));
}
