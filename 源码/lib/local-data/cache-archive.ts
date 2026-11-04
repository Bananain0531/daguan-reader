import {RESEARCH_OCR_ENGINE,researchOcrRegionKey,type ResearchOcrResult} from '../research-ocr';
import type {CachedResearchTranslation} from '../research-translation-cache';
import {localGet} from './database';
import {isDiskLibraryWorkspace} from './disk-library';
import {dictionarySelectionKey,ocrCacheKey,translationBlockKey,translationEmptyKey,translationModelKey,visualCacheKey} from './cache-coordination';

const LEGACY_TRANSLATION='transight-research-translation';
const LEGACY_VISUAL='transight-research-document';
const LEGACY_OCR='transight-research-ocr';
const LEGACY_DICTIONARY='transight-dictionaries';
const legacyStores=[
  [LEGACY_TRANSLATION,['blocks','confirmed-empty-pages','models']],
  [LEGACY_VISUAL,['visual-pages']],
  [LEGACY_OCR,['recognitions']],
  [LEGACY_DICTIONARY,['dictionaries']],
] as const;

type ArchiveRow={key:string;value:unknown;merge?:(current:unknown)=>unknown};
const validPage=(page:unknown):page is number=>typeof page==='number'&&Number.isInteger(page)&&page>=1&&page<=500;

/** Convert only recognized, correctly scoped legacy cache rows into portable library records. */
export function mapLegacyCacheRecord(database:string,store:string,value:unknown,owner:string):ArchiveRow|undefined{
  if(!value||typeof value!=='object')return;
  const row=value as Record<string,unknown>;
  if(database===LEGACY_DICTIONARY&&store==='dictionaries'){
    const {schema,name,type,lastModified,size,blob}=row;
    if(row.owner!==owner||schema!==1||typeof name!=='string'||!(/\.(mdx|csv|json)$/i.test(name))||!(blob instanceof Blob)||size!==blob.size||typeof lastModified!=='number'||!Number.isFinite(lastModified))return;
    return {key:dictionarySelectionKey,value:{schema,name,type,lastModified,size,blob}};
  }
  if(database===LEGACY_OCR&&store==='recognitions'){
    if(typeof row.scope!=='string')return;
    let scope:unknown;
    try{scope=JSON.parse(row.scope);}catch{return;}
    if(!Array.isArray(scope)||scope.length!==2||scope[0]!==owner||typeof scope[1]!=='string')return;
    const {engine,page,region,text,words,confidence,createdAt}=row as unknown as ResearchOcrResult;
    if(engine!==RESEARCH_OCR_ENGINE||!validPage(page)||!region||typeof text!=='string'||!Array.isArray(words))return;
    return {key:ocrCacheKey(scope[1],page,researchOcrRegionKey(region),engine),value:{record:{engine,page,region,text,words,confidence,createdAt},writeId:'legacy'}};
  }
  const {paperId,cacheKey}=row;
  if(typeof paperId!=='string'||!/^pdf-[a-f0-9]{64}$/.test(paperId)||row.scope!==JSON.stringify([owner,paperId]))return;
  if(database===LEGACY_VISUAL&&store==='visual-pages'){
    const {page,summary,hasVisuals}=row;
    if(row.ownerId!==owner||row.schema!==1||typeof cacheKey!=='string'||!cacheKey.trim()||cacheKey.length>300||!validPage(page)||typeof summary!=='string'||!summary.trim()||summary.length>4000||typeof hasVisuals!=='boolean'||row.variant!==JSON.stringify([owner,paperId,cacheKey,1])||row.id!==JSON.stringify([owner,paperId,cacheKey,1,page]))return;
    return {key:visualCacheKey(paperId,cacheKey,page),value:{page,summary,hasVisuals}};
  }
  if(database!==LEGACY_TRANSLATION||row.owner!==owner)return;
  if(store==='confirmed-empty-pages'&&Array.isArray(row.pages))return {key:translationEmptyKey(paperId),value:row.pages.filter(validPage)};
  if(store==='models'&&typeof row.model==='string'&&row.model.length<=200&&typeof row.providerRevision==='string'&&row.providerRevision.length<=200&&typeof cacheKey==='string'&&/^research-translation-v1:[a-f0-9]{64}$/.test(cacheKey)){
    return {key:translationModelKey(paperId),value:{model:row.model,providerRevision:row.providerRevision,cacheKey}};
  }
  if(store==='blocks'&&row.schema===1&&typeof row.variant==='string'){
    let variant:unknown;
    try{variant=JSON.parse(row.variant);}catch{return;}
    if(!Array.isArray(variant)||variant.length!==3||variant[0]!==owner||variant[1]!==paperId||typeof variant[2]!=='string'||!variant[2]||variant[2].length>300)return;
    const {id,page,index,sourceHash,translation,continuityVersion}=row as unknown as CachedResearchTranslation;
    if(typeof id!=='string'||!/^p\d+-b\d+-[a-f0-9]{16}$/.test(id)||!validPage(page)||!id.startsWith(`p${page}-`)||!Number.isInteger(index)||index<0||typeof sourceHash!=='string'||!(/^[a-f0-9]{64}$/.test(sourceHash))||typeof translation!=='string'||!translation.trim()||translation.length>7200||row.key!==JSON.stringify([owner,paperId,variant[2],id,sourceHash]))return;
    const block:CachedResearchTranslation={id,page,index,sourceHash,translation,...(continuityVersion===2?{continuityVersion}: {})};
    const merge=(current:unknown)=>{
      const entries=Array.isArray(current)?current as CachedResearchTranslation[]:[];
      return entries.some(item=>item?.id===id&&item.sourceHash===sourceHash)?entries:[...entries,block];
    };
    return {key:translationBlockKey(paperId,variant[2],page),value:[block],merge};
  }
}

async function existingDatabase(name:string):Promise<IDBDatabase|null>{
  if(typeof indexedDB==='undefined')return null;
  if(indexedDB.databases&&!(await indexedDB.databases()).some(item=>item.name===name))return null;
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(name);
    let absent=false;
    request.onupgradeneeded=()=>{absent=true;request.transaction?.abort();};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>absent?resolve(null):reject(request.error);
    request.onblocked=()=>reject(new Error('旧本机资料正在更新，请关闭其他阅读器页面后重试。'));
  });
}

function readLegacyPage(db:IDBDatabase,store:string,after?:IDBValidKey):Promise<{key:IDBValidKey;value:unknown}[]>{
  return new Promise((resolve,reject)=>{
    const rows:{key:IDBValidKey;value:unknown}[]=[];
    const request=db.transaction(store,'readonly').objectStore(store).openCursor(after===undefined?undefined:IDBKeyRange.lowerBound(after,true));
    request.onsuccess=()=>{
      const cursor=request.result;
      if(!cursor||rows.length===32){resolve(rows);return;}
      rows.push({key:cursor.primaryKey,value:cursor.value});
      cursor.continue();
    };
    request.onerror=()=>reject(request.error);
  });
}

/** Compatibility for devices with records predating the unified library. */
export async function* legacyCacheRecords(owner:string):AsyncGenerator<{key:string;value:unknown}>{
  if(isDiskLibraryWorkspace(owner))return;
  for(const [name,stores] of legacyStores){
    const db=await existingDatabase(name);
    if(!db)continue;
    try{
      for(const store of stores){
        if(!db.objectStoreNames.contains(store))continue;
        let after:IDBValidKey|undefined;
        let page:{key:string;value:unknown}|undefined;
        for(;;){
          const rows=await readLegacyPage(db,store,after);
          if(!rows.length)break;
          after=rows.at(-1)!.key;
          for(const {value} of rows){
            const entry=mapLegacyCacheRecord(name,store,value,owner);
            if(!entry)continue;
            if(!entry.merge){
              const current=await localGet(owner,entry.key);
              yield {key:entry.key,value:current===undefined?entry.value:current};
            }else if(page?.key===entry.key){
              page.value=entry.merge(page.value);
            }else{
              // Legacy block keys sort by owner, paper, variant and block ID;
              // the numeric page prefix keeps each page's blocks consecutive.
              if(page)yield page;
              page={key:entry.key,value:entry.merge(await localGet(owner,entry.key))};
            }
          }
        }
        if(page)yield page;
      }
    }finally{db.close();}
  }
}
