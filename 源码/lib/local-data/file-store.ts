'use client';
import {localGet,localSet,localDelete} from './database';
import {streamingFileHash} from './file-hash';
import {diskRecords,isDiskLibraryWorkspace} from './disk-library';

type LocalFilePointer={kind:'transight-opfs-v1';path:string;size:number;type:string;sha256:string};
const pointer=(value:unknown):value is LocalFilePointer=>!!value&&typeof value==='object'&&(value as LocalFilePointer).kind==='transight-opfs-v1';
async function directory(){if(!navigator.storage?.getDirectory)return null;return (await navigator.storage.getDirectory()).getDirectoryHandle('transight-local-files',{create:true});}
export async function discardLocalFileValue(value:unknown){if(!pointer(value))return;try{const root=await directory();if(root&&/^[a-f0-9-]+\.bin$/.test(value.path))await root.removeEntry(value.path).catch(()=>{});}catch{/* Unreachable garbage must not invalidate an already committed library record. */}}

/** Write the new bytes before publishing any library record. Call discard on a
 * failed metadata transaction; never discard a value already committed there. */
export async function prepareLocalFile(owner:string,file:Blob):Promise<{value:Blob|LocalFilePointer;discard:()=>Promise<void>}>{
  if(!(file instanceof Blob))throw new Error('本机原文件格式无效。');
  if(isDiskLibraryWorkspace(owner))return {value:file,discard:async()=>{}};
  let root:FileSystemDirectoryHandle|null;
  try{root=await directory();}catch(error){if(['NotSupportedError','SecurityError'].includes((error as DOMException).name))root=null;else throw error;}
  if(!root)return {value:file,discard:async()=>{}};
  const path=crypto.randomUUID()+'.bin',handle=await root.getFileHandle(path,{create:true});
  if(typeof handle.createWritable!=='function'){await root.removeEntry(path);return {value:file,discard:async()=>{}};}
  try{
    const output=await handle.createWritable();
    try{await output.write(file);await output.close();}catch(error){await output.abort().catch(()=>{});throw error;}
    const committed=await handle.getFile();if(committed.size!==file.size)throw new Error('本机原文件未完整写入。');
    const sha256=await streamingFileHash(file);
    if(await streamingFileHash(committed)!==sha256)throw new Error('本机原文件写入校验失败。');
    return {value:{kind:'transight-opfs-v1',path,size:file.size,type:file.type,sha256},discard:()=>root!.removeEntry(path).catch(()=>{})};
  }catch(error){await root.removeEntry(path).catch(()=>{});throw error;}
}
export async function writeLocalFile(owner:string,key:string,file:Blob){
  const prepared=await prepareLocalFile(owner,file);
  let previous:unknown;
  try{previous=await localGet(owner,key);await localSet(owner,key,prepared.value);}catch(error){await prepared.discard();throw error;}
  await discardLocalFileValue(previous);
}
/** Preserve input order and the legacy pointer resolver. Native metadata checks
 * do not load, transfer or hash any PDF bytes. */
export async function hasLocalFiles(owner: string, keys: string[]): Promise<boolean[]> {
  const result: boolean[] = [];
  const records = isDiskLibraryWorkspace(owner) ? diskRecords(owner) : undefined;
  for (let offset = 0; offset < keys.length; offset += 16) {
    const batch = keys.slice(offset, offset + 16);
    const checked = await records?.hasResearchFiles(batch);
    const resolved = await Promise.all(batch.map((key, index) => checked?.[index] ?? hasLocalFile(owner, key)));
    result.push(...resolved);
  }
  return result;
}

export async function hasLocalFile(owner:string,key:string):Promise<boolean>{
  if(isDiskLibraryWorkspace(owner)){
    const present=await diskRecords(owner).hasFile(key);
    if(present!==undefined)return present;
  }
  const value=await localGet<Blob|LocalFilePointer>(owner,key);
  if(value instanceof Blob)return true;
  if(!value)return false;
  if(!pointer(value)||!/^[a-f0-9-]+\.bin$/.test(value.path))throw new Error('本机原文件记录无效。');
  const root=await directory();
  if(!root)return false;
  try{return (await(await root.getFileHandle(value.path)).getFile()).size===value.size;}
  catch(error){if(error instanceof DOMException&&error.name==='NotFoundError')return false;throw error;}
}
export async function readLocalFile(owner:string,key:string):Promise<Blob|undefined>{
  const value=await localGet<Blob|LocalFilePointer>(owner,key);if(value instanceof Blob)return value;if(!value)return undefined;
  if(!pointer(value)||!/^[a-f0-9-]+\.bin$/.test(value.path))throw new Error('本机原文件记录无效。');
  const root=await directory();if(!root)throw new Error('此浏览器无法读取已保存的原文件，请导入备份或重新选择文件。');
  try{const file=await(await root.getFileHandle(value.path)).getFile();if(file.size!==value.size||await streamingFileHash(file)!==value.sha256)throw new Error('checksum');return value.type?file.slice(0,file.size,value.type):file;}catch{throw new Error('本机原文件缺失或不完整，笔记仍保留，请重新选择同一文件。');}
}
export async function deleteLocalFile(owner:string,key:string){const previous=await localGet(owner,key);await localDelete(owner,key);await discardLocalFileValue(previous);}
export function isLocalFilePointer(value:unknown){return pointer(value);}
