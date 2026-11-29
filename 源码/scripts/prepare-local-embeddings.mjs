// Download only the pinned public E5 files, with resumable file downloads and SHA-256 checks.
import fs from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=await fs.readFile(path.join(root,'lib/local-assist/embedding-model-manifest.ts'),'utf8');
const revision=/EMBEDDING_MODEL_REVISION = '([^']+)'/.exec(source)[1];
const files=[...source.matchAll(/\{name:'([^']+)',size:(\d+),sha256:'([^']+)'\}/g)].map(([,name,size,sha256])=>({name,size:Number(size),sha256}));
const target=path.join(root,'public/vendor/embeddings');
const modelDir=path.join(target,'models/Xenova/multilingual-e5-small');
const hash=async(file)=>{const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);return h.digest('hex');};
const started=performance.now();
for(const file of files){
  const out=path.join(modelDir,file.name),part=out+'.part';
  await fs.mkdir(path.dirname(out),{recursive:true});
  if(await fs.stat(out).then(s=>s.size===file.size).catch(()=>false)&&await hash(out)===file.sha256){console.log('cached',file.name);continue;}
  let downloaded=await fs.stat(part).then(s=>s.size).catch(()=>0);
  if(downloaded>file.size){await fs.truncate(part,0);downloaded=0;}
  if(downloaded<file.size){
    const response=await fetch(`https://huggingface.co/Xenova/multilingual-e5-small/resolve/${revision}/${file.name}`,{headers:downloaded?{Range:`bytes=${downloaded}-`}:{},signal:AbortSignal.timeout(15*60*1000)});
    if(!response.ok)throw new Error(`${file.name}: HTTP ${response.status}`);
    const append=downloaded>0&&response.status===206;
    console.log('downloading',file.name,append?`resume ${downloaded}`:'');
    await pipeline(Readable.fromWeb(response.body),createWriteStream(part,{flags:append?'a':'w'}));
  }
  if((await fs.stat(part)).size!==file.size||await hash(part)!==file.sha256)throw new Error(`${file.name}: integrity check failed`);
  await fs.rename(part,out);
  console.log('verified',file.name,file.size);
}
await fs.mkdir(path.join(target,'runtime'),{recursive:true});
const dist=path.join(root,'node_modules/@huggingface/transformers/dist');
for(const file of ['ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm'])await fs.copyFile(path.join(dist,file),path.join(target,'runtime',file));
await fs.copyFile(path.join(root,'node_modules/@huggingface/transformers/LICENSE'),path.join(target,'TRANSFORMERS-LICENSE'));
await fs.writeFile(path.join(target,'model-manifest.json'),JSON.stringify({model:'intfloat/multilingual-e5-small',onnx:'Xenova/multilingual-e5-small',revision,files},null,2));
console.log(JSON.stringify({ok:true,seconds:Number(((performance.now()-started)/1000).toFixed(2)),modelBytes:files.reduce((n,f)=>n+f.size,0)}));
