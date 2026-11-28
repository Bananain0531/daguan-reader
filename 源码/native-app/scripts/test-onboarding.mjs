// Isolated renderer integration: real synthetic host files, explicit IPC mock.
// Covers first folder choice/remembered restore/disconnected state; no OS picker.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..');
const out=path.join(app,'test-results/onboarding');fs.mkdirSync(out,{recursive:true});
const scratch=fs.mkdtempSync(path.join(out,'synthetic-')),selected=path.join(scratch,'user-selected');
fs.mkdirSync(selected);fs.writeFileSync(path.join(selected,'unrelated.txt'),'untouched');
const caps=new Map(),paths=new Map(),grants=new Map(),writes=new Map(),reads=new Map(),counts={},checks=[];
let selection=null,missing=false;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function cap(file,kind='directory'){const key=kind+':'+file;let id=paths.get(key);if(!id){id=randomUUID();paths.set(key,id);caps.set(id,{file,kind});}return{id,name:path.basename(file),kind};}
function get(id){assert.ok(caps.has(id));return caps.get(id).file;}
async function ipc(command,args={}){
  counts[command]=(counts[command]||0)+1;
  if(command==='native_folder_pick')return selection?cap(selection):null;
  if(command==='native_folder_private_ids')return [...grants].filter(([, folder]) => path.dirname(folder) === selection).map(([id]) => id);
  if(command==='native_folder_restore')return !missing&&grants.has(args.libraryId)?cap(grants.get(args.libraryId)):null;
  if(command==='native_folder_location')return grants.get(args.libraryId)||'';
  if(command==='native_folder_remember'){grants.set(args.libraryId,get(args.id));return;}
  if(command==='native_folder_child'){
    assert.ok(args.name&&!/[\\/:]/.test(args.name));const file=path.join(get(args.id),args.name);
    if(args.kind==='directory'&&args.create&&!fs.existsSync(file))fs.mkdirSync(file);
    if(!args.create&&!fs.existsSync(file))throw {code:'not_found',message:'synthetic missing'};
    return cap(file,args.kind);
  }
  if(command==='native_folder_list')return fs.readdirSync(get(args.id),{withFileTypes:true}).map(item=>cap(path.join(get(args.id),item.name),item.isDirectory()?'directory':'file'));
  if(command==='native_folder_read_begin'){const file=get(args.id),bytes=fs.readFileSync(file),id=randomUUID();reads.set(id,bytes);return{id,name:path.basename(file),bytes:bytes.length,sha256:hash(bytes)};}
  if(command==='native_files_read_import')return [...reads.get(args.id).subarray(args.offset,args.offset+args.length)];
  if(command==='native_files_release_import'){reads.delete(args.id);return;}
  if(command==='native_folder_write_begin'){const id=randomUUID();writes.set(id,{file:get(args.id),chunks:[],bytes:0});return{id};}
  if(command==='native_folder_write'){const writer=writes.get(args.id),bytes=Buffer.from(args.bytes);assert.equal(writer.bytes,args.offset);writer.chunks.push(bytes);writer.bytes+=bytes.length;return writer.bytes;}
  if(command==='native_folder_write_abort'){writes.delete(args.id);return;}
  if(command==='native_folder_write_finish'){const writer=writes.get(args.id),bytes=Buffer.concat(writer.chunks);assert.equal(hash(bytes),args.expectedSha256);assert.equal(bytes.length,args.expectedBytes);fs.writeFileSync(writer.file,bytes);writes.delete(args.id);return{bytes:bytes.length,sha256:hash(bytes)};}
  if(command==='native_folder_remove'){fs.rmSync(path.join(get(args.id),args.name),{recursive:!!args.recursive});return;}
  throw Error('Unexpected IPC '+command);
}
const src=name=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));
const entry='virtual:folder-onboarding-test.tsx',code=`
import React,{useEffect,useState,useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
import {NativeLibraryStep} from ${src('native-app/src/native-onboarding.tsx')};
import * as native from ${src('native-app/src/native-folder.ts')};import * as disk from ${src('lib/local-data/disk-library.ts')};import * as db from ${src('lib/local-data/database.ts')};
native.installNativeFolderStorage();window.__onboardingTest={native,disk,db};
function Host(){const lib=useSyncExternalStore(disk.subscribeDiskLibrary,disk.getDiskLibraryState);const [ready,setReady]=useState(false);useEffect(()=>{native.initializeLocalLibrary().then(()=>setReady(true));},[]);if(!ready)return <p>Opening</p>;return lib.status==='ready'?<h1 data-library={lib.id}>Library ready</h1>:<NativeLibraryStep startupError="" disconnected={lib.status==='disconnected'} libraryName={lib.name}/>;}
createRoot(document.getElementById('root')).render(<Host/>);`;
await build({configFile:false,root:app,publicDir:false,logLevel:'warn',plugins:[react(),{name:'fixture',resolveId(id){if(id===entry)return'\0'+entry;},load(id){if(id==='\0'+entry)return code;}}],resolve:{alias:[{find:'@reader',replacement:reader},{find:'@',replacement:reader}]},build:{outDir:out,emptyOutDir:false,minify:false,rollupOptions:{input:entry,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}}});
const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript; charset=utf-8');res.end(fs.readFileSync(path.join(out,'fixture.js')));}else{res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><div id="root"></div><script src="/fixture.js"></script>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
let browser;const errors=[];
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,counts,errors,scratch,error,scope:'Renderer onboarding with explicit native IPC mock; synthetic host files. No real OS folder dialog.'},null,2));}
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}
try{
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext();const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));await page.exposeFunction('__folderIPC',ipc);await page.addInitScript(()=>{window.__TAURI_INTERNALS__={invoke:(command,args)=>window.__folderIPC(command,args)};});
  const url='http://127.0.0.1:'+server.address().port;await page.goto(url);
  await check('fresh startup asks where to store data without creating default system-drive library',async()=>{await page.getByRole('heading',{name:'选择资料保存文件夹'}).waitFor();assert.equal(counts.native_folder_default_parent||0,0);assert.equal(counts.native_folder_child||0,0);assert.equal(counts.native_folder_pick||0,0);assert.equal(await page.getByRole('button',{name:/导入/}).count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),null);});
  await check('cancelling picker leaves first page and creates no library',async()=>{await page.getByRole('button',{name:'选择资料保存文件夹',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('button').disabled);assert.equal(counts.native_folder_pick,1);assert.deepEqual(fs.readdirSync(selected),['unrelated.txt']);assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),null);});
  let id,folder;
  await check('explicit folder selection creates library below selected folder and preserves unrelated files',async()=>{selection=selected;await page.getByRole('button',{name:'选择资料保存文件夹',exact:true}).click();await page.getByRole('heading',{name:'Library ready'}).waitFor();id=await page.evaluate(()=>__onboardingTest.disk.getDiskLibraryState().id);folder=grants.get(id);assert.ok(folder.startsWith(selected+path.sep));assert.equal(fs.readFileSync(path.join(selected,'unrelated.txt'),'utf8'),'untouched');await page.evaluate(id=>__onboardingTest.db.localSet(id,'notes:synthetic',{text:'preserve after restart'}),id);});
  await check('restart restores selected library without opening picker and retains records',async()=>{const before=counts.native_folder_pick;await page.reload();await page.getByRole('heading',{name:'Library ready'}).waitFor();assert.equal(counts.native_folder_pick,before);assert.equal(await page.evaluate(()=>__onboardingTest.disk.getDiskLibraryState().id),id);assert.equal((await page.evaluate(id=>__onboardingTest.db.localGet(id,'notes:synthetic'),id)).text,'preserve after restart');});
  await check('disconnected remembered library requests reconnection and never creates replacement',async()=>{missing=true;const before=fs.readdirSync(selected);await page.reload();await page.getByRole('heading',{name:'重新连接资料库'}).waitFor();assert.deepEqual(fs.readdirSync(selected),before);assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),id);assert.equal(counts.native_folder_default_parent||0,0);});
  await check('reselecting original folder restores the same library and all records',async()=>{missing=false;selection=folder;await page.getByRole('button',{name:'重新选择资料库文件夹'}).click();await page.getByRole('heading',{name:'Library ready'}).waitFor();assert.equal(await page.evaluate(()=>__onboardingTest.disk.getDiskLibraryState().id),id);assert.equal((await page.evaluate(id=>__onboardingTest.db.localGet(id,'notes:synthetic'),id)).text,'preserve after restart');});
  const androidParent=path.join(scratch,'android-private');fs.mkdirSync(androidParent);selection=androidParent;
  const androidContext=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',isMobile:true,hasTouch:true});const mobile=await androidContext.newPage();mobile.on('pageerror',error=>errors.push(error.message));await mobile.exposeFunction('__folderIPC',ipc);await mobile.addInitScript(()=>{window.__TAURI_INTERNALS__={invoke:(command,args)=>window.__folderIPC(command,args)};});
  let mobileId;
  await check('Android asks explicitly for app-private storage and creates no library until tapped',async()=>{const before=counts.native_folder_pick;await mobile.goto(url);await mobile.getByRole('heading',{name:'建立应用内资料库'}).waitFor();assert.equal(counts.native_folder_pick,before);assert.equal(fs.readdirSync(androidParent).length,0);assert.equal(await mobile.evaluate(()=>__onboardingTest.disk.usesPrivateDiskLibrary()),true);assert.ok((await mobile.locator('.native-onboarding-note').textContent()).includes('导出 ZIP'));await mobile.getByRole('button',{name:'使用应用内资料库',exact:true}).click();await mobile.getByRole('heading',{name:'Library ready'}).waitFor();mobileId=await mobile.evaluate(()=>__onboardingTest.disk.getDiskLibraryState().id);assert.ok(grants.get(mobileId).startsWith(androidParent+path.sep));await mobile.evaluate(id=>__onboardingTest.db.localSet(id,'notes:android-synthetic',{book:'offline',highlight:'kept',note:'survives relaunch'}),mobileId);});
  await check('Android relaunch restores the private library and saved notes without another chooser',async()=>{const before=counts.native_folder_pick;await mobile.reload();await mobile.getByRole('heading',{name:'Library ready'}).waitFor();assert.equal(counts.native_folder_pick,before);assert.equal(await mobile.evaluate(()=>__onboardingTest.disk.getDiskLibraryState().id),mobileId);assert.deepEqual(await mobile.evaluate(id=>__onboardingTest.db.localGet(id,'notes:android-synthetic'),mobileId),{book:'offline',highlight:'kept',note:'survives relaunch'});});
  await check('Android disconnected retry never replaces its old library with an empty one',async()=>{missing=true;const before=counts.native_folder_pick,folders=fs.readdirSync(androidParent);await mobile.reload();await mobile.getByRole('heading',{name:'重新连接资料库'}).waitFor();await mobile.getByRole('button',{name:'重新打开应用内资料库',exact:true}).click();await mobile.getByRole('alert').waitFor();assert.equal(counts.native_folder_pick,before);assert.deepEqual(fs.readdirSync(androidParent),folders);assert.equal(await mobile.evaluate(()=>localStorage.getItem('transight.open.library-selection')),mobileId);missing=false;await mobile.getByRole('button',{name:'重新打开应用内资料库',exact:true}).click();await mobile.getByRole('heading',{name:'Library ready'}).waitFor();assert.equal((await mobile.evaluate(id=>__onboardingTest.db.localGet(id,'notes:android-synthetic'),mobileId)).note,'survives relaunch');});
  await check('Android lists and switches named private libraries while retaining the 1.0.6 default', async () => {
    const legacyPath = path.join(grants.get(mobileId), 'transight-library.json');
    const legacyMarker = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
    delete legacyMarker.name;
    fs.writeFileSync(legacyPath, JSON.stringify(legacyMarker));
    const named = await mobile.evaluate(() => __onboardingTest.disk.selectDiskLibrary('create', undefined, '另一份资料'));
    assert.equal(named.name, '另一份资料');
    assert.notEqual(named.id, mobileId);
    assert.equal(await mobile.evaluate(id => __onboardingTest.db.localGet(id, 'notes:android-synthetic'), named.id), undefined);
    assert.equal(await mobile.evaluate(id => __onboardingTest.db.localGet(id, 'notes:android-synthetic'), mobileId).then(row => row.note), 'survives relaunch');
    await mobile.reload();
    await mobile.getByRole('heading', {name: 'Library ready'}).waitFor();
    assert.equal(await mobile.evaluate(() => __onboardingTest.disk.getDiskLibraryState().name), '另一份资料');
    const list = await mobile.evaluate(() => __onboardingTest.disk.listPrivateDiskLibraries());
    assert.deepEqual(new Set(list.map(folder => folder.name)), new Set(['应用内资料库', '另一份资料']));
    const denied = await mobile.evaluate(id => __onboardingTest.disk.openPrivateDiskLibrary(id, async () => false).then(() => '', error => error.name), mobileId);
    assert.equal(denied, 'AbortError');
    assert.equal(await mobile.evaluate(() => __onboardingTest.disk.getDiskLibraryState().id), named.id);
    await mobile.evaluate(id => __onboardingTest.disk.openPrivateDiskLibrary(id), mobileId);
    assert.equal(await mobile.evaluate(() => __onboardingTest.disk.getDiskLibraryState().id), mobileId);
    assert.equal(await mobile.evaluate(id => __onboardingTest.db.localGet(id, 'notes:android-synthetic'), mobileId).then(row => row.note), 'survives relaunch');
  });
  await androidContext.close();
  assert.deepEqual(errors,[]);report('PASS');
} catch(error){report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}