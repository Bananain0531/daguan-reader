import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readerRoot = fs.existsSync(path.join(root, '../reader-source/components')) ? path.resolve(root, '../reader-source') : path.resolve(root, '..');
const out = path.join(root, 'test-results/account-session-ui');
fs.mkdirSync(out, {recursive: true});
const normalize = value => value.replaceAll('\\', '/');
const readerPaths = new Map(['reader', 'chinese-reader', 'research-reader'].map((name, index) => [normalize(path.join(readerRoot, 'components', name + '.tsx')), ['english', 'chinese', 'research'][index]]));
const mocks = {
  [normalize(path.join(readerRoot, 'components/reading-preferences-provider.tsx'))]: 'export default function Provider({children}) {return children;}',
  [normalize(path.join(readerRoot, 'components/library-backup-status.tsx'))]: 'export function noteBackupChange() {}',
  [normalize(path.join(readerRoot, 'lib/local-data/disk-library.ts'))]: "export const getDiskLibraryState=()=>({status:'connected',id:'synthetic-library'});export const subscribeDiskLibrary=()=>()=>{};",
  [normalize(path.join(readerRoot, 'components/wallet-screen.tsx'))]: "export default function Wallet(){return <div>synthetic wallet</div>}",
  [normalize(path.join(root, 'src/update-panel.tsx'))]: 'export default function Updates(){return null;}',
  [normalize(path.join(root, 'src/native-folder.ts'))]: "export async function selectNativeFolderLibrary(){return {id:'synthetic-library',name:'Synthetic library',kind:'folder'};}",
  [normalize(path.join(root, 'src/native-onboarding.tsx'))]: "export function NativeLibraryStep({onReady,selectFolder}){return <button onClick={async()=>{window.__sessionFixture.selections++;onReady(await selectFolder());}}>Select synthetic library</button>}",
};
const fixturePlugin = {
  name: 'synthetic-session-ui', enforce: 'pre',
  configureServer(server) {server.middlewares.use('/fixture.html', async (_req, res) => {res.setHeader('Content-Type', 'text/html');res.end(await server.transformIndexHtml('/fixture.html', '<div id="root"></div><script type="module" src="/fixture-entry.tsx"></script>'));});},
  resolveId(id) {if (id === '/fixture-entry.tsx') return id;},
  load(id) {
    if (id === '/fixture-entry.tsx') return `import React from 'react';import {createRoot} from 'react-dom/client';import App from '/src/App.tsx';import {installLocalApiBoundary} from '/src/native-api.ts';installLocalApiBoundary();createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);`;
    const key = normalize(id.split('?')[0]);
    if (mocks[key]) return mocks[key];
    const mode = readerPaths.get(key);
    if (mode) return `import {useEffect} from 'react';import {registerReaderSaveBarrier} from '@reader/lib/reader-save-lifecycle';export default function Reader({account}){useEffect(()=>{window.__sessionFixture.mounts++;return registerReaderSaveBarrier(()=>window.__sessionFixture.saveOK)},[]);return <main data-testid="reader" data-mode="${mode}" data-account={account?.id||'anonymous'}><input aria-label="reading draft"/><a href="/login">Login entry</a><button onClick={()=>{history.pushState({},'','/research?paper=synthetic');window.dispatchEvent(new Event('transight:native-route'))}}>Research mode</button><button onClick={()=>void fetch('/api/auth/sign-out',{method:'POST',body:'{}'})}>Sign out synthetic</button></main>}`;
  },
};
const checks = [], errors = [];
const pass = name => {checks.push(name);console.log('PASS ' + name);};
let browser, server, context, page;
try {
  server = await createServer({root, configFile: path.join(root, 'vite.config.ts'), plugins: [fixturePlugin], server: {host: '127.0.0.1', port: 0, strictPort: false}});
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
  browser = await chromium.launch({channel: 'msedge', headless: true});
  context = await browser.newContext();
  await context.route('**/api/**', route => route.abort());
  await context.addInitScript(() => {
    const state = window.__sessionFixture = {user: {id:'transight:synthetic',name:'Synthetic',provider:'transight'}, status:200, badJSON:false, networkError:false, accountCalls:0, adminCalls:0, clears:0, signouts:0, selections:0, mounts:0, saveOK:true, holdAccount:false, holdAdmin:true, releaseAccount:null, releaseAdmin:null, intervals:[]};
    const originalInterval = window.setInterval;
    window.setInterval = (callback, delay, ...args) => {state.intervals.push({delay,stack:new Error().stack});return originalInterval(callback, delay, ...args);};
    const result = (value, status=200) => ({status,body:JSON.stringify(value),contentType:'application/json'});
    window.__TAURI_INTERNALS__ = {invoke:async(command,args={})=>{
      if(command==='account_service_status')return {configured:true,origin:'https://synthetic.invalid',sessionPersistence:'process'};
      if(command==='account_service_cancel')return {cancelled:true};
      if(command==='account_service_clear_local_session'){state.clears++;state.user=null;return true;}
      if(command==='account_service_request'){
        if(args.path==='/api/account'){
          state.accountCalls++;const user=state.user,status=state.status;
          if(state.holdAccount)await new Promise(resolve=>state.releaseAccount=resolve);
          if(state.networkError)throw {message:'synthetic network timeout'};
          return state.badJSON?{status:200,body:'broken json',contentType:'application/json'}:result({user},status);
        }
        if(args.path==='/api/admin/accounts'){state.adminCalls++;if(state.holdAdmin)await new Promise(resolve=>state.releaseAdmin=resolve);return result({error:'not admin'},403);}
        if(args.path==='/api/auth/sign-in/username'){state.user={id:'transight:synthetic',name:'Synthetic',provider:'transight'};return result({user:state.user});}
        if(args.path==='/api/auth/sign-out'){state.signouts++;state.user=null;return result({success:true});}
        throw Error('Unexpected synthetic path '+args.path);
      }
      throw Error('Unexpected synthetic command '+command);
    }};
  });
  page = await context.newPage();page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/fixture.html');
  await page.getByRole('button', {name:'Select synthetic library'}).click();
  await page.getByTestId('reader').waitFor();
  assert.equal(await page.evaluate(()=>window.__sessionFixture.adminCalls),1);
  pass('verified login and reading proceed while admin permission request remains pending');
  await page.getByRole('button', {name:'Research mode'}).click();
  await page.waitForFunction(()=>document.querySelector('[data-testid=reader]')?.getAttribute('data-mode')==='research');
  await page.getByLabel('reading draft').fill('retain synthetic draft');
  const mounts = await page.evaluate(()=>window.__sessionFixture.mounts);
  for(const failure of ['503','429','network','json']){
    await page.evaluate(failure=>{const s=window.__sessionFixture;s.status=/^\d+$/.test(failure)?Number(failure):200;s.networkError=failure==='network';s.badJSON=failure==='json';window.dispatchEvent(new Event('transight:account-changed'));},failure);
    await page.getByRole('alert').filter({hasText:'已保留当前登录状态'}).waitFor();
    assert.equal(await page.getByTestId('reader').getAttribute('data-account'),'transight:synthetic');
    assert.equal(await page.getByLabel('reading draft').inputValue(),'retain synthetic draft');
  }
  assert.equal(await page.evaluate(()=>window.__sessionFixture.mounts),mounts);
  pass('503, 429, network failures and malformed JSON preserve confirmed identity, reading mode and draft');
  await page.evaluate(()=>{const s=window.__sessionFixture;s.status=200;s.networkError=false;s.badJSON=false;s.holdAccount=true;});
  const before = await page.evaluate(()=>window.__sessionFixture.accountCalls);
  await page.evaluate(()=>{for(let i=0;i<5;i++)window.dispatchEvent(new Event('transight:account-changed'));window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(before=>window.__sessionFixture.accountCalls===before+1,before);
  assert.equal(await page.evaluate(()=>window.__sessionFixture.accountCalls),before+1);
  await page.evaluate(()=>{window.__sessionFixture.holdAccount=false;window.__sessionFixture.releaseAccount();});
  await page.getByRole('link',{name:'Login entry'}).click();
  await page.waitForFunction(()=>location.pathname==='/research');
  assert.equal(await page.getByLabel('reading draft').inputValue(),'retain synthetic draft');
  assert.equal(await page.evaluate(()=>window.__sessionFixture.clears+window.__sessionFixture.signouts),0);
  assert.equal(await page.evaluate(()=>window.__sessionFixture.intervals.some(value=>value.delay===30000&&value.stack.includes('/src/App.tsx'))),false);
  pass('concurrent visible/pageshow checks share one request; login entry retains valid session without polling or remount');
  await page.evaluate(()=>{window.__sessionFixture.user=null;window.dispatchEvent(new Event('transight:account-changed'));});
  await page.waitForFunction(()=>document.querySelector('[data-testid=reader]')?.getAttribute('data-account')==='anonymous');
  await page.evaluate(()=>window.__sessionFixture.saveOK=false);
  await page.getByRole('link',{name:'Login entry'}).click();
  await page.getByRole('alert').filter({hasText:'资料尚未保存'}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/research');
  assert.equal(await page.getByLabel('reading draft').inputValue(),'retain synthetic draft');
  await page.evaluate(()=>window.__sessionFixture.saveOK=true);
  pass('failed reader save blocks login navigation and keeps the mounted draft');
  await page.getByRole('link',{name:'Login entry'}).click();
  await page.getByRole('button',{name:'返回阅读',exact:true}).click();
  await page.getByTestId('reader').waitFor();
  assert.equal(await page.getByTestId('reader').getAttribute('data-mode'),'research');
  assert.equal(await page.evaluate(()=>window.__sessionFixture.clears+window.__sessionFixture.signouts),0);
  pass('confirmed anonymous account can return from login to its existing library without clearing native cookies');
  await page.getByRole('link',{name:'Login entry'}).click();
  await page.locator('#account-username').fill('synthetic');await page.locator('#account-password').fill('synthetic-password');
  await page.getByRole('button',{name:'登录并继续阅读',exact:true}).click();
  await page.getByTestId('reader').waitFor();
  assert.equal(await page.getByTestId('reader').getAttribute('data-account'),'transight:synthetic');
  assert.equal(await page.getByTestId('reader').getAttribute('data-mode'),'research');
  assert.equal(await page.evaluate(()=>window.__sessionFixture.selections),1);
  pass('successful reauthentication resumes the original research library without requiring folder selection');
  await page.evaluate(()=>{window.__sessionFixture.status=401;window.dispatchEvent(new Event('transight:account-changed'));});
  await page.waitForFunction(()=>document.querySelector('[data-testid=reader]')?.getAttribute('data-account')==='anonymous');
  await page.evaluate(()=>{window.__sessionFixture.status=200;window.dispatchEvent(new Event('transight:account-changed'));});
  await page.waitForFunction(()=>document.querySelector('[data-testid=reader]')?.getAttribute('data-account')==='transight:synthetic');
  await page.evaluate(()=>{const s=window.__sessionFixture;s.holdAccount=true;s.releaseAccount=null;window.dispatchEvent(new Event('transight:account-changed'));});
  await page.waitForFunction(()=>typeof window.__sessionFixture.releaseAccount==='function');
  await page.getByRole('button',{name:'Sign out synthetic'}).click();
  await page.getByRole('button',{name:'登录并继续阅读',exact:true}).waitFor();
  await page.evaluate(()=>{const s=window.__sessionFixture;s.holdAccount=false;s.releaseAccount();});
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  assert.equal(await page.getByTestId('reader').count(),0);
  assert.equal(await page.evaluate(()=>window.__sessionFixture.signouts),1);
  await page.getByRole('button',{name:'返回阅读',exact:true}).click();await page.getByTestId('reader').waitFor();
  assert.equal(await page.getByTestId('reader').getAttribute('data-account'),'anonymous');
  assert.equal(await page.evaluate(()=>window.__sessionFixture.clears),0);
  pass('401 removes identity; a delayed old account response cannot undo sign-out or return-to-reading anonymity');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',scope:'Actual App, session lookup, native API boundary, router, startup reducer and account form in isolated headless Edge. Synthetic IPC and in-memory reader/library; no real account, service, app or disk library is accessed.',checks},null,2));
} catch(error) {
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,error:error.stack},null,2));
  throw error;
} finally {await context?.close();await browser?.close();await server?.close();}
