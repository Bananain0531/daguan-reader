import assert from 'node:assert/strict';import crypto from 'node:crypto';import fs from 'node:fs';import path from 'node:path';import ts from 'typescript';import {pathToFileURL} from 'node:url';
const folder=path.resolve('.sites-runtime/file-hash-tests');fs.mkdirSync(folder,{recursive:true});const file=path.join(folder,'hash.mjs');fs.writeFileSync(file,ts.transpileModule(fs.readFileSync('lib/local-data/file-hash-core.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);const {hashBlobStream}=await import(pathToFileURL(file));
for(const size of [0,1,55,56,63,64,65,1000,1048579]){const bytes=crypto.randomBytes(size),blob=new Blob([bytes]);Object.defineProperty(blob,'arrayBuffer',{value:()=>{throw new Error('Whole-file copy forbidden');}});assert.equal(await hashBlobStream(blob),crypto.createHash('sha256').update(bytes).digest('hex'));}
const block=new Uint8Array(1024*1024).fill(173),expected=crypto.createHash('sha256');for(let i=0;i<64;i++)expected.update(block);let count=0;
const generated={stream:()=>new ReadableStream({pull(controller){if(count++<64)controller.enqueue(block);else controller.close();}})};
assert.equal(await hashBlobStream(generated),expected.digest('hex'));
console.log('PASS streaming SHA-256: native digest parity at padding boundaries and 64 MiB generated stream, no whole-file arrayBuffer.');
