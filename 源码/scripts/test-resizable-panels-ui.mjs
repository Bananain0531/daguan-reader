import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const output=path.resolve('tmp/resizable-panels-ui'),fixture=path.resolve('.sites-runtime/resizable-panels-ui');fs.mkdirSync(output,{recursive:true});fs.mkdirSync(fixture,{recursive:true});
fs.writeFileSync(path.join(fixture,'harness.jsx'),String.raw`
import React,{useRef,useState} from 'react';import {createRoot} from 'react-dom/client';import {useResizablePanel,PanelResizeHandle} from '../../components/use-resizable-panel';
function App(){const [owner,setOwner]=useState('qa-owner-a'),[container,setContainer]=useState('100%'),host=useRef(null);const resize=useResizablePanel({ownerId:owner,mode:'qa',containerRef:host});window.qa={setOwner,setContainer};return <div ref={host} className="fixture" style={{width:container,gridTemplateColumns:'minmax(0,1fr) '+resize.width+'px'}}><article>原文阅读区域</article><aside><h2>AI 助读</h2><p>拖动边缘调整阅读区域。</p><output>{resize.width}</output></aside><PanelResizeHandle panel={resize} label="调整测试助手宽度"/></div>};createRoot(document.getElementById('root')).render(<App/>);`);
await build({entryPoints:[path.join(fixture,'harness.jsx')],bundle:true,outfile:path.join(fixture,'harness.js'),platform:'browser',format:'esm',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},tsconfig:path.resolve('tsconfig.json'),logLevel:'silent'});
const css='html,body{margin:0;background:#f5f4ee;color:#263c34;font:16px Arial}*{box-sizing:border-box}.fixture{height:700px;max-width:100%;position:relative;display:grid}.fixture article{padding:30px}.fixture aside{padding:25px;background:#fff;border-left:1px solid #ccc}.fixture output{display:block}';
const server=http.createServer((req,res)=>{const name=path.basename(new URL(req.url,'http://localhost').pathname),file=path.join(fixture,name);if(fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');res.end(fs.readFileSync(file));}else{res.setHeader('Content-Type','text/html');res.end('<html><meta charset="utf-8"><link rel="stylesheet" href="/harness.css"><style>'+css+'</style><div id="root"></div><script type="module" src="/harness.js"></script></html>');}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[],errors=[],blockedAI=[];
try{
 const context=await browser.newContext({viewport:{width:1395,height:884}}),page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);
 const handle=page.getByRole('separator',{name:'调整测试助手宽度',exact:true}),width=async()=>Number(await handle.getAttribute('aria-valuenow'));
 await handle.waitFor();assert.equal(await width(),350);
 await page.locator('html').evaluate(el=>el.classList.add('transight-native'));
 async function drag(pixels) {
   const box=await handle.boundingBox(), initial=await width();
   const x=box.x+box.width/2, y=box.y+150;
   const saved=()=>page.evaluate(()=>localStorage.getItem('transight-panel-width:v1:qa-owner-a:qa'));
   const before=await saved();
   await page.mouse.move(x,y);
   await page.mouse.down();
   for(const fraction of [.5,1]) {
     await page.mouse.move(x-pixels*fraction,y,{steps:8});
     await page.waitForFunction(expected=>Math.round(document.querySelector('.fixture aside').getBoundingClientRect().width)===expected,initial+pixels*fraction);
     const panel=await page.locator('.fixture aside').boundingBox(), divider=await handle.boundingBox();
     assert.ok(Math.abs(panel.x-divider.x-divider.width/2)<=1);
     assert.equal(await saved(),before);
   }
   await page.mouse.up();
   assert.equal(JSON.parse(await saved()).width,initial+pixels);
 }
 await drag(250);assert.equal(await width(),600);assert.equal(await page.locator('aside').evaluate(e=>Math.round(e.getBoundingClientRect().width)),600);assert.ok(await page.locator('article').evaluate(e=>e.getBoundingClientRect().width>=420));checks.push('real pointer drag immediately widens the assistant from 350 to 600 without squeezing the document');
 await handle.focus();await page.keyboard.press('ArrowLeft');assert.equal(await width(),620);await page.keyboard.press('ArrowRight');assert.equal(await width(),600);await page.keyboard.press('Home');assert.equal(await width(),350);await page.keyboard.press('End');assert.equal(await width(),760);checks.push('keyboard arrows, Home and End respect accessible min/max values');
 await handle.dblclick();assert.equal(await width(),350);await drag(210);assert.equal(await width(),560);await page.reload();await handle.waitFor();assert.equal(await width(),560);checks.push('double-click restores the default and refresh restores the saved account width');
 await page.evaluate(()=>window.qa.setOwner('qa-owner-b'));await page.waitForFunction(()=>document.querySelector('[role=separator]')?.getAttribute('aria-valuenow')==='350');await handle.focus();await page.keyboard.press('ArrowLeft');assert.equal(await width(),370);await page.evaluate(()=>window.qa.setOwner('qa-owner-a'));await page.waitForFunction(()=>document.querySelector('[role=separator]')?.getAttribute('aria-valuenow')==='560');checks.push('separate account widths never overwrite one another');
 await page.evaluate(()=>window.qa.setContainer('900px'));await page.waitForFunction(()=>document.querySelector('[role=separator]')?.getAttribute('aria-valuenow')==='480');assert.ok(await page.locator('article').evaluate(e=>e.getBoundingClientRect().width>=420));await page.evaluate(()=>window.qa.setContainer('100%'));await page.waitForFunction(()=>document.querySelector('[role=separator]')?.getAttribute('aria-valuenow')==='560');checks.push('ResizeObserver clamps to the real container and restores the preferred width when space returns');
 const box=await handle.boundingBox();await page.mouse.move(box.x+6,box.y+100);await page.mouse.down();await page.mouse.move(box.x-50,box.y+100);await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,isPrimary:true})));await page.mouse.up();assert.equal(await page.locator('html').getAttribute('data-reader-panel-resizing'),null);assert.equal(await page.evaluate(()=>document.body.style.userSelect),'');checks.push('pointer cancellation releases capture, selection lock and resize cursor');
 const second=await handle.boundingBox();await page.mouse.move(second.x+6,second.y+100);await page.mouse.down();await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.mouse.up();assert.equal(await page.locator('html').getAttribute('data-reader-panel-resizing'),null);checks.push('window blur safely cancels an active drag');
 await page.screenshot({path:path.join(output,'resize-harness.png')});
 const origin='http://127.0.0.1:5173',auth='tmp/unified-ui-auth.json';if(fs.existsSync(auth)){
  const app=await browser.newContext({storageState:auth,viewport:{width:1395,height:884}});await app.route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(/^https?:/.test(url.protocol)&&url.origin!==origin)return route.abort();if(request.method()==='POST'&&/^\/api\/(analysis|chinese-analysis|research)(\/|$)/.test(url.pathname)){blockedAI.push(url.pathname);return route.abort();}return route.continue();});const tab=await app.newPage();tab.on('pageerror',error=>errors.push(error.message));
  await tab.goto(origin+'/',{waitUntil:'networkidle'});await tab.locator('.shelf-book-open').first().click();await tab.getByLabel('书籍正文',{exact:true}).waitFor();await tab.getByRole('button',{name:'打开阅读助手',exact:true}).click();const english=tab.getByRole('separator',{name:'调整英语阅读助手宽度',exact:true});await english.waitFor();await english.focus();await tab.keyboard.press('Home');await tab.keyboard.press('ArrowLeft');assert.equal(await english.getAttribute('aria-valuenow'),'370');assert.equal(await tab.locator('#reader-assistant').evaluate(e=>Math.round(e.getBoundingClientRect().width)),370);await tab.screenshot({path:path.join(output,'english-resizable.png')});checks.push('actual English reader applies the shared resize controller to its docked assistant');
  await tab.getByRole('button',{name:'打开阅读记录',exact:true}).click();
  const englishNotes=tab.getByRole('separator',{name:'调整英语笔记宽度',exact:true});
  await englishNotes.press('ArrowLeft');
  assert.equal(await tab.locator('.en-notes-panel').evaluate(el=>Math.round(el.getBoundingClientRect().width)),390);
  await tab.getByRole('button',{name:'返回书架',exact:true}).click();
  await tab.getByRole('link',{name:'切换到中文阅读',exact:true}).click();await tab.getByRole('heading',{name:'中文书架',exact:true}).waitFor();if(await tab.locator('.zh-book-cover').count())await tab.locator('.zh-book-cover').first().click();else await tab.getByRole('button',{name:'阅读原创示例',exact:true}).click();await tab.locator('.zh-reading-scroll').waitFor();await tab.getByRole('button',{name:'打开AI助手',exact:true}).click();const chinese=tab.getByRole('separator',{name:'调整中文AI助手宽度',exact:true});await chinese.waitFor();await chinese.focus();await tab.keyboard.press('End');assert.equal(await tab.locator('.zh-ai').evaluate(e=>Math.round(e.getBoundingClientRect().width)),760);await tab.screenshot({path:path.join(output,'chinese-resizable.png')});checks.push('actual Chinese AI drawer can grow to 760px while retaining its existing content');
  await tab.getByRole('button',{name:'打开笔记',exact:true}).click();
  const chineseNotes=tab.getByRole('separator',{name:'调整中文笔记宽度',exact:true});
  await chineseNotes.press('ArrowRight');
  assert.equal(await tab.getByRole('complementary',{name:'阅读笔记',exact:true}).evaluate(el=>Math.round(el.getBoundingClientRect().width)),740);
  await tab.getByRole('button',{name:'打开AI助手',exact:true}).click();
  checks.push('English and Chinese notes can resize from their current sidebar width');
  await tab.setViewportSize({width:390,height:844});await chinese.waitFor({state:'hidden'});assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal(await tab.locator('.zh-ai').evaluate(e=>Math.round(e.getBoundingClientRect().width)),390);checks.push('mobile hides dragging and keeps the assistant full width without page overflow');await app.close();
 }
 assert.deepEqual(errors,[]);console.log('PASS '+checks.length+' resizable panel UI checks; no live model calls.');
}catch(error){console.error(error.stack);process.exitCode=1;}finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,errors,blockedAI},null,2));await browser.close();await new Promise(resolve=>server.close(resolve));}
