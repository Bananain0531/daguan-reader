// Browser-only synthetic IPC. Never executes or downloads an installer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const origin='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{windowsHide:true,stdio:'ignore'});
const checks=[];let browser;
const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const readerRoot=process.env.TRANSIGHT_READER_ROOT || (fs.existsSync(path.join(appRoot,'../reader-source/components')) ? path.resolve(appRoot,'../reader-source') : path.resolve(appRoot,'..'));
const barrierUrl='/@fs/'+path.join(readerRoot,'lib/reader-save-lifecycle.ts').replaceAll('\\','/');
try {
 for(let i=0;i<100;i++){try {if((await fetch(origin)).ok)break;}catch{}if(child.exitCode!==null)throw Error('Synthetic source server exited');await new Promise(resolve=>setTimeout(resolve,100));}
 browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage();page.on("pageerror",error=>console.error(error.message));page.on("console",msg=>{if(msg.type()==="error")console.error(msg.text());});
 await page.route('**/update-synthetic-test',route=>route.fulfill({contentType:'text/html',body:`<html><div id="root"></div><script type="module">import RefreshRuntime from "/@react-refresh";RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;await import("/src/native.css");const React=await import("/node_modules/.vite/deps/react.js");const {createRoot}=(await import("/node_modules/.vite/deps/react-dom_client.js")).default;const {default:Panel}=await import("/src/update-panel.tsx");const {registerReaderSaveBarrier}=await import("${barrierUrl}");registerReaderSaveBarrier(async()=>{window.__mock.flushed++;if(window.__mock.save==="pending")return await new Promise(resolve=>{window.__mock.resolveSave=resolve;});if(window.__mock.save==="throw")throw Error("synthetic save failure");return window.__mock.save;});window.__testRoot=createRoot(document.getElementById("root"));window.__testRoot.render((React.default || React).createElement(Panel));</script></html>`}));
 await page.addInitScript(()=>{
  window.__mock={calls:[],save:false,flushed:0,state:'downloading',sequence:0};
  const status={configured:true,currentVersion:'0.1.0',platform:'windows-x86_64',channel:'stable',dataVersion:1,installationSupported:true,message:'synthetic'};
  const transfer=()=>({transferId:'synthetic-transfer',state:window.__mock.state,received:window.__mock.state==='ready'?20:5,total:20});
  window.__TAURI_INTERNALS__={invoke:async(command,args)=>{const m=window.__mock;m.calls.push({command,args,inert:document.getElementById('root')?.inert});
   if(command==='native_update_status')return status;
   if(command==='native_update_check')return {...status,state:'available',availableVersion:'0.2.0',notes:'SYNTHETIC ONLY',signatureVerified:true,packageVerified:false,checkToken:'synthetic-check',artifact:{releasePageUrl:'https://synthetic.invalid/release',downloadUrl:'https://synthetic.invalid/pkg/SYNTHETIC.exe',fileName:'SYNTHETIC.exe',installerType:'exe',sha256:'a'.repeat(64),sizeBytes:20}};
   if(command==='native_update_download') {m.state='downloading';return transfer();}
   if(command==='native_update_download_status')return transfer();
   if(command==='native_update_cancel'){m.state='cancelled';return transfer();}
   if(command==='native_update_prepare_install')return {saveBarrierToken:'synthetic-barrier-'+(++m.sequence)};
   if(command==='native_update_cancel_prepare')return;
   if(command==='native_update_install')return {state:'handed_to_system'};
   throw Error('Unexpected synthetic command '+command);
  }};
 });
 await page.goto(origin+'/update-synthetic-test');await page.locator('.native-update-check').waitFor();
 const pass=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);};
 assert.equal(await page.evaluate(()=>window.__mock.calls.some(c=>c.command==='native_update_check')),false);pass('no automatic check or download');
 await page.locator('.native-update-check').click();await page.locator('.native-update-download > button').click();await page.locator('.native-update-download progress').waitFor();
 await page.locator('.native-update-download .native-secondary-button').click();await page.locator('.native-update-download > button').waitFor();pass('download progress and explicit cancellation');
 await page.locator('.native-update-download > button').click();await page.evaluate(()=>window.__mock.state='ready');
 const prepare=page.locator('.native-update-download > div .native-primary-button');await prepare.waitFor();
 assert.equal(await page.evaluate(()=>window.__mock.calls.filter(c=>c.command==='native_update_install').length),0);pass('verified download never automatically installs');
 fs.mkdirSync('test-results/update-download-ui',{recursive:true});await page.screenshot({path:'test-results/update-download-ui/download-ready.png',fullPage:true});
 const confirm=async()=>{await prepare.click();await page.screenshot({path:'test-results/update-download-ui/install-confirmation.png',fullPage:true});await page.locator('.native-update-download section .native-primary-button').click();await page.waitForFunction(()=>!document.getElementById('root').inert);};
 await confirm();assert.equal(await page.evaluate(()=>window.__mock.calls.filter(c=>c.command==='native_update_install').length),0);assert.equal(await page.evaluate(()=>window.__mock.calls.filter(c=>c.command==='native_update_cancel_prepare').length),1);pass('false save barrier cancels prepared install');
 await page.evaluate(()=>window.__mock.save='throw');await confirm();assert.equal(await page.evaluate(()=>window.__mock.calls.filter(c=>c.command==='native_update_install').length),0);pass('throwing save barrier blocks install and restores interaction');
 await page.evaluate(()=>window.__mock.save='pending');await prepare.click();await page.locator('.native-update-download section .native-primary-button').click({noWaitAfter:true});await page.waitForFunction(()=>!!window.__mock.resolveSave);await page.evaluate(()=>{window.__testRoot.unmount();window.__mock.resolveSave(true);});await page.waitForFunction(()=>!document.getElementById('root').inert);assert.equal(await page.evaluate(()=>window.__mock.calls.filter(c=>c.command==='native_update_install').length),0);pass('unmount during saving cancels prepared installation');
 await page.reload();await page.locator('.native-update-check').click();await page.locator('.native-update-download > button').click();await page.evaluate(()=>{window.__mock.state='ready';window.__mock.save=true;});await prepare.waitFor();await confirm();
 const calls=await page.evaluate(()=>window.__mock.calls);const installs=calls.filter(c=>c.command==='native_update_install');assert.equal(installs.length,1);assert.equal(installs[0].inert,true);assert.equal(installs[0].args.confirmed,true);assert.equal(installs[0].args.saved,true);assert.equal(installs[0].args.saveBarrierToken,'synthetic-barrier-1');pass('explicit confirmation and fresh successful save precede one handoff while frozen');
 assert.equal(await page.locator('.native-update-download .native-primary-button').count(),0);pass('handoff is not reported as completed installation or retriggered');
 fs.mkdirSync('test-results/update-download-ui',{recursive:true});fs.writeFileSync('test-results/update-download-ui/report.json',JSON.stringify({status:'PASS',scope:'Browser synthetic IPC only; no native installer, production release source, download or system installation',checks},null,2));
} finally {await browser?.close();child.kill();}

