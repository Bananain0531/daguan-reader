// Exercise the real folder-library encoder/decoder with synthetic file handles.
// No private library, network, user AI or physical filesystem is accessed.
import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fetch=()=>{throw Error('Network forbidden');};
const {outputFiles}=await build({entryPoints:['lib/local-data/disk-records.ts'],bundle:true,format:'esm',write:false,logLevel:'silent'});
const {DiskRecords}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const missing=()=>new DOMException('Missing synthetic entry','NotFoundError');
function file(name){
 return {kind:'file',name,blob:new Blob(),async getFile(){return this.blob;},async createWritable(){const target=this,chunks=[];return new WritableStream({write(chunk){chunks.push(chunk);},close(){target.blob=new Blob(chunks);}});}};
}
function directory(name){
 return {kind:'directory',name,children:new Map(),async *values(){yield* this.children.values();},
  async getFileHandle(key,{create=false}={}){let value=this.children.get(key);if(!value&&create){value=file(key);this.children.set(key,value);}if(!value)throw missing();assert.equal(value.kind,'file');return value;},
  async getDirectoryHandle(key,{create=false}={}){let value=this.children.get(key);if(!value&&create){value=directory(key);this.children.set(key,value);}if(!value)throw missing();assert.equal(value.kind,'directory');return value;},
  async removeEntry(key){if(!this.children.delete(key))throw missing();},
 };
}
const records=directory('records'),payloads=directory('files'),disk=new DiskRecords('synthetic-local-index',records,payloads);
const vectors=new Float32Array(24*384);for(let at=0;at<vectors.length;at++)vectors[at]=Math.sin(at)/20;
const key='local-index:vector:english:synthetic:revision:batch';
const taskKey='local-index:task:english:synthetic';
const shard={version:1,modelRevision:'synthetic-e5',spans:Array.from({length:24},(_,paragraph)=>({chapter:0,paragraph,start:0,end:20})),paragraphCount:24,vectors:vectors.buffer};
await disk.merge(async(_,stage)=>{await stage(key,shard);await stage(taskKey,{version:1,vectorKeys:[key],completed:24});return true;},()=>{},true);
const fresh=new DiskRecords('synthetic-local-index',records,payloads),read=await fresh.get(key);
assert.ok(read.vectors instanceof ArrayBuffer);
assert.equal(read.vectors.byteLength,24*384*4);
assert.deepEqual(new Uint8Array(read.vectors),new Uint8Array(vectors.buffer));
assert.deepEqual((await fresh.get(taskKey)).vectorKeys,[key]);
assert.equal(payloads.children.size,1,'The vector is a separate binary payload, not a JSON number array');
const vectorFile=[...payloads.children.values()][0];
assert.equal(vectorFile.blob.size,vectors.byteLength);
let foundReference=false;
for(const bucket of records.children.values())for(const entry of bucket.children.values())if(entry.kind==='file'&&entry.name.startsWith('v-')){
 const text=await entry.blob.text();if(text.includes('"type":"buffer"')){foundReference=true;assert.ok(text.includes(vectorFile.name));}
}
assert.ok(foundReference,'The JSON descriptor preserves the binary buffer type and payload path');
vectorFile.blob=vectorFile.blob.slice(0,vectorFile.blob.size-4);
await assert.rejects(new DiskRecords('reopened-after-truncation',records,payloads).get(key),/资料库文件不完整/);
console.log('PASS real DiskRecords atomic shard/task save, fresh-instance ArrayBuffer restoration, byte-exact Float32 data, binary JSON descriptor, and truncated-payload rejection.');
