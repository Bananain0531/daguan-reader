'use client';
import {localGet,localList,localMutate,localRecordsTransaction} from './database';
import {writeLocalFile,readLocalFile,hasLocalFile,discardLocalFileValue} from './file-store';
import {researchGuideKey} from '../research-guide';
import {researchPaperPreferenceKey} from '../research-reading-preferences';
import {researchPreparationKey} from '../research-preparation-state';
import {validateResearchCloudMutation,validateResearchCloudPaper,validateResearchCloudRegistration,validateResearchCloudPositions,type ResearchCloudPaper,type ResearchCloudMutation,type ResearchCloudRegistration} from '../research-cloud-types';
export const researchPaperKey=(id:string)=>'research:paper:'+id;
export const researchFileKey=(id:string)=>'research:file:'+id;
export class LocalResearchConflict extends Error {status=409;constructor(public paper:ResearchCloudPaper|null,public deleted=false,public paperId?:string){super(deleted?'文献已在另一标签页删除。':'这条记录已在另一标签页更新，请核对后保存。');}}
export async function getLocalResearchPaper(owner:string,id:string){const value=await localGet<ResearchCloudPaper>(owner,researchPaperKey(id));if(!value)throw Object.assign(new Error('本机文献库中未找到这篇文献。'),{status:404});return value;}
export async function listLocalResearchPapers(owner:string){return (await localList<ResearchCloudPaper>(owner,'research:paper:')).map(row=>row.value).sort((a,b)=>b.updatedAt-a.updatedAt);}
export async function registerLocalResearchPaper(owner:string,input:ResearchCloudRegistration){const registration=validateResearchCloudRegistration(input);return (await localMutate<ResearchCloudPaper>(owner,researchPaperKey(registration.paper.id),current=>{
  if(current)return current;
  const paper=registration.paper,notes=paper.notes||[],highlights=paper.highlights||[];
  return validateResearchCloudPaper({...paper,notes,highlights,revision:1,noteVersions:Object.fromEntries(notes.map(note=>[note.id,1])),highlightVersions:Object.fromEntries(highlights.map(highlight=>[highlight.id,1]))});
}))!;}
export async function mutateLocalResearchPaper(owner:string,id:string,input:ResearchCloudMutation){const mutation=validateResearchCloudMutation(input);return (await localMutate<ResearchCloudPaper>(owner,researchPaperKey(id),current=>{
  if(!current)throw new LocalResearchConflict(null,true,id);
  const next=structuredClone(current);
  if(mutation.metadata){if(current.revision!==mutation.expectedRevision)throw new LocalResearchConflict(current);Object.assign(next,mutation.metadata);}
  else {const operation=mutation.annotation,key=operation.kind==='note'?'notes':'highlights',versionKey=operation.kind==='note'?'noteVersions':'highlightVersions',version=current[versionKey][operation.id]||0;
    if(version!==operation.expectedVersion)throw new LocalResearchConflict(current);
    const items=(next[key]||[]).filter(item=>item.id!==operation.id);if(!operation.delete)items.push(operation.value as never);(next[key] as unknown)=items;next[versionKey][operation.id]=version+1;
  }
  next.revision=current.revision+1;next.updatedAt=Date.now();validateResearchCloudPositions(next,next.notes,next.highlights||[]);return next;
}))!;}
export async function removeLocalResearchPaper(owner:string,id:string,expectedRevision:number) {
  const paperKey = researchPaperKey(id), fileKey = researchFileKey(id);
  const keys = [paperKey, fileKey, researchGuideKey(id),researchPaperPreferenceKey(id),researchPreparationKey(id)];
  const previousFile = await localRecordsTransaction(owner, keys, records => {
    const current = records.get(paperKey) as ResearchCloudPaper | undefined;
    if (current && current.revision !== expectedRevision) throw new LocalResearchConflict(current);
    const changes = new Map(keys.filter(key => records.get(key) !== undefined).map(key => [key, undefined]));
    return {changes, result: records.get(fileKey)};
  });
  await discardLocalFileValue(previousFile);
}
export async function storeLocalResearchFile(owner:string,id:string,file:Blob){await writeLocalFile(owner,researchFileKey(id),file);}
export const hasLocalResearchFile=(owner:string,id:string)=>hasLocalFile(owner,researchFileKey(id));
export const loadLocalResearchFile=(owner:string,id:string)=>readLocalFile(owner,researchFileKey(id));
