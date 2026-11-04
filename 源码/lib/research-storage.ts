import {localGet,localSet,localMutate} from './local-data/database';
import {isDiskLibraryWorkspace} from './local-data/disk-library';
import {loadLocalResearchFile,storeLocalResearchFile,researchPaperKey} from './local-data/research';
import type {ResearchHighlight, ResearchHighlightRect} from './research-highlight-types';
import {fetchResearchCloudLibrary,fetchResearchCloudPaper,registerResearchCloudPaper,deleteResearchCloudPaper,setResearchCloudLocalAvailability,getResearchCloudSnapshot,prepareResearchPaperUpdate,applyResearchPaperUpdate} from './research-cloud-client';
import type {ResearchCloudPaper} from './research-cloud-types';
import {downloadResearchCloudFile,verifyResearchFile,type ResearchFileTransferOptions} from './research-file-client';
export type {ResearchFileTransferOptions,ResearchFileProgress} from './research-file-client';
export {prepareResearchPaperUpdate,applyResearchPaperUpdate,ResearchPaperConflict} from './research-cloud-client';
export type {ResearchPaperUpdatePlan} from './research-cloud-client';

export type ResearchImageRegion = {x:number;y:number;width:number;height:number};
export type ResearchImageSource = {page:number;region:ResearchImageRegion};
export type ResearchNote = {id:string; page:number; pages?:number[]; imageRegion?:ResearchImageRegion; imageSources?:ResearchImageSource[]; quote:string; content:string; createdAt:number};
export type ResearchPaper = {id:string; name:string; title:string; userTitle?:string; extractedTitle?:string; lastOpenedAt?:number; zoom?:number|'fit'|'page'; relativeTop?:number; size:number; pageCount:number; page:number; createdAt:number; updatedAt:number; notes:ResearchNote[]; highlights?:ResearchHighlight[];localFileAvailable?:boolean;fileAvailable?:boolean;fileUploading?:boolean;fileSyncError?:string};
export type ResearchPaperPatch = Partial<Pick<ResearchPaper,'title'|'userTitle'|'extractedTitle'|'lastOpenedAt'|'zoom'|'relativeTop'|'pageCount'|'page'|'notes'|'highlights'>>;
type StoredPaper = ResearchPaper & {schema:1; owner:string};
type StoredFile = {owner:string; id:string; blob:Blob};

// Original PDFs and annotations are authoritative in the local database.
// Composite keys keep every account's metadata and original PDF isolated.
const DATABASE = 'transight-research';
const PAPERS = 'papers', FILES = 'files';
const MAX_BYTES = 60 * 1024 * 1024;
const OPEN_TIMEOUT = 10_000, TRANSACTION_TIMEOUT = 30_000;
function announce(owner:string,id:string,deleted=false){if(typeof BroadcastChannel==='undefined')return;try{const channel=new BroadcastChannel('transight-research-library');channel.postMessage({owner,id,deleted});channel.close();}catch{/* Storage remains authoritative when cross-tab broadcasts are unavailable. */}}

function requireOwner(owner:string):void {
  if (typeof owner !== 'string' || !owner.trim()) throw new Error('请选择有效的本机资料空间。');
}
function requireId(id:string):void {
  if (typeof id !== 'string' || !/^pdf-[a-f0-9]{64}$/.test(id)) throw new Error('文献标识无效，请重新打开文献。');
}
function storageError(error:unknown):Error {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return new Error('浏览器存储空间不足，文献未保存。请释放空间后重新导入。');
  return error instanceof Error ? error : new Error('文献未能保存，请检查浏览器存储权限后重试。');
}
function database():Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('此浏览器无法保存科研文献，请使用支持本地存储的浏览器。'));
  return new Promise((resolve,reject) => {
    let settled = false;
    const finish = (db?:IDBDatabase,error?:unknown) => {
      if (settled) {db?.close(); return;}
      settled = true; clearTimeout(timer);
      if (db) resolve(db); else reject(storageError(error));
    };
    const timer = setTimeout(() => finish(undefined,new Error('读取文献存储超时，请重试。')),OPEN_TIMEOUT);
    try {
      const request = indexedDB.open(DATABASE,1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PAPERS)) {
          const store = db.createObjectStore(PAPERS,{keyPath:['owner','id']});
          store.createIndex('owner','owner');
        }
        if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES,{keyPath:['owner','id']});
      };
      request.onsuccess = () => {request.result.onversionchange = () => request.result.close(); finish(request.result);};
      request.onerror = () => finish(undefined,request.error ?? new Error('无法打开文献存储。'));
      request.onblocked = () => finish(undefined,new Error('文献存储正在更新，请关闭其他 Transight 页面后重试。'));
    } catch (error) {finish(undefined,error);}
  });
}

// Resolve only after the entire transaction commits. A request's success event
// alone does not guarantee that the PDF and its metadata have both been saved.
async function transaction<T>(stores:string[],mode:IDBTransactionMode,operation:(tx:IDBTransaction,result:(value:T)=>void,fail:(error:unknown)=>void)=>void):Promise<T> {
  const db = await database();
  return new Promise((resolve,reject) => {
    let value:T, failure:unknown, settled = false, tx:IDBTransaction;
    const finish = (ok:boolean,error?:unknown) => {
      if (settled) return;
      settled = true; clearTimeout(timer); db.close();
      if (ok) resolve(value); else reject(storageError(error));
    };
    const timer = setTimeout(() => {
      failure = new Error('文献存储操作超时，未确认保存，请重试。');
      try {tx?.abort();} catch {finish(false,failure);}
    },TRANSACTION_TIMEOUT);
    try {
      tx = db.transaction(stores,mode);
      const fail = (error:unknown) => {failure = error; try {tx.abort();} catch {finish(false,error);}};
      tx.oncomplete = () => finish(true);
      tx.onabort = () => finish(false,failure ?? tx.error ?? new Error('文献存储操作未完成，请重试。'));
      tx.onerror = () => {}; // The transaction abort event supplies the final outcome.
      operation(tx,next => {value = next;},fail);
    } catch (error) {
      failure = error;
      try {tx!.abort();} catch {finish(false,error);}
    }
  });
}
function validImageRegion(value:unknown):value is ResearchImageRegion {
  if (!value || typeof value !== 'object') return false;
  const region = value as ResearchImageRegion;
  return ['x','y','width','height'].every(key=>Number.isFinite(region[key as keyof ResearchImageRegion])) &&
    region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0 && region.x+region.width <= 1.000001 && region.y+region.height <= 1.000001;
}
function validHighlightRect(value:unknown):value is ResearchHighlightRect {
  if (!value || typeof value !== 'object') return false;
  const rect = value as ResearchHighlightRect;
  return ['x','y','width','height'].every(key => Number.isFinite(rect[key as keyof ResearchHighlightRect]) && rect[key as keyof ResearchHighlightRect] <= 1) &&
    rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0 && rect.x+rect.width <= 1.000001 && rect.y+rect.height <= 1.000001;
}
function validHighlight(value:unknown):value is ResearchHighlight {
  if (!value || typeof value !== 'object') return false;
  const highlight = value as ResearchHighlight;
  return typeof highlight.id === 'string' && !!highlight.id.trim() && highlight.id.length <= 200 &&
    ['yellow','green','blue','pink'].includes(highlight.color) && typeof highlight.quote === 'string' && !!highlight.quote.trim() && highlight.quote.length <= 12_000 &&
    Number.isFinite(highlight.createdAt) && highlight.createdAt >= 0 && Array.isArray(highlight.segments) && highlight.segments.length >= 1 && highlight.segments.length <= 8 &&
    Array.from(highlight.segments).every(segment => segment && typeof segment === 'object' && Number.isInteger(segment.page) && segment.page >= 1 && segment.page <= 500 &&
      typeof segment.text === 'string' && !!segment.text.trim() && Array.isArray(segment.rects) && segment.rects.length >= 1 && segment.rects.length <= 300 && Array.from(segment.rects).every(validHighlightRect)) &&
    highlight.segments.reduce((length,segment) => length+segment.text.length,0) <= 12_000;
}
function validHighlights(value:unknown):value is ResearchHighlight[] {
  return Array.isArray(value) && value.length <= 2000 && Array.from(value).every(validHighlight) && new Set(value.map(highlight => highlight.id)).size === value.length;
}
function cloneHighlights(highlights:ResearchHighlight[]):ResearchHighlight[] {
  return highlights.map(highlight => ({id:highlight.id,color:highlight.color,quote:highlight.quote,createdAt:highlight.createdAt,
    segments:highlight.segments.map(segment => ({page:segment.page,text:segment.text,rects:segment.rects.map(rect => ({x:rect.x,y:rect.y,width:rect.width,height:rect.height}))}))}));
}
function highlightsWithinPaper(highlights:ResearchHighlight[],pageCount:number):boolean {
  return highlights.every(highlight => highlight.segments.every(segment => segment.page <= pageCount));
}
function imageRegionKey(region:ResearchImageRegion):string {
  return [region.x,region.y,region.width,region.height].map(value=>Math.round(value*1_000_000)).join(':');
}
function validImageSources(note:ResearchNote):boolean {
  if (note.imageSources === undefined) return true;
  const sources = note.imageSources;
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 3 || !sources.every(source=>source && typeof source === 'object' &&
    Number.isInteger(source.page) && source.page >= 1 && source.page <= 500 && validImageRegion(source.region))) return false;
  if (new Set(sources.map(source=>`${source.page}:${imageRegionKey(source.region)}`)).size !== sources.length) return false;
  const pages = [...new Set(sources.map(source=>source.page))].sort((a,b)=>a-b), declared = note.pages || [note.page];
  if (note.page !== pages[0] || declared.length !== pages.length || declared.some((page,index)=>page !== pages[index])) return false;
  // A legacy rectangle describes exactly one image. It must never be reused
  // for every page in a multi-image note; each source owns its own rectangle.
  return note.imageRegion === undefined || (sources.length === 1 && validImageRegion(note.imageRegion) && imageRegionKey(note.imageRegion) === imageRegionKey(sources[0].region));
}
function validNote(value:unknown):value is ResearchNote {
  if (!value || typeof value !== 'object') return false;
  const note = value as ResearchNote;
  return typeof note.id === 'string' && note.id.length > 0 && note.id.length <= 200 && Number.isInteger(note.page) && note.page >= 1 && note.page <= 500 &&
    (note.pages === undefined || (Array.isArray(note.pages) && note.pages.length >= 1 && note.pages.length <= 8 && note.pages[0] === note.page && note.pages.every((page,index) => Number.isInteger(page) && page >= 1 && page <= 500 && (index === 0 || page > note.pages![index-1])))) &&
    (note.imageRegion === undefined || (validImageRegion(note.imageRegion) && (!note.pages || note.pages.length === 1))) && validImageSources(note) &&
    typeof note.quote === 'string' && note.quote.length <= 20_000 && typeof note.content === 'string' && note.content.length <= 50_000 && Number.isFinite(note.createdAt) && note.createdAt >= 0;
}
function paperFromRecord(value:unknown,owner:string,id?:string):ResearchPaper {
  const row = value as StoredPaper | undefined;
  if (!row || row.schema !== 1 || row.owner !== owner || (id && row.id !== id) || !/^pdf-[a-f0-9]{64}$/.test(row.id) ||
      typeof row.name !== 'string' || typeof row.title !== 'string' || !Number.isInteger(row.size) || row.size <= 0 || row.size > MAX_BYTES ||
      !Number.isInteger(row.pageCount) || row.pageCount < 0 || !Number.isInteger(row.page) || row.page < 1 ||
      !Number.isFinite(row.createdAt) || !Number.isFinite(row.updatedAt) || !Array.isArray(row.notes) || !row.notes.every(validNote) ||
      (row.userTitle!==undefined&&(typeof row.userTitle!=='string'||!row.userTitle.trim()||row.userTitle.length>500)) ||
      (row.extractedTitle!==undefined&&(typeof row.extractedTitle!=='string'||!row.extractedTitle.trim()||row.extractedTitle.length>500)) ||
      (row.highlights !== undefined && (!validHighlights(row.highlights) || !highlightsWithinPaper(row.highlights,row.pageCount)))) {
    throw new Error('保存的文献信息无法读取，原文件仍保留，请重新导入或稍后重试。');
  }
  return {id:row.id,name:row.name,title:row.userTitle||row.title,...(row.userTitle?{userTitle:row.userTitle}:{}),...(row.extractedTitle?{extractedTitle:row.extractedTitle}:{}),...(Number.isFinite(row.lastOpenedAt)?{lastOpenedAt:row.lastOpenedAt}:{}),...((typeof row.zoom==='number'&&row.zoom>=.2&&row.zoom<=3)||row.zoom==='fit'||row.zoom==='page'?{zoom:row.zoom}:{}),...(Number.isFinite(row.relativeTop)?{relativeTop:row.relativeTop}:{}),size:row.size,pageCount:row.pageCount,page:row.page,createdAt:row.createdAt,updatedAt:row.updatedAt,notes:row.notes,highlights:cloneHighlights(row.highlights || [])};
}

// Legacy browser records are migrated locally only. No automatic cloud reads,
// registration or upload occurs while opening the shelf.
const localMigrations=new Map<string,Promise<void>>();
export async function migrateLegacyLocalResearch(owner:string){
  if(isDiskLibraryWorkspace(owner))return;
  let pending=localMigrations.get(owner);if(pending)return pending;
  pending=(async()=>{
    const rows=await transaction<unknown[]>([PAPERS],'readonly',(tx,result)=>{const request=tx.objectStore(PAPERS).index('owner').getAll(owner);request.onsuccess=()=>result(request.result);});
    for(const value of rows){const row=value as StoredPaper;if(!row?.id||await localGet(owner,researchPaperKey(row.id)))continue;
      const file=await transaction<Blob|undefined>([FILES],'readonly',(tx,result)=>{const request=tx.objectStore(FILES).get([owner,row.id]);request.onsuccess=()=>result((request.result as StoredFile|undefined)?.blob);});
      let paper:ResearchPaper;
      if(row.schema===1)paper=paperFromRecord(row,owner);
      else if(file instanceof Blob)paper={id:row.id,name:row.name,title:row.name.replace(/\.pdf$/i,''),size:file.size,pageCount:0,page:1,createdAt:row.createdAt||Date.now(),updatedAt:Date.now(),notes:[],highlights:[]};
      else continue;
      if(file instanceof Blob)await storeLocalResearchFile(owner,paper.id,file);
      await registerResearchCloudPaper(owner,{mode:'migrate',paper:registrationPaper(paper)});
      if(row.schema!==1)await localSet(owner,'research:legacy-file-only:'+paper.id,true);
    }
  })().catch(error=>{localMigrations.delete(owner);throw error;});localMigrations.set(owner,pending);return pending;
}
function registrationPaper(paper:ResearchPaper){const {id,name,title,userTitle,extractedTitle,lastOpenedAt,zoom,relativeTop,size,pageCount,page,createdAt,updatedAt,notes,highlights}=paper;return {id,name,title,...(userTitle?{userTitle}:{}),...(extractedTitle?{extractedTitle}:{}),...(lastOpenedAt!==undefined?{lastOpenedAt}:{}),...(zoom!==undefined?{zoom}:{}),...(relativeTop!==undefined?{relativeTop}:{}),size,pageCount,page,createdAt,updatedAt,notes,highlights:highlights||[]};}
async function available(owner:string,paper:ResearchCloudPaper){const file=await loadLocalResearchFile(owner,paper.id),exists=file instanceof Blob;setResearchCloudLocalAvailability(owner,paper.id,exists);return {...paper,fileAvailable:exists,localFileAvailable:exists};}
export async function listResearchPapers(owner:string):Promise<ResearchCloudPaper[]>{requireOwner(owner);await migrateLegacyLocalResearch(owner);return Promise.all((await fetchResearchCloudLibrary(owner)).map(paper=>available(owner,paper)));}
export async function getResearchPaper(owner:string,id:string):Promise<ResearchCloudPaper>{requireOwner(owner);requireId(id);await migrateLegacyLocalResearch(owner);return available(owner,await fetchResearchCloudPaper(owner,id));}
export async function importResearchPaper(owner:string,file:File,options:ResearchFileTransferOptions={}):Promise<ResearchCloudPaper>{
  requireOwner(owner);if(!(file instanceof Blob)||typeof file.name!=='string'||!file.size)throw new Error('请选择有效的 PDF 文献。');if(file.size>MAX_BYTES)throw new Error('科研阅读支持 60 MB 以内的 PDF 文献。');
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer()),id='pdf-'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');await verifyResearchFile(id,file,options);await migrateLegacyLocalResearch(owner);
  const now=Date.now(),incoming:ResearchPaper={id,name:file.name.slice(0,1000),title:file.name.replace(/\.pdf$/i,'').trim().slice(0,500)||'未命名文献',size:file.size,pageCount:0,page:1,createdAt:now,updatedAt:now,notes:[],highlights:[]};
  // Commit file first; a metadata failure can leave an orphan but never a
  // visible entry pointing to a partially saved original.
  await storeLocalResearchFile(owner,id,file);const paper=await registerResearchCloudPaper(owner,{mode:'register',paper:registrationPaper(incoming),restoreDeleted:true});announce(owner,id);return available(owner,paper);
}
export async function readResearchFile(owner:string,id:string,options:ResearchFileTransferOptions={}):Promise<Blob>{requireOwner(owner);requireId(id);await migrateLegacyLocalResearch(owner);const paper=await fetchResearchCloudPaper(owner,id),file=await loadLocalResearchFile(owner,id);if(!(file instanceof Blob))throw Object.assign(new Error('本机没有这篇文献的原始 PDF，请重新选择同一文件，已有笔记会保留。'),{code:'research-pdf-missing'});if(file.size!==paper.size)throw new Error('本机 PDF 大小与文献记录不一致。');await verifyResearchFile(id,file,options);return file;}
export async function syncResearchPaperFile(owner:string,id:string,options:ResearchFileTransferOptions={}):Promise<ResearchCloudPaper>{await readResearchFile(owner,id,options);return getResearchPaper(owner,id);}
export async function updateResearchPaper(owner:string,id:string,patch:ResearchPaperPatch):Promise<ResearchCloudPaper>{requireOwner(owner);requireId(id);const base=getResearchCloudSnapshot(owner,id)||await getResearchPaper(owner,id);return applyResearchPaperUpdate(owner,id,prepareResearchPaperUpdate(base,patch));}
export async function deleteResearchPaper(owner:string,id:string,expectedRevision?:number):Promise<void>{requireOwner(owner);requireId(id);const revision=expectedRevision??(await getResearchPaper(owner,id)).revision;await deleteResearchCloudPaper(owner,id,revision);if(!isDiskLibraryWorkspace(owner))await transaction<void>([PAPERS,FILES],'readwrite',(tx,result)=>{tx.objectStore(PAPERS).delete([owner,id]);tx.objectStore(FILES).delete([owner,id]);result(undefined);});}
/** Explicit read-only migration. This never deletes or writes server records. */
export async function migrateResearchFromCloud(owner:string,onProgress?:(completed:number,total:number)=>void){
  requireOwner(owner);const response=await fetch('/api/research/library',{cache:'no-store',headers:{'X-Reading-Owner':owner}});const data=await response.json() as {papers:ResearchCloudPaper[];error?:string};if(!response.ok||!Array.isArray(data.papers))throw new Error(data.error||'旧账号资料暂时无法读取。');let completed=0;
  for(const paper of data.papers){
    const existing=await localGet<ResearchCloudPaper>(owner,researchPaperKey(paper.id)),legacyFileOnly=await localGet(owner,'research:legacy-file-only:'+paper.id);
    if(paper.fileAvailable&&!await loadLocalResearchFile(owner,paper.id)){const file=await downloadResearchCloudFile(owner,paper.id);await storeLocalResearchFile(owner,paper.id,file);}
    if(!existing)await localSet(owner,researchPaperKey(paper.id),paper);
    else {
      // A read-only import preserves differing same-id annotations as copies;
      // neither an existing local edit nor the old source is overwritten.
      const merge=async<T extends {id:string}>(remote:T[],local:T[])=>{const result=local.map(item=>structuredClone(item));for(const item of remote){const found=result.find(value=>value.id===item.id);if(!found)result.push(item);else if(JSON.stringify(found)!==JSON.stringify(item)){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(item))),copyId='import-'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');if(!result.some(value=>value.id===copyId))result.push({...item,id:copyId});}}return result;};
      const notes=await merge(paper.notes,existing.notes),highlights=await merge(paper.highlights||[],existing.highlights||[]),metadata=legacyFileOnly?{...existing,...paper}:{...paper,...existing};
      await localMutate<ResearchCloudPaper>(owner,researchPaperKey(paper.id),latest=>{if(!latest||latest.revision!==existing.revision)throw new Error('迁移期间本机记录已更新，已保留修改，请重新导入旧账号资料。');return {...metadata,pageCount:Math.max(existing.pageCount,paper.pageCount),notes,highlights,revision:Math.max(existing.revision,paper.revision)+1,noteVersions:Object.fromEntries(notes.map(item=>[item.id,Math.max(existing.noteVersions[item.id]||0,paper.noteVersions[item.id]||0,1)])),highlightVersions:Object.fromEntries(highlights.map(item=>[item.id,Math.max(existing.highlightVersions[item.id]||0,paper.highlightVersions[item.id]||0,1)]))};});
    }
    onProgress?.(++completed,data.papers.length);
  }
  return completed;
}
