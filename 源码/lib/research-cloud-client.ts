import {getLocalResearchPaper,listLocalResearchPapers,registerLocalResearchPaper,mutateLocalResearchPaper,removeLocalResearchPaper,LocalResearchConflict} from './local-data/research';
import {validateResearchCloudPaper,validateResearchCloudMutation,type ResearchCloudPaper,type ResearchCloudMutation,type ResearchCloudRegistration} from './research-cloud-types';
import type {ResearchPaper,ResearchPaperPatch} from './research-storage';

const endpoint='/api/research/library';
const snapshots=new Map<string,ResearchCloudPaper>();
const scope=(owner:string,id:string)=>JSON.stringify([owner,id]);
const clone=<T>(value:T):T=>structuredClone(value);
function canonical(value:unknown):string {if(value===undefined)return 'undefined';if(!value||typeof value!=='object')return JSON.stringify(value);if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';return '{'+Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';}
function announce(owner:string,id:string,deleted=false,revision?:number){if(typeof BroadcastChannel==='undefined')return;try{const channel=new BroadcastChannel('transight-research-library');channel.postMessage({owner,id,deleted,...(revision!==undefined?{revision}:{})});channel.close();}catch{}}
function requireScope(owner:string,id?:string){if(!owner||owner.length>500)throw new Error('请选择有效的本机资料空间。');if(id&&!/^pdf-[a-f0-9]{64}$/.test(id))throw new Error('文献编号无效。');}
function remember(owner:string,input:unknown):ResearchCloudPaper {
  const paper=validateResearchCloudPaper(input),old=snapshots.get(scope(owner,paper.id));
  const next={...paper,...(old?.localFileAvailable!==undefined?{localFileAvailable:old.localFileAvailable}:{})};
  if(!old||paper.revision>=old.revision){snapshots.set(scope(owner,paper.id),clone(next));return clone(next);}
  return clone(old);
}
export function setResearchCloudLocalAvailability(owner:string,id:string,value:boolean){const old=snapshots.get(scope(owner,id));if(old)snapshots.set(scope(owner,id),{...old,localFileAvailable:value});}
export function getResearchCloudSnapshot(owner:string,id:string):ResearchCloudPaper|undefined{const value=snapshots.get(scope(owner,id));return value?clone(value):undefined;}
export class ResearchPaperConflict extends Error {
  status=409;
  constructor(message:string,public paper:ResearchCloudPaper|null,public deleted=false,public paperId?:string){super(message);this.name='ResearchPaperConflict';}
}
// Compatibility names are retained for existing reader components; all normal
// operations now commit to the local database, without network synchronization.
async function request(owner:string,url:string,method='GET',body?:unknown):Promise<Record<string,unknown>>{
  requireScope(owner);const match=url.slice(endpoint.length).split('/').filter(Boolean),id=match[0]?decodeURIComponent(match[0]):'';
  try{
    if(method==='GET')return id?{paper:await getLocalResearchPaper(owner,id)}:{papers:await listLocalResearchPapers(owner)};
    if(method==='POST')return {paper:await registerLocalResearchPaper(owner,body as ResearchCloudRegistration)};
    if(method==='PATCH')return {paper:await mutateLocalResearchPaper(owner,id,body as ResearchCloudMutation)};
    if(method==='DELETE'){await removeLocalResearchPaper(owner,id,(body as {expectedRevision:number}).expectedRevision);return {};}
    throw new Error('本机文献操作无效。');
  }catch(error){if(error instanceof LocalResearchConflict)throw new ResearchPaperConflict(error.message,error.paper,error.deleted,error.paperId);throw error;}
}
export async function fetchResearchCloudLibrary(owner:string):Promise<ResearchCloudPaper[]>{const data=await request(owner,endpoint);if(!Array.isArray(data.papers))throw new Error('科研文献列表无法读取。');return data.papers.map(paper=>remember(owner,paper));}
export async function fetchResearchCloudPaper(owner:string,id:string):Promise<ResearchCloudPaper>{requireScope(owner,id);return remember(owner,(await request(owner,endpoint+'/'+encodeURIComponent(id))).paper);}
export async function registerResearchCloudPaper(owner:string,registration:ResearchCloudRegistration):Promise<ResearchCloudPaper>{return remember(owner,(await request(owner,endpoint,'POST',registration)).paper);}
export async function deleteResearchCloudPaper(owner:string,id:string,expectedRevision:number):Promise<void>{requireScope(owner,id);await request(owner,endpoint+'/'+encodeURIComponent(id),'DELETE',{expectedRevision});snapshots.delete(scope(owner,id));announce(owner,id,true);}

export type ResearchPaperUpdatePlan={readonly id:string;readonly steps:readonly ResearchCloudMutation[];cursor:number;latest:ResearchCloudPaper;inFlight?:Promise<ResearchCloudPaper>};
/** Capture the exact reader baseline at the user's action. Subsequent refreshes
 * cannot turn this action into deletion of another device's newly added items. */
export function prepareResearchPaperUpdate(base:ResearchCloudPaper,patch:ResearchPaperPatch):ResearchPaperUpdatePlan{
  const {localFileAvailable:availability,fileUploading:uploading,fileSyncError:syncError,...wire}=base;void uploading;void syncError;
  const current=validateResearchCloudPaper(wire),steps:ResearchCloudMutation[]=[];
  if(!patch||typeof patch!=='object'||Object.keys(patch).some(key=>!['title','userTitle','extractedTitle','lastOpenedAt','zoom','relativeTop','pageCount','page','notes','highlights'].includes(key)))throw new Error('科研保存选项无效。');
  const {notes,highlights,...metadata}=patch;
  const changedMetadata=Object.fromEntries(Object.entries(metadata).filter(([key,value])=>canonical(current[key as keyof ResearchPaper])!==canonical(value)));
  if(Object.keys(changedMetadata).length)steps.push(validateResearchCloudMutation({expectedRevision:current.revision,metadata:clone(changedMetadata)}));
  for(const kind of ['note','highlight'] as const){
    const requested=kind==='note'?notes:highlights;if(requested===undefined)continue;
    if(!Array.isArray(requested)||requested.length>2000||new Set(requested.map(item=>item.id)).size!==requested.length)throw new Error('笔记或高亮编号无效。');
    const old=kind==='note'?current.notes:current.highlights||[],versions=kind==='note'?current.noteVersions:current.highlightVersions;
    const previous=new Map(old.map(item=>[item.id,item])),next=new Map(requested.map(item=>[item.id,item]));
    for(const item of requested)if(canonical(previous.get(item.id))!==canonical(item))steps.push(validateResearchCloudMutation({annotation:{kind,id:item.id,expectedVersion:versions[item.id]||0,value:clone(item)}}));
    for(const item of old)if(!next.has(item.id))steps.push(validateResearchCloudMutation({annotation:{kind,id:item.id,expectedVersion:versions[item.id],delete:true}}));
  }
  const frozen=steps.map(step=>deepFreeze(clone(step)));
  return {id:current.id,steps:Object.freeze(frozen),cursor:0,latest:{...current,...(availability!==undefined?{localFileAvailable:availability}:{})}};
}
function deepFreeze<T>(value:T):T {if(value&&typeof value==='object'){Object.freeze(value);for(const item of Object.values(value))deepFreeze(item);}return value;}
function desiredAlreadySaved(mutation:ResearchCloudMutation,paper:ResearchCloudPaper){
  if(mutation.metadata)return Object.entries(mutation.metadata).every(([key,value])=>canonical(paper[key as keyof ResearchPaper])===canonical(value));
  const operation=mutation.annotation,items=operation.kind==='note'?paper.notes:paper.highlights||[],actual=items.find(item=>item.id===operation.id);
  return operation.delete?!actual:canonical(actual)===canonical(operation.value);
}
/** A successful prefix is acknowledged in the in-memory plan. Writes commit locally, and retries keep annotation expected versions. */
export async function applyResearchPaperUpdate(owner:string,id:string,plan:ResearchPaperUpdatePlan):Promise<ResearchCloudPaper>{
  requireScope(owner,id);if(id!==plan.id)throw new Error('待保存内容与文献不一致。');if(plan.inFlight)return plan.inFlight;
  const run=async()=>{
    while(plan.cursor<plan.steps.length){
      const step=plan.steps[plan.cursor];let mutation:ResearchCloudMutation=step;
      // Reading position/extracted PDF metadata may be merged after a concurrent
      // note save. User-authored titles and annotations require explicit review.
      const mergeable=!!step.metadata&&Object.keys(step.metadata).every(key=>['page','pageCount','zoom','relativeTop','lastOpenedAt','extractedTitle'].includes(key));
      for(let attempt=0;;attempt++)try{
        const saved=remember(owner,(await request(owner,endpoint+'/'+encodeURIComponent(id),'PATCH',mutation)).paper);
        plan.latest=saved;plan.cursor++;announce(owner,id,false,saved.revision);break;
      }catch(error){
        if(error instanceof ResearchPaperConflict&&error.paper){
          if(desiredAlreadySaved(step,error.paper)){plan.latest=error.paper;plan.cursor++;break;}
          if(step.metadata&&mergeable&&attempt<2){mutation={metadata:step.metadata,expectedRevision:error.paper.revision};continue;}
        }
        throw error;
      }
    }
    const remembered=getResearchCloudSnapshot(owner,id);
    return clone(remembered&&remembered.revision>=plan.latest.revision?remembered:plan.latest);
  };
  const pending=run().finally(()=>{if(plan.inFlight===pending)delete plan.inFlight;});plan.inFlight=pending;return pending;
}
