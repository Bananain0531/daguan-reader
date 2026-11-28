// Synthetic PDF + real wheel/touch events; no native packages or AI providers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const origin=process.env.TRANSIGHT_PREVIEW_ORIGIN||'http://127.0.0.1:1439';
const output=path.resolve(import.meta.dirname,'../test-results/research-zoom-stability');fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:'msedge'})});
const checks=[],errors=[],metrics=[];
const desktop=await browser.newContext({viewport:{width:1440,height:960}});
const page=await desktop.newPage();page.on('pageerror',e=>errors.push(e.message));
// Inject delay/failure only into this isolated browser's PDF text-read module.
await page.route(/\/lib\/pdf-text-content\.ts(?:\?|$)/,async route=>{
 const response=await route.fetch(),source=await response.text();
 const start='export async function readPdfTextContent(page) {';
 assert(source.includes(start));
 await route.fulfill({response,body:source.replace(start,start+"if(globalThis.__renderGate?.pending){const gate=globalThis.__renderGate;gate.pending=false;gate.used=true;await gate.promise;if(gate.fail)throw new Error('Synthetic raster failure');}")});
});
const settled=(p,selector,num)=>p.waitForFunction(({selector,num})=>{const host=document.querySelector(selector);return host?.getAttribute('aria-busy')==='false'&&host.querySelector('canvas')?.dataset.renderedPage===String(num);},{selector,num});
async function monitor(p){await p.evaluate(()=>{window.__zoomCheck={frames:[],renders:0,active:true};const host=document.querySelector('.rpv-translated-page');window.__zoomObserver=new MutationObserver(rows=>{for(const row of rows)window.__zoomCheck.renders+=[...row.addedNodes].filter(n=>n.nodeName==='CANVAS').length;});window.__zoomObserver.observe(host,{childList:true});const tick=()=>{const state=window.__zoomCheck;state.frames.push({t:performance.now(),masks:document.querySelectorAll('.rpv-comparison-pane .rpv-page-translation-mask').length});if(state.active)requestAnimationFrame(tick);};requestAnimationFrame(tick);});}
async function finish(p){return p.evaluate(()=>{window.__zoomCheck.active=false;window.__zoomObserver.disconnect();const x=window.__zoomCheck;return {renders:x.renders,frames:x.frames.length,emptyFrames:x.frames.filter(f=>!f.masks).length,preview:document.querySelector('.rpv-translated-paper')?.style.getPropertyValue('--research-preview-scale'),staging:document.querySelectorAll('[data-render-staging]').length};});}
try{
 await page.goto(origin+'/?layout=desktop&design=4&reader=research&skin=ink-study&theme=light');
 await page.waitForFunction(()=>document.querySelector('progress[aria-label="全文翻译进度"]')?.value===27);await settled(page,'.rpv-translated-page',1);
 const original=await page.getByLabel('论文缩放比例',{exact:true}).textContent();
 await monitor(page);const bounds=await page.locator('.rpv-translated-page').boundingBox();await page.mouse.move(bounds.x+200,bounds.y+160);
 for(let i=0;i<20;i++){await page.mouse.wheel(0,-12);await page.waitForTimeout(65);}
 await page.waitForTimeout(400);await settled(page,'.rpv-translated-page',1);const burst=await finish(page);metrics.push({scenario:'20 wheel events spaced 65ms',...burst});
 assert.equal(burst.emptyFrames,0);assert.equal(burst.renders,1);assert.equal(burst.preview,'');assert.equal(burst.staging,0);
 assert.equal(await page.getByLabel('论文缩放比例',{exact:true}).textContent(),original);
 checks.push('Continuous wheel keeps translated masks on every sampled frame and commits one raster; original stays independent');

 // Finish an older raster while a second wheel gesture is still active.
 await page.getByRole('button',{name:'中文译本适应宽度',exact:true}).click();await settled(page,'.rpv-translated-page',1);
 const beforeOverlap=await page.locator('.rpv-translated-page').boundingBox();
 await page.evaluate(()=>{let release;const promise=new Promise(resolve=>release=resolve);window.__renderGate={promise,release,pending:true,used:false};});
 await page.mouse.move(beforeOverlap.x+200,beforeOverlap.y+160);await page.mouse.wheel(0,-80);
 await page.waitForFunction(()=>window.__renderGate.used);
 await page.mouse.wheel(0,-25);await page.waitForTimeout(40);await page.evaluate(()=>window.__renderGate.release());
 await page.waitForTimeout(40);
 const overlap=await page.locator('.rpv-translated-page').boundingBox();
 const expectedWidth=beforeOverlap.width*Math.exp(105*.0015);
 assert(Math.abs(overlap.width-expectedWidth)<4,JSON.stringify({width:overlap.width,expectedWidth}));
 await page.waitForFunction(()=>!document.querySelector('.rpv-comparison-viewport').hasAttribute('data-pinch-zoom'));
 await settled(page,'.rpv-translated-page',1);metrics.push({scenario:'slow raster overlapping next wheel',width:overlap.width,expectedWidth});
 checks.push('A slow raster finishing inside the next gesture preserves its visual scale');
 await page.evaluate(()=>{window.__renderGate={promise:Promise.resolve(),pending:true,used:false,fail:true};});
 const beforeFailure=await page.locator('.rpv-translated-page').boundingBox();await page.mouse.move(beforeFailure.x+150,beforeFailure.y+150);await page.mouse.wheel(0,-30);
 await page.waitForFunction(()=>window.__renderGate.used);await settled(page,'.rpv-translated-page',1);
 await page.waitForFunction(()=>!document.querySelector('.rpv-comparison-viewport').hasAttribute('data-pinch-zoom'));
 assert.equal(await page.locator('.rpv-translated-paper').evaluate(el=>el.style.getPropertyValue('--research-preview-scale')),'');
 await page.mouse.wheel(0,-40);await page.waitForTimeout(250);await settled(page,'.rpv-translated-page',1);
 assert.equal(await page.locator('.rpv-comparison-pane').getByRole('alert').count(),0);
 checks.push('A failed raster clears the preview and the next wheel recovers');
 await page.mouse.wheel(0,-80);await page.getByRole('button',{name:'中文译本下一页',exact:true}).click();await settled(page,'.rpv-translated-page',2);await page.waitForTimeout(300);assert.equal(await page.locator('.rpv-translated-page canvas').getAttribute('data-rendered-page'),'2');assert.equal(await page.getByLabel('论文页码',{exact:true}).inputValue(),'1');
 checks.push('Wheel followed by page navigation cannot commit a stale page');
 const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});const p=await phone.newPage();p.on('pageerror',e=>errors.push(e.message));const cdp=await phone.newCDPSession(p);
 const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))});
 const pinch=async(y)=>{await touch('touchStart',[[165,y],[225,y]]);for(let i=1;i<=8;i++){const d=30+35*i/8;await touch('touchMove',[[195-d,y],[195+d,y]]);await p.waitForTimeout(20);}await touch('touchEnd',[]);};
 for(const reader of ['', 'novel']){
   await p.goto(origin+'/?layout=phone&design=4'+(reader?'&reader='+reader:''));await p.waitForFunction(()=>document.documentElement.hasAttribute('data-mobile-layout'));await pinch(400);assert.equal(await p.evaluate(()=>visualViewport.scale),1);assert.equal(await p.evaluate(()=>innerWidth),390);
 }
 await p.goto(origin+'/?layout=phone&design=4');await p.getByRole('navigation',{name:'手机主导航'}).getByRole('button',{name:'设置',exact:true}).tap();await pinch(380);assert.equal(await p.evaluate(()=>visualViewport.scale),1);
 await p.getByRole('button',{name:'阅读设置',exact:true}).tap();await p.getByRole('tab',{name:'阅读',exact:true}).tap();const size=p.getByRole('slider',{name:'英文字号',exact:true});await size.fill('24');assert.equal(await size.inputValue(),'24');await pinch(380);assert.equal(await p.evaluate(()=>visualViewport.scale),1);
 checks.push('Shelf, book and settings reject viewport pinch; font size remains adjustable');
 await p.goto(origin+'/?layout=phone&design=4&reader=research');await settled(p,'.rpv-page',1);
 const beforeOriginal=parseInt(await p.getByRole('button',{name:'论文缩放设置',exact:true}).textContent());const ob=await p.locator('.rpv-page').first().boundingBox();await pinch(Math.max(ob.y+120,280));await settled(p,'.rpv-page',1);await p.waitForFunction(()=>!document.querySelector('.rpv-original-viewport').hasAttribute('data-pinch-zoom'));const afterOriginal=parseInt(await p.getByRole('button',{name:'论文缩放设置',exact:true}).textContent());assert(afterOriginal>beforeOriginal);assert.equal(await p.evaluate(()=>visualViewport.scale),1);
 await p.getByRole('button',{name:'译本',exact:true}).tap();await settled(p,'.rpv-translated-page',1);await p.locator('.rpv-comparison-pane .rpv-page-translation-mask').first().waitFor();await monitor(p);const beforeTranslation=parseInt(await p.getByRole('button',{name:'中文译本缩放设置',exact:true}).textContent());const tb=await p.locator('.rpv-translated-page').boundingBox();await pinch(Math.max(tb.y+120,280));await settled(p,'.rpv-translated-page',1);await p.waitForFunction(()=>!document.querySelector('.rpv-comparison-viewport').hasAttribute('data-pinch-zoom'));const afterTranslation=parseInt(await p.getByRole('button',{name:'中文译本缩放设置',exact:true}).textContent());assert(afterTranslation>beforeTranslation);assert.equal(await p.evaluate(()=>visualViewport.scale),1);const pinchMetrics=await finish(p);assert.equal(pinchMetrics.emptyFrames,0);metrics.push({scenario:'mobile translated pinch',beforeOriginal,afterOriginal,beforeTranslation,afterTranslation,...pinchMetrics});
 checks.push('Phone PDF pinch changes only its document scale and preserves translated content');
 await p.screenshot({path:path.join(output,'phone-translation.png')});assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'PASS',checks,metrics,errors,scope:'Chromium desktop and mobile emulation; not native acceptance'},null,2));console.log('PASS '+checks.join('; '));
}catch(error){fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'FAIL',checks,metrics,errors,error:String(error)},null,2));throw error;}finally{await browser.close();}
