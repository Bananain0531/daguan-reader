import fs from 'node:fs';
import path from 'node:path';
import {createHash, createPrivateKey, sign, verify} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {compare} from './release-version.mjs';
const fail = message => {throw new Error(message);};
const url = raw => {if(typeof raw !== 'string' || raw.length>2048 || raw.trim()!==raw || /[\\\r\n]/.test(raw))fail('Invalid URL');const u = new URL(raw);if(u.protocol !== 'https:' || u.username || u.password || u.search || u.hash)fail('Release URL must be clean HTTPS');return u;};
const fields=(value,names)=>{if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!names.includes(k)))fail('Unknown fields');};
export function validateRelease(manifest, {now = Math.floor(Date.now()/1000), highestVersion} = {}) {
  fields(manifest,['schemaVersion','appId','version','channel','notes','minDataVersion','maxDataVersion','publishedAt','expiresAt','platforms']);
  if(manifest.schemaVersion !== 1 || manifest.appId !== 'com.transight.reader.app' || manifest.channel !== 'stable')fail('Release identity mismatch');
  compare(manifest.version, manifest.version);
  if(manifest.version.includes('-'))fail('Stable channel rejects prerelease');
  if(highestVersion && compare(manifest.version, highestVersion) < 0)fail('Rollback rejected');
  if(typeof manifest.notes !== 'string' || Buffer.byteLength(manifest.notes) > 20000)fail('Invalid notes');
  if(!Number.isSafeInteger(manifest.minDataVersion) || manifest.minDataVersion < 0 || !Number.isSafeInteger(manifest.maxDataVersion) || manifest.maxDataVersion > 4294967295 || manifest.maxDataVersion < manifest.minDataVersion)fail('Invalid data versions');
  if(!Number.isSafeInteger(manifest.publishedAt) || !Number.isSafeInteger(manifest.expiresAt) || manifest.publishedAt > now + 300 || manifest.expiresAt <= now || manifest.expiresAt <= manifest.publishedAt || manifest.expiresAt-manifest.publishedAt > 2678400)fail('Expired or invalid release validity');
  if(!manifest.platforms || !Object.keys(manifest.platforms).length)fail('Missing platforms');
  for(const [platform,a] of Object.entries(manifest.platforms)) {
    fields(a,['releasePageUrl','fileName','sha256','sizeBytes','downloadUrl','installerType']);
    if(!['windows-x86_64','android-aarch64'].includes(platform))fail('Unsupported platform');
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(a.fileName) || !/^[a-f0-9]{64}$/.test(a.sha256) || !Number.isSafeInteger(a.sizeBytes) || a.sizeBytes <= 0 || a.sizeBytes > 2147483648)fail('Invalid artifact');
    const page=url(a.releasePageUrl);
    if(a.downloadUrl || a.installerType) {
      const download=url(a.downloadUrl);
      if(download.origin !== page.origin || !['exe','msi','apk'].includes(a.installerType) || !a.fileName.endsWith('.'+a.installerType) || !decodeURIComponent(download.pathname).endsWith('/'+a.fileName))fail('Artifact URL/type mismatch');
      if(platform.startsWith('windows-') ? !['exe','msi'].includes(a.installerType) : a.installerType !== 'apk')fail('Platform installer mismatch');
    }
  }
  if(Buffer.byteLength(JSON.stringify(manifest)) > 40960)fail('Manifest too large');
  return manifest;
}
export function signRelease(manifest, privateKey, options) {
  validateRelease(manifest, options);
  const key=createPrivateKey(privateKey);if(key.asymmetricKeyType !== 'ed25519')fail('Ed25519 private key required');
  const payload=Buffer.from(JSON.stringify(manifest));
  return {schemaVersion:1,payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')};
}
export function verifyRelease(envelope, publicKey, options) {
  if(envelope.schemaVersion !== 1 || !verify(null,Buffer.from(envelope.payload,'base64'),publicKey,Buffer.from(envelope.signature,'base64')))fail('Signature verification failed');
  return validateRelease(JSON.parse(Buffer.from(envelope.payload,'base64').toString('utf8')),options);
}
// Offline only. Input JSON references existing, already-built packages in artifactFiles.
// Private key material is read only from --private-key; never logged or uploaded.
export function signReleaseFiles(inputPath, privateKeyPath, outputPath) {
  if(path.resolve(outputPath) === path.resolve(privateKeyPath))fail('Output must not overwrite private key');
  if(fs.statSync(inputPath).size>65536 || fs.statSync(privateKeyPath).size>16384)fail('Input too large');
  const input=JSON.parse(fs.readFileSync(inputPath,'utf8'));
  const {artifactFiles,...manifest}=input;
  if(!artifactFiles || Object.keys(artifactFiles).length !== Object.keys(manifest.platforms).length)fail('Every platform needs one local artifact');
  for(const [platform,a] of Object.entries(manifest.platforms)) {
    const file=path.resolve(path.dirname(inputPath),artifactFiles[platform]);
    if(path.basename(file) !== a.fileName || !fs.lstatSync(file).isFile())fail('Artifact filename mismatch');
    const fd=fs.openSync(file,'r');
    try {
      const size=fs.fstatSync(fd).size;if(size<=0 || size>2147483648)fail('Artifact size out of bounds');
      const buffer=Buffer.alloc(65536),hash=createHash('sha256');let actual=0,count;
      while((count=fs.readSync(fd,buffer,0,buffer.length,null))>0){actual+=count;if(actual>size)fail('Artifact changed during hashing');hash.update(buffer.subarray(0,count));}
      if(actual!==size || fs.fstatSync(fd).size!==size)fail('Artifact changed during hashing');
      a.sizeBytes=actual;a.sha256=hash.digest('hex');
    } finally {fs.closeSync(fd);}
  }
  const envelope=signRelease(manifest, fs.readFileSync(privateKeyPath));
  fs.writeFileSync(outputPath,JSON.stringify(envelope,null,2)+'\n',{flag:'wx'});
  return envelope;
}
if(process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args=process.argv.slice(2);const option=name=>args[args.indexOf(name)+1];
    if(args.length !== 6 || !['--input','--private-key','--output'].every(name=>args.includes(name)))fail('Usage: node scripts/sign-release-manifest.mjs --input release-input.json --private-key /offline/key.pem --output manifest.json');
    signReleaseFiles(option('--input'),option('--private-key'),option('--output'));
    console.log('Signed release manifest written. No upload or installer execution performed.');
  } catch {console.error('Release signing failed. Check explicit input, offline key, artifact metadata and output paths.');process.exitCode=1;}
}
