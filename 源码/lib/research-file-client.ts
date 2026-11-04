import {RESEARCH_FILE_CHUNK_BYTES,RESEARCH_FILE_MAX_BYTES,validateResearchFileManifest as parseManifest,type ResearchFileManifest} from './research-file-types';
export {RESEARCH_FILE_CHUNK_BYTES};
export type {ResearchFileManifest};
const MAX_BYTES=RESEARCH_FILE_MAX_BYTES;
export type ResearchFileProgress={stage:'uploading'|'downloading'|'verifying';completedBytes:number;totalBytes:number};
export type ResearchFileTransferOptions={signal?:AbortSignal;onProgress?:(progress:ResearchFileProgress)=>void};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const hash=async(bytes:ArrayBuffer)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
const cancelled=()=>new DOMException('文献文件传输已取消。','AbortError');
const verifiedFiles=new WeakMap<Blob,string>();
function check(signal?:AbortSignal){if(signal?.aborted)throw cancelled();}
function scope(owner:string,id:string){if(!owner||owner.length>500||!/^pdf-[a-f0-9]{64}$/.test(id))throw new Error('文献或账号无效，请重新登录后打开。');}
const endpoint=(id:string)=>'/api/research/library/'+encodeURIComponent(id)+'/file';
export function validateResearchFileManifest(value:unknown,id:string):ResearchFileManifest{
  const manifest=parseManifest(value);if(manifest.paperId!==id)throw new Error('云端 PDF 与当前文献不一致，请重新打开。');return manifest;
}
type JSONRecord=Record<string,unknown>;
function object(value:unknown):JSONRecord{if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('PDF 文件传输响应无法读取，请重试。');return value as JSONRecord;}
function request(owner:string,url:string,init:RequestInit,options:ResearchFileTransferOptions,binary:true):Promise<{data:ArrayBuffer;response:Response}>;
function request(owner:string,url:string,init:RequestInit,options:ResearchFileTransferOptions,binary?:false):Promise<{data:JSONRecord;response:Response}>;
async function request(owner:string,url:string,init:RequestInit,options:ResearchFileTransferOptions,binary=false){
  check(options.signal);const abort=new AbortController(),cancel=()=>abort.abort();options.signal?.addEventListener('abort',cancel,{once:true});
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{reject(Object.assign(new Error('PDF 文件传输超时，已保存的文献和笔记不受影响，请重试。'),{status:408}));abort.abort();},45_000);});
  const interrupted=new Promise<never>((_,reject)=>{abort.signal.addEventListener('abort',()=>reject(cancelled()),{once:true});});
  try{
    const pending=async()=>{const response=await fetch(url,{...init,cache:'no-store',signal:abort.signal,headers:{'X-Reading-Owner':owner,...init.headers}});if(!response.ok){const value=object(await response.json().catch(()=>({})));throw Object.assign(new Error(typeof value.error==='string'?value.error:'PDF 文件暂时无法传输，请重试。'),{status:response.status,deleted:value.deleted===true});}const data=binary?await response.arrayBuffer():object(await response.json());return {data,response};};
    const result=await Promise.race([pending(),timeout,interrupted]);check(options.signal);return result;
  }finally{if(timer!==undefined)clearTimeout(timer);options.signal?.removeEventListener('abort',cancel);}
}
export async function verifyResearchFile(id:string,file:Blob,options:ResearchFileTransferOptions={}):Promise<void>{
  check(options.signal);if(!(file instanceof Blob)||file.size<1||file.size>MAX_BYTES)throw new Error('科研阅读支持 60 MB 以内的 PDF 文献。');
  if(verifiedFiles.get(file)===id){options.onProgress?.({stage:'verifying',completedBytes:file.size,totalBytes:file.size});return;}
  options.onProgress?.({stage:'verifying',completedBytes:0,totalBytes:file.size});
  const prefix=new TextDecoder('latin1').decode(await file.slice(0,1024).arrayBuffer());if(!prefix.includes('%PDF-'))throw new Error('文件不是有效的 PDF 文献。');
  const fingerprint=await hash(await file.arrayBuffer());check(options.signal);if('pdf-'+fingerprint!==id)throw new Error('PDF 内容与当前文献不一致，原有笔记仍保留，请导入正确的原文件。');
  verifiedFiles.set(file,id);
  options.onProgress?.({stage:'verifying',completedBytes:file.size,totalBytes:file.size});
}
async function runTwo(count:number,work:(index:number)=>Promise<void>,abort:AbortController){let next=0,failure:unknown;const worker=async()=>{while(next<count&&!abort.signal.aborted){const index=next++;try{await work(index);}catch(error){failure??=error;abort.abort();}}};await Promise.all([worker(),worker()]);if(failure)throw failure;check(abort.signal);}
/** Small independently validated chunks keep transfer memory bounded. A ready
 * manifest is returned only after the server verifies the entire PDF hash. */
export async function uploadResearchCloudFile(owner:string,id:string,file:Blob,options:ResearchFileTransferOptions={}):Promise<ResearchFileManifest>{
  scope(owner,id);await verifyResearchFile(id,file,options);
  const abort=new AbortController(),cancel=()=>abort.abort();options.signal?.addEventListener('abort',cancel,{once:true});if(options.signal?.aborted)cancel();const transfer={...options,signal:abort.signal};
  try{
    const {data}=await request(owner,endpoint(id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({size:file.size})},transfer);
    if(data.manifest){const manifest=validateResearchFileManifest(data.manifest,id);if(manifest.size!==file.size)throw new Error('云端原文件大小不一致，请重新上传。');options.onProgress?.({stage:'uploading',completedBytes:file.size,totalBytes:file.size});return manifest;}
    if(typeof data.uploadId!=='string'||!uuid.test(data.uploadId)||data.chunkSize!==RESEARCH_FILE_CHUNK_BYTES)throw new Error('PDF 上传任务无效，请重试。');
    const count=Math.ceil(file.size/RESEARCH_FILE_CHUNK_BYTES);let completedBytes=0;
    options.onProgress?.({stage:'uploading',completedBytes,totalBytes:file.size});
    await runTwo(count,async index=>{const bytes=await file.slice(index*RESEARCH_FILE_CHUNK_BYTES,(index+1)*RESEARCH_FILE_CHUNK_BYTES).arrayBuffer(),sha256=await hash(bytes);check(abort.signal);const {data:part}=await request(owner,endpoint(id)+'/uploads/'+String(data.uploadId)+'/chunks/'+index,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-Research-Chunk-SHA256':sha256},body:bytes},transfer);if(part.index!==index||part.sha256!==sha256||part.size!==bytes.byteLength)throw new Error('PDF 分块上传校验未通过，请重试。');completedBytes+=bytes.byteLength;options.onProgress?.({stage:'uploading',completedBytes,totalBytes:file.size});},abort);
    const finished=await request(owner,endpoint(id)+'/uploads/'+String(data.uploadId)+'/complete',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'},transfer),manifest=validateResearchFileManifest(finished.data.manifest,id);
    if(manifest.size!==file.size)throw new Error('PDF 上传完成后的大小不一致，请重试。');return manifest;
  }finally{options.signal?.removeEventListener('abort',cancel);}
}
export async function downloadResearchCloudFile(owner:string,id:string,options:ResearchFileTransferOptions={}):Promise<Blob>{
  scope(owner,id);const {data}=await request(owner,endpoint(id),{method:'GET'},options),manifest=validateResearchFileManifest(data.manifest,id);
  const abort=new AbortController(),cancel=()=>abort.abort();options.signal?.addEventListener('abort',cancel,{once:true});const transfer={...options,signal:abort.signal};
  const parts:Array<ArrayBuffer>=new Array(manifest.chunks.length);let completedBytes=0;options.onProgress?.({stage:'downloading',completedBytes,totalBytes:manifest.size});
  try{
    await runTwo(manifest.chunks.length,async index=>{const expected=manifest.chunks[index],{data,response}=await request(owner,endpoint(id)+'/chunks/'+index+'?generation='+encodeURIComponent(manifest.generation),{method:'GET'},transfer,true),bytes=data as ArrayBuffer;if(bytes.byteLength!==expected.size||response.headers.get('X-Research-Chunk-SHA256')!==expected.sha256||await hash(bytes)!==expected.sha256)throw new Error('PDF 分块下载校验未通过，请重新打开。');check(abort.signal);parts[index]=bytes;completedBytes+=bytes.byteLength;options.onProgress?.({stage:'downloading',completedBytes,totalBytes:manifest.size});},abort);
    const file=new Blob(parts,{type:'application/pdf'});if(file.size!==manifest.size)throw new Error('PDF 下载不完整，请重新打开。');await verifyResearchFile(id,file,transfer);return file;
  }finally{options.signal?.removeEventListener('abort',cancel);}
}
