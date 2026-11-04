import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {prepareUpdateRelease,maxAssetBytes,releaseDirectory} from './prepare-update-release.mjs';
import {verifyRelease} from './sign-release-manifest.mjs';
const temporary=fs.mkdtempSync(path.resolve(import.meta.dirname,'../../update-release-preparation/test-temp-'));
const hash=b=>createHash('sha256').update(b).digest('hex');
try {
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),key=path.join(temporary,'ephemeral.pem');fs.writeFileSync(key,privateKey.export({format:'pem',type:'pkcs8'}));
 const origin='https://transight-app-api.transight-reader-bf889fbe.workers.dev',configFile=path.join(temporary,'public.json');
 const config={TRANSIGHT_UPDATE_MANIFEST_URL:origin+'/api/updates/stable.json',TRANSIGHT_UPDATE_PUBLIC_KEY:Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64'),TRANSIGHT_UPDATE_RELEASE_ORIGIN:origin};fs.writeFileSync(configFile,JSON.stringify(config));
 const installer=path.join(temporary,'Transight_0.2.0_x64-setup.exe'),bytes=Buffer.from('MZ synthetic only; never executable');fs.writeFileSync(installer,bytes);
 const directory=path.join(temporary,'prepared'),now=Math.floor(Date.now()/1000),options={installer,privateKey:key,configFile,directory,now};
 const metadata=prepareUpdateRelease(options),envelope=JSON.parse(fs.readFileSync(path.join(directory,'stable.json'),'utf8'));
 const manifest=verifyRelease(envelope,publicKey,{now});assert.equal(manifest.platforms['windows-x86_64'].sha256,hash(bytes));assert.equal(metadata.asset.sizeBytes,bytes.length);assert.equal(metadata.expiresAt-now,30*86400);
 assert.equal(fs.readdirSync(path.join(directory,'assets'),{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).length,1);
 assert.equal(prepareUpdateRelease({...options,now:now+1}).publishedAt,now+1);
 fs.writeFileSync(installer,'modified');assert.throws(()=>prepareUpdateRelease(options),/different installer bytes/);fs.writeFileSync(installer,bytes);
 assert.throws(()=>prepareUpdateRelease({...options,version:'0.1.9'}),/filename/);
 const nextInstaller=path.join(temporary,'Transight_0.2.1_x64-setup.exe');fs.writeFileSync(nextInstaller,bytes);const nextDirectory=path.join(temporary,'0.2.1');assert.equal(prepareUpdateRelease({...options,version:'0.2.1',installer:nextInstaller,directory:nextDirectory}).version,'0.2.1');assert.throws(()=>prepareUpdateRelease({...options,directory:nextDirectory}),/rollback/);
 const tooBig=path.join(temporary,'large','Transight_0.2.0_x64-setup.exe');fs.mkdirSync(path.dirname(tooBig));const fd=fs.openSync(tooBig,'w');fs.ftruncateSync(fd,maxAssetBytes+1);fs.closeSync(fd);assert.throws(()=>prepareUpdateRelease({...options,installer:tooBig}),/25 MiB/);
 fs.writeFileSync(path.join(directory,'assets','unexpected.txt'),'must not ship');assert.throws(()=>prepareUpdateRelease(options),/unexpected file/);fs.unlinkSync(path.join(directory,'assets','unexpected.txt'));
 const routeDir=path.join(temporary,'routes');fs.mkdirSync(routeDir);fs.copyFileSync(path.resolve(import.meta.dirname,'../../backend-service-build/build/app-update-routes.mjs'),path.join(routeDir,'app-update-routes.mjs'));fs.copyFileSync(path.join(directory,'worker-release-module.mjs'),path.join(routeDir,'app-update-release.mjs'));
 const {updateResponse,isUpdateRoute}=await import(pathToFileURL(path.join(routeDir,'app-update-routes.mjs')).href);let bindingCalls=0;
 const env={RELEASE_ASSETS:{fetch(request){bindingCalls++;assert.equal(new URL(request.url).pathname,metadata.asset.path);assert.equal([...request.headers].length,0);return new Response(bytes);}}};
 let response=await updateResponse(new Request(origin+'/api/updates/stable.json'),env);assert.equal(response.status,200);const manifestBytes=Buffer.from(await response.arrayBuffer());assert.equal(hash(manifestBytes),JSON.parse(fs.readFileSync(path.join(directory,'release-metadata.json'),'utf8')).manifestSha256);verifyRelease(JSON.parse(manifestBytes),publicKey,{now:now+1});
 response=await updateResponse(new Request(origin+metadata.asset.path,{headers:{cookie:'secret',authorization:'secret',range:'bytes=1-2'}}),env);assert.equal(response.status,200);assert.equal(hash(Buffer.from(await response.arrayBuffer())),hash(bytes));assert.equal(response.headers.get('content-type'),metadata.asset.contentType);assert.equal(response.headers.get('location'),null);assert.equal(bindingCalls,1);
 for(const suffix of ['?','?x=1','/extra']){assert.equal((await updateResponse(new Request(origin+metadata.asset.path+suffix),env)).status,404);}
 for(const method of ['HEAD','POST','PUT','DELETE','OPTIONS'])assert.equal((await updateResponse(new Request(origin+metadata.asset.path,{method}),env)).status,405);
 assert.equal((await updateResponse(new Request(origin+metadata.asset.path),{RELEASE_ASSETS:{fetch:()=>new Response(null,{status:302,headers:{location:origin+'/wrong'}})}})).status,503);
 assert.equal(bindingCalls,1);assert.equal(isUpdateRoute('/updates/anything'),true);
 const report={status:'passed',syntheticArtifactOnly:true,realSigningKeyLoaded:false,networkRequests:0,installerExecuted:false,signatureVerified:true,exactAssetBytes:true,oneAssetOnly:true,rejectsOversize:true,rejectsChangedSameVersion:true,rejectsUnexpectedAsset:true,exactGetNoQuery:true,stripsIncomingCredentialsAndRange:true,rejectsRedirect:true};
 fs.mkdirSync(releaseDirectory,{recursive:true});fs.writeFileSync(path.join(releaseDirectory,'preparation-tests.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
} finally { fs.rmSync(temporary,{recursive:true,force:true}); }
