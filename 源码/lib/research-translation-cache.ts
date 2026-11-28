import {researchTranslationLimits} from './research-translation-types';
import type {ResearchTranslationBlock,ResearchTranslationIdentity} from './research-translation-types';
import {localDelete,localGet,localList,localMutate,localSet} from './local-data/database';
import {isDiskLibraryWorkspace} from './local-data/disk-library';
import {runCacheTask,translationBlockKey,translationBlockPrefix,translationCachePrefix,translationEmptyKey,translationModelKey} from './local-data/cache-coordination';
export type CachedResearchTranslation=Pick<ResearchTranslationBlock,'id'|'page'|'index'|'sourceHash'>&{translation:string;continuityVersion?:2};
type Row=CachedResearchTranslation&{key:string;owner:string;paperId:string;variant:string;scope:string;schema:1};
type EmptyRow={scope:string;owner:string;paperId:string;pages:number[]};
const DATABASE='transight-research-translation',STORE='blocks',EMPTY='confirmed-empty-pages',MANIFEST='models';
const writeEpochs=new Map<string,number>();
const epoch=(owner:string,paperId:string)=>writeEpochs.get(scope(owner,paperId))||0;
let deletionChannel:BroadcastChannel|null=null,started=false;
function markDeleted(owner:string,paperId:string){writeEpochs.set(scope(owner,paperId),epoch(owner,paperId)+1);if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('transight:translation-cache-deleted',{detail:{owner,paperId}}));}
function startEvents(){if(started||typeof window==='undefined')return;started=true;if(typeof BroadcastChannel!=='undefined'){deletionChannel=new BroadcastChannel('transight-research-translation');deletionChannel.onmessage=event=>{const value=event.data as {owner?:unknown;paperId?:unknown};if(typeof value?.owner==='string'&&typeof value.paperId==='string'&&/^pdf-[a-f0-9]{64}$/.test(value.paperId))markDeleted(value.owner,value.paperId);};}}
function requireScope(owner:string,paperId:string){if(!owner||owner.length>500||!/^pdf-[a-f0-9]{64}$/.test(paperId))throw new Error('翻译缓存账号或文献标识无效。');startEvents();}
const scope=(owner:string,paperId:string)=>JSON.stringify([owner,paperId]);
const variant=(owner:string,paperId:string,cacheKey:string)=>JSON.stringify([owner,paperId,cacheKey]);
function key(owner:string,paperId:string,cacheKey:string,block:CachedResearchTranslation){return JSON.stringify([owner,paperId,cacheKey,block.id,block.sourceHash]);}
function valid(value:unknown):value is CachedResearchTranslation{const row=value as CachedResearchTranslation;return !!row&&typeof row.id==='string'&&/^p\d+-b\d+-[a-f0-9]{16}$/.test(row.id)&&Number.isInteger(row.page)&&row.page>=1&&row.page<=500&&Number.isInteger(row.index)&&row.index>=0&&typeof row.sourceHash==='string'&&/^[a-f0-9]{64}$/.test(row.sourceHash)&&typeof row.translation==='string'&&!!row.translation.trim()&&row.translation.length<=7200;}
function cacheError(error:unknown){return new Error(error instanceof DOMException&&error.name==='QuotaExceededError'?'浏览器存储空间不足，译文仅在本次会话中保留。':'译文暂未保存，已完成内容仍可在本次会话查看。');}
function database():Promise<IDBDatabase>{
  if(typeof indexedDB==='undefined')return Promise.reject(new Error('此浏览器无法保存译文。'));
  return new Promise((resolve,reject)=>{let settled=false;const finish=(db?:IDBDatabase,error?:unknown)=>{if(settled){db?.close();return;}settled=true;clearTimeout(timer);if(db)resolve(db);else reject(cacheError(error));};const timer=setTimeout(()=>finish(undefined,new Error('译文缓存打开超时。')),5000);
    try{const request=indexedDB.open(DATABASE,1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains(STORE)){const store=db.createObjectStore(STORE,{keyPath:'key'});store.createIndex('scope','scope');store.createIndex('variant','variant');}if(!db.objectStoreNames.contains(EMPTY))db.createObjectStore(EMPTY,{keyPath:'scope'});if(!db.objectStoreNames.contains(MANIFEST))db.createObjectStore(MANIFEST,{keyPath:'scope'});};request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();finish(request.result);};request.onerror=()=>finish(undefined,request.error);request.onblocked=()=>finish(undefined,new Error('译文缓存正在更新。'));}catch(error){finish(undefined,error);}
  });
}
async function transaction<T>(stores:string[],mode:IDBTransactionMode,operation:(tx:IDBTransaction,set:(value:T)=>void)=>void):Promise<T>{
  const db=await database();return new Promise((resolve,reject)=>{let value:T,settled=false,tx:IDBTransaction|undefined;const finish=(ok:boolean,error?:unknown)=>{if(settled)return;settled=true;clearTimeout(timer);db.close();if(ok)resolve(value);else reject(cacheError(error));};const timer=setTimeout(()=>{try{tx?.abort();}catch{}finish(false,new Error('译文缓存保存超时。'));},10000);
    try{tx=db.transaction(stores,mode);tx.oncomplete=()=>finish(true);tx.onabort=()=>finish(false,tx?.error);tx.onerror=()=>{};operation(tx,next=>{value=next;});}catch(error){try{tx?.abort();}catch{}finish(false,error);}
  });
}
async function loadLegacyBlocks(owner:string,paperId:string,cacheKey:string):Promise<CachedResearchTranslation[]>{
  return transaction<CachedResearchTranslation[]>([STORE],'readonly',(tx,set)=>{const request=tx.objectStore(STORE).index('variant').getAll(variant(owner,paperId,cacheKey));request.onsuccess=()=>set((request.result as Row[]).filter(row=>row.schema===1&&row.owner===owner&&row.paperId===paperId&&row.scope===scope(owner,paperId)&&row.variant===variant(owner,paperId,cacheKey)&&valid(row)&&row.key===key(owner,paperId,cacheKey,row)).map(({id,page,index,sourceHash,translation,continuityVersion})=>({id,page,index,sourceHash,translation,...(continuityVersion===2?{continuityVersion:2 as const}:{})})));});
}
const isDisk=isDiskLibraryWorkspace;
const lockKey=(owner:string,paperId:string)=>'translation:'+scope(owner,paperId);
const blockIdentity=(block:CachedResearchTranslation)=>`${block.id}:${block.sourceHash}`;
function copyBlock({id,page,index,sourceHash,translation,continuityVersion}:CachedResearchTranslation):CachedResearchTranslation{
  return {id,page,index,sourceHash,translation,...(continuityVersion===2?{continuityVersion:2 as const}:{})};
}

/** The ZIP may contain additional completed paragraphs from the same PDF page. */
export function mergeArchivedTranslationCache(suffix:string,current:unknown,incoming:unknown):unknown {
  if (current === undefined) return incoming;
  if (!Array.isArray(current) || !Array.isArray(incoming)) return current;
  if (suffix === ':empty') {
    const pages = new Set(current);
    const added = incoming.filter(page => validPage(page) && !pages.has(page));
    return added.length ? [...new Set([...current, ...added])].sort((a,b) => a-b) : current;
  }
  const page = /^:blocks:[^:]+:(\d+)$/.exec(suffix);
  if (!page) return current;
  const blocks = new Map(current.filter(valid).map(block => [blockIdentity(block),block]));
  let changed = false;
  for (const block of incoming.filter(valid)) {
    if (block.page !== Number(page[1])) continue;
    const key = blockIdentity(block), previous = blocks.get(key);
    if (previous && (previous.continuityVersion === 2 || block.continuityVersion !== 2)) continue;
    blocks.set(key,copyBlock(block));
    changed = true;
  }
  return changed ? [...blocks.values()] : current;
}

export async function loadResearchTranslationCache(owner:string,paperId:string,cacheKey:string):Promise<CachedResearchTranslation[]>{
  requireScope(owner,paperId);
  if(!cacheKey||cacheKey.length>300)throw new Error('译文模型版本无效。');
  const [rows,legacy]=await Promise.all([
    localList<CachedResearchTranslation[]>(owner,translationBlockPrefix(paperId,cacheKey)),
    isDisk(owner)?[]:loadLegacyBlocks(owner,paperId,cacheKey),
  ]);
  const blocks=new Map(legacy.map(block=>[blockIdentity(block),block]));
  for(const {value} of rows)if(Array.isArray(value))for(const block of value.filter(valid))blocks.set(blockIdentity(block),copyBlock(block));
  return [...blocks.values()];
}

/** Reading a completed translation does not require the model that produced it.
 * Keep variants separate: callers match source hashes before displaying any
 * fallback, and must never save it as output from the newly selected model. */
export async function loadResearchTranslationVariants(owner:string,paperId:string):Promise<{cacheKey:string;blocks:CachedResearchTranslation[]}[]>{
  requireScope(owner,paperId);
  const prefix=translationCachePrefix(paperId)+'blocks:';
  const variants=new Map<string,Map<string,CachedResearchTranslation>>();
  const add=(cacheKey:string,block:CachedResearchTranslation)=>{
    if(!/^research-translation-v1:[a-f0-9]{64}$/.test(cacheKey)||!valid(block))return;
    const blocks=variants.get(cacheKey)||new Map<string,CachedResearchTranslation>();
    blocks.set(blockIdentity(block),copyBlock(block));variants.set(cacheKey,blocks);
  };
  if(!isDisk(owner)){
    const legacy=await transaction<Row[]>([STORE],'readonly',(tx,set)=>{const request=tx.objectStore(STORE).index('scope').getAll(scope(owner,paperId));request.onsuccess=()=>set(request.result as Row[]);});
    for(const row of legacy){
      if(row.schema!==1||row.owner!==owner||row.paperId!==paperId||row.scope!==scope(owner,paperId)||!valid(row))continue;
      try{const parts:unknown=JSON.parse(row.variant);if(!Array.isArray(parts)||parts.length!==3||parts[0]!==owner||parts[1]!==paperId||typeof parts[2]!=='string'||row.key!==key(owner,paperId,parts[2],row))continue;add(parts[2],row);}catch{}
    }
  }
  for(const row of await localList<CachedResearchTranslation[]>(owner,prefix)){
    const suffix=row.key.slice(prefix.length),match=/^([^:]+):(\d+)$/.exec(suffix);
    if(!row.key.startsWith(prefix)||!match||!Array.isArray(row.value))continue;
    try{const cacheKey=decodeURIComponent(match[1]);for(const block of row.value)if(valid(block)&&block.page===Number(match[2]))add(cacheKey,block);}catch{}
  }
  const last=await loadResearchTranslationIdentity(owner,paperId);
  return [...variants].map(([cacheKey,blocks])=>({cacheKey,blocks:[...blocks.values()]})).sort((a,b)=>Number(b.cacheKey===last?.cacheKey)-Number(a.cacheKey===last?.cacheKey));
}

export async function saveResearchTranslationCache(owner:string,paperId:string,cacheKey:string,values:CachedResearchTranslation[]){
  requireScope(owner,paperId);
  if(!cacheKey||cacheKey.length>300||!Array.isArray(values)||values.length>researchTranslationLimits.batchBlocks||!values.every(value=>valid(value)&&(value.continuityVersion===undefined||value.continuityVersion===2)))throw new Error('译文缓存内容无效。');
  const pages=new Map<number,CachedResearchTranslation[]>();
  for(const value of values){const page=pages.get(value.page)||[];page.push(copyBlock(value));pages.set(value.page,page);}
  const version=epoch(owner,paperId);
  await runCacheTask(lockKey(owner,paperId),async()=>{
    for(const [page,updates] of pages){
      if(version!==epoch(owner,paperId))return;
      await localMutate<CachedResearchTranslation[]>(owner,translationBlockKey(paperId,cacheKey,page),existing=>{
        const blocks=new Map((Array.isArray(existing)?existing.filter(valid):[]).map(block=>[blockIdentity(block),block]));
        for(const block of updates)blocks.set(blockIdentity(block),block);
        return [...blocks.values()];
      });
    }
  });
}

const validPage=(page:number)=>Number.isInteger(page)&&page>=1&&page<=500;
export async function loadResearchTranslationEmptyPages(owner:string,paperId:string):Promise<number[]>{
  requireScope(owner,paperId);
  const stored=await localGet<number[]>(owner,translationEmptyKey(paperId));
  if(Array.isArray(stored))return stored.filter(validPage);
  if(isDisk(owner))return [];
  return transaction<number[]>([EMPTY],'readonly',(tx,set)=>{
    const request=tx.objectStore(EMPTY).get(scope(owner,paperId));
    request.onsuccess=()=>{const row=request.result as EmptyRow|undefined;set(row?.owner===owner&&row.paperId===paperId&&Array.isArray(row.pages)?row.pages.filter(validPage):[]);};
  });
}

export async function saveResearchTranslationEmptyPages(owner:string,paperId:string,pages:number[]){
  requireScope(owner,paperId);
  if(!Array.isArray(pages)||!pages.every(validPage))throw new Error('无文字页记录无效。');
  const copied=[...new Set(pages)].sort((a,b)=>a-b),version=epoch(owner,paperId);
  await runCacheTask(lockKey(owner,paperId),async()=>{if(version===epoch(owner,paperId))await localSet(owner,translationEmptyKey(paperId),copied);});
}

function readIdentity(row:unknown):ResearchTranslationIdentity|null{
  const value=row as ResearchTranslationIdentity|undefined;
  return value&&typeof value.model==='string'&&value.model.length<=200&&typeof value.providerRevision==='string'&&value.providerRevision.length<=200&&typeof value.cacheKey==='string'&&/^research-translation-v1:[a-f0-9]{64}$/.test(value.cacheKey)?{model:value.model,providerRevision:value.providerRevision,cacheKey:value.cacheKey}:null;
}

export async function loadResearchTranslationIdentity(owner:string,paperId:string):Promise<ResearchTranslationIdentity|null>{
  requireScope(owner,paperId);
  const stored=await localGet(owner,translationModelKey(paperId));
  if(stored!==undefined||isDisk(owner))return readIdentity(stored);
  return transaction<ResearchTranslationIdentity|null>([MANIFEST],'readonly',(tx,set)=>{
    const request=tx.objectStore(MANIFEST).get(scope(owner,paperId));
    request.onsuccess=()=>{const row=request.result as {owner:string;paperId:string}|undefined;set(row?.owner===owner&&row.paperId===paperId?readIdentity(row):null);};
  });
}

export async function saveResearchTranslationIdentity(owner:string,paperId:string,value:ResearchTranslationIdentity){
  requireScope(owner,paperId);
  const copied=readIdentity(value),version=epoch(owner,paperId);
  if(!copied?.model||!copied.providerRevision)throw new Error('译文模型标识无效。');
  await runCacheTask(lockKey(owner,paperId),async()=>{if(version===epoch(owner,paperId))await localSet(owner,translationModelKey(paperId),copied);});
}

export async function deleteResearchTranslationCache(owner:string,paperId:string){
  requireScope(owner,paperId);
  markDeleted(owner,paperId);
  deletionChannel?.postMessage({owner,paperId});
  await runCacheTask(lockKey(owner,paperId),async()=>{
    if(!isDisk(owner))await transaction<void>([STORE,EMPTY,MANIFEST],'readwrite',tx=>{
      const request=tx.objectStore(STORE).index('scope').openCursor(scope(owner,paperId));
      request.onsuccess=()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue();}};
      tx.objectStore(EMPTY).delete(scope(owner,paperId));
      tx.objectStore(MANIFEST).delete(scope(owner,paperId));
    });
    for(const {key} of await localList(owner,translationCachePrefix(paperId)))await localDelete(owner,key);
  });
}

