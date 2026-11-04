// Synthetic signed release notices only. Private keys are never exported,
// printed or written. All HTTP traffic is loopback; no installer is served.
import http from 'node:http';
import {generateKeyPairSync, sign} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

export async function startSignedUpdateFixture() {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  const publicKeyBase64 = publicKey.export({format: 'der', type: 'spki'}).subarray(-32).toString('base64');
  let origin = '', variant = 'available';
  const trace = [];
  const json = (reply, status, value) => {reply.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});reply.end(JSON.stringify(value));};
  const server = http.createServer((request, reply) => {
    const url = new URL(request.url || '/', origin);
    trace.push({method: request.method, path: url.pathname, cookieReceived: Boolean(request.headers.cookie), authorizationReceived: Boolean(request.headers.authorization)});
    if (url.pathname === '/manifest.json') {
      if (variant === 'redirect') {reply.writeHead(302, {Location: origin + '/unexpected-redirect'});reply.end();return;}
      if (variant === 'oversized') {reply.writeHead(200, {'Content-Type': 'application/json'});reply.end('x'.repeat(65_537));return;}
      const now = Math.floor(Date.now() / 1000);
      const artifact = (fileName, releasePath) => ({releasePageUrl: origin + releasePath, fileName, sha256: 'a'.repeat(64), sizeBytes: 1_234_567});
      const value = {
        schemaVersion: 1, appId: 'com.transight.reader.app', version: variant === 'installed-downgrade' ? '0.0.9' : variant === 'latest-version' ? '0.3.0' : '0.2.0', channel: 'stable',
        notes: '仅用于合成更新测试。没有可下载的安装包，也不会修改本机阅读资料。',
        minDataVersion: variant === 'incompatible' ? 2 : 1, maxDataVersion: variant === 'incompatible' ? 2 : 1,
        publishedAt: now - 60, expiresAt: variant === 'expired' ? now - 1 : now + 3600,
        platforms: {'windows-x86_64': artifact('SYNTHETIC-NOT-AN-INSTALLER.exe', '/releases/windows'), 'android-aarch64': artifact('SYNTHETIC-NOT-AN-INSTALLER.apk', '/releases/android')},
      };
      if (variant === 'wrong-app') value.appId = 'synthetic.other.app';
      if (variant === 'untrusted-release') value.platforms['windows-x86_64'].releasePageUrl = 'https://untrusted.example.invalid/release';
      let payload = Buffer.from(JSON.stringify(value));
      const signature = sign(null, payload, privateKey);
      if (variant === 'tampered') {value.notes += ' altered after signing';payload = Buffer.from(JSON.stringify(value));}
      json(reply, 200, {schemaVersion: 1, payload: payload.toString('base64'), signature: signature.toString('base64')});return;
    }
    if (url.pathname.startsWith('/releases/')) {
      reply.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"});
      reply.end('<!doctype html><meta charset="utf-8"><title>Synthetic release page</title><h1>合成发行页测试通过</h1><p>此页没有安装包，也不会执行下载、安装或收费。</p>');return;
    }
    json(reply, 404, {error: 'Synthetic fixture route unavailable.'});
  });
  await new Promise((resolve, reject) => {server.once('error', reject);server.listen(0, '127.0.0.1', resolve);});
  const address = server.address();if (!address || typeof address === 'string') throw new Error('Synthetic fixture did not receive a loopback port.');
  origin = `http://127.0.0.1:${address.port}`;
  return {
    origin, manifestUrl: origin + '/manifest.json', publicKeyBase64, releaseOrigin: origin,
    setVariant(next) {if (!['available', 'latest-version', 'installed-downgrade', 'incompatible', 'expired', 'wrong-app', 'untrusted-release', 'tampered', 'redirect', 'oversized'].includes(next)) throw new Error('Unknown synthetic update variant.');variant = next;},
    snapshot() {return {variant, trace: trace.map(value => ({...value})), releasePageVisits: trace.filter(value => value.path.startsWith('/releases/')).length};},
    async close() {await new Promise((resolve, reject) => {server.close(error => error ? reject(error) : resolve());server.closeAllConnections();});},
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const fixture = await startSignedUpdateFixture();
  try {
    const response = await fetch(fixture.manifestUrl);if (!response.ok) throw new Error('Synthetic manifest unavailable.');
    const envelope = await response.json();if (Buffer.from(envelope.signature, 'base64').length !== 64) throw new Error('Invalid synthetic signature length.');
    console.log('PASS loopback signed-update fixture; no private key exported or installer served.');
  } finally {await fixture.close();}
}
