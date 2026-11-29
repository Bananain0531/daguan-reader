'use client';
import {discardStagedDiskLibrary,diskRecords,isDiskLibraryWorkspace} from './disk-library';
const DATABASE='transight-open-local-v1',STORE='records',WORKSPACE_KEY='transight.active-workspace';
type Row={id:string;workspace:string;key:string;value:unknown};
let opened:Promise<IDBDatabase>|undefined;
const listeners=new Set<(event:{workspace:string;key:string})=>void>();
let channel:BroadcastChannel|undefined;
export function activeLocalWorkspace(){if(typeof window==='undefined')return 'local-default';try{return localStorage.getItem(WORKSPACE_KEY)||'local-default';}catch{return 'local-default';}}
export function setActiveLocalWorkspace(workspace:string){if(!workspace||workspace.length>300||workspace.includes('\0'))throw new Error('本机资料空间无效。');if(typeof window!=='undefined'){localStorage.setItem(WORKSPACE_KEY,workspace);window.dispatchEvent(new CustomEvent('transight-workspace-changed',{detail:{workspace}}));}}
function notify(workspace:string,key:string,broadcast=true){const detail={workspace,key};for(const listener of listeners)try{listener(detail);}catch{}if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('transight-local-data-changed',{detail}));if(broadcast)try{channel?.postMessage(detail);}catch{}}
export const archiveMergeKey = 'archive:merged';
export function announceLocalArchiveMerge(workspace: string) {notify(workspace, archiveMergeKey);}
export function subscribeLocalData(listener:(event:{workspace:string;key:string})=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
if(typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined'){channel=new BroadcastChannel('transight-local-records-v1');channel.onmessage=event=>{const {workspace,key}=event.data||{};if(typeof workspace==='string'&&typeof key==='string')notify(workspace,key,false);};}
function workspaceId(workspace:string){const id=workspace||activeLocalWorkspace();if(id.length>300||id.includes('\0'))throw new Error('本机资料空间无效。');return id;}
function rowId(workspace:string,key:string){if(key.includes('\0')||key.length>2000)throw new Error('本机记录标识无效。');return workspace+'\0'+key;}
export function openLocalDatabase():Promise<IDBDatabase>{
  if(opened)return opened;
  opened=new Promise<IDBDatabase>((resolve,reject)=>{
    if(typeof indexedDB==='undefined'){reject(new Error('当前浏览器无法保存本机资料，请使用支持 IndexedDB 的正常浏览窗口。'));return;}
    const request=indexedDB.open(DATABASE,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'id'});};
    request.onerror=()=>reject(new Error('本机资料库无法打开，请检查浏览器存储权限。'));
    request.onblocked=()=>reject(new Error('资料库升级被其他标签页占用，请关闭旧标签页后重试。'));
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();opened=undefined;};resolve(db);};
  }).catch(error=>{opened=undefined;throw error;});return opened;
}
export async function localGet<T=unknown>(workspace:string,key:string):Promise<T|undefined>{
  const diskOwner=workspaceId(workspace);
  if(isDiskLibraryWorkspace(diskOwner)){rowId(diskOwner,key);return diskRecords(diskOwner).get<T>(key);}
  const owner=workspaceId(workspace),db=await openLocalDatabase();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),request=tx.objectStore(STORE).get(rowId(owner,key));request.onsuccess=()=>resolve((request.result as Row|undefined)?.value as T|undefined);request.onerror=()=>reject(request.error);});
}
export async function localMutate<T=unknown>(workspace:string,key:string,fn:(value:T|undefined)=>T|undefined):Promise<T|undefined>{
  const diskOwner=workspaceId(workspace);
  if(isDiskLibraryWorkspace(diskOwner)){
    rowId(diskOwner,key);
    const value=await diskRecords(diskOwner).mutate(key,fn);
    notify(diskOwner,key);
    return value;
  }
  const owner=workspaceId(workspace),db=await openLocalDatabase();return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),id=rowId(owner,key),request=store.get(id);let result:T|undefined,changed=false;
    request.onsuccess=()=>{try{result=fn((request.result as Row|undefined)?.value as T|undefined);if(result===undefined)store.delete(id);else store.put({id,workspace:owner,key,value:result} satisfies Row);changed=true;}catch(error){tx.abort();reject(error);}};
    tx.oncomplete=()=>{if(changed)notify(owner,key);resolve(result);};tx.onabort=()=>reject(tx.error||new Error('本机资料保存中断。'));tx.onerror=()=>reject(tx.error||new Error('本机资料未保存，请检查剩余存储空间。'));
  });
}
export async function localSet<T=unknown>(workspace:string,key:string,value:T):Promise<void>{await localMutate<T>(workspace,key,()=>value);}
/** Publish related records together, using an IndexedDB transaction or the
 * folder library's existing atomic batch marker. */
export async function localRecordsTransaction<T>(workspace:string,keys:string[],change:(current:ReadonlyMap<string,unknown>)=>{changes:ReadonlyMap<string,unknown>;result:T}):Promise<T>{
  const owner=workspaceId(workspace);
  if(!keys.length||keys.length>64||new Set(keys).size!==keys.length)throw new Error('本机资料事务范围无效。');
  for(const key of keys)rowId(owner,key);
  if (isDiskLibraryWorkspace(owner)) {
    const changed: string[] = [];
    const result = await diskRecords(owner).merge(async (source, stage) => {
      const current = new Map<string, unknown>();
      for (const key of keys) current.set(key, await source.get(key));
      const updated = change(current);
      for (const [key, value] of updated.changes) {
        if (!current.has(key)) throw new Error('本机资料写入超出事务范围。');
        await stage(key, value);
        changed.push(key);
      }
      return updated.result;
    }, () => {}, true);
    for (const key of changed) notify(owner, key);
    return result;
  }
  const db=await openLocalDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),current=new Map<string,unknown>();
    let remaining=keys.length,result:T,failure:unknown,changed:string[]=[];
    const fail=(error:unknown)=>{failure=error;try{tx.abort();}catch{reject(error);}};
    for(const key of keys){
      const request=store.get(rowId(owner,key));
      request.onsuccess=()=>{
        current.set(key,(request.result as Row|undefined)?.value);
        if(--remaining)return;
        try{
          const updated=change(current);result=updated.result;
          for(const [target,value]of updated.changes){
            if(!current.has(target))throw new Error('本机资料写入超出事务范围。');
            if(value===undefined)store.delete(rowId(owner,target));
            else store.put({id:rowId(owner,target),workspace:owner,key:target,value} satisfies Row);
            changed.push(target);
          }
        }catch(error){fail(error);}
      };
    }
    tx.oncomplete=()=>{for(const key of changed)notify(owner,key);resolve(result!);};
    tx.onabort=()=>reject(failure||tx.error||new Error('本机资料事务已回滚。'));
    tx.onerror=()=>{failure??=tx.error;};
  });
}
/** Check the controlling record and publish the result in one transaction.
 * Cancellation in another tab must not slip between a task read and a write. */
export async function localSetGuarded<T=unknown,V=unknown>(workspace:string,key:string,value:V,guardKey:string,allow:(guard:T|undefined)=>boolean):Promise<boolean>{
  const diskOwner=workspaceId(workspace);
  if(isDiskLibraryWorkspace(diskOwner)){
    rowId(diskOwner,key);rowId(diskOwner,guardKey);
    const applied=await diskRecords(diskOwner).setGuarded(key,value,guardKey,allow);
    if(applied)notify(diskOwner,key);
    return applied;
  }
  const owner=workspaceId(workspace),db=await openLocalDatabase();return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),request=store.get(rowId(owner,guardKey));let applied=false;
    request.onsuccess=()=>{try{if(allow((request.result as Row|undefined)?.value as T|undefined)){store.put({id:rowId(owner,key),workspace:owner,key,value} satisfies Row);applied=true;}}catch(error){tx.abort();reject(error);}};
    tx.oncomplete=()=>{if(applied)notify(owner,key);resolve(applied);};tx.onabort=()=>reject(tx.error||new Error('本机资料保存中断。'));tx.onerror=()=>reject(tx.error||new Error('本机资料未保存，请检查剩余存储空间。'));
  });
}
export async function localDelete(workspace:string,key:string):Promise<void>{await localMutate(workspace,key,()=>undefined);}
export async function localList<T=unknown>(workspace:string,prefix:string):Promise<Array<{key:string;value:T}>>{
  const diskOwner=workspaceId(workspace);
  if(isDiskLibraryWorkspace(diskOwner)){rowId(diskOwner,prefix);return diskRecords(diskOwner).list<T>(prefix);}
  const owner=workspaceId(workspace),db=await openLocalDatabase(),start=rowId(owner,prefix);
  return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),request=tx.objectStore(STORE).openCursor(IDBKeyRange.bound(start,start+'\uffff')),rows:Array<{key:string;value:T}>=[];request.onsuccess=()=>{const cursor=request.result;if(cursor){const row=cursor.value as Row;rows.push({key:row.key,value:row.value as T});cursor.continue();}else resolve(rows);};request.onerror=()=>reject(request.error);});
}
/** Bounded scans for backups: read at most limit records, never clone the full library. */
export async function localScanPage<T=unknown>(workspace:string,prefix:string,after?:string,limit=16):Promise<Array<{key:string;value:T}>>{
  const diskOwner=workspaceId(workspace);
  if(isDiskLibraryWorkspace(diskOwner)){
    rowId(diskOwner,prefix);if(after)rowId(diskOwner,after);
    return diskRecords(diskOwner).list<T>(prefix,after,Math.max(1,Math.min(128,limit)));
  }
  const owner=workspaceId(workspace),db=await openLocalDatabase(),lower=rowId(owner,after||prefix),upper=rowId(owner,prefix)+'\uffff',maximum=Math.max(1,Math.min(128,limit));
  return new Promise((resolve,reject)=>{const rows:Array<{key:string;value:T}>=[],tx=db.transaction(STORE,'readonly'),request=tx.objectStore(STORE).openCursor(IDBKeyRange.bound(lower,upper,!!after));request.onsuccess=()=>{const cursor=request.result;if(!cursor||rows.length>=maximum){resolve(rows);return;}const row=cursor.value as Row;rows.push({key:row.key,value:row.value as T});if(rows.length>=maximum)resolve(rows);else cursor.continue();};request.onerror=()=>reject(request.error);});
}
/** Internal staging cleanup; key cursor avoids loading large payload values. */
export async function localDeleteWorkspace(workspace:string):Promise<void>{
  const diskOwner=workspaceId(workspace);
  if(isDiskLibraryWorkspace(diskOwner))return discardStagedDiskLibrary(diskOwner);
  const owner=workspaceId(workspace),db=await openLocalDatabase(),start=rowId(owner,'');return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),request=store.openKeyCursor(IDBKeyRange.bound(start,start+'\uffff'));request.onsuccess=()=>{const cursor=request.result;if(cursor){store.delete(cursor.primaryKey);cursor.continue();}};tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
}
