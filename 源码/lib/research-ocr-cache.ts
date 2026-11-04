import {RESEARCH_OCR_ENGINE, researchOcrRegionKey, type ResearchOcrResult} from './research-ocr';
import {localDelete,localList,localMutate} from './local-data/database';
import {isDiskLibraryWorkspace} from './local-data/disk-library';
import {ocrCacheKey,ocrCachePrefix,runCacheTask} from './local-data/cache-coordination';

const DB_NAME = 'transight-research-ocr', STORE = 'recognitions';
type Cached = ResearchOcrResult & {id: string; scope: string};
type OcrEntry = {record: ResearchOcrResult; writeId: string};
const scopeEpochs = new Map<string, number>();
function cancelled(): DOMException {return new DOMException('识别缓存保存已取消。', 'AbortError');}
function scopeKey(ownerId: string, paperId: string): string {return JSON.stringify([ownerId, paperId]);}
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {reject(new Error('浏览器不支持本地识别缓存。')); return;}
    const request = indexedDB.open(DB_NAME, 1);
    let settled = false;
    const fail = (error: unknown) => {if (settled) return; settled = true; reject(error);};
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, {keyPath: 'id'});
      store.createIndex('scope', 'scope');
    };
    request.onsuccess = () => {
      if (settled) {request.result.close(); return;}
      settled = true; resolve(request.result);
    };
    request.onerror = () => fail(request.error || new Error('无法打开本地识别缓存。'));
    request.onblocked = () => fail(new Error('本地识别缓存正被其他窗口占用。'));
  });
}
async function loadLegacyOcrCache(ownerId: string, paperId: string): Promise<ResearchOcrResult[]> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).index('scope').getAll(scopeKey(ownerId, paperId));
      request.onsuccess = () => resolve((request.result as Cached[]).filter(validRecord).map(item => ({engine: item.engine, page: item.page, region: item.region, text: item.text, words: item.words, confidence: item.confidence, createdAt: item.createdAt})));
      request.onerror = () => reject(request.error);
    });
  } finally {db.close();}
}

const recordKey=(paperId:string,result:ResearchOcrResult)=>ocrCacheKey(paperId,result.page,researchOcrRegionKey(result.region),result.engine);
function validRecord(value:unknown):value is ResearchOcrResult{
  const record=value as ResearchOcrResult|undefined,region=record?.region;
  return record?.engine===RESEARCH_OCR_ENGINE&&Number.isInteger(record.page)&&record.page>0&&record.page<=500&&
    Array.isArray(record.words)&&typeof record.text==='string'&&!!region&&[region.x,region.y,region.width,region.height].every(Number.isFinite);
}

export async function loadResearchOcrCache(ownerId:string,paperId:string):Promise<ResearchOcrResult[]> {
  const [rows,legacy]=await Promise.all([
    localList<OcrEntry>(ownerId,ocrCachePrefix(paperId)),
    isDiskLibraryWorkspace(ownerId)?[]:loadLegacyOcrCache(ownerId,paperId),
  ]);
  const entries=new Map(legacy.map(record=>[recordKey(paperId,record),record]));
  for(const {key,value} of rows){
    const record=value?.record;
    if(validRecord(record)&&key===recordKey(paperId,record))entries.set(key,record);
  }
  return [...entries.values()];
}

export async function saveResearchOcrCache(ownerId: string, paperId: string, result: ResearchOcrResult, options: {signal?: AbortSignal} = {}): Promise<void> {
  const scope = scopeKey(ownerId, paperId), epoch = scopeEpochs.get(scope) || 0, signal = options.signal;
  const isCancelled = () => signal?.aborted || (scopeEpochs.get(scope) || 0) !== epoch;
  if (isCancelled()) throw cancelled();
  const record=structuredClone(result),key=recordKey(paperId,record),writeId=crypto.randomUUID();
  await runCacheTask('ocr:'+scope,async()=>{
    let previous:OcrEntry|undefined;
    await localMutate<OcrEntry>(ownerId,key,stored=>{
      if(isCancelled())throw cancelled();
      previous=stored;
      return {record,writeId};
    });
    if(isCancelled()){
      // Only undo our own commit. A newer value must survive a late cancellation.
      await localMutate<OcrEntry>(ownerId,key,stored=>stored?.writeId===writeId?previous:stored);
      throw cancelled();
    }
  });
}

export async function deleteResearchOcrCache(ownerId: string, paperId: string): Promise<void> {
  const scope = scopeKey(ownerId, paperId);
  scopeEpochs.set(scope, (scopeEpochs.get(scope) || 0) + 1);
  await runCacheTask('ocr:'+scope,async()=>{
    if(!isDiskLibraryWorkspace(ownerId))await deleteLegacyOcrCache(scope);
    for(const {key} of await localList(ownerId,ocrCachePrefix(paperId)))await localDelete(ownerId,key);
  });
}

async function deleteLegacyOcrCache(scope:string){
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const request = transaction.objectStore(STORE).index('scope').openCursor(IDBKeyRange.only(scope));
      request.onsuccess = () => {const cursor = request.result; if (cursor) {cursor.delete(); cursor.continue();}};
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('识别缓存清理失败。'));
    });
  } finally {db.close();}
}
