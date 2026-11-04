// Actual Windows WebView2 persistence and cross-profile shared-ZIP-codec test.
// Uses only an already-built, unconfigured App and fresh profiles. No cargo build,
// real account, AI call, user database, Android claim, or system-file-dialog claim.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildLocalDataFixture,attachLocalDataFixture} from './test-native-local-data-fixture.mjs';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(appRoot,'test-results/native-local-data-e2e');fs.mkdirSync(out,{recursive:true});
const reportFile=path.join(out,'report.json'),checks=[];
const scope='Actual Windows Tauri/WebView2, fresh isolated profiles and original local-data/ZIP modules; source test bundle injected only by CDP. Node transfers ZIP bytes between profiles. Does not validate native file dialogs, Android or real AI/payment.';
const report=extra=>fs.writeFileSync(reportFile,JSON.stringify({status:'RUNNING',scope,checks,...extra},null,2)+'\n');
const checked=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);report({});};
report({});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const processes=[];
let fixture,chromium;
async function freePort(){const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
async function until(test,label,timeout=20_000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await test())return;await wait(100);}throw new Error(label);}
async function enterEnglish(page){await page.getByRole('button',{name:/英语阅读.*打开书架/}).click();await page.locator('.reader-app-header,.library-access-actions').first().waitFor();if(await page.locator('.library-access-actions').isVisible())await page.locator('.library-access-actions button').last().click();await page.locator('.reader-app-header').waitFor();}
async function launch(exe,profile){
  const port=await freePort();const child=spawn(exe,[],{cwd:path.dirname(exe),env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,WEBVIEW2_USER_DATA_FOLDER:profile,TRANSIGHT_NATIVE_TEST_RUNTIME_DIR:path.join(profile,'native-test-runtime')},windowsHide:true,stdio:'ignore'});
  const runtime={child,browser:null,page:null,closeRequests:[],expectedCloseRequests:0};processes.push(runtime);
  let launchError;child.on('error',error=>{launchError=error;});
  await until(async()=>{if(launchError)throw launchError;if(child.exitCode!==null)throw new Error('Native App exited before the test WebView opened');try{return(await fetch(`http://127.0.0.1:${port}/json/version`)).ok;}catch{return false;}},'Test WebView did not become ready');
  runtime.browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  await until(()=>{runtime.page=runtime.browser.contexts()[0]?.pages().find(page=>/tauri\.localhost|tauri:\/\/localhost/.test(page.url()));return !!runtime.page;},'Bundled App window not found');
  const page=runtime.page;await page.getByRole('heading',{name:'今天，从哪一本开始？'}).waitFor({timeout:30_000});
  const service=await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('account_service_status'));
  assert.equal(service.configured,false,'Local-data E2E must use an unconfigured binary, never a real account service');
  await page.exposeBinding('__recordLocalDataClose',(_source,value)=>{runtime.closeRequests.push(value);});
  await page.evaluate(()=>{window.addEventListener('transight:native-close-requested',event=>{const value={requestId:event.detail.requestId};const key='__transight-local-data-test-close-requests',saved=JSON.parse(localStorage.getItem(key)||'[]');saved.push(value);localStorage.setItem(key,JSON.stringify(saved));void window.__recordLocalDataClose(value);});});
  await attachLocalDataFixture(page,fixture);
  return runtime;
}
async function requestOsClose(runtime){
  assert.ok(Number.isSafeInteger(runtime.child.pid)&&runtime.child.pid>0);
  // Explicitly authorized test-owned process only. CloseMainWindow sends normal
  // WM_CLOSE and therefore exercises the App's real CloseRequested barrier.
  const script=`$ErrorActionPreference='Stop'; $taskApp=Get-Process -Id ${runtime.child.pid}; if(-not $taskApp.CloseMainWindow()){throw 'Test App has no main window to close'}`;
  await new Promise((resolve,reject)=>{const child=spawn(path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:'ignore'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('OS close request failed for the owned test App')));});
}
async function closeSuccessfully(runtime){const before=await runtime.page.evaluate(()=>JSON.parse(localStorage.getItem('__transight-local-data-test-close-requests')||'[]').length);await requestOsClose(runtime);await until(()=>runtime.child.exitCode!==null,'App did not finish its successful save barrier before closing');assert.equal(runtime.child.exitCode,0,'Owned App must exit normally after the native close barrier');runtime.expectedCloseRequests=before+1;await runtime.browser.close().catch(()=>{});}
async function exportArchive(page,owner,name){
  const data=await page.evaluate(async owner=>{const {archive}=window.__transightLocalDataTest,chunks=[];const meta=await archive.writeLocalArchive(owner,new WritableStream({write(chunk){chunks.push(chunk);}}));const zip=new Blob(chunks,{type:'application/zip'});return {bytes:Array.from(new Uint8Array(await zip.arrayBuffer())),meta};},owner);
  const buffer=Buffer.from(data.bytes),file=path.join(out,name);fs.writeFileSync(file,buffer);assert.equal(buffer.length,data.meta.bytes);return {file,bytes:buffer,meta:data.meta,sha256:createHash('sha256').update(buffer).digest('hex')};
}
async function verifyContent(page,owner,ids,expectedNote){return page.evaluate(async({owner,ids,expectedNote})=>{
  const api=window.__transightLocalDataTest,book=await api.english.getLocalBook(owner,ids.english),original=await api.files.readLocalFile(owner,'english:file:'+ids.english),entry=await api.db.localGet(owner,'english:entry:'+ids.english),state=await api.chinese.getLocalChineseState(owner,ids.chinese),note=await api.db.localGet(owner,'notes:native-portability'),pdf=await api.files.readLocalFile(owner,'research:file:'+ids.pdf),scenes=await api.preprocessing.lookupPreprocessedScenes(owner,book,'memory');
  const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
  if(!original||await digest(original)!==ids.originalSha||!pdf||await digest(pdf)!==ids.pdf.slice(4)||state.annotations[0]?.note!=='synthetic retained annotation'||note?.text!==expectedNote||!scenes.length)throw new Error('Original file, annotation, note or reusable preprocessing cache did not survive');
  return {page:entry.page,originalBytes:original.size,pdfBytes:pdf.size,annotations:state.annotations.length,reusablePreprocessSources:scenes.length,privateAbsent:await api.db.localGet(owner,'ai:profile:private')===undefined};
},{owner,ids,expectedNote});}

try{
  if(process.platform!=='win32')throw new Error('This E2E requires actual Windows WebView2');
  const exe=path.resolve(process.env.TRANSIGHT_NATIVE_TEST_EXE||path.join(appRoot,'src-tauri/target/debug/transight-native.exe'));if(!fs.existsSync(exe))throw new Error('Set TRANSIGHT_NATIVE_TEST_EXE to the already-built unconfigured App');
  ({chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href));
  fixture=await buildLocalDataFixture();
  const profileA=fs.mkdtempSync(path.join(out,'profile-a-')),profileB=fs.mkdtempSync(path.join(out,'profile-b-'));
  let a=await launch(exe,profileA);await enterEnglish(a.page);
  const ids=await a.page.evaluate(async()=>{
    const api=window.__transightLocalDataTest,owner=api.db.activeLocalWorkspace(),id='native-book-'+crypto.randomUUID(),chineseId='native-zh-'+crypto.randomUUID(),paragraphs=Array.from({length:9},(_,index)=>`Memory fixture paragraph ${index+1}. Original local text retained across restart.`),book={id,title:'Native local data fixture book',author:'Synthetic fixture',format:'TXT',chapters:[{id:'c1',title:'Memory chapter',paragraphs}]},source=new Blob([paragraphs.join('\n\n')],{type:'text/plain'});
    await api.english.saveLocalBook(owner,book,source);const raw=await api.db.localGet(owner,'english:file:'+id);if(raw?.kind!=='transight-opfs-v1')throw new Error('Actual native profile must use OPFS for this fixture');
    const chinese=await api.chinese.saveLocalChineseBook(owner,{...book,id:chineseId,title:'本机跨设备夹具',metadata:{language:'zh'},chapters:[{id:'c1',title:'第一章',paragraphs:['甲乙丙丁，本机笔记不会丢失。']}]},new Blob(['甲乙丙丁，本机笔记不会丢失。'],{type:'text/plain'}));
    await api.db.localMutate(owner,'chinese:state:'+chineseId,state=>({...state,annotations:[{id:'synthetic-bookmark',kind:'bookmark',contentRevision:state.contentRevision,position:{chapter:0,paragraph:0,offset:0},color:'yellow',note:'synthetic retained annotation',createdAt:1,updatedAt:1}]}));
    await api.db.localSet(owner,'notes:native-portability',{bookId:id,text:'synthetic original note'});
    const canonicalBook=await api.english.getLocalBook(owner,id),revision=await api.hashContent(canonicalBook.chapters),batch=api.preprocessCore.preprocessingBatches(canonicalBook)[0],sourceParagraph=batch.sources[0],scene={id:'synthetic-scene',batchId:batch.id,revision,summary:'memory retained preprocessed scene',entities:[],locations:[],events:[],keywords:['memory'],sourceIds:[sourceParagraph.id],quotes:[{sourceId:sourceParagraph.id,quote:sourceParagraph.text}],provenanceMaxAnchor:batch.maxAnchor,status:'explicit',sources:[sourceParagraph]};
    await api.db.localSet(owner,'preprocess:task:'+id,{bookId:id,title:book.title,revision,spec:api.preprocessCore.PREPROCESS_VERSION,status:'completed',completed:1,total:1,input:10,output:5,budget:1000,reserved:0,connection:'synthetic-profile',updatedAt:Date.now()});await api.db.localSet(owner,'preprocess:batch:'+revision+':'+api.preprocessCore.PREPROCESS_VERSION+':'+batch.id,{revision,scenes:[scene],input:10,output:5,completedAt:1,status:'complete'});
    await api.db.localSet(owner,'preprocess:task:portable-pending',{status:'running',connection:'synthetic-profile',inFlight:'synthetic-request',runId:'synthetic-run',reserved:123});await api.db.localSet(owner,'ai:profile:private',{apiKey:'SYNTHETIC-NEVER-EXPORT'});
    const pdf=new Blob(['%PDF-1.4\n% SYNTHETIC byte-preservation fixture only\n%%EOF'],{type:'application/pdf'}),digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join(''),pdfId='pdf-'+await digest(pdf);await api.files.writeLocalFile(owner,'research:file:'+pdfId,pdf);
    return {owner,english:id,chinese:chinese.book.id,pdf:pdfId,originalSha:await digest(source)};
  });
  checked('actual bundled WebView stores original files in OPFS plus books, annotations and reusable preprocessing records');
  await a.page.getByRole('button',{name:/^(?:继续阅读|阅读) Native local data fixture book$/}).click();await a.page.getByRole('button',{name:'下一页',exact:true}).click();
  await a.page.getByRole('link',{name:'中文阅读',exact:true}).click();await a.page.waitForURL('**/chinese');
  assert.equal(await a.page.evaluate(async ids=>(await window.__transightLocalDataTest.db.localGet(ids.owner,'english:entry:'+ids.english)).page,ids),1);checked('real Reader navigation flushes the current progress to its original workspace');
  await a.page.evaluate(({owner,id})=>{window.__localDataOriginalPut=IDBObjectStore.prototype.put;window.__blockedSessionPuts=0;IDBObjectStore.prototype.put=function(value,...args){if(value?.workspace===owner&&value?.key==='chinese:session:'+id){window.__blockedSessionPuts++;throw new DOMException('Synthetic local session quota failure','QuotaExceededError');}return window.__localDataOriginalPut.call(this,value,...args);};},{owner:ids.owner,id:ids.chinese});
  await a.page.getByRole('button',{name:'阅读 本机跨设备夹具',exact:true}).click();await a.page.getByRole('button',{name:'打开AI助手',exact:true}).click();await a.page.getByRole('textbox',{name:'向中文AI提问',exact:true}).fill('synthetic unsent draft retained without an AI request');await a.page.waitForFunction(()=>window.__blockedSessionPuts>0);
  const requestBefore=a.closeRequests.length;await requestOsClose(a);await until(()=>a.closeRequests.length>requestBefore,'Real OS CloseRequested event was not observed');await a.page.locator('[data-native-close-error]').waitFor();assert.match(await a.page.locator('[data-native-close-error]').innerText(),/阅读会话尚未保存/);assert.equal(a.child.exitCode,null);await a.page.waitForFunction(()=>!document.getElementById('root')?.inert);await a.page.screenshot({path:path.join(out,'native-close-blocked-on-save-failure.png'),fullPage:true});checked('real WM_CLOSE remains open when the original session queue failed before close');
  await a.page.evaluate(ids=>{IDBObjectStore.prototype.put=window.__localDataOriginalPut;delete window.__localDataOriginalPut;window.__transightLocalDataTest.positionJournal.stagePendingPosition(ids.owner,ids.english,{chapter:0,page:2});},ids);
  await closeSuccessfully(a);const firstCloseCount=a.expectedCloseRequests;checked('retry after storage recovery commits the unsent draft and completes the actual native close request');

  a=await launch(exe,profileA);assert.ok(await a.page.evaluate(()=>JSON.parse(localStorage.getItem('__transight-local-data-test-close-requests')||'[]').length)>=firstCloseCount,'Both real OS close requests must be retained in the restarted test profile');await enterEnglish(a.page);await a.page.waitForFunction(async ids=>(await window.__transightLocalDataTest.db.localGet(ids.owner,'english:entry:'+ids.english))?.page===2,ids);
  const retained=await verifyContent(a.page,ids.owner,ids,'synthetic original note');assert.equal(retained.page,2);
  const session=await a.page.evaluate(async ids=>window.__transightLocalDataTest.readerSessions.loadLocalReaderSession(ids.owner,'chinese',ids.chinese,(await window.__transightLocalDataTest.chinese.getLocalChineseState(ids.owner,ids.chinese)).contentRevision),ids);assert.equal(session.question,'synthetic unsent draft retained without an AI request');checked('same real WebView profile survives process restart including pending-position journal, unsent draft, originals and preprocessing cache');
  const fromA=await exportArchive(a.page,ids.owner,'profile-a.zip');await closeSuccessfully(a);

  const b=await launch(exe,profileB),targetB='local-restored-'+randomUUID();
  const restore=await b.page.evaluate(async({target,bytes})=>{const api=window.__transightLocalDataTest;await api.db.localSet('local-default','notes:untouched-current',{text:'keep-current'});const result=await api.archive.restoreLocalArchive(target,[new File([new Uint8Array(bytes)],'from-profile-a.zip',{type:'application/zip'})]);const pending=await api.db.localGet(target,'preprocess:task:portable-pending');return {imported:result.imported,current:(await api.db.localGet('local-default','notes:untouched-current')).text,pending};},{target:targetB,bytes:Array.from(fromA.bytes)});
  assert.equal(restore.current,'keep-current');assert.equal(restore.pending.status,'paused');assert.equal(restore.pending.connection,'');assert.equal(restore.pending.reserved,0);assert.equal(Object.hasOwn(restore.pending,'inFlight'),false);
  const imported=await verifyContent(b.page,targetB,ids,'synthetic original note');assert.equal(imported.privateAbsent,true);checked('new native WebView profile imports the original ZIP without overwriting its current library, exporting credentials or resuming paid work');
  await b.page.evaluate(async({owner})=>{const api=window.__transightLocalDataTest;await api.db.localMutate(owner,'notes:native-portability',value=>({...value,text:'synthetic changed on second profile'}));api.diskLibrary.useBrowserLibrary(owner);},{owner:targetB});
  const fromB=await exportArchive(b.page,targetB,'profile-b.zip');await closeSuccessfully(b);
  const bRestart=await launch(exe,profileB);assert.ok(await bRestart.page.evaluate(()=>JSON.parse(localStorage.getItem('__transight-local-data-test-close-requests')||'[]').length)>=b.expectedCloseRequests);await enterEnglish(bRestart.page);await bRestart.page.getByRole('button',{name:/阅读 Native local data fixture book/,exact:false}).waitFor();await verifyContent(bRestart.page,targetB,ids,'synthetic changed on second profile');checked('restored library selection and data remain usable after a second profile restart');await closeSuccessfully(bRestart);

  const aReturn=await launch(exe,profileA),targetReturn='local-restored-'+randomUUID();await aReturn.page.evaluate(async({owner,bytes})=>window.__transightLocalDataTest.archive.restoreLocalArchive(owner,[new File([new Uint8Array(bytes)],'from-profile-b.zip')]),{owner:targetReturn,bytes:Array.from(fromB.bytes)});await verifyContent(aReturn.page,targetReturn,ids,'synthetic changed on second profile');await verifyContent(aReturn.page,ids.owner,ids,'synthetic original note');checked('return ZIP imports into another new workspace while the first profile original remains unchanged');await closeSuccessfully(aReturn);
  report({status:'PASS',checks,executable:path.basename(exe),archives:[{name:path.basename(fromA.file),sha256:fromA.sha256,bytes:fromA.bytes.length},{name:path.basename(fromB.file),sha256:fromB.sha256,bytes:fromB.bytes.length}],androidVerified:false,nativeSystemFileDialogsVerified:false,realAccountsOrPayments:false});
}catch(error){for(const[index,runtime]of processes.entries())if(runtime.child.exitCode===null)await runtime.page?.screenshot({path:path.join(out,`failure-${index}.png`),fullPage:true}).catch(()=>{});report({status:'FAIL',error:error instanceof Error?error.message:String(error)});process.exitCode=1;console.error(error instanceof Error?error.message:String(error));}
finally{for(const runtime of processes){if(runtime.child.exitCode===null)runtime.child.kill();await runtime.browser?.close().catch(()=>{});}}
