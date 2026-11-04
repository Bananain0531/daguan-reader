// Generates only an ephemeral synthetic interoperability vector, never a release.
import {generateKeyPairSync} from 'node:crypto';
import fs from 'node:fs';
import {signRelease} from './sign-release-manifest.mjs';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const manifest={schemaVersion:1,appId:'com.transight.reader.app',version:'0.2.0',channel:'stable',notes:'SYNTHETIC interoperability fixture only',minDataVersion:1,maxDataVersion:1,publishedAt:1900000000,expiresAt:1900003600,platforms:{'windows-x86_64':{releasePageUrl:'https://updates.example.invalid/release',fileName:'Transight.exe',sha256:'a'.repeat(64),sizeBytes:3}}};
const envelope=signRelease(manifest,privateKey.export({format:'pem',type:'pkcs8'}),{now:1900000001});
fs.writeFileSync('src-tauri/update-service/fixtures/node-signed-release.json',JSON.stringify({publicKey:publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64'),envelope},null,2)+'\n');
console.log('Synthetic public interoperability vector written; ephemeral private key was not exported to a file.');
