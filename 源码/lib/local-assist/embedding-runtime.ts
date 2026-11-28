import EmbeddingWorker from '../../workers/local-embedding-worker?worker';
import {EMBEDDING_DOWNLOAD_BYTES,type EmbeddingModelState} from './embedding-model-manifest';
export {EMBEDDING_MODEL_ID,EMBEDDING_MODEL_REVISION,EMBEDDING_DIMENSIONS,LOCAL_EMBEDDING_REVISION} from './embedding-model-manifest';
export type {EmbeddingModelState} from './embedding-model-manifest';

type Options={signal?:AbortSignal};
type Waiter={resolve:(value:unknown)=>void;reject:(error:Error)=>void;cleanup:()=>void};
let worker:Worker|undefined,sequence=0,idleTimer:ReturnType<typeof setTimeout>|undefined;
const pending=new Map<number,Waiter>(),listeners=new Set<(state:EmbeddingModelState)=>void>();
let state:EmbeddingModelState={status:'idle',progress:0,downloadedBytes:0,totalBytes:EMBEDDING_DOWNLOAD_BYTES,message:'本地模型未加载'};
export const embeddingModelState=()=>state;
export function subscribeEmbeddingModel(listener:(state:EmbeddingModelState)=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
function update(value:EmbeddingModelState){state=value;for(const listener of listeners)try{listener(value);}catch{/* Status observers cannot stop indexing. */}}
function stopped(){return new DOMException('本地模型任务已停止','AbortError');}
function destroy(reason?:Error){
  if(idleTimer)clearTimeout(idleTimer);idleTimer=undefined;
  worker?.terminate();worker=undefined;
  for(const waiter of pending.values()){waiter.cleanup();waiter.reject(reason??stopped());}pending.clear();
}
function idle(){
  if(idleTimer)clearTimeout(idleTimer);
  if(pending.size)return;
  // Keep a short warm window for queries, but do not leave the model resident after reading.
  idleTimer=setTimeout(()=>{if(!pending.size){destroy();update({...state,status:'idle',message:'本地模型已释放，索引已保留',error:undefined});}},90_000);
}
function ensureWorker(){
  if(worker)return worker;
  if(typeof Worker==='undefined')throw new Error('当前环境无法运行本地模型，可继续使用关键词检索。');
  worker=new EmbeddingWorker({type:'module'});
  worker.onmessage=event=>{
    const data=event.data;
    if(data.type==='state'){update(data.state);return;}
    if(data.type!=='result')return;
    const waiter=pending.get(data.id);if(!waiter)return;
    pending.delete(data.id);waiter.cleanup();
    if(data.error){const error=new Error(data.error);error.name=data.name||'Error';waiter.reject(error);}else waiter.resolve(data.value);
    idle();
  };
  worker.onerror=()=>{const error=new Error('本地模型运行中断，可重试；关键词检索仍可使用。');destroy(error);update({...state,status:'error',message:error.message,error:error.message});};
  return worker;
}
function request<T>(operation:string,payload:Record<string,unknown>,options:Options={},priority:'foreground'|'background'='background'):Promise<T>{
  options.signal?.throwIfAborted();
  if(idleTimer)clearTimeout(idleTimer);idleTimer=undefined;
  const id=++sequence,target=ensureWorker();
  return new Promise<T>((resolve,reject)=>{
    const abort=()=>{const waiter=pending.get(id);if(!waiter)return;pending.delete(id);waiter.cleanup();target.postMessage({type:'cancel',id});reject(options.signal?.reason instanceof Error?options.signal.reason:stopped());idle();};
    const timer=setTimeout(()=>{const waiter=pending.get(id);if(!waiter)return;pending.delete(id);waiter.cleanup();target.postMessage({type:'cancel',id});reject(new Error('本地模型处理超时，可稍后重试。'));idle();},operation==='prepare'?15*60_000:5*60_000);
    const cleanup=()=>{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);};
    pending.set(id,{resolve:value=>resolve(value as T),reject,cleanup});
    options.signal?.addEventListener('abort',abort,{once:true});
    target.postMessage({type:'job',id,operation,priority,...payload});
  });
}
export async function prepareEmbeddingModel(options:Options={}){await request<void>('prepare',{},options);}
export function cancelEmbeddingPreparation(){destroy(stopped());update({...state,status:'idle',message:'本地模型准备已暂停',error:undefined});}
export async function importEmbeddingModel(files:FileList|File[],options:Options={}){await request<void>('import',{files:Array.from(files)},options,'foreground');}
export async function splitEmbeddingText(text:string,options:Options&{maxTokens?:number;overlap?:number;priority?:'foreground'|'background'}={}):Promise<Array<{start:number;end:number}>>{
  if(!text.trim())return [];
  return request('split',{text,maxTokens:options.maxTokens??400,overlap:options.overlap??40},options,options.priority??'background');
}
export async function embedLocalTexts(texts:string[],kind:'query'|'passage',options:Options&{priority?:'foreground'|'background'}={}):Promise<number[][]>{
  const output:number[][]=[];
  // Small independent jobs allow a query to pre-empt the next indexing batch.
  for(let at=0;at<texts.length;at+=4){options.signal?.throwIfAborted();output.push(...await request<number[][]>('embed',{texts:texts.slice(at,at+4),kind},options,options.priority??(kind==='query'?'foreground':'background')));}
  return output;
}
