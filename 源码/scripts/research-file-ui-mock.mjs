import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

export const FILE_CHUNK_BYTES=262144;
const sha=value=>createHash('sha256').update(value).digest('hex');
export function researchFileUiMock({cloud,owner=()=>undefined}){
 const files=new Map(),uploads=new Map(),requests=[];
 const controls={failUpload:false,failDownload:false,corruptDownload:false,holdComplete:false,releaseComplete:null};
 const json=(route,status,data)=>route.fulfill({status,headers:{'Cache-Control':'private, no-store'},json:data});
 async function handle(route){
  const request=route.request(),url=new URL(request.url());
  const match=url.pathname.match(/^\/api\/research\/library\/(pdf-[a-f0-9]{64})\/file(?:\/(.*))?$/);
  if(!match)return false;
  const id=match[1],tail=match[2]||'',method=request.method(),paper=cloud.get(id),headers=request.headers();
  requests.push({method,path:url.pathname,owner:headers['x-reading-owner'],bytes:request.postDataBuffer()?.length||0});
  if(owner()&&headers['x-reading-owner']!==owner()){await json(route,403,{error:'当前账号无法读取这份 PDF。'});return true;}
  if(!paper){await json(route,404,{error:'文献已移除。',deleted:true});return true;}
  if(method==='POST'&&!tail){
   if(controls.failUpload){await json(route,503,{error:'PDF 原文件上传暂时失败，请重试。'});return true;}
   const input=request.postDataJSON();if(input.size!==paper.size){await json(route,400,{error:'PDF 大小不一致。'});return true;}
   const saved=files.get(id);if(saved){await json(route,200,{manifest:saved.manifest,chunkSize:FILE_CHUNK_BYTES});return true;}
   const uploadId=randomUUID();uploads.set(uploadId,{id,size:input.size,parts:new Map()});await json(route,200,{uploadId,chunkSize:FILE_CHUNK_BYTES});return true;
  }
  const part=tail.match(/^uploads\/([^/]+)\/chunks\/(\d+)$/);
  if(method==='PUT'&&part){
   if(controls.failUpload){await json(route,503,{error:'PDF 分块上传失败，请重试。'});return true;}
   const upload=uploads.get(part[1]),index=Number(part[2]),body=request.postDataBuffer();if(!upload||upload.id!==id||!body||sha(body)!==headers['x-research-chunk-sha256']){await json(route,400,{error:'PDF 分块校验失败。'});return true;}
   const size=Math.min(FILE_CHUNK_BYTES,upload.size-index*FILE_CHUNK_BYTES);if(size<=0||body.length!==size){await json(route,400,{error:'PDF 分块长度不完整。'});return true;}
   upload.parts.set(index,Buffer.from(body));await json(route,200,{index,size,sha256:sha(body)});return true;
  }
  const complete=tail.match(/^uploads\/([^/]+)\/complete$/);
  if(method==='POST'&&complete){
   if(controls.holdComplete)await new Promise(resolve=>{controls.releaseComplete=resolve;});
   if(controls.failUpload){await json(route,503,{error:'PDF 上传未完成，请重试。'});return true;}
   const upload=uploads.get(complete[1]);if(!upload||upload.id!==id||cloud.get(id)!==paper){await json(route,409,{error:'文献已删除，旧上传没有生效。',deleted:true});return true;}
   const count=Math.ceil(upload.size/FILE_CHUNK_BYTES),parts=Array.from({length:count},(_,index)=>upload.parts.get(index));if(parts.some(part=>!part)){await json(route,409,{error:'PDF 尚未上传完整。'});return true;}
   const bytes=Buffer.concat(parts);if(sha(bytes)!==id.slice(4)){await json(route,400,{error:'PDF 内容校验失败。'});return true;}
   const manifest={version:1,paperId:id,sha256:id.slice(4),size:bytes.length,generation:randomUUID(),chunkSize:FILE_CHUNK_BYTES,chunks:parts.map((part,index)=>({index,size:part.length,sha256:sha(part)}))};
   files.set(id,{manifest,parts,bytes});paper.fileAvailable=true;paper.revision++;uploads.delete(complete[1]);await json(route,200,{manifest});return true;
  }
  if(method==='GET'&&!tail){
   if(controls.failDownload){await json(route,503,{error:'PDF 下载暂时失败，请重试打开。'});return true;}
   const saved=files.get(id);await json(route,saved?200:404,saved?{manifest:saved.manifest}:{error:'PDF 尚未上传完成。'});return true;
  }
  const download=tail.match(/^chunks\/(\d+)$/);
  if(method==='GET'&&download){
   if(controls.failDownload){await json(route,503,{error:'PDF 下载暂时失败，请重试打开。'});return true;}
   const saved=files.get(id),index=Number(download[1]);if(!saved||url.searchParams.get('generation')!==saved.manifest.generation||!saved.parts[index]){await json(route,404,{error:'PDF 分块不存在。'});return true;}
   const source=saved.parts[index],body=controls.corruptDownload?Buffer.from(source.map((n,i)=>i===0?n^1:n)):source;
   await route.fulfill({status:200,headers:{'Content-Type':'application/octet-stream','Cache-Control':'private, no-store','X-Research-Chunk-SHA256':saved.manifest.chunks[index].sha256},body});return true;
  }
  await json(route,405,{error:'Unsupported file request'});return true;
 }
 return {handle,files,uploads,requests,controls,remove(id){files.delete(id);for(const [key,upload]of uploads)if(upload.id===id)uploads.delete(key);},verify(id,expected){assert.equal(sha(files.get(id).bytes),sha(expected));}};
}
