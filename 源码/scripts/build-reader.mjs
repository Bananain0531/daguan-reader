import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url)), output = path.resolve(root, 'dist');
const result = spawnSync(process.execPath, [path.join(root, 'scripts/run-framework.mjs'), 'build'], {cwd:root, stdio:'inherit'});
// Cloudflare writes local preview variables into build output. These must never ship.
function stripLocalSecrets(directory) {
  if (!fs.existsSync(directory)) return;
  for (const item of fs.readdirSync(directory, {withFileTypes:true})) {
    const target = path.resolve(directory, item.name);
    if (!target.startsWith(output + path.sep)) throw new Error('Build cleanup target is outside dist.');
    if (item.isSymbolicLink()) continue;
    if (item.isDirectory()) stripLocalSecrets(target);
    else if (item.name.startsWith('.dev.vars') || item.name.startsWith('.env')) fs.unlinkSync(target);
  }
}
stripLocalSecrets(output);
if(result.status===0){
  const client=path.join(output,'client'),assets=[];
  function collect(directory){if(!fs.existsSync(directory))return;for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const absolute=path.join(directory,entry.name);if(entry.isDirectory())collect(absolute);else if(/\.(?:js|css|woff2?|wasm|gz)$/.test(entry.name))assets.push('/'+path.relative(client,absolute).replaceAll('\\','/'));}}
  collect(path.join(client,'_next'));collect(path.join(client,'assets'));collect(path.join(client,'vendor','ocr'));assets.push('/vendor/pdf.worker.min.mjs','/transight-icon.svg');
  fs.writeFileSync(path.join(client,'offline-assets.json'),JSON.stringify({version:1,assets}));
  const buildHash=crypto.createHash('sha256').update(JSON.stringify(assets));
  for(const asset of assets){const file=path.join(client,asset.slice(1));if(fs.existsSync(file))buildHash.update(fs.readFileSync(file));}
  const offlineVersion=buildHash.digest('hex').slice(0,16);
  fs.writeFileSync(path.join(client,'app-build.json'),JSON.stringify({buildId:offlineVersion,version:process.env.APP_RELEASE_VERSION||'0.1.0'}));
  const workerSource=fs.readFileSync(path.join(root,'public','reader-sw.js'),'utf8').replace("const CACHE='transight-offline-v1'",`const CACHE='transight-offline-${offlineVersion}'`);
  fs.writeFileSync(path.join(client,'reader-sw.js'),workerSource);
}
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
