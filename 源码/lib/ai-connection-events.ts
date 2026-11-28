// Only a revision invalidation crosses tabs. Each receiving tab reloads its
// authenticated connection; credentials and endpoint details stay off-channel.
export const AI_CONNECTION_CHANGED='transight-ai-connection-changed';
export const AI_CONNECTION_REFRESH='transight-ai-connection-refresh';
export const AI_PROVIDER_KEY_CHANGED='transight-ai-provider-key-changed';
export const AI_PREPARATION_SETTLED='transight-ai-preparation-settled';
let keyChannel: BroadcastChannel | undefined;

// The native credential is shared across libraries. One channel instance per
// window avoids echoing the sender's own change back into its balance cache.
function providerKeyChannel() {
  if (!keyChannel && typeof BroadcastChannel !== 'undefined') {
    try {
      keyChannel = new BroadcastChannel(AI_PROVIDER_KEY_CHANGED);
      keyChannel.onmessage = event => {
        if (event.data === 'changed') window.dispatchEvent(new Event(AI_PROVIDER_KEY_CHANGED));
      };
    } catch { /* Local notifications still work when channels are unavailable. */ }
  }
  return keyChannel;
}
export function watchProviderKeyChanges(changed: () => void) {
  providerKeyChannel();
  window.addEventListener(AI_PROVIDER_KEY_CHANGED, changed);
  return () => window.removeEventListener(AI_PROVIDER_KEY_CHANGED, changed);
}
export function notifyProviderKeyChanged() {
  window.dispatchEvent(new Event(AI_PROVIDER_KEY_CHANGED));
  try {providerKeyChannel()?.postMessage('changed');} catch { /* The window may be closing. */ }
}
export function notifyPreparationSettled() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(AI_PREPARATION_SETTLED));
}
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
