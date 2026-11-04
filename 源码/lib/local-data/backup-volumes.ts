import {beginUpdateSensitiveActivity} from '../app-update/activity';
'use client';
import {archiveMergeKey,localGet,localSet,localDeleteWorkspace,subscribeLocalData} from './database';
import {isLocalFilePointer,readLocalFile,writeLocalFile} from './file-store';
import {importLegacyLocalBackup} from './backup';
import {streamingFileHash} from './file-hash';
import {backupRecords,excludedFromBackup as excluded,portableBackupValue,prepareBackupSource} from './backup-inventory';
import {mapLegacyCacheRecord} from './cache-archive';
type Chunk={id:string;sha256:string;size:number};
type RecordInfo={key:string;chunks:Chunk[];binary:boolean;type?:string;legacy?:{database:string;store:string}};
type PartInfo={number:number;chunks:Chunk[];records:RecordInfo[];size:number};
type Manifest={format:'transight-local';version:2;setId:string;part:number;total:number;owner:string;createdAt:number;records:RecordInfo[];chunks:Chunk[]};
export type BackupPart={blob:Blob;setId:string;part:number;total:number;filename:string};
export type BackupOptions={partBytes?:number;chunkBytes?:number;onProgress?:(message:string)=>void};
const MIB=1024*1024,DEFAULT_PART=64*MIB,MAX_CHUNK=8*MIB,MAX_PART=128*MIB;
async function digest(bytes:Uint8Array){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>)),n=>n.toString(16).padStart(2,'0')).join('');}
const tick=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
async function sameValue(a:unknown,b:unknown):Promise<boolean>{
  if(a===b)return true;if(a instanceof Blob||b instanceof Blob)return a instanceof Blob&&b instanceof Blob&&a.size===b.size&&a.type===b.type&&await streamingFileHash(a)===await streamingFileHash(b);
  if(a instanceof ArrayBuffer||b instanceof ArrayBuffer||ArrayBuffer.isView(a)||ArrayBuffer.isView(b)){const bytes=(value:unknown)=>value instanceof ArrayBuffer?new Uint8Array(value):ArrayBuffer.isView(value)?new Uint8Array(value.buffer,value.byteOffset,value.byteLength):undefined,x=bytes(a),y=bytes(b);return !!x&&!!y&&x.length===y.length&&x.every((value,index)=>value===y[index]);}
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const x=Object.entries(a).filter(([,v])=>v!==undefined),y=Object.entries(b).filter(([,v])=>v!==undefined);if(x.length!==y.length)return false;for(const [key,value]of x){if(!Object.prototype.hasOwnProperty.call(b,key)||!await sameValue(value,(b as Record<string,unknown>)[key]))return false;}return true;
}

/** Stage bounded payload chunks on disk, then build/download one archive volume at a time. */
async function* exportLocalBackupPartsImpl(owner:string,options:BackupOptions={}):AsyncGenerator<BackupPart>{
  const partBytes=Math.max(32*1024,Math.min(MAX_PART,options.partBytes||DEFAULT_PART)),chunkBytes=Math.max(8*1024,Math.min(MAX_CHUNK,options.chunkBytes||MAX_CHUNK,Math.floor(partBytes/2))),setId=crypto.randomUUID(),stage='archive-export-'+setId,createdAt=Date.now(),parts:PartInfo[]=[{number:1,chunks:[],records:[],size:0}];let serial=0,recordCount=0;
  const put=async(bytes:Uint8Array):Promise<Chunk>=>{let part=parts.at(-1)!;if(part.size+bytes.length>partBytes&&part.chunks.length){part={number:parts.length+1,chunks:[],records:[],size:0};parts.push(part);}const item={id:String(serial++),sha256:await digest(bytes),size:bytes.length};await localSet(stage,'payload:'+item.id,bytes);part.chunks.push(item);part.size+=bytes.length;return item;};
  const split=async(blob:Blob)=>{const chunks:Chunk[]=[];for(let offset=0;offset<blob.size;offset+=chunkBytes)chunks.push(await put(new Uint8Array(await blob.slice(offset,offset+chunkBytes).arrayBuffer())));if(!chunks.length)chunks.push(await put(new Uint8Array()));return chunks;};
  async function encode(value:unknown):Promise<unknown>{
    if(isLocalFilePointer(value))throw new Error('发现嵌套文件引用，请先恢复对应原文件。');
    if(value instanceof Blob)return {__transightBlobV2:{type:value.type,size:value.size,chunks:await split(value)}};
    if(value instanceof ArrayBuffer||ArrayBuffer.isView(value)){const bytes=value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(value.buffer,value.byteOffset,value.byteLength);return {__transightBytesV2:{size:bytes.byteLength,chunks:await split(new Blob([bytes as Uint8Array<ArrayBuffer>]))}};}
    if(Array.isArray(value)){const result:unknown[]=[];for(const item of value)result.push(await encode(item));return result;}
    if(value&&typeof value==='object'){const result:Record<string,unknown>=Object.create(null);for(const [key,item]of Object.entries(value))result[key]=await encode(item);return result;}return value;
  }
  try{
    await prepareBackupSource(owner);
    let changed=false;
    const unsubscribe=subscribeLocalData(event=>{if(event.workspace===owner&&(event.key===archiveMergeKey||!excluded(event.key)))changed=true;});
    try{
      for await(const row of backupRecords(owner)){
        if(changed)throw new Error('导出期间资料发生变化。请等保存完成或暂停后台任务后重试。');
        options.onProgress?.('正在整理备份记录 '+(++recordCount));const value=isLocalFilePointer(row.value)?await readLocalFile(owner,row.key):row.value;if(value===undefined)throw new Error('原文件缺失：'+row.key);
        const binary=value instanceof Blob,encoded=binary?value:new Blob([JSON.stringify(await encode(value))],{type:'application/json'}),chunks=await split(encoded),record:RecordInfo={key:row.key,chunks,binary,...(binary?{type:value.type}:{})};parts.at(-1)!.records.push(record);await tick();
      }
      if(changed)throw new Error('导出期间资料发生变化。请等保存完成或暂停后台任务后重试。');
    }finally{unsubscribe();}
    const {default:JSZip}=await import('jszip');
    for(const part of parts){options.onProgress?.(`正在生成第 ${part.number}/${parts.length} 卷`);const zip=new JSZip();for(const chunk of part.chunks){const bytes=await localGet<Uint8Array>(stage,'payload:'+chunk.id);if(!bytes||await digest(bytes)!==chunk.sha256)throw new Error('备份暂存校验失败，请重新导出。');zip.file('payloads/'+chunk.id+'.bin',bytes);}const manifest:Manifest={format:'transight-local',version:2,setId,part:part.number,total:parts.length,owner,createdAt,records:part.records,chunks:part.chunks},bytes=new TextEncoder().encode(JSON.stringify(manifest));zip.file('manifest.json',bytes);zip.file('manifest.sha256',await digest(bytes));const blob=await zip.generateAsync({type:'blob',compression:'STORE'});yield {blob,setId,part:part.number,total:parts.length,filename:`Transight-${createdAt}-${setId.slice(0,8)}-${String(part.number).padStart(3,'0')}-of-${String(parts.length).padStart(3,'0')}.zip`};}
  }finally{await localDeleteWorkspace(stage);}
}
async function exportLocalBackupImpl(owner:string):Promise<Blob>{let result:Blob|undefined;for await(const part of exportLocalBackupParts(owner)){if(part.total!==1)throw new Error('资料较大，请使用分卷导出。');result=part.blob;}if(!result)throw new Error('备份未生成。');return result;}

function safeChunk(value:unknown):value is Chunk{const row=value as Chunk;return !!row&&/^\d{1,10}$/.test(row.id)&&/^[a-f0-9]{64}$/.test(row.sha256)&&Number.isSafeInteger(row.size)&&row.size>=0&&row.size<=MAX_CHUNK;}
async function readManifest(file:File){if(file.size>MAX_PART+32*MIB)throw new Error('备份卷过大，请使用默认分卷导出。');const {default:JSZip}=await import('jszip'),zip=await JSZip.loadAsync(file),entry=zip.file('manifest.json');if(!entry)throw new Error('备份缺少资料清单。');const raw=await entry.async('uint8array');if(raw.length>16*MIB)throw new Error('备份清单过大。');const manifest=JSON.parse(new TextDecoder().decode(raw)) as Manifest;if(manifest.version===2){const check=zip.file('manifest.sha256');if(!check||await check.async('string')!==await digest(raw))throw new Error('备份清单校验失败。');}return {zip,manifest};}
async function importLocalBackupPartsImpl(owner:string,files:File[]){
  if(!files.length)throw new Error('请选择备份文件。');if(files.length===1){const head=await readManifest(files[0]);if((head.manifest as {version:number}).version===1)return importLegacyLocalBackup(owner,files[0]);}
  const stage='archive-restore-'+crypto.randomUUID(),headers:Manifest[]=[],records:RecordInfo[]=[],available=new Map<string,Chunk>(),seenKeys=new Set<string>();let reference:Manifest|undefined;
  try{
    for(const file of files){const {zip,manifest}=await readManifest(file);if(manifest.format!=='transight-local'||manifest.version!==2||!Number.isSafeInteger(manifest.part)||!Number.isSafeInteger(manifest.total)||manifest.total<1||manifest.total>10000||manifest.part<1||manifest.part>manifest.total||!Array.isArray(manifest.chunks)||!Array.isArray(manifest.records)||manifest.records.length>100000||manifest.chunks.length>100000||typeof manifest.owner!=='string'||typeof manifest.setId!=='string')throw new Error('备份卷格式无效。');reference??=manifest;if(manifest.setId!==reference.setId||manifest.total!==reference.total||manifest.owner!==reference.owner||headers.some(head=>head.part===manifest.part))throw new Error('请选择同一套备份的不同分卷。');headers.push(manifest);
      for(const chunk of manifest.chunks){if(!safeChunk(chunk)||available.has(chunk.id))throw new Error('备份分片信息重复或无效。');const entry=zip.file('payloads/'+chunk.id+'.bin');if(!entry)throw new Error('备份分片缺失。');const rawSize=(entry as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize;if(rawSize!==undefined&&rawSize!==chunk.size)throw new Error('备份分片大小无效。');const bytes=await entry.async('uint8array');if(bytes.length!==chunk.size||await digest(bytes)!==chunk.sha256)throw new Error('备份分片校验失败，现有资料未更改。');await localSet(stage,'payload:'+chunk.id,bytes);available.set(chunk.id,chunk);}
      for(const row of manifest.records){if(!row||typeof row.key!=='string'||!row.key||row.key.length>2000||row.key.includes('\0')||excluded(row.key)||seenKeys.has(row.key)||!Array.isArray(row.chunks)||!row.chunks.length||!row.chunks.every(safeChunk))throw new Error('备份记录无效或重复。');seenKeys.add(row.key);records.push(row);}
    }
    if(!reference||headers.length!==reference.total)throw new Error(`备份分卷不齐：已选 ${headers.length}/${reference?.total||'?'} 卷，请一次选择全部分卷。`);
    async function load(chunks:Chunk[]){const blobs:Blob[]=[];for(const chunk of chunks){const expected=available.get(chunk.id);if(!expected||expected.sha256!==chunk.sha256||expected.size!==chunk.size)throw new Error('备份记录引用不完整。');const bytes=await localGet<Uint8Array>(stage,'payload:'+chunk.id);if(!bytes)throw new Error('备份分片未完整暂存。');blobs.push(new Blob([bytes as Uint8Array<ArrayBuffer>]));}return new Blob(blobs);}
    async function decode(value:unknown):Promise<unknown>{if(Array.isArray(value)){const result:unknown[]=[];for(const item of value)result.push(await decode(item));return result;}if(value&&typeof value==='object'){const object=value as Record<string,unknown>,marker=(object.__transightBlobV2||object.__transightBytesV2) as {chunks:Chunk[];type?:string;size:number}|undefined;if(marker){if(!Array.isArray(marker.chunks)||!marker.chunks.every(safeChunk))throw new Error('附件分片无效。');const blob=await load(marker.chunks);if(blob.size!==marker.size)throw new Error('附件大小校验失败。');return object.__transightBlobV2?blob.slice(0,blob.size,marker.type||'application/octet-stream'):new Uint8Array(await blob.arrayBuffer());}const result:Record<string,unknown>=Object.create(null);for(const [key,item]of Object.entries(object))result[key]=await decode(item);return result;}return value;}
    // Verify all records before publishing, including attachments that span volumes.
    const restoredKeys=new Map<string,string>();
    const legacyKeys=new Map<string,string>();
    for(let index=0;index<records.length;index++){
      const row=records[index],blob=await load(row.chunks);
      let value:unknown=row.binary?blob.slice(0,blob.size,row.type||'application/octet-stream'):await decode(JSON.parse(await blob.text()));
      if(row.legacy){
        const mapped=mapLegacyCacheRecord(row.legacy.database,row.legacy.store,value,reference.owner);
        if(!mapped||excluded(mapped.key))throw new Error('备份缓存记录无效。');
        const slot=legacyKeys.get(mapped.key)||'legacy:'+index;
        await localSet(stage,slot,mapped.merge?mapped.merge(await localGet(stage,slot)):mapped.value);
        legacyKeys.set(mapped.key,slot);
      }else{
        if(row.key.startsWith('preprocess:task:')&&value&&typeof value==='object'){
          const task=value as {status?:string;inFlight?:unknown};
          if(task.status==='running'||task.inFlight)value={...task,status:'paused',inFlight:undefined};
        }
        const slot='record:'+index;
        await localSet(stage,slot,portableBackupValue(row.key,value));
        restoredKeys.set(row.key,slot);
      }
    }
    for(const [key,slot] of legacyKeys)if(!restoredKeys.has(key))restoredKeys.set(key,slot);
    let imported=0,conflicts=0;
    for(const [key,slot] of restoredKeys){
      const restored=await localGet(stage,slot),stored=await localGet(owner,key),existing=isLocalFilePointer(stored)?await readLocalFile(owner,key):stored;
      if(existing!==undefined){if(await sameValue(existing,restored))continue;await localSet(owner,'restored-conflict:'+Date.now()+':'+key,restored);conflicts++;continue;}
      if(restored instanceof Blob)await writeLocalFile(owner,key,restored);else await localSet(owner,key,restored);imported++;
    }
    return {imported,conflicts};
  }finally{await localDeleteWorkspace(stage);}
}
async function importLocalBackupImpl(owner:string,file:File){return importLocalBackupParts(owner,[file]);}

export async function* exportLocalBackupParts(...args: Parameters<typeof exportLocalBackupPartsImpl>){const done=beginUpdateSensitiveActivity();try{yield* exportLocalBackupPartsImpl(...args);}finally{done();}}
export async function exportLocalBackup(...args: Parameters<typeof exportLocalBackupImpl>){const done=beginUpdateSensitiveActivity();try{return await exportLocalBackupImpl(...args);}finally{done();}}
export async function importLocalBackupParts(...args: Parameters<typeof importLocalBackupPartsImpl>){const done=beginUpdateSensitiveActivity();try{return await importLocalBackupPartsImpl(...args);}finally{done();}}
export async function importLocalBackup(...args: Parameters<typeof importLocalBackupImpl>){const done=beginUpdateSensitiveActivity();try{return await importLocalBackupImpl(...args);}finally{done();}}
