import fs from 'node:fs';
import path from 'node:path';
import {generateKeyPairSync,createPrivateKey,createPublicKey,createHash} from 'node:crypto';
const directory=process.env.TRANSIGHT_LOCAL_SIGNING_DIRECTORY,output=process.env.TRANSIGHT_PUBLIC_CONFIG_OUTPUT;
if(process.platform!=='win32'||!directory||!output)throw Error('Use create-release-key.ps1 to establish restrictive ACLs before generating a key.');
const file=path.join(directory,'ed25519-private.pem');
if(!fs.existsSync(file)) {
  const {privateKey}=generateKeyPairSync('ed25519');
  fs.writeFileSync(file,privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600});
}
const key=createPrivateKey(fs.readFileSync(file));
if(key.asymmetricKeyType!=='ed25519')throw Error('Existing signing key is not Ed25519.');
const jwk=createPublicKey(key).export({format:'jwk'}),raw=Buffer.from(jwk.x,'base64url');
if(raw.length!==32)throw Error('Unexpected public key length.');
const origin='https://transight-app-api.transight-reader-bf889fbe.workers.dev';
const config={TRANSIGHT_UPDATE_MANIFEST_URL:origin+'/api/updates/stable.json',TRANSIGHT_UPDATE_PUBLIC_KEY:raw.toString('base64'),TRANSIGHT_UPDATE_RELEASE_ORIGIN:origin};
fs.mkdirSync(path.dirname(output),{recursive:true});
if(fs.existsSync(output)&&JSON.stringify(JSON.parse(fs.readFileSync(output,'utf8')))!==JSON.stringify(config))throw Error('Public config differs; refusing unreviewed key rotation.');
fs.writeFileSync(output,JSON.stringify(config,null,2)+'\n');
console.log(JSON.stringify({publicConfig:output,keyId:createHash('sha256').update(raw).digest('hex'),privateKeyMaterialPrinted:false}));
