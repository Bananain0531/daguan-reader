import {beginUpdateSensitiveActivity} from '../app-update/activity';
'use client';
import {localGet,localSet,localList,localDelete} from './database';
import {isLocalFilePointer,readLocalFile,writeLocalFile} from './file-store';
type BackupRecord={key:string;file:string;sha256:string;binary:boolean;type?:string};
import {excludedFromBackup as excluded, portableBackupValue} from './backup-inventory';
async function hash(bytes:Uint8Array){const value=await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>);return Array.from(new Uint8Array(value),b=>b.toString(16).padStart(2,'0')).join('');}
async function exportLegacyLocalBackupImpl(owner:string){
  const {default:JSZip}=await import('jszip');const zip=new JSZip(),records:BackupRecord[]=[];
  let attachment=0;
  async function encode(value:unknown):Promise<unknown>{
    if(value instanceof Blob){const bytes=new Uint8Array(await value.arrayBuffer()),file=`attachments/${attachment++}.bin`;zip.file(file,bytes);return {__transightBlob:{file,type:value.type,sha256:await hash(bytes)}};}
    if(value instanceof ArrayBuffer||ArrayBuffer.isView(value)){const bytes=value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(value.buffer,value.byteOffset,value.byteLength),file=`attachments/${attachment++}.bin`;zip.file(file,bytes);return {__transightBytes:{file,sha256:await hash(bytes)}};}
    if(Array.isArray(value))return Promise.all(value.map(encode));
    if(value&&typeof value==='object'){const result:Record<string,unknown>=Object.create(null);for(const [key,item]of Object.entries(value))result[key]=await encode(item);return result;}
    return value;
  }
  for(const {key,value:stored}of await localList<unknown>(owner,'')){
    if(excluded(key))continue;
    const value=portableBackupValue(key,isLocalFilePointer(stored)?await readLocalFile(owner,key):stored);
    const binary=value instanceof Blob,bytes=binary?new Uint8Array(await value.arrayBuffer()):new TextEncoder().encode(JSON.stringify(await encode(value))),file=`records/${records.length}.${binary?'bin':'json'}`;
    records.push({key,file,sha256:await hash(bytes),binary,...(binary?{type:value.type}:{})});zip.file(file,bytes);
    // Give the reader a turn; never combine all structured records into one large JSON.
    await new Promise(r=>setTimeout(r,0));
  }
  zip.file('manifest.json',JSON.stringify({format:'transight-local',version:1,createdAt:Date.now(),records}));
  return zip.generateAsync({type:'blob',compression:'STORE'});
}
async function importLegacyLocalBackupImpl(owner:string,file:File){
  if(file.size>512*1024*1024)throw new Error('请使用小于 512 MB 的分卷备份。');
  const {default:JSZip}=await import('jszip');const zip=await JSZip.loadAsync(file),manifestEntry=zip.file('manifest.json');
  if(!manifestEntry)throw new Error('备份缺少资料清单。');
  const manifest=JSON.parse(await manifestEntry.async('string')) as {format:string;version:number;records:BackupRecord[]};
  if(manifest.format!=='transight-local'||manifest.version!==1||!Array.isArray(manifest.records)||manifest.records.length>100000)throw new Error('备份版本或记录清单无效。');
  const seen=new Set<string>();let size=0;
  async function decode(value:unknown):Promise<unknown>{
    if(Array.isArray(value))return Promise.all(value.map(decode));
    if(value&&typeof value==='object'){
      const object=value as Record<string,unknown>,marker=(object.__transightBlob||object.__transightBytes) as {file?:string;sha256?:string;type?:string}|undefined;
      if(marker){if(!marker.file||!/^attachments\/\d+\.bin$/.test(marker.file))throw new Error('备份附件路径无效。');const entry=zip.file(marker.file);if(!entry)throw new Error('备份附件缺失。');const bytes=await entry.async('uint8array');size+=bytes.length;if(size>1024*1024*1024||await hash(bytes)!==marker.sha256)throw new Error('备份附件校验失败。');return object.__transightBlob?new Blob([bytes as Uint8Array<ArrayBuffer>],{type:marker.type||'application/octet-stream'}):bytes;}
      const result:Record<string,unknown>=Object.create(null);for(const [key,item]of Object.entries(object))result[key]=await decode(item);return result;
    }return value;
  }
  // Verify every record into a separate workspace before publishing any of it.
  const stage='archive-restore-'+crypto.randomUUID();
  let imported=0,conflicts=0;
  try{
    for(const row of manifest.records){
      if(typeof row.key!=='string'||row.key.length>1000||seen.has(row.key)||excluded(row.key)||!/^records\/\d+\.(bin|json)$/.test(row.file))throw new Error('备份记录不合法。');
      seen.add(row.key);const entry=zip.file(row.file);if(!entry)throw new Error('备份记录不完整。');
      const bytes=await entry.async('uint8array');size+=bytes.length;if(size>1024*1024*1024)throw new Error('备份解压后过大，请分卷恢复。');
      if(await hash(bytes)!==row.sha256)throw new Error('备份校验失败，尚未替换现有资料。');
      let value:unknown=row.binary?new Blob([bytes as Uint8Array<ArrayBuffer>],{type:row.type||'application/octet-stream'}):await decode(JSON.parse(new TextDecoder().decode(bytes)));
      if(row.key.startsWith('preprocess:task:')&&value&&typeof value==='object')value={...value,status:'paused',inFlight:undefined};
      await localSet(stage,row.key,portableBackupValue(row.key,value));
    }
    for(const row of manifest.records){
      const stored=await localGet(owner,row.key),existing=isLocalFilePointer(stored)?await readLocalFile(owner,row.key):stored,restored=await localGet(stage,row.key);
      if(existing!==undefined){
        const same=existing instanceof Blob?restored instanceof Blob&&await hash(new Uint8Array(await existing.arrayBuffer()))===row.sha256:JSON.stringify(existing)===JSON.stringify(restored);
        if(same)continue;
        // Never overwrite a newer note or discard an alternative version silently.
        await localSet(owner,`restored-conflict:${Date.now()}:${row.key}`,restored);conflicts++;continue;
      }
      if(restored instanceof Blob)await writeLocalFile(owner,row.key,restored);else await localSet(owner,row.key,restored);imported++;
    }
    return {imported,conflicts};
  }finally{for(const row of await localList(stage,''))await localDelete(stage,row.key);}
}
export {exportLocalBackup,exportLocalBackupParts,importLocalBackup,importLocalBackupParts} from './backup-volumes';
export {copyLocalArchiveRecords,discardLocalArchiveRestore,exportLocalArchive,inspectLocalArchive,mergeLocalArchive,restoreLocalArchive,writeLocalArchive} from './backup-archive';

export async function exportLegacyLocalBackup(...args: Parameters<typeof exportLegacyLocalBackupImpl>){const done=beginUpdateSensitiveActivity();try{return await exportLegacyLocalBackupImpl(...args);}finally{done();}}
export async function importLegacyLocalBackup(...args: Parameters<typeof importLegacyLocalBackupImpl>){const done=beginUpdateSensitiveActivity();try{return await importLegacyLocalBackupImpl(...args);}finally{done();}}
