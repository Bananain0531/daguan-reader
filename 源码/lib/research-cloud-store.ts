import {researchFileDeleteStatements} from './research-file-store';
import {env} from 'cloudflare:workers';
import {ResearchCloudError,researchCloudLimits,researchPaperIdSchema,researchPaperMetadataSchema,researchNoteSchema,researchHighlightSchema,validateResearchCloudRegistration,validateResearchCloudMutation,validateResearchCloudDelete,validateResearchCloudPositions,type ResearchCloudPaper,type ResearchCloudMetadata,type ResearchCloudRegistration,type ResearchCloudAnnotationMutation} from './research-cloud-types';
import type {ResearchNote} from './research-storage';
import type {ResearchHighlight} from './research-highlight-types';

type PaperRow={metadata_json:string;revision:number;deleted:number;total_bytes:number;reset_at:number;created_at:number;updated_at:number;file_available:number};
type AnnotationRow={kind:'note'|'highlight';annotation_id:string;payload_json:string;version:number;deleted:number;byte_length:number};
function db(){if(!env.DB)throw new ResearchCloudError('科研记录服务暂时无法连接，请稍后重试。',503);return env.DB;}
function scope(owner:string,id?:string){if(!owner||owner.length>500)throw new ResearchCloudError('请先登录。',401);if(id&&!researchPaperIdSchema.safeParse(id).success)throw new ResearchCloudError('文献编号无效。');}
function canonical(value:unknown):string {if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';return JSON.stringify(value);}
const bytes=(value:string)=>new TextEncoder().encode(value).byteLength;
async function paperRow(owner:string,id:string){return db().prepare('SELECT metadata_json,revision,deleted,total_bytes,reset_at,created_at,updated_at,EXISTS(SELECT 1 FROM research_pdf_files f WHERE f.owner_id=research_cloud_papers.owner_id AND f.paper_id=research_cloud_papers.paper_id AND f.parent_reset_at=research_cloud_papers.reset_at) AS file_available FROM research_cloud_papers WHERE owner_id=? AND paper_id=?').bind(owner,id).first<PaperRow>();}
async function annotations(owner:string,id:string){return (await db().prepare('SELECT kind,annotation_id,payload_json,version,deleted,byte_length FROM research_cloud_annotations WHERE owner_id=? AND paper_id=?').bind(owner,id).all<AnnotationRow>()).results;}
async function readState(owner:string,id:string){const result=await db().batch([
  db().prepare('SELECT metadata_json,revision,deleted,total_bytes,reset_at,created_at,updated_at,EXISTS(SELECT 1 FROM research_pdf_files f WHERE f.owner_id=research_cloud_papers.owner_id AND f.paper_id=research_cloud_papers.paper_id AND f.parent_reset_at=research_cloud_papers.reset_at) AS file_available FROM research_cloud_papers WHERE owner_id=? AND paper_id=?').bind(owner,id),
  db().prepare('SELECT kind,annotation_id,payload_json,version,deleted,byte_length FROM research_cloud_annotations WHERE owner_id=? AND paper_id=?').bind(owner,id),
]);return {row:result[0].results[0] as PaperRow|undefined,records:result[1].results as unknown as AnnotationRow[]};}
function metadata(row:PaperRow):ResearchCloudMetadata {try{return researchPaperMetadataSchema.parse(JSON.parse(row.metadata_json));}catch{throw new ResearchCloudError('云端文献信息无法读取，请稍后重试。',503);}}
function snapshot(row:PaperRow,records:AnnotationRow[]):ResearchCloudPaper {
  const notes:ResearchNote[]=[],highlights:ResearchHighlight[]=[],noteVersions:Record<string,number>=Object.create(null),highlightVersions:Record<string,number>=Object.create(null);
  try{for(const record of records){if(record.deleted)continue;if(record.kind==='note'){notes.push(researchNoteSchema.parse(JSON.parse(record.payload_json)));noteVersions[record.annotation_id]=record.version;}else{highlights.push(researchHighlightSchema.parse(JSON.parse(record.payload_json)));highlightVersions[record.annotation_id]=record.version;}}}catch{throw new ResearchCloudError('云端笔记无法读取，请重试。',503);}
  const info=metadata(row);validateResearchCloudPositions(info,notes,highlights);
  return {...info,title:info.userTitle||info.title,createdAt:row.created_at,updatedAt:row.updated_at,notes:notes.sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id)),highlights:highlights.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id)),revision:row.revision,noteVersions,highlightVersions,fileAvailable:row.file_available===1};
}
export class ResearchCloudConflict extends ResearchCloudError {constructor(public paper:ResearchCloudPaper|null,message='这条科研记录已在其他设备更新，请查看最新内容后重试。',public deleted=false,public paperId?:string){super(message,409);}}
async function conflict(owner:string,id:string,message?:string):Promise<never>{const {row,records}=await readState(owner,id);throw new ResearchCloudConflict(row&&!row.deleted?snapshot(row,records):null,message,row?.deleted===1,id);}
export async function getResearchCloudPaper(owner:string,id:string):Promise<ResearchCloudPaper>{scope(owner,id);const {row,records}=await readState(owner,id);if(!row||row.deleted)throw new ResearchCloudError('文献已移除或不属于当前账号。',404);return snapshot(row,records);}
export async function listResearchCloudPapers(owner:string):Promise<ResearchCloudPaper[]>{scope(owner);const rows=(await db().prepare('SELECT paper_id FROM research_cloud_papers WHERE owner_id=? AND deleted=0 ORDER BY updated_at DESC').bind(owner).all<{paper_id:string}>()).results;const result:ResearchCloudPaper[]=[];for(const row of rows){const state=await readState(owner,row.paper_id);if(state.row&&!state.row.deleted)result.push(snapshot(state.row,state.records));}return result.sort((a,b)=>(b.lastOpenedAt||0)-(a.lastOpenedAt||0)||b.createdAt-a.createdAt);}

async function register(owner:string,input:ResearchCloudRegistration):Promise<ResearchCloudPaper>{
  const {notes:ignoredNotes,highlights:ignoredHighlights,...info}=input.paper;void ignoredNotes;void ignoredHighlights;
  const id=info.id,now=Date.now();scope(owner,id);const old=await paperRow(owner,id);
  if(old?.deleted){if(input.mode!=='register'||input.restoreDeleted!==true)return conflict(owner,id,'这篇文献已在其他设备移除，旧记录没有重新上传。');
    const restored=await db().prepare('UPDATE research_cloud_papers SET metadata_json=?,revision=revision+1,deleted=0,total_bytes=0,reset_at=?,created_at=?,updated_at=? WHERE owner_id=? AND paper_id=? AND revision=? AND deleted=1').bind(canonical(info),Math.max(now,old.reset_at+1),info.createdAt,now,owner,id,old.revision).run();if(!restored.meta.changes)return conflict(owner,id);return getResearchCloudPaper(owner,id);
  }
  if(!old)await db().prepare('INSERT OR IGNORE INTO research_cloud_papers(owner_id,paper_id,metadata_json,revision,deleted,total_bytes,reset_at,created_at,updated_at) VALUES(?,?,?,1,0,0,0,?,?)').bind(owner,id,canonical(info),info.createdAt,now).run();
  return getResearchCloudPaper(owner,id);
}

/** Each annotation is a distinct record. A parent CAS guards the atomic batch,
 * and is retried for unrelated concurrent additions; the annotation's own
 * version is never silently rebased. Deleted rows remain as tombstones. */
async function mutateAnnotation(owner:string,id:string,op:ResearchCloudAnnotationMutation):Promise<ResearchCloudPaper>{
  for(let attempt=0;attempt<6;attempt++){
    const {row,records}=await readState(owner,id);if(!row||row.deleted)return conflict(owner,id,'文献已在其他设备移除，本次修改没有保存。');
    const old=records.find(record=>record.kind===op.kind&&record.annotation_id===op.id),payload='value'in op?canonical(op.value):old?.payload_json||'{}';
    if(op.delete&&old?.deleted)return snapshot(row,records);
    if(!op.delete&&old&&!old.deleted&&old.payload_json===payload)return snapshot(row,records);
    if((old?.version||0)!==op.expectedVersion||old?.deleted)return conflict(owner,id);
    if(op.delete&&!old)return conflict(owner,id,'该记录已移除，请刷新后重试。');
    const current=snapshot(row,records);
    if(!op.delete){validateResearchCloudPositions(metadata(row),op.kind==='note'?[op.value as ResearchNote]:[],op.kind==='highlight'?[op.value as ResearchHighlight]:[]);if(!old&&(op.kind==='note'?current.notes.length:(current.highlights||[]).length)>=researchCloudLimits.annotations)throw new ResearchCloudError('当前文献笔记或高亮过多，请导出整理后再保存。',413);}
    const byteLength=op.delete?0:bytes(payload),delta=byteLength-(old&&!old.deleted?old.byte_length:0);if(row.total_bytes+delta>researchCloudLimits.documentBytes)throw new ResearchCloudError('当前文献笔记内容过多，请导出整理后再保存。',413);
    const token=crypto.randomUUID(),now=Date.now(),nextVersion=(old?.version||0)+1;
    const results=await db().batch([
      db().prepare('UPDATE research_cloud_papers SET revision=revision+1,mutation_token=?,total_bytes=total_bytes+?,updated_at=? WHERE owner_id=? AND paper_id=? AND revision=? AND deleted=0').bind(token,delta,now,owner,id,row.revision),
      db().prepare('INSERT INTO research_cloud_annotations(owner_id,paper_id,kind,annotation_id,payload_json,version,deleted,byte_length,updated_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM research_cloud_papers WHERE owner_id=? AND paper_id=? AND mutation_token=? AND deleted=0) ON CONFLICT(owner_id,paper_id,kind,annotation_id) DO UPDATE SET payload_json=excluded.payload_json,version=excluded.version,deleted=excluded.deleted,byte_length=excluded.byte_length,updated_at=excluded.updated_at').bind(owner,id,op.kind,op.id,payload,nextVersion,op.delete?1:0,byteLength,now,owner,id,token),
    ]);
    if(results[0].meta.changes)return getResearchCloudPaper(owner,id);
  }
  return conflict(owner,id,'其他设备正在更新这篇文献，请稍后重试。');
}
export async function patchResearchCloudPaper(owner:string,id:string,value:unknown):Promise<ResearchCloudPaper>{
  scope(owner,id);const input=validateResearchCloudMutation(value);if(input.annotation)return mutateAnnotation(owner,id,input.annotation);
  const {row,records}=await readState(owner,id);if(!row||row.deleted)return conflict(owner,id,'文献已在其他设备移除，本次修改没有保存。');
  const old=metadata(row),next={...old,...input.metadata};next.title=next.userTitle||next.title;
  if(canonical(old)===canonical(next))return snapshot(row,records);
  if(row.revision!==input.expectedRevision)return conflict(owner,id);
  const current=snapshot(row,records);validateResearchCloudPositions(next,current.notes,current.highlights||[]);
  const result=await db().prepare('UPDATE research_cloud_papers SET metadata_json=?,revision=revision+1,updated_at=? WHERE owner_id=? AND paper_id=? AND revision=? AND deleted=0').bind(canonical(next),Date.now(),owner,id,input.expectedRevision).run();
  if(!result.meta.changes)return conflict(owner,id);return getResearchCloudPaper(owner,id);
}

export async function registerResearchCloudPaper(owner:string,value:unknown):Promise<ResearchCloudPaper>{
  scope(owner);const input=validateResearchCloudRegistration(value),source=input.paper;validateResearchCloudPositions(source,source.notes||[],source.highlights||[]);
  let saved=await register(owner,input);if(input.mode!=='migrate')return saved;
  const row=await paperRow(owner,source.id);if(row&&row.reset_at>0&&source.updatedAt<=row.reset_at)return saved;
  if(!saved.pageCount&&source.pageCount){saved=await patchResearchCloudPaper(owner,source.id,{expectedRevision:saved.revision,metadata:{pageCount:source.pageCount}});}
  for(const kind of ['note','highlight'] as const)for(const original of kind==='note'?source.notes||[]:source.highlights||[]){
    // Recheck tombstones for every entry: an older second-device migration must
    // never revive a note deleted by the first device after its own migration.
    for(let attempt=0;attempt<6;attempt++){
      const records=await annotations(owner,source.id),prior=records.find(record=>record.kind===kind&&record.annotation_id===original.id);if(prior?.deleted)break;
      let item:ResearchNote|ResearchHighlight=original;
      if(prior&&prior.payload_json!==canonical(original)){
        const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(original))))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
        item={...original,id:original.id.slice(0,140)+'-legacy-'+digest.slice(0,32)};const copy=records.find(record=>record.kind===kind&&record.annotation_id===item.id);if(copy?.deleted)break;
      }
      try{saved=await mutateAnnotation(owner,source.id,{kind,id:item.id,expectedVersion:0,value:item} as ResearchCloudAnnotationMutation);break;}catch(error){
        if(error instanceof ResearchCloudConflict&&error.paper&&attempt<5)continue;throw error;
      }
    }
  }
  return getResearchCloudPaper(owner,source.id);
}
export async function deleteResearchCloudPaper(owner:string,id:string,value:unknown):Promise<void>{
  scope(owner,id);const {expectedRevision}=validateResearchCloudDelete(value),row=await paperRow(owner,id);if(!row||row.deleted)return;if(row.revision!==expectedRevision)return conflict(owner,id,'这篇文献的记录已更新，请刷新后确认移除。');
  const token=crypto.randomUUID(),now=Date.now(),results=await db().batch([
    db().prepare('UPDATE research_cloud_papers SET deleted=1,revision=revision+1,mutation_token=?,total_bytes=0,reset_at=?,updated_at=? WHERE owner_id=? AND paper_id=? AND revision=? AND deleted=0').bind(token,Math.max(now,row.reset_at+1),now,owner,id,expectedRevision),
    db().prepare('UPDATE research_cloud_annotations SET deleted=1,version=version+1,byte_length=0,updated_at=? WHERE owner_id=? AND paper_id=? AND deleted=0 AND EXISTS(SELECT 1 FROM research_cloud_papers WHERE owner_id=? AND paper_id=? AND mutation_token=? AND deleted=1)').bind(now,owner,id,owner,id,token),
    ...researchFileDeleteStatements(owner,id,token),
  ]);if(!results[0].meta.changes)return conflict(owner,id);
}
