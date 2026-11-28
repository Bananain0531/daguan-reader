import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..'),root=path.resolve(app,'..').replaceAll('\\','/');
const out=path.join(app,'test-results/research-continuous-pdf');fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],external=[];let server,browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fixture(count=16){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>',`<< /Type /Pages /Kids [${Array.from({length:count},(_,i)=>(4+i*2)+' 0 R').join(' ')}] /Count ${count} >>`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 for(let p=1;p<=count;p++){
  const lines=[`Continuous document page ${p}`,...Array.from({length:24},(_,i)=>`Page ${p} line ${i+1}: The measured evidence supports this conclusion.`)];
  const stream='BT /F1 12 Tf 42 750 Td 27 TL '+lines.map((line,i)=>(i?'T* ':'')+`(${line}) Tj`).join('\n')+' ET';
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`);objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
 }
 let value='%PDF-1.4\n',offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(value));value+=`${i+1} 0 obj\n${o}\nendobj\n`;});const start=Buffer.byteLength(value);value+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;return Buffer.from(value);
}
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error},null,2));}
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function painted(number){await page.waitForFunction(number=>!!document.querySelector(`.rpv-continuous-pages [data-page-number="${number}"] canvas`)&&!!document.querySelector(`.rpv-continuous-pages [data-page-number="${number}"] .rpv-text-layer span`),number);}
try{
 server=await createServer({root:app,cacheDir:path.join(out,'vite-cache-'+Date.now()),configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1440,height:950}});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
 await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
 await page.evaluate(async root=>{const base='/@fs/'+root,db=await import(base+'/lib/local-data/database.ts'),disk=await import(base+'/lib/local-data/disk-library.ts'),prefs=await import(base+'/lib/research-reading-preferences.ts');const owner='continuous-pdf-'+crypto.randomUUID();disk.useBrowserLibrary(owner);await prefs.updateResearchReadingPreferences(owner,{autoTranslate:false});window.__continuous={owner,db,prefs};},root);
 await page.locator('nav[aria-label="阅读模式"] a[href="/research"]').click();await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'Continuous research.pdf',mimeType:'application/pdf',buffer:fixture()});await painted(1);
 await check('all page slots share a continuous scroll surface without manual pagination or footer',async()=>{
  assert.equal(await page.locator('.rpv-continuous-pages > .page').count(),16);assert.equal(await page.locator('.rpv-original-pagination,.rpv-footer').count(),0);
  const viewport=page.locator('.rpv-continuous-viewport');const before=await viewport.evaluate(el=>({top:el.scrollTop,scale:el.querySelector('.page').getBoundingClientRect().width}));await viewport.hover();await page.mouse.wheel(0,700);await pause(450);const after=await viewport.evaluate(el=>({top:el.scrollTop,scale:el.querySelector('.page').getBoundingClientRect().width}));assert.ok(after.top>before.top+400,JSON.stringify({before,after}));assert.ok(Math.abs(after.scale-before.scale)<1,'plain wheel must scroll, never zoom');
  await viewport.evaluate(el=>{const first=el.querySelector('.page');el.scrollTop=first.offsetHeight-220;});await painted(2);await pause(300);const visible=await viewport.evaluate(el=>{const b=el.getBoundingClientRect();return [...el.querySelectorAll('.page')].filter(p=>{const r=p.getBoundingClientRect();return r.top<b.bottom&&r.bottom>b.top;}).map(p=>p.dataset.pageNumber);});assert.ok(visible.includes('1')&&visible.includes('2'),String(visible));await page.screenshot({path:path.join(out,'adjacent-original-pages.png')});
 });
 await check('modified wheel zooms the document while ordinary wheel continues reading',async()=>{
  const viewport=page.locator('.rpv-continuous-viewport');
  const before=await viewport.locator('[data-page-number="2"]').evaluate(el=>el.getBoundingClientRect().width);
  await viewport.hover();await page.keyboard.down('Control');await page.mouse.wheel(0,-180);await page.keyboard.up('Control');await pause(500);
  const after=await viewport.locator('[data-page-number="2"]').evaluate(el=>el.getBoundingClientRect().width);assert.ok(after>before+100,JSON.stringify({before,after}));
  await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await pause(450);
 });
 await check('source text on the next visible page remains selectable',async()=>{
  const span=page.locator('.rpv-continuous-pages [data-page-number="2"] .rpv-text-layer span').filter({hasText:'Page 2 line 1:'}).first();await span.scrollIntoViewIfNeeded();await span.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);document.dispatchEvent(new Event('selectionchange'));});await page.getByRole('button',{name:'围绕选文提问',exact:true}).waitFor();assert.ok((await page.evaluate(()=>window.getSelection().toString())).includes('Page 2 line 1'));await page.evaluate(()=>window.getSelection().removeAllRanges());
 });
 await check('long documents keep canvas buffers bounded while scrolling through all pages',async()=>{
  for(let n=3;n<=16;n++){
   await page.locator('.rpv-continuous-viewport').evaluate((el,n)=>{const p=el.querySelector(`[data-page-number="${n}"]`);el.scrollTop+=p.getBoundingClientRect().top-el.getBoundingClientRect().top;},n);await painted(n);await pause(80);
  }
  const stats=await page.locator('.rpv-continuous-pages').evaluate(el=>({pages:el.querySelectorAll(':scope > .page').length,canvases:el.querySelectorAll('canvas').length,maxPixels:Math.max(...[...el.querySelectorAll('canvas')].map(c=>c.width*c.height))}));assert.equal(stats.pages,16);assert.ok(stats.canvases<=10,JSON.stringify(stats));assert.ok(stats.maxPixels<=4_000_000,JSON.stringify(stats));fs.writeFileSync(path.join(out,'canvas-budget.json'),JSON.stringify(stats,null,2));await page.screenshot({path:path.join(out,'last-page.png')});
 });
 await check('comparison follows the same paragraph across page boundaries without a scroll feedback loop',async()=>{
  await page.locator('.rpv-continuous-viewport').evaluate(el=>{const p=el.querySelector('[data-page-number="3"]');el.scrollTop+=p.getBoundingClientRect().top-el.getBoundingClientRect().top;});await painted(3);await pause(350);
  await page.getByRole('group',{name:'科研阅读显示模式'}).getByRole('button',{name:'对照',exact:true}).click();
  await page.locator('.rpv-reflow-comparison [data-reflow-page="3"][data-ready="true"]').waitFor();await pause(500);
  const source=page.locator('.rpv-continuous-viewport'),translated=page.locator('.rpv-reflow-comparison .research-reflow-scroll');
  const currentPage=el=>{const mid=el.getBoundingClientRect().top+el.clientHeight/2;const pages=[...el.querySelectorAll('[data-page-number],[data-reflow-page]')];const p=pages.find(p=>p.getBoundingClientRect().bottom>mid);return Number(p?.dataset.pageNumber||p?.dataset.reflowPage);};
  const nextPageDistance=await source.evaluate(el=>{const p=el.querySelector('[data-page-number="5"]');return p.getBoundingClientRect().top-el.getBoundingClientRect().top+180;});
  await source.hover();await page.mouse.wheel(0,nextPageDistance);await painted(5);await pause(850);assert.equal(await translated.evaluate(currentPage),5);
  await translated.hover();await page.mouse.wheel(0,1800);await pause(900);const left=await source.evaluate(currentPage),right=await translated.evaluate(currentPage);assert.equal(left,right,JSON.stringify({left,right}));
  const before=await source.evaluate(el=>el.scrollTop);await pause(650);assert.ok(Math.abs(before-await source.evaluate(el=>el.scrollTop))<2,'comparison must settle without ping-pong');await page.screenshot({path:path.join(out,'continuous-comparison.png')});
 });
 await check('touch layout retains pinch zoom and long-press text selection in the continuous PDF',async()=>{
  const phoneContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const phone=await phoneContext.newPage();phone.on('pageerror',e=>errors.push(e.message));
  await phoneContext.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await phone.goto(origin);await phone.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();await phone.evaluate(async root=>{const base='/@fs/'+root,disk=await import(base+'/lib/local-data/disk-library.ts'),prefs=await import(base+'/lib/research-reading-preferences.ts');const owner='continuous-touch-'+crypto.randomUUID();disk.useBrowserLibrary(owner);await prefs.updateResearchReadingPreferences(owner,{autoTranslate:false});},root);
  await phone.locator('nav[aria-label="阅读模式"] a[href="/research"]').click();await phone.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'Touch research.pdf',mimeType:'application/pdf',buffer:fixture(2)});await phone.waitForFunction(()=>document.querySelector('.rpv-continuous-pages [data-page-number="1"][aria-busy="false"] .rpv-text-layer span'));
  const width=await phone.locator('.rpv-continuous-pages [data-page-number="1"]').evaluate(el=>el.getBoundingClientRect().width),cdp=await phoneContext.newCDPSession(phone);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:160,y:350,id:1},{x:220,y:350,id:2}]});
  for(let i=1;i<=5;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:160-i*12,y:350,id:1},{x:220+i*12,y:350,id:2}]});await pause(40);}
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await pause(500);const zoomed=await phone.locator('.rpv-continuous-pages [data-page-number="1"]').evaluate(el=>el.getBoundingClientRect().width);assert.ok(zoomed>width*1.5,JSON.stringify({width,zoomed}));
  const span=phone.locator('.rpv-continuous-pages [data-page-number="1"] .rpv-text-layer span').filter({hasText:'Page 1 line 1:'}).first();await span.scrollIntoViewIfNeeded();await phone.locator('.rpv-continuous-viewport').evaluate(el=>el.scrollLeft=0);const points=await span.evaluate(el=>{const t=el.firstChild,at=(offset)=>{const r=document.createRange();r.setStart(t,offset);r.setEnd(t,offset+1);const b=r.getBoundingClientRect();return {x:b.x+1,y:b.y+b.height/2};};return {a:at(5),b:at(20)};});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...points.a,id:3}]});await pause(650);await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...points.b,id:3}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await phone.getByRole('button',{name:'围绕选文提问',exact:true}).waitFor();assert.ok((await phone.evaluate(()=>window.getSelection()?.toString()||'')).length>4);await phone.screenshot({path:path.join(out,'phone-pinch-selection.png')});await phoneContext.close();
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await server?.close();}
