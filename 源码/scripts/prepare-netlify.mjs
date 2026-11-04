import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = path.join(root, '.sites-runtime/netlify');
const release = path.join(root, '.sites-runtime/netlify-release');
const target = JSON.parse(fs.readFileSync(path.join(runtime, 'target.json'), 'utf8'));
const cloudflare = JSON.parse(fs.readFileSync(path.join(root, '.sites-runtime/cloudflare/target.json'), 'utf8'));
for (const value of [target.origin, cloudflare.origin]) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) throw new Error('Use exact HTTPS website origins.');
}
if (!target.origin.endsWith('.netlify.app') || !/^[a-f0-9-]{36}$/.test(target.siteId)) throw new Error('Use the actual Netlify site ID and origin.');
fs.mkdirSync(runtime, {recursive: true});
const secretPath = path.join(runtime, 'secrets.json');
const previous = fs.existsSync(secretPath) ? JSON.parse(fs.readFileSync(secretPath, 'utf8')) : {};
const proxySecret = previous.TRANSIGHT_PROXY_SECRET ?? randomBytes(48).toString('base64url');
if (typeof proxySecret !== 'string' || proxySecret.length < 32) throw new Error('Invalid existing gateway key.');
fs.writeFileSync(secretPath, JSON.stringify({TRANSIGHT_PROXY_SECRET: proxySecret}, null, 2) + '\n', {mode: 0o600});
cloudflare.proxyOrigin = target.origin;
fs.writeFileSync(path.join(root, '.sites-runtime/cloudflare/target.json'), JSON.stringify(cloudflare, null, 2) + '\n');

// A separate deployment directory prevents Netlify from auto-building the
// Cloudflare application or uploading private runtime files and local data.
fs.mkdirSync(path.join(release, 'public'), {recursive: true});
fs.cpSync(path.join(root, 'dist/client'), path.join(release, 'public'), {recursive: true,
  filter: source => !['.vite', '.assetsignore', 'vinext-client-entry-manifest.json'].includes(path.basename(source)) && !path.basename(source).startsWith('.env') && !path.basename(source).startsWith('.dev.vars')});
fs.mkdirSync(path.join(release, 'netlify/edge-functions'), {recursive: true});
for (const file of ['reader-gateway.mjs', 'edge-functions/reader-api.js']) fs.copyFileSync(path.join(root, 'netlify', file), path.join(release, 'netlify', file));
fs.writeFileSync(path.join(release, 'package.json'), JSON.stringify({name: 'transight-netlify-entry', private: true, type: 'module'}, null, 2) + '\n');
fs.writeFileSync(path.join(release, 'netlify.toml'), `[build]\n  publish = "public"\n\n[build.processing]\n  skip_processing = true\n\n[[edge_functions]]\n  function = "reader-api"\n  path = "/api/*"\n\n[[redirects]]\n  from = "/*"\n  to = "${cloudflare.origin}/:splat"\n  status = 200\n  force = false\n`);
fs.mkdirSync(path.join(release, '.netlify'), {recursive: true});
fs.writeFileSync(path.join(release, '.netlify/state.json'), JSON.stringify({siteId: target.siteId}, null, 2) + '\n');
console.log('Netlify public resources, gateway code and private configuration prepared. No secret values printed.');
