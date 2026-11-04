import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {memoryLibrary} from './appearance-memory-fixture.mjs';

const native = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const reader = path.dirname(native);
const output = path.join(native,'test-results','appearance-commerce');
fs.mkdirSync(output,{recursive:true});
const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
const probe = net.createServer();
await new Promise(resolve => probe.listen(0,'127.0.0.1',resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = 'http://127.0.0.1:'+port;
const server = spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:native,stdio:'ignore',windowsHide:true});
const pause = milliseconds => new Promise(resolve=>setTimeout(resolve,milliseconds));
const ids = ['jiangnan-mist','qinglv-mountains'];
const checks = [], errors = [], requests = [];
const accounts = new Map();
const account = id => {if(!accounts.has(id))accounts.set(id,{balance:8_000_000,owned:new Set()});return accounts.get(id);};
let currentAccount = 'transight:skin-synthetic-a';
let downloadFails = true, serviceOffline = false, purchases = 0;
const catalog = () => ({coinMicros:1_000_000,availableMicros:account(currentAccount).balance,skins:ids.map(id=>({id,version:1,priceCoins:2,owned:account(currentAccount).owned.has(id)}))});
const reply = (body,status=200) => ({body:JSON.stringify(body),status,contentType:'application/json'});
const pass = message => {checks.push(message);console.log('PASS '+message);};
let browser,page;
async function makeContext() {
  const context = await browser.newContext({viewport:{width:1440,height:900}});
  const library = memoryLibrary();
  await context.exposeBinding('syntheticIPC',async (_source,command,args={})=>{
    if(command==='account_service_status')return {configured:true,origin:'https://synthetic.invalid',sessionPersistence:'process'};
    if(command==='account_service_request'){
      requests.push({path:args.path,method:args.method});
      if(serviceOffline)return reply({error:'Synthetic offline'},503);
      if(args.path==='/api/account')return reply({user:{id:currentAccount,name:'Skin test',provider:'transight'},mode:'transight'});
      if(args.path==='/api/admin/accounts')return reply({error:'Not admin'},403);
      if(args.path==='/api/skins')return reply(catalog());
      const route = /^\/api\/skins\/([^/]+)\/(purchase|download)$/.exec(args.path);
      if(route){
        const id=route[1],state=account(currentAccount);
        assert.ok(ids.includes(id));
        if(route[2]==='purchase'){
          assert.equal(args.method,'POST');
          if(!state.owned.has(id)){state.balance-=2_000_000;state.owned.add(id);purchases++;}
          return reply(catalog());
        }
        assert.equal(args.method,'GET');
        if(!state.owned.has(id))return reply({error:'需要购买'},403);
        if(downloadFails){downloadFails=false;return reply({error:'下载中断，请重试'},503);}
        const {image}=JSON.parse(fs.readFileSync(path.join(reader,'lib/skins/assets',id+'.json'),'utf8'));
        return reply({id,version:1,image});
      }
      throw Error('Unexpected synthetic route '+args.path);
    }
    return library.ipc(command,args);
  });
  await context.addInitScript(id=>{
    localStorage.setItem('transight.library-selection',id);
    if(localStorage.getItem('synthetic-skin-offline')==='1')Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});
    window.__TAURI_INTERNALS__={invoke:(command,args)=>window.syntheticIPC(command,args)};
  },library.id);
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin&&!url.pathname.startsWith('/api/'))return route.continue();
    return route.abort();
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('heading',{name:'英语书架',exact:true}).waitFor();
  return {context,page};
}
async function openAppearance(page){
  await page.getByRole('button',{name:'更多操作',exact:true}).click();
  await page.getByRole('menuitem',{name:'外观',exact:true}).click();
  await page.getByRole('dialog',{name:'外观',exact:true}).waitFor();
}
function card(page,name){return page.locator('.reader-skin-card').filter({has:page.getByRole('heading',{name,exact:true})});}
async function closeAppearance(page){await page.getByRole('button',{name:'关闭外观',exact:true}).click();await page.getByRole('dialog',{name:'外观',exact:true}).waitFor({state:'hidden'});}
try{
  for(let attempt=0;attempt<100;attempt++){try{if((await fetch(origin)).ok)break;}catch{}await pause(250);}
  browser=await chromium.launch({channel:'msedge',headless:true});
  const first=await makeContext();page=first.page;
  await openAppearance(page);
  await card(page,'江南烟雨').getByRole('button',{name:'购买',exact:true}).click();
  assert.equal(purchases,0,'opening purchase confirmation must not debit');
  await card(page,'江南烟雨').getByRole('button',{name:'确认购买',exact:true}).click();
  await card(page,'江南烟雨').getByRole('button',{name:'下载',exact:true}).waitFor();
  assert.equal(purchases,1);assert.equal(account(currentAccount).balance,6_000_000);
  pass('Explicit purchase confirmation debits two coins once and reveals download');
  await card(page,'江南烟雨').getByRole('button',{name:'下载',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'下载中断'}).waitFor();
  await card(page,'江南烟雨').getByRole('button',{name:'下载',exact:true}).click();
  await card(page,'江南烟雨').getByRole('button',{name:'使用',exact:true}).waitFor();
  assert.equal(purchases,1);
  pass('Interrupted download retries through owned entitlement without another debit');
  await card(page,'江南烟雨').getByRole('button',{name:'使用',exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='jiangnan-mist');
  await closeAppearance(page);
  await page.screenshot({path:path.join(output,'jiangnan-shelf.png'),animations:'disabled'});
  await page.reload();
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='jiangnan-mist');
  pass('Purchased artwork and chosen skin survive reload in device IndexedDB');
  const downloadsBefore=requests.filter(item=>item.path.endsWith('/download')).length;
  serviceOffline=true;
  await openAppearance(page);
  await card(page,'默认书房').getByRole('button',{name:'使用',exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='ink-study');
  await card(page,'江南烟雨').getByRole('button',{name:'使用',exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='jiangnan-mist');
  assert.equal(requests.filter(item=>item.path.endsWith('/download')).length,downloadsBefore);
  pass('Downloaded skin applies while account service is offline with no asset redownload');
  await closeAppearance(page);
  await page.evaluate(()=>localStorage.setItem('synthetic-skin-offline','1'));
  await page.reload();
  await page.getByRole('button',{name:'游客进入',exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='jiangnan-mist');
  assert.equal(requests.filter(item=>item.path.endsWith('/download')).length,downloadsBefore);
  pass('Cold offline launch restores the matching workspace skin through local reading');
  serviceOffline=false;
  await page.evaluate(()=>localStorage.removeItem('synthetic-skin-offline'));
  await page.reload();
  await page.getByRole('heading',{name:'英语书架',exact:true}).waitFor();
  await page.locator('.shelf-book-open').first().click();
  await page.locator('.reading-text').waitFor();
  const motion=await page.evaluate(()=>document.getAnimations().filter(animation=>animation.playState==='running').map(animation=>animation.animationName));
  assert.ok(motion.every(name=>!String(name).includes('shelf')));
  pass('Opening a book leaves no running shelf landscape animation');
  await page.screenshot({path:path.join(output,'jiangnan-reading.png'),animations:'disabled'});
  currentAccount='transight:skin-synthetic-b';
  await page.evaluate(()=>window.dispatchEvent(new Event('transight:account-changed')));
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='ink-study');
  await openAppearance(page);
  await card(page,'江南烟雨').getByRole('button',{name:'购买',exact:true}).waitFor();
  assert.equal(await card(page,'江南烟雨').getByRole('button',{name:'使用',exact:true}).count(),0);
  pass('Another signed-in account cannot use the previous account local install');
  await first.context.close();
  currentAccount='transight:skin-synthetic-a';
  const second=await makeContext();page=second.page;
  await openAppearance(page);
  await card(page,'江南烟雨').getByRole('button',{name:'下载',exact:true}).click();
  await card(page,'江南烟雨').getByRole('button',{name:'使用',exact:true}).waitFor();
  assert.equal(purchases,1);
  pass('Fresh device profile downloads the same account owned skin free');
  await card(page,'青绿千峰').getByRole('button',{name:'购买',exact:true}).click();
  await card(page,'青绿千峰').getByRole('button',{name:'确认购买',exact:true}).click();
  await card(page,'青绿千峰').getByRole('button',{name:'下载',exact:true}).click();
  await card(page,'青绿千峰').getByRole('button',{name:'使用',exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='qinglv-mountains');
  await page.screenshot({path:path.join(output,'appearance-panel.png'),animations:'disabled'});
  await closeAppearance(page);
  await page.screenshot({path:path.join(output,'qinglv-shelf.png'),animations:'disabled'});
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'PASS',checks,errors,scope:'Actual native React UI over synthetic account IPC and isolated in-memory folder. No live purchases or user data changed.'},null,2));
}catch(error){
  await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'FAIL',checks,errors,error:String(error),body:await page?.locator('body').innerText().catch(()=>'')},null,2));
  throw error;
}finally{await browser?.close();server.kill();}
