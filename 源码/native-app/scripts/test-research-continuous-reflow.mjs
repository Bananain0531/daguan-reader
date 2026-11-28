import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),out=path.join(app,'test-results/research-continuous-reflow');
fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],external=[];let server,browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fixture(count=16){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids ['+Array.from({length:count},(_,i)=>(4+i*2)+' 0 R').join(' ')+'] /Count '+count+' >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 for(let p=1;p<=count;p++){
  const lines=Array.from({length:20},(_,i)=>'Page '+p+' passage '+(i+1)+': We compare the observed evidence. The conclusion is bounded.');
  const stream='BT /F1 10 Tf 40 750 Td 30 TL '+lines.map((line,i)=>(i?'T* ':'')+'('+line+') Tj').join('\n')+' ET';
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(objects.length+2)+' 0 R >>');objects.push('<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream');
 }
 let value='%PDF-1.4\n',offsets=[0];objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(value));value+=(i+1)+' 0 obj\n'+object+'\nendobj\n';});const start=Buffer.byteLength(value);value+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF';return Buffer.from(value);
}
const harness=path.join(out,'fixture.tsx');fs.copyFileSync(path.join(app,'scripts/fixtures/research-continuous-reflow.tsx'),harness);
const html='<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>html,body,#fixture{margin:0;height:100%;min-height:0}#fixture{display:flex}body{font-family:Georgia,"SimSun",serif;--app-surface:#fffef8;--app-ink:#173c42;--app-muted:#4b6b70;--app-line:#bdcfca;--app-accent:#276963;--app-soft:#edf4ef;--app-selected:#d6e9dc}button{font:inherit;cursor:pointer}</style></head><body><div id="fixture"></div><script type="module" src="/@fs/'+harness.replaceAll('\\','/')+'"></script></body></html>';
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error},null,2));}
async function check(name,run){await run();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function ready(number){await page.waitForFunction(n=>document.querySelector('.research-reflow-sheet[data-reflow-page="'+n+'"]')?.dataset.ready==='true',number);}
async function jump(number){await page.locator('.research-reflow-scroll').evaluate((el,n)=>{const sheet=el.querySelector('[data-reflow-page="'+n+'"]');el.scrollTop+=sheet.getBoundingClientRect().top-el.getBoundingClientRect().top;},number);await ready(number);await pause(300);}
try{
 server=await createServer({root:app,cacheDir:path.join(out,'vite-cache'),configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false},plugins:[{name:'continuous-fixture',configureServer(s){s.middlewares.use(async(req,res,next)=>{if(req.url==='/__reflow.pdf'){res.setHeader('Content-Type','application/pdf');res.end(fixture());return;}if(req.url==='/__reflow'){res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml('/__reflow',html));return;}next();});}}]});
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1160,height:900}});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.log('BROWSER '+m.text());});page.on('response',r=>{if(r.status()>=400)console.log('HTTP '+r.status()+' '+r.url());});
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
 await page.goto(origin+'/__reflow');await ready(1);
 await check('reflow is one continuous document with each source paragraph above its translation',async()=>{
  assert.equal(await page.locator('.research-reflow-sheet').count(),16);assert.equal(await page.locator('.research-reflow-pagination,nav').count(),0);
  const boxes=await page.locator('.research-reflow-pair.has-translation').first().evaluate(el=>{const s=el.querySelector('.research-reflow-source').getBoundingClientRect(),t=el.querySelector('.research-reflow-translation').getBoundingClientRect();return {source:{x:s.x,bottom:s.bottom,width:s.width},target:{x:t.x,top:t.top,width:t.width},border:getComputedStyle(el.querySelector('.research-reflow-translation')).borderLeftWidth};});
  assert.ok(boxes.target.top>boxes.source.bottom,JSON.stringify(boxes));assert.ok(Math.abs(boxes.source.x-boxes.target.x)<1);assert.ok(Math.abs(boxes.source.width-boxes.target.width)<1);assert.equal(boxes.border,'0px');
  await page.screenshot({path:path.join(out,'source-above-translation.png')});
 });
 await check('a wheel gesture moves through paragraph and physical-page boundaries without navigation buttons',async()=>{
  const host=page.locator('.research-reflow-scroll');await host.hover();await page.mouse.wheel(0,650);await pause(300);assert.ok(await host.evaluate(el=>el.scrollTop)>500);
  await host.evaluate(el=>{const second=el.querySelector('[data-reflow-page="2"]');el.scrollTop+=second.getBoundingClientRect().top-el.getBoundingClientRect().top-250;});await ready(2);await pause(300);
  const visible=await host.evaluate(el=>{const b=el.getBoundingClientRect();return [...el.querySelectorAll('.research-reflow-sheet')].filter(p=>{const r=p.getBoundingClientRect();return r.top<b.bottom&&r.bottom>b.top;}).map(p=>p.dataset.reflowPage);});assert.ok(visible.includes('1')&&visible.includes('2'),JSON.stringify(visible));
  assert.ok((await page.evaluate(()=>window.__reflow.anchors)).length>0);await page.screenshot({path:path.join(out,'cross-page-flow.png')});
 });
 await check('observed source page updates do not reset translated scroll position',async()=>{
  const before=await page.locator('.research-reflow-scroll').evaluate(el=>el.scrollTop);await page.evaluate(()=>window.__reflow.setPage(10));await pause(250);
  const after=await page.locator('.research-reflow-scroll').evaluate(el=>el.scrollTop);assert.ok(Math.abs(after-before)<2,JSON.stringify({before,after}));
 });
 await check('explicit page and paragraph navigation restores a midpoint anchor without reporting a user scroll',async()=>{
  const target=await page.evaluate(()=>window.__reflow.source.find(block=>block.page===12));const count=await page.evaluate(()=>window.__reflow.anchors.length);
  await page.evaluate(block=>window.__reflow.setNavigation({page:12,blockId:block.id,fraction:.4,token:1}),target);await ready(12);await pause(350);
  const geometry=await page.locator('.research-reflow-scroll').evaluate((host,id)=>{const block=[...host.querySelectorAll('[data-block-id]')].find(el=>el.dataset.blockId===id),r=block.getBoundingClientRect(),h=host.getBoundingClientRect();return {actual:r.top+r.height*.4,expected:h.top+h.height/2};},target.id);
  assert.ok(Math.abs(geometry.actual-geometry.expected)<3,JSON.stringify(geometry));assert.equal(await page.evaluate(()=>window.__reflow.anchors.length),count);
 });
 await check('StrictMode remount gives an explicit source jump precedence over an old saved stream position',async()=>{
  await page.evaluate(()=>{for(const key of Object.keys(sessionStorage))if(key.startsWith('research-reflow-continuous:'))sessionStorage.setItem(key,JSON.stringify({page:1,ratio:0}));window.__reflow.setInstance(n=>n+1);});
  await ready(12);await pause(350);
  const visible=await page.locator('.research-reflow-scroll').evaluate(host=>{const middle=host.getBoundingClientRect().top+host.clientHeight/2;return [...host.querySelectorAll('[data-reflow-page]')].find(el=>el.getBoundingClientRect().bottom>middle)?.dataset.reflowPage;});
  assert.equal(visible,'12');
 });
 await check('an immediate user wheel overrides the programmatic-navigation guard',async()=>{
  const before=await page.evaluate(()=>window.__reflow.anchors.length),host=page.locator('.research-reflow-scroll');
  await host.hover();await page.evaluate(()=>window.__reflow.setNavigation({page:12,token:2}));await page.mouse.wheel(0,350);await pause(250);
  assert.ok(await page.evaluate(()=>window.__reflow.anchors.length)>before,'the actual user wheel must publish an anchor');
 });
 await check('nearby pages retain canonical IDs while offscreen images and content are released',async()=>{
  for(let n=3;n<=16;n++){await jump(n);}
  const stats=await page.evaluate(()=>({slots:document.querySelectorAll('.research-reflow-sheet').length,loaded:document.querySelectorAll('.research-reflow-sheet[data-ready=true]').length,first:document.querySelector('[data-reflow-page="1"]').dataset.ready,last:window.__reflow.visible.at(-1)}));
  assert.equal(stats.slots,16);assert.ok(stats.loaded<=5,JSON.stringify(stats));assert.equal(stats.first,'false');assert.equal(stats.last[0],16);fs.writeFileSync(path.join(out,'window-budget.json'),JSON.stringify(stats,null,2));
  await jump(1);const ids=await page.locator('[data-reflow-page="1"] [data-block-id]').evaluateAll(items=>items.map(el=>el.dataset.blockId)),expected=await page.evaluate(()=>window.__reflow.source.filter(b=>b.page===1).map(b=>b.id));assert.deepEqual(ids,expected);
 });
 await check('sentence hover and keyboard paragraph focus retain source anchors without dimming other text',async()=>{
  const pair=page.locator('[data-reflow-page="1"] .research-reflow-pair').first(),source=pair.locator('.research-reflow-source [data-sentence-id]').first();await source.hover();await pause(140);
  const id=await source.getAttribute('data-sentence-id');assert.equal(await pair.locator('[data-sentence-id="'+id+'"].is-sentence-hovered').count(),2);
  await page.mouse.wheel(0,120);await pause(150);assert.equal(await page.locator('.is-sentence-hovered').count(),0);
  const focus=page.getByRole('button',{name:'聚焦第 1 页第 3 段',exact:true});await focus.focus();await page.keyboard.press('Enter');assert.equal(await focus.getAttribute('aria-pressed'),'true');
  const opacities=await page.locator('.research-reflow-block').evaluateAll(items=>items.map(el=>getComputedStyle(el).opacity));assert.ok(opacities.every(n=>n==='1'));
  const current=await page.evaluate(()=>window.__reflow.focus.at(-1));assert.equal(current.page,1);assert.ok(current.rects.length>0);
  const locate=focus.locator('..').getByRole('button',{name:'定位此段原文',exact:true});await locate.click();assert.equal(await page.evaluate(()=>window.__reflow.original.at(-1).id),current.id);
 });
 await check('narrow desktop reflow preserves one column and does not overflow',async()=>{
  await page.setViewportSize({width:760,height:850});await pause(200);const bounds=await page.locator('.research-reflow-scroll').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));assert.ok(bounds.scroll<=bounds.width+1,JSON.stringify(bounds));await page.screenshot({path:path.join(out,'narrow-reflow.png')});
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await server?.close();}




