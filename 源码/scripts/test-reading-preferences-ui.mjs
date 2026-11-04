import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin='http://127.0.0.1:5173',folder=path.resolve('tmp/reading-preferences-ui'),auth=path.resolve('.sites-runtime/reading-preferences-ui-auth.json');fs.mkdirSync(folder,{recursive:true});
const checks=[],errors=[],modelCalls=[];const browser=await chromium.launch({channel:'msedge',headless:true});let context,other;
async function blockModels(target){await target.route('**/*',async route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin)return route.abort();if(route.request().method()==='POST'&&/^\/api\/(analysis|research|chinese-analysis)/.test(url.pathname)){modelCalls.push(url.pathname);return route.abort();}return route.continue();});}
async function settings(page){await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.locator('.reading-settings-sheet').waitFor();await page.getByRole('button',{name:'夜间',exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('.reading-theme-choices button')?.disabled);}
const until=async(fn,label)=>{const end=Date.now()+9000;while(!await fn()){if(Date.now()>end)throw new Error('Timed out: '+label);await new Promise(r=>setTimeout(r,80));}};
async function prefs(){const response=await context.request.get(origin+'/api/reading-preferences');assert.ok(response.ok());return (await response.json()).preferences;}
try{
  context=await browser.newContext(fs.existsSync(auth)?{storageState:auth}:{});let status=await context.request.get(origin+'/api/account');
  if(!(await status.json()).user){const result=await context.request.post(origin+'/api/auth/sign-up/username',{headers:{Origin:origin},data:{username:'prefui_'+randomBytes(6).toString('hex'),password:'QA-'+randomBytes(22).toString('hex')}});assert.ok(result.ok(),'Local QA account registration '+result.status());await context.storageState({path:auth});}
  await blockModels(context);const a=await context.newPage(),b=await context.newPage();for(const page of [a,b])page.on('pageerror',e=>errors.push(e.message));
  await Promise.all([a.goto(origin+'/',{waitUntil:'networkidle'}),b.goto(origin+'/chinese',{waitUntil:'networkidle'})]);await settings(a);await settings(b);
  await a.getByRole('button',{name:'夜间',exact:true}).click();await until(async()=>await b.locator('html').getAttribute('data-app-theme')==='dark','other tab theme');checks.push('English theme changes synchronize into already-open Chinese tab');
  const english=a.getByRole('slider',{name:'英文字号',exact:true}),chinese=b.getByRole('slider',{name:'中文字号',exact:true});
  await english.focus();await english.press('Home');for(let i=0;i<8;i++)await english.press('ArrowRight');
  await chinese.focus();await chinese.press('Home');for(let i=0;i<9;i++)await chinese.press('ArrowRight');
  await until(async()=>{const value=await prefs();return value.english.fontSize===24&&value.chinese.fontSize===25&&value.appearance.theme==='dark';},'different field writes');checks.push('Two tabs updating separate typography groups retain both changes and theme');
  await a.emulateMedia({colorScheme:'light'});await a.getByRole('button',{name:'跟随系统',exact:true}).click();await until(async()=>(await prefs()).appearance.theme==='system','system saved');
  other=await browser.newContext({storageState:auth,colorScheme:'dark'});await blockModels(other);const c=await other.newPage();c.on('pageerror',e=>errors.push(e.message));await c.goto(origin+'/research',{waitUntil:'networkidle'});
  await until(async()=>await a.locator('html').getAttribute('data-app-theme')==='light'&&await c.locator('html').getAttribute('data-app-theme')==='dark','independent system resolution');assert.equal((await prefs()).appearance.theme,'system');
  await c.emulateMedia({colorScheme:'light'});await until(async()=>await c.locator('html').getAttribute('data-app-theme')==='light','system changed');assert.equal((await prefs()).appearance.theme,'system');checks.push('Same account across contexts resolves system theme per device without storing resolved light/dark');
  await a.keyboard.press('Escape');await a.locator('.reading-settings-sheet').waitFor({state:'hidden'});assert.equal(await a.evaluate(()=>document.activeElement?.classList.contains('app-settings-trigger')),true);checks.push('Settings Escape returns focus to its visible trigger');
  await b.getByRole('button',{name:'关闭阅读设置',exact:true}).click();if(await b.locator('.zh-continue').count())await b.locator('.zh-continue').click();else await b.getByRole('button',{name:'阅读原创示例',exact:true}).click();await b.locator('.zh-reading-scroll').waitFor();await b.getByRole('button',{name:'打开AI助手',exact:true}).click();await b.getByLabel('中文AI助手',{exact:true}).waitFor();await settings(b);await b.keyboard.press('Escape');await b.locator('.reading-settings-sheet').waitFor({state:'hidden'});assert.ok(await b.getByLabel('中文AI助手',{exact:true}).isVisible());checks.push('Closing settings with Escape preserves underlying Chinese AI panel');
  await c.setViewportSize({width:390,height:844});await settings(c);await c.screenshot({path:path.join(folder,'research-settings-mobile.png'),fullPage:true,animations:'disabled'});assert.ok(await c.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));checks.push('Mobile settings fit 390px viewport');
  assert.deepEqual(errors,[]);assert.deepEqual(modelCalls,[]);fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify({checks,errors,modelCalls,count:checks.length},null,2));console.log('PASS '+checks.length+' real preference UI checks, no paid model calls.');
}finally{await other?.close();await context?.close();await browser.close();}
