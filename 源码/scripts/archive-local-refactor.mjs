import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
const root=path.resolve(import.meta.dirname,'..');
const label=(process.argv[2]||'before-local').replace(/[^a-zA-Z0-9_-]/g,'');
const zip=new JSZip(),manifest=[];
const folders=['app','components','lib','workers','build','db','drizzle','netlify','public','scripts'];
const allowed=/\.(?:tsx?|jsx?|mjs|cjs|css|json|sql|svg|png|jpe?g|webp|woff2?|wasm|gz|traineddata|txt|md|epub|pdf)$/i;
const banned=/(?:^|\/)(?:\.env[^/]*|\.dev\.vars[^/]*|node_modules|tmp|output|outputs|\.git|qa|auth|sessions?|storage-state)(?:\/|$)|(?:credential|auth-state|storageState|private-key|\.pem$|\.mp4$|demo-source\.zip$)/i;
function add(relative){
  if(banned.test(relative)||!allowed.test(relative))return;
  const bytes=fs.readFileSync(path.join(root,relative));
  zip.file(relative,bytes);manifest.push({path:relative,size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
}
function walk(relative){for(const entry of fs.readdirSync(path.join(root,relative),{withFileTypes:true})){const name=relative+'/'+entry.name;if(banned.test(name)||entry.isSymbolicLink())continue;if(entry.isDirectory())walk(name);else if(entry.isFile())add(name);}}
for(const name of folders)if(fs.existsSync(path.join(root,name)))walk(name);
for(const name of ['package.json','package-lock.json','tsconfig.json','vite.config.ts','next.config.ts','next.config.mjs','eslint.config.mjs','postcss.config.mjs','cloudflare-env.d.ts','README.md','LICENSE','THIRD_PARTY_NOTICES.md'])if(fs.existsSync(path.join(root,name)))add(name);
for(const name of ['Transight_全本地阅读与智能助读重构方案_20261102.md','6.1sol_全本地阅读与智能助读执行任务书_20261102.md','全本地版本_实施与测试报告_20261102.md'])add('docs/'+name);
zip.file('SOURCE_MANIFEST.json',JSON.stringify({createdAt:new Date().toISOString(),label,files:manifest},null,2));
const directory=path.join(root,'archives');fs.mkdirSync(directory,{recursive:true});
const output=path.join(directory,`${new Date().toISOString().replace(/[:.]/g,'-')}-${label}.zip`);
await new Promise((resolve,reject)=>zip.generateNodeStream({streamFiles:true,compression:'DEFLATE',compressionOptions:{level:3}}).pipe(fs.createWriteStream(output)).on('finish',resolve).on('error',reject));
console.log(JSON.stringify({archive:output,files:manifest.length,bytes:fs.statSync(output).size}));
