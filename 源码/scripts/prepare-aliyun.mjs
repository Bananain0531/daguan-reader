import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('../', import.meta.url));
const client = path.join(root, 'dist/client');
if (!fs.existsSync(path.join(client, '_next'))) throw new Error('Build the current frontend before preparing deployment.');
const zip = new JSZip();
let count = 0;
function addAssets(directory, prefix = 'public') {
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    if (entry.name.startsWith('.') || entry.name === 'vinext-client-entry-manifest.json' || entry.name === '_headers' || entry.name.endsWith('.map')) continue;
    const source = path.join(directory, entry.name), target = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) addAssets(source, target);
    else if (entry.isFile()) {zip.file(target, fs.readFileSync(source)); count++;}
  }
}
addAssets(client);
for (const file of ['server.mjs', 'gateway.mjs']) zip.file(file, fs.readFileSync(path.join(root, 'aliyun', file)));
zip.file('package.json', JSON.stringify({name: 'transight-aliyun-entry', private: true, type: 'module', engines: {node: '>=22.13.0'}, scripts: {start: 'node server.mjs'}}, null, 2) + '\n');
zip.file('DEPLOYMENT.md', fs.readFileSync(path.join(root, 'docs/aliyun-deployment.md')));
const output = path.join(root, '.sites-runtime/aliyun-release');
fs.mkdirSync(output, {recursive: true});
const data = await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: {level: 6}});
const artifact = path.join(output, 'transight-aliyun-entry.zip');
fs.writeFileSync(artifact, data);
const record = {status: 'prepared-not-deployed', artifact, staticFiles: count, bytes: data.length,
  sha256: createHash('sha256').update(data).digest('hex'), containsCredentials: false, containsUserData: false,
  requiredEnvironment: ['TRANSIGHT_BACKEND_ORIGIN', 'TRANSIGHT_PUBLIC_ORIGIN', 'TRANSIGHT_PROXY_SECRET'], requiredNextSteps: ['Select approved hosting and domain', 'Test Aliyun to Cloudflare connectivity', 'Configure trusted origin and gateway key', 'Verify HTTPS login, book import and AI streaming']};
fs.writeFileSync(path.join(output, 'status.json'), JSON.stringify(record, null, 2) + '\n');
console.log(JSON.stringify(record, null, 2));
