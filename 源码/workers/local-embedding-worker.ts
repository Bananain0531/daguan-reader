import {EMBEDDING_ASSET_ROOT,EMBEDDING_MODEL_ID,EMBEDDING_MODEL_REVISION,EMBEDDING_DIMENSIONS,EMBEDDING_FILES,EMBEDDING_DOWNLOAD_BYTES,type EmbeddingModelState} from '../lib/local-assist/embedding-model-manifest';
import type {FeatureExtractionPipeline,PreTrainedTokenizer} from '@huggingface/transformers';

type Job={id:number;operation:string;priority:'foreground'|'background';text?:string;texts?:string[];kind?:'query'|'passage';maxTokens?:number;overlap?:number;files?:File[]};
type ModelFile=typeof EMBEDDING_FILES[number];
const queue:Job[]=[],cancelled=new Set<number>(),loadedBytes=new Map<string,number>(),downloads=new Map<string,Promise<Response>>();
let active=false,tokenizer:PreTrainedTokenizer|undefined,extractor:FeatureExtractionPipeline|undefined;
let library:typeof import('@huggingface/transformers')|undefined;
let state:EmbeddingModelState={status:'idle',progress:0,downloadedBytes:0,totalBytes:EMBEDDING_DOWNLOAD_BYTES,message:'本地模型未加载'};
const cacheName='daguan-e5-small-'+EMBEDDING_MODEL_REVISION;
const url=(relative:string)=>new URL(relative,self.location.origin).href;
function status(patch:Partial<EmbeddingModelState>){state={...state,...patch};self.postMessage({type:'state',state});}
function progress(name:string,size:number,message='正在准备本地检索模型…'){
  loadedBytes.set(name,size);const downloadedBytes=[...loadedBytes.values()].reduce((a,b)=>a+b,0);
  status({status:'loading',downloadedBytes,progress:Math.min(1,downloadedBytes/EMBEDDING_DOWNLOAD_BYTES),message,error:undefined});
}
function check(job:Job){if(cancelled.has(job.id))throw new DOMException('本地模型任务已停止','AbortError');}
const cacheKey=(file:ModelFile)=>url(`/__daguan-local-model__/${EMBEDDING_MODEL_REVISION}/${file.name}`);
const hash=async(bytes:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
async function verify(file:ModelFile,bytes:ArrayBuffer){if(bytes.byteLength!==file.size||await hash(bytes)!==file.sha256)throw new Error(`本地模型文件校验失败：${file.name}`);}
const responseFor=(file:ModelFile,bytes:ArrayBuffer)=>new Response(bytes,{headers:{'Content-Type':file.name.endsWith('.json')?'application/json':'application/octet-stream','Content-Length':String(file.size),'X-Model-SHA256':file.sha256}});
async function cacheStore(file:ModelFile,response:Response,required=false){try{const cache=await caches.open(cacheName);await cache.put(cacheKey(file),response);}catch{if(required)throw new Error('模型文件未能保存，请检查本机剩余空间与存储权限。');/* Bundled assets remain available if browser cache is disabled/full. */}}
async function readResponse(file:ModelFile,response:Response){
  if(!response.ok||!response.body)throw new Error('模型下载失败，请检查网络后重试。');
  const claimed=Number(response.headers.get('content-length'));
  if(claimed&&claimed!==file.size)throw new Error('模型文件大小不匹配。');
  const bytes=new Uint8Array(file.size),reader=response.body.getReader();let offset=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>bytes.length)throw new Error('模型文件大小不匹配。');bytes.set(value,offset);offset+=value.length;progress(file.name,offset);}}finally{reader.releaseLock();}
  if(offset!==file.size)throw new Error('模型下载未完成，可重试。');
  await verify(file,bytes.buffer);return bytes.buffer;
}
async function loadFile(file:ModelFile):Promise<Response>{
  try{const cached=await (await caches.open(cacheName)).match(cacheKey(file));if(cached&&cached.headers.get('X-Model-SHA256')===file.sha256&&Number(cached.headers.get('Content-Length'))===file.size){progress(file.name,file.size);return cached;}}catch{}
  let bytes:ArrayBuffer|undefined;
  try{const response=await fetch(url(`${EMBEDDING_ASSET_ROOT}models/${EMBEDDING_MODEL_ID}/${file.name}`),{signal:AbortSignal.timeout(60_000)});if(response.ok)bytes=await readResponse(file,response);}catch{/* A standard installation may download its model on first use. */}
  if(!bytes){
    const response=await fetch(`https://huggingface.co/${EMBEDDING_MODEL_ID}/resolve/${EMBEDDING_MODEL_REVISION}/${file.name}`,{credentials:'omit',signal:AbortSignal.timeout(10*60_000)});
    bytes=await readResponse(file,response);
  }
  const response=responseFor(file,bytes);await cacheStore(file,response.clone());return response;
}
async function asset(key:string|Request){
  const name=typeof key==='string'?key:key.url;
  const file=EMBEDDING_FILES.find(file=>name.endsWith('/'+file.name));if(!file)return undefined;
  let pending=downloads.get(file.name);
  if(!pending){pending=loadFile(file);downloads.set(file.name,pending);}
  try{return (await pending).clone();}finally{downloads.delete(file.name);}
}
async function runtime(){
  if(library)return library;
  library=await import('@huggingface/transformers');const {env}=library;
  env.allowLocalModels=true;env.allowRemoteModels=false;env.localModelPath=url(EMBEDDING_ASSET_ROOT+'models/');
  env.useBrowserCache=false;env.useFSCache=false;env.useCustomCache=true;
  env.customCache={match:asset,put:async()=>{}};
  env.backends.onnx.wasm!.wasmPaths=url(EMBEDDING_ASSET_ROOT+'runtime/');
  env.backends.onnx.wasm!.numThreads=1;
  env.backends.onnx.wasm!.proxy=false;
  return library;
}
async function ensureTokenizer(){
  if(tokenizer)return tokenizer;
  status({status:'loading',message:'正在加载本地分词器…',error:undefined});
  const {AutoTokenizer}=await runtime();
  tokenizer=await AutoTokenizer.from_pretrained(EMBEDDING_MODEL_ID,{revision:EMBEDDING_MODEL_REVISION,local_files_only:true});
  return tokenizer;
}
async function ensureModel(){
  if(extractor){status({status:'ready',message:'本地模型已就绪',error:undefined});return extractor;}
  const current=await ensureTokenizer(),{AutoModel,FeatureExtractionPipeline}=await runtime();
  status({status:'loading',message:'正在加载本地检索模型…',error:undefined});
  const model=await AutoModel.from_pretrained(EMBEDDING_MODEL_ID,{revision:EMBEDDING_MODEL_REVISION,dtype:'q8',device:'wasm',local_files_only:true});
  extractor=new FeatureExtractionPipeline({task:'feature-extraction',model,tokenizer:current});
  status({status:'ready',progress:1,downloadedBytes:EMBEDDING_DOWNLOAD_BYTES,message:'本地模型已就绪',error:undefined});
  return extractor;
}
function safeEnd(text:string,n:number){return n>0&&n<text.length&&/[\uD800-\uDBFF]/.test(text[n-1])&&/[\uDC00-\uDFFF]/.test(text[n])?n-1:n;}
function nextPoint(text:string,n:number){return n+(text.codePointAt(n)!>0xffff?2:1);}
function tokenLength(text:string,kind:'query'|'passage'='passage'){return tokenizer!.encode(`${kind}: ${text}`,{add_special_tokens:true}).length;}
async function split(job:Job){
  await ensureTokenizer();check(job);const text=job.text??'';
  const maxTokens=Math.min(500,Math.max(32,Math.floor(job.maxTokens??400))),overlap=Math.min(Math.floor(maxTokens/3),Math.max(0,Math.floor(job.overlap??40)));
  const windows:Array<{start:number;end:number}>=[];
  for(let start=0;start<text.length;){
    check(job);let low=start,high=safeEnd(text,Math.min(text.length,start+maxTokens*16)),end=start;
    while(low<=high){const raw=Math.floor((low+high)/2),middle=safeEnd(text,raw);if(middle<=start){low=raw+1;continue;}if(tokenLength(text.slice(start,middle))<=maxTokens){end=middle;low=raw+1;}else high=raw-1;}
    if(end<=start)end=nextPoint(text,start);
    if(end<text.length){const tail=text.slice(start,end);const stops=[...tail.matchAll(/[。！？!?；;\n]|\.(?=\s)/g)];const stop=stops.at(-1)?.index;if(stop!==undefined&&stop>tail.length*.65)end=start+stop+1;}
    if(tokenLength(text.slice(start,end))>512)throw new Error('片段超过本地模型长度限制。');
    windows.push({start,end});if(end>=text.length)break;
    let next=end;
    if(overlap>0){let lo=Math.max(start+1,end-overlap*16),hi=end;while(lo<=hi){const raw=Math.floor((lo+hi)/2),candidate=safeEnd(text,raw);if(candidate<=start){lo=raw+1;continue;}if(tokenLength(text.slice(candidate,end))<=overlap+4){next=candidate;hi=raw-1;}else lo=raw+1;}}
    start=Math.max(nextPoint(text,start),next);
    if(windows.length%16===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  return windows;
}
async function embed(job:Job){
  const texts=job.texts??[];if(texts.length>4)throw new Error('本地模型批次过大。');
  const current=await ensureTokenizer();void current;check(job);
  const kind=job.kind==='query'?'query':'passage';
  for(const text of texts)if(tokenLength(text,kind)>512)throw new Error('文本超过本地模型 512 token 限制，请先切分。');
  const run=await ensureModel();check(job);
  const tensor=await run(texts.map(text=>`${kind}: ${text}`),{pooling:'mean',normalize:true});check(job);
  const rows=tensor.tolist() as number[][];
  if(rows.length!==texts.length||rows.some(row=>row.length!==EMBEDDING_DIMENSIONS||row.some(n=>!Number.isFinite(n))))throw new Error('本地模型返回的向量无效。');
  return rows;
}
async function importFiles(job:Job){
  const files=job.files??[];
  const matched=EMBEDDING_FILES.map(expected=>({expected,file:files.find(file=>(file.webkitRelativePath||file.name).endsWith(expected.name)||file.name===expected.name.split('/').at(-1))}));
  if(matched.some(row=>!row.file))throw new Error('请选择完整模型目录，包含配置、分词器及 model_quantized.onnx。');
  for(const {expected,file}of matched){check(job);const bytes=await file!.arrayBuffer();await verify(expected,bytes);await cacheStore(expected,responseFor(expected,bytes),true);progress(expected.name,expected.size,'正在保存本地模型…');}
  status({status:extractor?'ready':'idle',progress:1,downloadedBytes:EMBEDDING_DOWNLOAD_BYTES,message:'本地模型已导入',error:undefined});
}
async function pump(){
  if(active)return;active=true;
  while(queue.length){
    const foreground=queue.findIndex(job=>job.priority==='foreground'),job=queue.splice(foreground<0?0:foreground,1)[0];
    try{check(job);const value=job.operation==='prepare'?await ensureModel().then(()=>undefined):job.operation==='split'?await split(job):job.operation==='embed'?await embed(job):job.operation==='import'?await importFiles(job):undefined;check(job);self.postMessage({type:'result',id:job.id,value});}
    catch(error){const failure=error instanceof Error?error:new Error('本地模型未能完成处理。');if(failure.name!=='AbortError')status(extractor?{status:'ready',message:'本地模型已就绪',error:undefined}:{status:'error',message:failure.message,error:failure.message});self.postMessage({type:'result',id:job.id,error:failure.message,name:failure.name});}
    finally{cancelled.delete(job.id);}
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  active=false;
}
self.onmessage=event=>{const data=event.data;if(data.type==='cancel'){cancelled.add(data.id);return;}if(data.type==='job'){queue.push(data);void pump();}};
