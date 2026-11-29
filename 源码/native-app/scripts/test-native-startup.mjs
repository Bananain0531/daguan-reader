// Release startup smoke: own process and isolated WebView profile, no desktop inputs.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const exe=path.resolve(process.argv[2]);
const out=path.resolve(import.meta.dirname,'../test-results/native-startup');
fs.mkdirSync(out,{recursive:true});
const root=fs.mkdtempSync(path.join(out,'run-'));
const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));
const port=listener.address().port;await new Promise(r=>listener.close(r));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
const child=spawn(exe,[],{cwd:path.dirname(exe),stdio:'ignore',windowsHide:true,env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --disable-background-networking --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE tauri.localhost, EXCLUDE ipc.localhost"'}});
let browser,launchError,checks=[];child.on('error',e=>launchError=e);
async function until(fn){for(let i=0;i<200;i++){if(launchError)throw launchError;if(child.exitCode!==null)throw Error('App exited '+child.exitCode);try{const v=await fn();if(v)return v;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Startup timeout');}
try{
 await until(async()=>{return (await fetch('http://127.0.0.1:'+port+'/json/version')).ok;});
 browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
 const page=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>/tauri[.:/]+localhost/.test(p.url())));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'选择资料保存文件夹',exact:true}).count(),1);
 assert.equal(await page.getByRole('button',{name:/导入/}).count(),0);
 assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),null);
 checks.push('actual Windows release starts at explicit folder choice, without creating or selecting a default library');
 const ipc=await page.evaluate(async()=>{
 const invoke=window.__TAURI_INTERNALS__.invoke;
 let removed=false;try{await invoke('native_folder_default_parent');}catch{removed=true;}
 const keyStatus=await invoke('provider_key_status');
 const reads=await Promise.all(Array.from({length:20},()=>invoke('native_folder_restore',{libraryId:'folder-00000000-0000-4000-8000-000000000000'})));
 let pathDenied=false;try{await invoke('native_folder_location',{libraryId:'folder-00000000-0000-4000-8000-000000000000'});}catch{pathDenied=true;}
 return{removed,keyType:typeof keyStatus,noUnknown:reads.every(x=>x===null),pathDenied};
 });
 assert.deepEqual(ipc,{removed:true,keyType:'boolean',noUnknown:true,pathDenied:true});
 checks.push('real Tauri IPC: default-parent command removed; asynchronous folder reads and authorized path checks respond');
 if(process.argv.includes('--agents')){
   const agents=await page.evaluate(async()=>{
     const invoke=window.__TAURI_INTERNALS__.invoke;
     const result=[];
     for(const kind of ['codex','kimi']){
       const status=await invoke('provider_agent_status',{kind});
       result.push({kind,installed:status.installed,authenticated:status.authenticated});
     }
     return result;
   });
   assert.ok(agents.every(item=>item.installed),'both official agent runtimes are available to the real native host');
   assert.ok(agents.every(item=>!item.authenticated),'preview uses its own empty identity rather than existing CLI accounts');
   checks.push('real native IPC detects installed Codex and adjacent portable Kimi; both preview identities remain signed out without model requests');
 }
 await page.screenshot({path:path.join(root,'first-start.png')});
 await page.reload();await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),null);
 checks.push('renderer reload preserves unselected state');
 assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(root,'report.json'),JSON.stringify({passed:true,scope:'Release startup/read-only IPC only; no OS picker interactions or paid calls',checks,errors},null,2));
 console.log('PASS actual Windows release startup',root,JSON.stringify(checks));
}finally{child.kill();await browser?.close().catch(()=>{});}
