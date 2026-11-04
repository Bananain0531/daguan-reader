import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'交付文件清单.json'),'utf8'));
async function hash(file){const h=createHash('sha256');for await(const bytes of fs.createReadStream(file))h.update(bytes);return h.digest('hex');}
const changed=[],missing=[];
for(const item of manifest.files){
 const file=path.resolve(root,item.path);
 if(!file.startsWith(root+path.sep))throw Error('Invalid manifest path');
 if(!fs.existsSync(file)){missing.push(item.path);continue}
 if(await hash(file)!==item.sha256)changed.push(item.path);
}
console.log(JSON.stringify({status:missing.length||changed.length?'CHANGED_OR_MISSING':'PASS',checked:manifest.files.length,missing,changed,note:'Changes after active development are expected; this verifies the original handoff snapshot.'},null,2));
if(missing.length||changed.length)process.exitCode=1;
