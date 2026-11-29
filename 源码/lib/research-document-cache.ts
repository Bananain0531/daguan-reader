import type {ResearchVisualPage} from './research-document-types';
import {localDelete,localList,localSet} from './local-data/database';
import {isDiskLibraryWorkspace} from './local-data/disk-library';
import {runCacheTask,visualCacheKey,visualCachePrefix,visualVariantPrefix} from './local-data/cache-coordination';

const DATABASE = 'transight-research-document', STORE = 'visual-pages', SCHEMA = 1;
const OPEN_TIMEOUT = 5_000, TRANSACTION_TIMEOUT = 10_000;
type CachedPage = ResearchVisualPage & {id:string; scope:string; variant:string; schema:number; ownerId:string; paperId:string; cacheKey:string};

function requireScope(ownerId:string,paperId:string):void {
  if(typeof ownerId!=='string'||!ownerId.trim()||ownerId.length>500)throw new Error('请先打开资料库，再读取全文图文缓存。');
  if(typeof paperId!=='string'||!/^pdf-[a-f0-9]{64}$/.test(paperId))throw new Error('文献标识无效，请重新打开文献。');
}
function requireCacheKey(cacheKey:string):void {if(typeof cacheKey!=='string'||!cacheKey.trim()||cacheKey.length>300)throw new Error('全文图文缓存版本无效，请重新打开文献。');}
const scopeKey=(ownerId:string,paperId:string)=>JSON.stringify([ownerId,paperId]);
const variantKey=(ownerId:string,paperId:string,cacheKey:string)=>JSON.stringify([ownerId,paperId,cacheKey,SCHEMA]);
const pageKey=(ownerId:string,paperId:string,cacheKey:string,page:number)=>JSON.stringify([ownerId,paperId,cacheKey,SCHEMA,page]);

function validPage(value:unknown):value is ResearchVisualPage {
  if(!value||typeof value!=='object')return false;
  const row=value as ResearchVisualPage;
  return Number.isInteger(row.page)&&row.page>=1&&row.page<=500&&typeof row.summary==='string'&&!!row.summary.trim()&&row.summary.length<=4000&&typeof row.hasVisuals==='boolean';
}
function cacheError(error:unknown):Error {
  if(error&&typeof error==='object'&&'name' in error&&error.name==='QuotaExceededError')return new Error('浏览器存储空间不足，全文图文结果暂不能保存到本机。');
  if(error instanceof Error&&/全文图文|缓存|文献标识|请先登录/.test(error.message))return error;
  return new Error('全文图文缓存暂不可用，请检查浏览器存储权限后重试。');
}
function openDatabase():Promise<IDBDatabase> {
  if(typeof indexedDB==='undefined')return Promise.reject(new Error('此浏览器无法使用全文图文缓存。'));
  return new Promise((resolve,reject)=>{
    let settled=false;
    const finish=(db?:IDBDatabase,error?:unknown)=>{
      if(settled){db?.close();return;}
      settled=true;clearTimeout(timer);
      if(db)resolve(db);else reject(cacheError(error));
    };
    const timer=setTimeout(()=>finish(undefined,new Error('打开全文图文缓存超时，请重试。')),OPEN_TIMEOUT);
    try{
      const request=indexedDB.open(DATABASE,1);
      request.onupgradeneeded=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains(STORE)){
          const store=db.createObjectStore(STORE,{keyPath:'id'});
          store.createIndex('scope','scope');store.createIndex('variant','variant');
        }
      };
      request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();finish(request.result);};
      request.onerror=()=>finish(undefined,request.error);
      request.onblocked=()=>finish(undefined,new Error('全文图文缓存正在更新，请关闭其他阅读器页面后重试。'));
    }catch(error){finish(undefined,error);}
  });
}

/** Successful requests can still roll back: only transaction completion is durable. */
async function transaction<T>(mode:IDBTransactionMode,operation:(tx:IDBTransaction,result:(value:T)=>void)=>void):Promise<T> {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    let tx:IDBTransaction|undefined,settled=false,value:T;
    const finish=(ok:boolean,error?:unknown)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);db.close();
      if(ok)resolve(value);else reject(cacheError(error));
    };
    const timer=setTimeout(()=>{
      try{tx?.abort();}catch{}
      // Resolve the timeout even if a faulty browser never emits onabort.
      finish(false,new Error('全文图文缓存操作超时，尚未确认保存，请重试。'));
    },TRANSACTION_TIMEOUT);
    try{
      tx=db.transaction(STORE,mode);
      tx.oncomplete=()=>finish(true);
      tx.onabort=()=>finish(false,tx?.error||new Error('全文图文缓存操作未完成，请重试。'));
      tx.onerror=()=>{};
      operation(tx,next=>{value=next;});
    }catch(error){
      try{tx?.abort();}catch{}
      finish(false,error);
    }
  });
}

async function loadLegacyPages(ownerId:string,paperId:string,cacheKey:string):Promise<ResearchVisualPage[]> {
  return transaction<ResearchVisualPage[]>('readonly',(tx,result)=>{
    const variant=variantKey(ownerId,paperId,cacheKey),scope=scopeKey(ownerId,paperId);
    const request=tx.objectStore(STORE).index('variant').getAll(variant);
    request.onsuccess=()=>{
      const rows=(request.result as CachedPage[]).filter(row=>row&&row.schema===SCHEMA&&row.ownerId===ownerId&&row.paperId===paperId&&row.cacheKey===cacheKey&&row.variant===variant&&row.scope===scope&&validPage(row)&&row.id===pageKey(ownerId,paperId,cacheKey,row.page));
      result(rows.map(row=>({page:row.page,summary:row.summary,hasVisuals:row.hasVisuals})).sort((a,b)=>a.page-b.page));
    };
  });
}

const isDisk=isDiskLibraryWorkspace;
const epochs=new Map<string,number>();

export async function loadResearchDocumentCache(ownerId:string,paperId:string,cacheKey:string):Promise<ResearchVisualPage[]> {
  requireScope(ownerId,paperId);requireCacheKey(cacheKey);
  const [legacy,rows]=await Promise.all([
    isDisk(ownerId)?[]:loadLegacyPages(ownerId,paperId,cacheKey),
    localList<ResearchVisualPage>(ownerId,visualVariantPrefix(paperId,cacheKey)),
  ]);
  const pages=new Map(legacy.map(row=>[row.page,row]));
  for(const {key,value} of rows)if(validPage(value)&&key===visualCacheKey(paperId,cacheKey,value.page))pages.set(value.page,value);
  return [...pages.values()].sort((a,b)=>a.page-b.page);
}

/** Each successful batch commits independently, so a later cancellation can resume. */
export async function saveResearchDocumentCache(ownerId:string,paperId:string,cacheKey:string,pages:ResearchVisualPage[]):Promise<void> {
  requireScope(ownerId,paperId);requireCacheKey(cacheKey);
  if(!Array.isArray(pages)||pages.length>500||!pages.every(validPage)||new Set(pages.map(page=>page.page)).size!==pages.length)throw new Error('全文图文缓存内容无效，请重新读取相关页面。');
  // Snapshot before the first await; caller mutation must not change this batch.
  const snapshot=pages.map(({page,summary,hasVisuals})=>({page,summary,hasVisuals}));
  if(!snapshot.length)return;
  const scope=scopeKey(ownerId,paperId),version=epochs.get(scope);
  try{
    await runCacheTask('visual:'+scope,async()=>{
      for(const page of snapshot){
        if(version!==epochs.get(scope))return;
        await localSet(ownerId,visualCacheKey(paperId,cacheKey,page.page),page);
      }
    });
  }catch(error){if(isDisk(ownerId))throw error;throw cacheError(error);}
}

/** Deleting a paper clears all model variants for this account only. */
export async function deleteResearchDocumentCache(ownerId:string,paperId:string):Promise<void> {
  requireScope(ownerId,paperId);
  const scope=scopeKey(ownerId,paperId);
  epochs.set(scope,(epochs.get(scope)||0)+1);
  await runCacheTask('visual:'+scope,async()=>{
    if(!isDisk(ownerId))await transaction<void>('readwrite',tx=>{
      const request=tx.objectStore(STORE).index('scope').openCursor(scope);
      request.onsuccess=()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue();}};
    });
    for(const {key} of await localList(ownerId,visualCachePrefix(paperId)))await localDelete(ownerId,key);
  });
}

