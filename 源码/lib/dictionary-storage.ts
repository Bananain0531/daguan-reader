// Dictionary files are scoped to a local library and remain on this device.
import {localDelete,localGet,localSet} from './local-data/database';
import {isDiskLibraryWorkspace} from './local-data/disk-library';
import {dictionarySelectionKey,runCacheTask} from './local-data/cache-coordination';

const DATABASE = 'transight-dictionaries';
const STORE = 'dictionaries';
const VERSION = 1;
type StoredDictionary = {schema:1; name:string; type:string; lastModified:number; size:number; blob:Blob};
type LegacyDictionary = StoredDictionary & {owner:string};
const ordered = <T>(owner:string, action:()=>Promise<T>) => runCacheTask('dictionary:'+owner,action);
function database():Promise<IDBDatabase>{
  if(typeof indexedDB==='undefined')return Promise.reject(new Error('此浏览器无法保存本地词典。'));
  return new Promise((resolve,reject)=>{
    let settled=false;
    const timer=setTimeout(()=>finish(undefined,new Error('读取本地词典存储超时，请重试。')),10000);
    const finish=(db?:IDBDatabase,error?:unknown)=>{
      if(settled){db?.close();return;}
      settled=true;clearTimeout(timer);if(db)resolve(db);else reject(error);
    };
    try{
      const request=indexedDB.open(DATABASE,VERSION);
      request.onupgradeneeded=()=>{
        // Add stores without clearing existing accounts when the schema evolves.
        if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'owner'});
      };
      request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();finish(request.result);};
      request.onerror=()=>finish(undefined,request.error??new Error('无法打开本地词典存储。'));
      request.onblocked=()=>finish(undefined,new Error('请关闭其他 Transight 页面后重试词典存储。'));
    }catch(error){finish(undefined,error);}
  });
}
async function transaction<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await database();
  return new Promise((resolve,reject)=>{
    try{
      const tx=db.transaction(STORE,mode),request=operation(tx.objectStore(STORE));
      tx.oncomplete=()=>{db.close();resolve(request.result);};
      tx.onabort=()=>{db.close();reject(tx.error??request.error??new Error('本地词典操作未完成。'));};
      // Request errors abort the transaction by default. Resolve only on commit.
      tx.onerror=()=>{};
    }catch(error){db.close();reject(error);}
  });
}
export function readSavedDictionary(owner:string):Promise<File|null>{
  if(!owner)return Promise.resolve(null);
  return ordered(owner,async()=>{
    let row=await localGet<StoredDictionary>(owner,dictionarySelectionKey);
    if(!row&&!isDiskLibraryWorkspace(owner)){
      const legacy=await transaction<LegacyDictionary|undefined>('readonly',store=>store.get(owner));
      if(legacy&&legacy.owner!==owner)throw new Error('保存的词典不属于当前资料库。');
      row=legacy;
    }
    if(!row)return null;
    // Unknown or damaged records remain intact so restore failure never deletes a good file.
    if(row.schema!==1||typeof row.name!=='string'||!(/\.(mdx|csv|json)$/i.test(row.name))||!(row.blob instanceof Blob)||row.blob.size!==row.size||!Number.isFinite(row.lastModified))throw new Error('保存的词典无法读取，请重新导入，或切换到内置词典。');
    return new File([row.blob],row.name,{type:row.type||'',lastModified:row.lastModified});
  });
}
export function saveDictionary(owner:string,file:File):Promise<void>{
  if(!owner)return Promise.reject(new Error('请先打开资料库，再保存词典。'));
  return ordered(owner,async()=>{
    const row:StoredDictionary={schema:1,name:file.name,type:file.type,lastModified:file.lastModified,size:file.size,blob:file};
    await localSet(owner,dictionarySelectionKey,row);
  });
}
export function removeSavedDictionary(owner:string):Promise<void>{
  if(!owner)return Promise.resolve();
  return ordered(owner,async()=>{
    if(!isDiskLibraryWorkspace(owner))await transaction('readwrite',store=>store.delete(owner));
    await localDelete(owner,dictionarySelectionKey);
  });
}
export function dictionaryStorageError(error:unknown):string{
  if(error instanceof DOMException&&error.name==='QuotaExceededError')return '浏览器存储空间不足，请释放空间后重新导入。';
  return error instanceof Error&&error.message?error.message:'浏览器未能保存词典，请检查存储权限后重试。';
}
