import {hasLocalResearchFile,loadLocalResearchFile,storeLocalResearchFile} from './local-data/research';
import type {ResearchHighlight, ResearchHighlightColor, ResearchHighlightSegment} from './research-highlight-types';
import {fetchResearchCloudLibrary,fetchResearchCloudPaper,registerResearchCloudPaper,deleteResearchCloudPaper,setResearchCloudLocalAvailability,getResearchCloudSnapshot,prepareResearchPaperUpdate,applyResearchPaperUpdate} from './research-cloud-client';
import type {ResearchCloudPaper} from './research-cloud-types';
import {identifyResearchFile,verifyResearchFile,type ResearchFileTransferOptions} from './research-file-client';
export type {ResearchFileTransferOptions,ResearchFileProgress} from './research-file-client';
export {prepareResearchPaperUpdate,applyResearchPaperUpdate,ResearchPaperConflict} from './research-cloud-client';
export type {ResearchPaperUpdatePlan} from './research-cloud-client';

export type ResearchImageRegion = {x:number;y:number;width:number;height:number};
export type ResearchImageSource = {page:number;region:ResearchImageRegion};
export type ResearchNote = {id:string; kind?:'bookmark'; page:number; pages?:number[]; relativeTop?:number; color?:ResearchHighlightColor; segments?:ResearchHighlightSegment[]; imageRegion?:ResearchImageRegion; imageSources?:ResearchImageSource[]; quote:string; content:string; createdAt:number};
export type ResearchPaper = {id:string; name:string; title:string; userTitle?:string; extractedTitle?:string; lastOpenedAt?:number; zoom?:number|'fit'|'page'; relativeTop?:number; size:number; pageCount:number; page:number; createdAt:number; updatedAt:number; notes:ResearchNote[]; highlights?:ResearchHighlight[];localFileAvailable?:boolean;fileAvailable?:boolean;fileUploading?:boolean;fileSyncError?:string};
export type ResearchPaperPatch = Partial<Pick<ResearchPaper,'title'|'userTitle'|'extractedTitle'|'lastOpenedAt'|'zoom'|'relativeTop'|'pageCount'|'page'|'notes'|'highlights'>>;
const MAX_BYTES = 60 * 1024 * 1024;
function announce(owner:string,id:string,deleted=false){if(typeof BroadcastChannel==='undefined')return;try{const channel=new BroadcastChannel('transight-research-library');channel.postMessage({owner,id,deleted});channel.close();}catch{/* Storage remains authoritative when cross-tab broadcasts are unavailable. */}}

function requireOwner(owner:string):void {
  if (typeof owner !== 'string' || !owner.trim()) throw new Error('请选择有效的本机资料空间。');
}
function requireId(id:string):void {
  if (typeof id !== 'string' || !/^pdf-[a-f0-9]{64}$/.test(id)) throw new Error('文献标识无效，请重新打开文献。');
}
function registrationPaper(paper:ResearchPaper){const {id,name,title,userTitle,extractedTitle,lastOpenedAt,zoom,relativeTop,size,pageCount,page,createdAt,updatedAt,notes,highlights}=paper;return {id,name,title,...(userTitle?{userTitle}:{}),...(extractedTitle?{extractedTitle}:{}),...(lastOpenedAt!==undefined?{lastOpenedAt}:{}),...(zoom!==undefined?{zoom}:{}),...(relativeTop!==undefined?{relativeTop}:{}),size,pageCount,page,createdAt,updatedAt,notes,highlights:highlights||[]};}
async function available(owner:string,paper:ResearchCloudPaper){const exists=await hasLocalResearchFile(owner,paper.id);setResearchCloudLocalAvailability(owner,paper.id,exists);return {...paper,fileAvailable:exists,localFileAvailable:exists};}
export async function listResearchPapers(owner:string):Promise<ResearchCloudPaper[]>{requireOwner(owner);return Promise.all((await fetchResearchCloudLibrary(owner)).map(paper=>available(owner,paper)));}
export async function getResearchPaper(owner:string,id:string):Promise<ResearchCloudPaper>{requireOwner(owner);requireId(id);return available(owner,await fetchResearchCloudPaper(owner,id));}
export async function importResearchPaper(owner:string,file:File,options:ResearchFileTransferOptions={}):Promise<ResearchCloudPaper>{
  requireOwner(owner);if(!(file instanceof Blob)||typeof file.name!=='string'||!file.size)throw new Error('请选择有效的 PDF 文献。');if(file.size>MAX_BYTES)throw new Error('科研阅读支持 60 MB 以内的 PDF 文献。');
  const id=await identifyResearchFile(file,options);
  const now=Date.now(),incoming:ResearchPaper={id,name:file.name.slice(0,1000),title:file.name.replace(/\.pdf$/i,'').trim().slice(0,500)||'未命名文献',size:file.size,pageCount:0,page:1,createdAt:now,updatedAt:now,notes:[],highlights:[]};
  // Commit file first; a metadata failure can leave an orphan but never a
  // visible entry pointing to a partially saved original.
  await storeLocalResearchFile(owner,id,file);const paper=await registerResearchCloudPaper(owner,{mode:'register',paper:registrationPaper(incoming),restoreDeleted:true});announce(owner,id);return available(owner,paper);
}
export async function readResearchFile(owner:string,id:string,options:ResearchFileTransferOptions={}):Promise<Blob>{requireOwner(owner);requireId(id);const paper=await fetchResearchCloudPaper(owner,id),file=await loadLocalResearchFile(owner,id);if(!(file instanceof Blob))throw Object.assign(new Error('本机没有这篇文献的原始 PDF，请重新选择同一文件，已有笔记会保留。'),{code:'research-pdf-missing'});if(file.size!==paper.size)throw new Error('本机 PDF 大小与文献记录不一致。');await verifyResearchFile(id,file,options);return file;}
export async function syncResearchPaperFile(owner:string,id:string,options:ResearchFileTransferOptions={}):Promise<ResearchCloudPaper>{await readResearchFile(owner,id,options);return getResearchPaper(owner,id);}
export async function updateResearchPaper(owner:string,id:string,patch:ResearchPaperPatch):Promise<ResearchCloudPaper>{requireOwner(owner);requireId(id);const base=getResearchCloudSnapshot(owner,id)||await getResearchPaper(owner,id);return applyResearchPaperUpdate(owner,id,prepareResearchPaperUpdate(base,patch));}
export async function deleteResearchPaper(owner:string,id:string,expectedRevision?:number):Promise<void>{requireOwner(owner);requireId(id);const revision=expectedRevision??(await getResearchPaper(owner,id)).revision;await deleteResearchCloudPaper(owner,id,revision);}
