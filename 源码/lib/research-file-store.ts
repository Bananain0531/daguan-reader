import {env} from 'cloudflare:workers';
import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {ResearchCloudError,researchPaperIdSchema} from './research-cloud-types';
import {RESEARCH_FILE_CHUNK_BYTES,researchFileGenerationSchema,validateResearchFileInit,validateResearchFileManifest,type ResearchFileManifest,type ResearchFileUpload} from './research-file-types';

type Parent={deleted:number;reset_at:number;metadata_json:string};
type Upload={upload_id:string;byte_length:number;parent_reset_at:number;expires_at:number};
type Ready={generation:string;byte_length:number;sha256:string;parent_reset_at:number};
type Part={part_index:number;byte_length:number;sha256:string;data_base64?:string};
const expiry=24*60*60*1000;
function db(){if(!env.DB)throw new ResearchCloudError('PDF 文件服务暂时无法连接。',503);return env.DB;}
function scope(owner:string,id:string,generation?:string){if(!owner||owner.length>500)throw new ResearchCloudError('请先登录。',401);if(!researchPaperIdSchema.safeParse(id).success||generation!==undefined&&!researchFileGenerationSchema.safeParse(generation).success)throw new ResearchCloudError('PDF 文件编号无效。');}
const sha256=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
function quota(value:string|undefined,fallback:number){if(value===undefined)return fallback;if(!/^[1-9]\d{0,10}$/.test(value))throw new ResearchCloudError('PDF 存储额度配置无效。',503);return Number(value);}
async function parent(owner:string,id:string){const row=await db().prepare('SELECT deleted,reset_at,metadata_json FROM research_cloud_papers WHERE owner_id=? AND paper_id=?').bind(owner,id).first<Parent>();if(!row||row.deleted)throw new ResearchCloudError('文献已移除或不属于当前账号。',404);return row;}
async function ready(owner:string,id:string,epoch:number){return db().prepare('SELECT generation,byte_length,sha256,parent_reset_at FROM research_pdf_files WHERE owner_id=? AND paper_id=? AND parent_reset_at=?').bind(owner,id,epoch).first<Ready>();}
async function upload(owner:string,id:string,generation:string,epoch:number){const row=await db().prepare('SELECT upload_id,byte_length,parent_reset_at,expires_at FROM research_pdf_uploads WHERE owner_id=? AND paper_id=? AND upload_id=? AND parent_reset_at=?').bind(owner,id,generation,epoch).first<Upload>();if(!row||row.expires_at<=Date.now())throw new ResearchCloudError('PDF 上传已失效，请重新开始。',409);return row;}
async function parts(owner:string,id:string,generation:string){return (await db().prepare('SELECT part_index,byte_length,sha256 FROM research_pdf_chunks WHERE owner_id=? AND paper_id=? AND generation=? ORDER BY part_index').bind(owner,id,generation).all<Part>()).results;}
function manifest(id:string,file:Ready,chunks:Part[]):ResearchFileManifest{return validateResearchFileManifest({version:1,paperId:id,sha256:file.sha256,size:file.byte_length,generation:file.generation,chunkSize:RESEARCH_FILE_CHUNK_BYTES,chunks:chunks.map(part=>({index:part.part_index,size:part.byte_length,sha256:part.sha256}))});}
export async function getResearchFileManifest(owner:string,id:string):Promise<ResearchFileManifest>{scope(owner,id);const paper=await parent(owner,id),file=await ready(owner,id,paper.reset_at);if(!file)throw new ResearchCloudError('这篇文献的原始 PDF 尚未上传，请在有原文件的设备上传。',404);return manifest(id,file,await parts(owner,id,file.generation));}

export async function beginResearchFileUpload(owner:string,id:string,value:unknown):Promise<ResearchFileUpload>{
 scope(owner,id);const {size}=validateResearchFileInit(value),paper=await parent(owner,id);let metadata:{size?:unknown};try{metadata=JSON.parse(paper.metadata_json);}catch{throw new ResearchCloudError('文献信息无法读取。',503);}if(metadata.size!==size)throw new ResearchCloudError('PDF 大小与原文记录不一致。',409);
 const existing=await ready(owner,id,paper.reset_at);if(existing)return {chunkSize:RESEARCH_FILE_CHUNK_BYTES,manifest:manifest(id,existing,await parts(owner,id,existing.generation))};
 const now=Date.now();
 // Expired, uncommitted uploads are reclaimable. Published generations remain
 // immutable and cannot be removed by staging cleanup.
 await db().batch([
  db().prepare('DELETE FROM research_pdf_chunks WHERE EXISTS(SELECT 1 FROM research_pdf_uploads u WHERE u.owner_id=research_pdf_chunks.owner_id AND u.paper_id=research_pdf_chunks.paper_id AND u.upload_id=research_pdf_chunks.generation AND u.expires_at<=?) AND NOT EXISTS(SELECT 1 FROM research_pdf_files f WHERE f.owner_id=research_pdf_chunks.owner_id AND f.paper_id=research_pdf_chunks.paper_id AND f.generation=research_pdf_chunks.generation)').bind(now),
  db().prepare('DELETE FROM research_pdf_uploads WHERE expires_at<=?').bind(now),
 ]);
 const userLimit=quota(env.RESEARCH_USER_PDF_BYTES,100_000_000),siteLimit=quota(env.RESEARCH_SITE_PDF_BYTES,150_000_000),generation=crypto.randomUUID();
 await db().prepare(`INSERT OR IGNORE INTO research_pdf_uploads(owner_id,paper_id,upload_id,byte_length,parent_reset_at,created_at,expires_at)
 SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM research_cloud_papers WHERE owner_id=? AND paper_id=? AND deleted=0 AND reset_at=?)
 AND NOT EXISTS(SELECT 1 FROM research_pdf_files f WHERE f.owner_id=? AND f.paper_id=? AND f.parent_reset_at=?)
 AND COALESCE((SELECT SUM(byte_length) FROM research_pdf_files),0)+COALESCE((SELECT SUM(byte_length) FROM research_pdf_uploads),0)+?<=?
 AND COALESCE((SELECT SUM(byte_length) FROM research_pdf_files WHERE owner_id=?),0)+COALESCE((SELECT SUM(byte_length) FROM research_pdf_uploads WHERE owner_id=?),0)+?<=?`).bind(owner,id,generation,size,paper.reset_at,now,now+expiry,owner,id,paper.reset_at,owner,id,paper.reset_at,size,siteLimit,owner,owner,size,userLimit).run();
 const selected=await db().prepare('SELECT upload_id,byte_length,parent_reset_at,expires_at FROM research_pdf_uploads WHERE owner_id=? AND paper_id=?').bind(owner,id).first<Upload>();
 if(!selected){const latest=await parent(owner,id),saved=await ready(owner,id,latest.reset_at);if(saved)return {chunkSize:RESEARCH_FILE_CHUNK_BYTES,manifest:manifest(id,saved,await parts(owner,id,saved.generation))};throw new ResearchCloudError('账号或平台的 PDF 存储空间不足，请整理文献后重试。',413);}
 if(selected.parent_reset_at!==paper.reset_at||selected.byte_length!==size)throw new ResearchCloudError('文献版本已变化，请刷新后重新上传。',409);
 return {uploadId:selected.upload_id,chunkSize:RESEARCH_FILE_CHUNK_BYTES};
}
export async function putResearchFileChunk(owner:string,id:string,generation:string,index:number,bytes:Uint8Array,expectedHash:string){
 scope(owner,id,generation);if(!Number.isInteger(index)||index<0||index>=240||!/^[a-f0-9]{64}$/.test(expectedHash)||!bytes.byteLength||bytes.byteLength>RESEARCH_FILE_CHUNK_BYTES)throw new ResearchCloudError('PDF 分块参数无效。');
 const paper=await parent(owner,id),file=await ready(owner,id,paper.reset_at),hash=sha256(bytes);if(hash!==expectedHash)throw new ResearchCloudError('PDF 分块校验失败，请重试上传。',422);
 if(file?.generation===generation){const old=await db().prepare('SELECT part_index,byte_length,sha256 FROM research_pdf_chunks WHERE owner_id=? AND paper_id=? AND generation=? AND part_index=?').bind(owner,id,generation,index).first<Part>();if(old?.sha256===hash&&old.byte_length===bytes.byteLength)return {index,size:bytes.byteLength,sha256:hash};throw new ResearchCloudError('已保存的 PDF 分块不能被替换。',409);}
 const pending=await upload(owner,id,generation,paper.reset_at),expected=Math.min(RESEARCH_FILE_CHUNK_BYTES,pending.byte_length-index*RESEARCH_FILE_CHUNK_BYTES);if(expected<=0||bytes.byteLength!==expected)throw new ResearchCloudError('PDF 分块长度不正确。',422);
 if(index===0&&!Buffer.from(bytes.subarray(0,1024)).toString('latin1').includes('%PDF-'))throw new ResearchCloudError('文件不是有效的 PDF。',422);
 const old=await db().prepare('SELECT sha256,byte_length FROM research_pdf_chunks WHERE owner_id=? AND paper_id=? AND generation=? AND part_index=?').bind(owner,id,generation,index).first<Part>();if(old){if(old.sha256===hash&&old.byte_length===bytes.byteLength)return {index,size:bytes.byteLength,sha256:hash};throw new ResearchCloudError('同一上传中的分块内容不一致，请重新开始。',409);}
 const result=await db().prepare(`INSERT OR IGNORE INTO research_pdf_chunks(owner_id,paper_id,generation,part_index,byte_length,sha256,data_base64)
 SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM research_pdf_uploads u JOIN research_cloud_papers p ON p.owner_id=u.owner_id AND p.paper_id=u.paper_id WHERE u.owner_id=? AND u.paper_id=? AND u.upload_id=? AND u.parent_reset_at=? AND u.expires_at>? AND p.deleted=0 AND p.reset_at=u.parent_reset_at)`).bind(owner,id,generation,index,bytes.byteLength,hash,Buffer.from(bytes).toString('base64'),owner,id,generation,paper.reset_at,Date.now()).run();
 if(!result.meta.changes){const committed=await db().prepare('SELECT sha256,byte_length FROM research_pdf_chunks WHERE owner_id=? AND paper_id=? AND generation=? AND part_index=?').bind(owner,id,generation,index).first<Part>();if(committed?.sha256!==hash||committed.byte_length!==bytes.byteLength)throw new ResearchCloudError('上传已取消或文献已移除。',409);}
 return {index,size:bytes.byteLength,sha256:hash};
}
export async function completeResearchFileUpload(owner:string,id:string,generation:string):Promise<ResearchFileManifest>{
 scope(owner,id,generation);const paper=await parent(owner,id),published=await ready(owner,id,paper.reset_at);if(published)return manifest(id,published,await parts(owner,id,published.generation));
 const pending=await upload(owner,id,generation,paper.reset_at),expectedCount=Math.ceil(pending.byte_length/RESEARCH_FILE_CHUNK_BYTES),digest=createHash('sha256');let total=0,count=0;
 // Eight small rows per query keeps both memory and D1 query count bounded,
 // including a 60 MB PDF. No concatenated full-file buffer is constructed.
 for(let offset=0;offset<expectedCount;offset+=8){const group=(await db().prepare('SELECT part_index,byte_length,sha256,data_base64 FROM research_pdf_chunks WHERE owner_id=? AND paper_id=? AND generation=? ORDER BY part_index LIMIT 8 OFFSET ?').bind(owner,id,generation,offset).all<Part>()).results;
  for(const part of group){const raw=Buffer.from(part.data_base64||'','base64');if(part.part_index!==count||raw.byteLength!==Math.min(RESEARCH_FILE_CHUNK_BYTES,pending.byte_length-count*RESEARCH_FILE_CHUNK_BYTES)||raw.byteLength!==part.byte_length||sha256(raw)!==part.sha256)throw new ResearchCloudError('PDF 分块不完整或校验失败，请重新上传。',422);digest.update(raw);total+=raw.byteLength;count++;}
 }
 if(count!==expectedCount||total!==pending.byte_length||digest.digest('hex')!==id.slice(4))throw new ResearchCloudError('PDF 文件不完整或与原文标识不一致，请重新上传。',422);
 const now=Date.now(),results=await db().batch([
  db().prepare(`INSERT OR IGNORE INTO research_pdf_files(owner_id,paper_id,generation,byte_length,sha256,parent_reset_at,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM research_pdf_uploads u JOIN research_cloud_papers p ON p.owner_id=u.owner_id AND p.paper_id=u.paper_id WHERE u.owner_id=? AND u.paper_id=? AND u.upload_id=? AND u.parent_reset_at=? AND u.expires_at>? AND p.deleted=0 AND p.reset_at=u.parent_reset_at)`).bind(owner,id,generation,total,id.slice(4),paper.reset_at,now,owner,id,generation,paper.reset_at,now),
  db().prepare('UPDATE research_cloud_papers SET revision=revision+1,updated_at=? WHERE owner_id=? AND paper_id=? AND deleted=0 AND reset_at=? AND EXISTS(SELECT 1 FROM research_pdf_uploads u JOIN research_pdf_files f ON f.owner_id=u.owner_id AND f.paper_id=u.paper_id AND f.generation=u.upload_id WHERE u.owner_id=? AND u.paper_id=? AND u.upload_id=? AND u.parent_reset_at=research_cloud_papers.reset_at)').bind(now,owner,id,paper.reset_at,owner,id,generation),
  db().prepare('DELETE FROM research_pdf_uploads WHERE owner_id=? AND paper_id=? AND upload_id=? AND EXISTS(SELECT 1 FROM research_pdf_files WHERE owner_id=? AND paper_id=? AND generation=?)').bind(owner,id,generation,owner,id,generation),
 ]);void results;
 const current=await parent(owner,id),file=await ready(owner,id,current.reset_at);if(!file)throw new ResearchCloudError('文献已变化，本次文件未保存。',409);return manifest(id,file,await parts(owner,id,file.generation));
}
export async function getResearchFileChunk(owner:string,id:string,generation:string,index:number){
 scope(owner,id,generation);if(!Number.isInteger(index)||index<0||index>=240)throw new ResearchCloudError('PDF 分块编号无效。');const paper=await parent(owner,id),file=await ready(owner,id,paper.reset_at);if(!file||file.generation!==generation)throw new ResearchCloudError('PDF 文件版本已变化，请重新打开。',409);
 const part=await db().prepare('SELECT part_index,byte_length,sha256,data_base64 FROM research_pdf_chunks WHERE owner_id=? AND paper_id=? AND generation=? AND part_index=?').bind(owner,id,generation,index).first<Part>();if(!part)throw new ResearchCloudError('PDF 分块无法读取。',404);const bytes=Buffer.from(part.data_base64||'','base64');if(bytes.byteLength!==part.byte_length||sha256(bytes)!==part.sha256)throw new ResearchCloudError('PDF 分块校验失败，请重新上传原文件。',503);return {bytes,sha256:part.sha256};
}

/** Executed in the parent's atomic delete batch. An obsolete parent revision
 * cannot clear either the ready file or its in-progress chunks. */
export function researchFileDeleteStatements(owner:string,id:string,token:string){return ['research_pdf_chunks','research_pdf_uploads','research_pdf_files'].map(table=>db().prepare(`DELETE FROM ${table} WHERE owner_id=? AND paper_id=? AND EXISTS(SELECT 1 FROM research_cloud_papers WHERE owner_id=? AND paper_id=? AND mutation_token=? AND deleted=1)`).bind(owner,id,owner,id,token));}
