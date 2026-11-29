// Synthetic Windows native smoke test. Launches only the executable passed by the caller.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdir,mkdtemp,readFile,writeFile,access} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const exe=path.resolve(process.argv[2]||'transight-native.exe');
const browserModule=process.env.PLAYWRIGHT_MODULE;
assert.ok(browserModule,'Set PLAYWRIGHT_MODULE to the installed playwright/index.mjs');
const {chromium}=await import(pathToFileURL(browserModule).href);
const results=path.resolve(import.meta.dirname,'../test-results/open-native');
await mkdir(results,{recursive:true});
const root=await mkdtemp(path.join(results,'run-'));
const profile=path.join(root,'webview');
const selectedParent=path.join(root,'selected-parent');
await mkdir(selectedParent);
await writeFile(path.join(selectedParent,'unrelated.txt'),'Synthetic pre-existing file stays intact');
await mkdir(profile);
const checks=[],unexpected=[],errors=[];
let child,browser,page,origin;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async (condition,iterations=300)=>{for(let i=0;i<iterations;i++){const value=await condition();if(value)return value;await delay(100);}throw new Error('Native application did not become ready');};
async function launch(){
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port}=server.address();await new Promise(resolve=>server.close(resolve));
  child=spawn(exe,[],{cwd:path.dirname(exe),windowsHide:true,stdio:'ignore',env:{...process.env,
    WEBVIEW2_USER_DATA_FOLDER:profile,
    TRANSIGHT_NATIVE_TEST_RUNTIME_DIR:path.join(root,'native'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --disable-background-networking --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE tauri.localhost, EXCLUDE ipc.localhost"'}});
  let launchError;child.on('error',error=>{launchError=error;});
  await wait(async()=>{
    if(launchError)throw launchError;
    if(child.exitCode!==null)throw new Error('Native executable exited early: '+child.exitCode);
    try{return (await fetch('http://127.0.0.1:'+port+'/json/version')).ok;}catch{return false;}
  });
  browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
  page=await wait(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>/tauri[.:/]+localhost/.test(p.url())));
  origin=new URL(page.url()).origin;
  page.on('pageerror',e=>errors.push(e.message));
  await page.context().route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.startsWith('/api/')){unexpected.push(url.pathname);return route.abort();}
    if(['tauri.localhost','ipc.localhost','asset.localhost'].includes(url.hostname)||['data:','blob:','tauri:'].includes(url.protocol))return route.continue();
    unexpected.push(url.origin+url.pathname);return route.abort();
  });
  await page.locator('.native-onboarding h1, nav[aria-label="阅读模式"]').first().waitFor();
}
async function close(){
  if(!child||child.exitCode!==null)return;
  assert.ok(Number.isSafeInteger(child.pid));
  await pickerStage('close-window','close');
  await wait(()=>child.exitCode!==null,2400);
  assert.equal(child.exitCode,0,'Native save guard allowed a clean shutdown');
  await browser?.close().catch(()=>{});
}
async function navigate(href,view){
  await page.locator('nav[aria-label="阅读模式"] a[href="'+href+'"]').click();
  await page.locator(view).waitFor();
}
async function pickerStage(name,action,target){
  const request={name,action,target,pid:child.pid,root,createdAt:new Date().toISOString()};
  await writeFile(path.join(root,'picker-request.json'),JSON.stringify(request,null,2));
  console.log('PICKER_REQUEST '+JSON.stringify(request));
}
async function freshLibrary(){
  await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),null);
  assert.equal(await page.getByRole('button',{name:/导入.*资料包|新建本机资料库/}).count(),0);
  assert.equal(await access(path.join(root,'native','libraries')).then(()=>true,()=>false),false);
  const choose=()=>page.getByRole('button',{name:'选择资料保存文件夹',exact:true});
  await choose().click();
  await pickerStage('cancel-first','cancel');
  await wait(()=>choose().isEnabled(),2400);
  assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),null);
  assert.equal(await access(path.join(root,'native','libraries')).then(()=>true,()=>false),false);
  checks.push('real first-start directory dialog cancellation leaves no default or selected library');
  await choose().click();
  await pickerStage('select-first','select',selectedParent);
  await page.locator('nav[aria-label="阅读模式"]').waitFor({timeout:240000});
  const library=await page.evaluate(()=>localStorage.getItem('transight.open.library-selection'));
  const location=await page.evaluate(id=>window.__TAURI_INTERNALS__.invoke('native_folder_location',{libraryId:id}),library);
  assert.equal(path.dirname(location).toLowerCase(),selectedParent.toLowerCase());
  assert.equal(await readFile(path.join(selectedParent,'unrelated.txt'),'utf8'),'Synthetic pre-existing file stays intact');
  assert.equal(await access(path.join(location,'transight-library.json')).then(()=>true,()=>false),true);
  checks.push('real OS picker creates the library only under the explicitly selected E-drive parent');
  return {library,location};
}
async function saveWhileChoosing(library){
  await page.evaluate(()=>{
    window.__smokeDirectoryChoice={finished:false};
    window.__TAURI_INTERNALS__.invoke('native_folder_pick').then(result=>{
      window.__smokeDirectoryChoice={finished:true,result};
    }).catch(error=>{window.__smokeDirectoryChoice={finished:true,error};});
  });
  await delay(800);
  // This is real authorized directory IO while a real system picker is open.
  // No mock IPC, provider request, key change, or user book is involved.
  const saved=await page.evaluate(async libraryId=>{
    const invoke=window.__TAURI_INTERNALS__.invoke;
    const work=(async()=>{
      const root=await invoke('native_folder_restore',{libraryId});
      const meta=await invoke('native_folder_child',{id:root.id,name:'.transight',kind:'directory',create:false});
      const name='access-check-'+crypto.randomUUID();
      const file=await invoke('native_folder_child',{id:meta.id,name,kind:'file',create:true});
      const writer=await invoke('native_folder_write_begin',{id:file.id});
      const bytes=new TextEncoder().encode('Synthetic result saved while choosing folder');
      await invoke('native_folder_write',{id:writer.id,offset:0,bytes:Array.from(bytes)});
      const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      const result=await invoke('native_folder_write_finish',{id:writer.id,expectedBytes:bytes.length,expectedSha256:sha});
      await invoke('native_folder_remove',{id:meta.id,name,recursive:false});
      return result.bytes;
    })();
    return await Promise.race([work,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Native save blocked by open directory dialog')),5000))]);
  },library);
  assert.equal(saved,44);
  await pickerStage('cancel-while-saving','cancel');
  await wait(()=>page.evaluate(()=>window.__smokeDirectoryChoice.finished),2400);
  const result=await page.evaluate(()=>window.__smokeDirectoryChoice);
  assert.equal(result.result,null);
  assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),library);
  checks.push('native identity checks and atomic save complete while the real folder dialog is open; cancelling preserves current library');
}
try{
  await launch();
  assert.match(origin,/tauri/);
  const {library,location}=await freshLibrary();
  await saveWhileChoosing(library);
  assert.equal(await page.getByRole('link',{name:/登录/}).count(),0);
  assert.match(library,/^folder-[0-9a-f-]{36}$/);
  assert.equal(typeof await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('provider_key_status')),'boolean');
  assert.equal(await page.evaluate(async()=>{try{await window.__TAURI_INTERNALS__.invoke('account_service_status');return false;}catch{return true;}}),true);
  await page.locator('.bookshelf .reading-shelf-grid').waitFor();
  assert.equal(await page.locator('.bookshelf .reading-shelf-card').count(),0);
  checks.push('empty, unsigned-in native startup; real folder capability; provider key status IPC');
  await page.getByLabel('导入书籍文件').setInputFiles({name:'Offline English.txt',mimeType:'text/plain',buffer:Buffer.from('Chapter One\n\nA quiet library keeps this synthetic book offline.\n\nThe reading test uses no API key.')});
  await page.locator('.bookshelf [data-book-id] button').first().click();
  await page.getByLabel('书籍正文').waitFor();
  await navigate('/chinese','.zh-shelf');
  await page.getByLabel('导入中文书籍文件').setInputFiles({name:'离线中文样本.txt',mimeType:'text/plain',buffer:Buffer.from('第一章\n\n这段文字专门用于离线阅读验证。\n\n它没有任何真实用户资料。')});
  await page.getByLabel('中文正文').waitFor();
  await navigate('/research','.research-shelf');
  const pdf=await readFile(path.resolve(import.meta.dirname,'../../public/samples/the-letter.pdf'));
  await page.getByLabel('导入科研PDF').setInputFiles({name:'Offline Research.pdf',mimeType:'application/pdf',buffer:pdf});
  await page.locator('.research-workspace canvas').first().waitFor();
  checks.push('English, Chinese and PDF import/open in the native WebView with external requests blocked');
  const overflow=page.locator('.rpv-more-tools summary');
  if(await overflow.isVisible())await overflow.click();
  await page.getByRole('button',{name:'识别本页文字',exact:true}).first().click();
  await page.getByText(/页识别完成|本次未新增可识别文字/).first().waitFor({timeout:60000});
  checks.push('bundled OCR executes without external network access');
  await close();
  await launch();
  assert.equal(await page.evaluate(()=>localStorage.getItem('transight.open.library-selection')),library);
  assert.equal(await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).count(),0);
  assert.equal(await page.evaluate(id=>window.__TAURI_INTERNALS__.invoke('native_folder_location',{libraryId:id}),library),location);
  await page.locator('.bookshelf [data-book-id]').first().waitFor();
  await navigate('/chinese','.zh-shelf');
  await page.locator('.zh-shelf [data-book-id]').first().waitFor();
  await navigate('/research','.research-shelf');
  await page.locator('.research-shelf [data-book-id]').first().waitFor();
  checks.push('native close barrier and restart preserve one library and all three imported files');
  assert.deepEqual(unexpected,[],'No external renderer request');
  assert.deepEqual(errors,[],'No uncaught renderer error');
  await close();
  console.log('Native Windows smoke passed: '+checks.join('; '));
}catch(error){
  if(page) await page.locator('body').innerText({timeout:1500}).then(text=>writeFile(path.join(root,'page.txt'),text)).catch(()=>{});
  throw error;
}finally{
  if(child&&child.exitCode===null)child.kill();
  await browser?.close().catch(()=>{});
  await writeFile(path.join(root,'report.json'),JSON.stringify({checks,unexpected,errors,root,selectedParent},null,2));
}
