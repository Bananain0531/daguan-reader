// Local preparation only: no network, upload, package execution or database access.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,createPrivateKey,createPublicKey} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {signRelease,verifyRelease} from './sign-release-manifest.mjs';
import {compare} from './release-version.mjs';
export const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const releaseDirectory=path.join(workspace,'update-release-preparation');
export const maxAssetBytes=25*1024*1024;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function writeAtomic(file,value){const temp=file+'.'+process.pid+'.tmp';fs.writeFileSync(temp,value,{flag:'wx'});fs.renameSync(temp,file);}
export function prepareUpdateRelease({installer,privateKey,version='0.2.0',now=Math.floor(Date.now()/1000),directory=releaseDirectory,configFile=path.join(releaseDirectory,'native-public-config.json'),notes='Transight 0.2.0：独立 App 服务、阅读文件夹、本地游客数据和签名更新。'}) {
  compare(version,version);if(version.includes('-'))throw Error('Stable releases require a stable version.');
  const config=JSON.parse(fs.readFileSync(configFile,'utf8')),origin=config.TRANSIGHT_UPDATE_RELEASE_ORIGIN;
  if(origin!=='https://transight-app-api.transight-reader-bf889fbe.workers.dev'||config.TRANSIGHT_UPDATE_MANIFEST_URL!==origin+'/api/updates/stable.json')throw Error('Unexpected release origin.');
  const name=`Transight_${version}_x64-setup.exe`,assetPath=`/updates/${version}/${name}`;
  if(path.basename(installer)!==name||!fs.lstatSync(installer).isFile())throw Error('Expected exact NSIS installer filename.');
  const before=fs.statSync(installer);if(before.size<=0||before.size>maxAssetBytes)throw Error('Installer must be at most 25 MiB. Review a different hosting plan; no automatic fallback.');
  const bytes=fs.readFileSync(installer),after=fs.statSync(installer);
  if(before.size!==bytes.length||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw Error('Installer changed while reading.');
  const key=createPrivateKey(fs.readFileSync(privateKey)),publicKey=createPublicKey(key),jwk=publicKey.export({format:'jwk'});
  if(key.asymmetricKeyType!=='ed25519'||Buffer.from(jwk.x,'base64url').toString('base64')!==config.TRANSIGHT_UPDATE_PUBLIC_KEY)throw Error('Signing key differs from compiled public configuration.');
  fs.mkdirSync(directory,{recursive:true});
  const priorFile=path.join(directory,'release-metadata.json');
  if(fs.existsSync(priorFile)){const prior=JSON.parse(fs.readFileSync(priorFile,'utf8'));if(compare(version,prior.version)<0)throw Error('Release rollback rejected.');if(version===prior.version&&sha(bytes)!==prior.asset.sha256)throw Error('A released version cannot acquire different installer bytes.');}
  const artifact={releasePageUrl:origin+assetPath,fileName:name,sha256:sha(bytes),sizeBytes:bytes.length,downloadUrl:origin+assetPath,installerType:'exe'};
  const manifest={schemaVersion:1,appId:'com.transight.reader.app',version,channel:'stable',notes,minDataVersion:1,maxDataVersion:1,publishedAt:now,expiresAt:now+30*86400,platforms:{'windows-x86_64':artifact}};
  const envelope=signRelease(manifest,key.export({format:'pem',type:'pkcs8'}),{now});
  verifyRelease(envelope,publicKey,{now,highestVersion:version});
  const assets=path.join(directory,'assets'),file=path.join(assets,assetPath.slice(1));
  if(fs.existsSync(assets)){if(fs.lstatSync(assets).isSymbolicLink())throw Error('Dedicated assets directory must not be a link.');const entries=fs.readdirSync(assets,{recursive:true,withFileTypes:true});if(entries.some(e=>!e.isDirectory()&&!e.isFile()))throw Error('Dedicated assets directory contains a link or special file.');const files=entries.filter(e=>e.isFile()).map(e=>path.join(e.parentPath??e.path,e.name));if(files.some(f=>path.resolve(f)!==path.resolve(file)))throw Error('Dedicated assets directory contains an unexpected file.');}
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(fs.existsSync(file)&&sha(fs.readFileSync(file))!==artifact.sha256)throw Error('Staged installer differs; refusing overwrite.');
  if(!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:'wx'});
  const encoded=JSON.stringify(envelope),metadata={schemaVersion:1,version,manifestPath:'/api/updates/stable.json',manifestSha256:sha(encoded),publicKeyBase64:config.TRANSIGHT_UPDATE_PUBLIC_KEY,keyId:sha(Buffer.from(jwk.x,'base64url')),publishedAt:manifest.publishedAt,expiresAt:manifest.expiresAt,asset:{path:assetPath,fileName:name,sha256:artifact.sha256,sizeBytes:bytes.length,contentType:'application/octet-stream'},assetCount:1,maxAssetBytes,signatureVerified:true,privateKeyIncluded:false,networkRequests:0,installerExecuted:false};
  writeAtomic(path.join(directory,'stable.json'),encoded);writeAtomic(priorFile,JSON.stringify(metadata,null,2)+'\n');
  const release={envelope,asset:metadata.asset};writeAtomic(path.join(directory,'worker-release-module.mjs'),'// Public signed release data only. Generated offline from exact NSIS bytes.\nexport default '+JSON.stringify(release)+';\n');
  return metadata;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{const args=process.argv.slice(2),get=n=>args[args.indexOf(n)+1];if(args.length<4||args.length%2||args.filter((_,i)=>i%2===0).some(n=>!['--installer','--private-key','--version','--directory'].includes(n))||!args.includes('--installer')||!args.includes('--private-key'))throw Error('Usage: --installer <actual NSIS> --private-key <offline PEM> [--version <stable version> --directory <fresh per-version staging>]');const version=args.includes('--version')?get('--version'):'0.2.0';if(version!=='0.2.0'&&!args.includes('--directory'))throw Error('Future versions require an explicit fresh per-version staging directory; existing approved assets are preserved.');console.log(JSON.stringify(prepareUpdateRelease({installer:path.resolve(get('--installer')),privateKey:path.resolve(get('--private-key')),version,...(args.includes('--directory')?{directory:path.resolve(get('--directory'))}:{})}),null,2));}catch(error){console.error('Offline release preparation failed: '+error.message);process.exitCode=1;}}
