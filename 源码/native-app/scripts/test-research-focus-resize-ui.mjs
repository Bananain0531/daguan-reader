// Real public Frontiers PDF; isolated browser library and deterministic local translations.
// Download fixture separately from the official DOI. No user library or model endpoint is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..');
const reader=path.resolve(app,'..').replaceAll('\\','/');
const workspace=path.resolve(app,'../..');
const out=path.resolve(process.env.RESEARCH_FOCUS_RESIZE_OUT||path.join(workspace,'.impeccable/review/research-focus-resize-20261127'));
const fixture=process.env.RESEARCH_FOCUS_RESIZE_PDF||path.join(workspace,'.build-cache/research-focus-resize-20261127/fcell-10-994001.pdf');
const bytes=fs.readFileSync(fixture);
assert.equal(createHash('sha256').update(bytes).digest('hex'),'13b6c232cd670d7392b1cc8d8124003d977193667b8d1626f3f1bd0f58521607','Use the original Frontiers fcell-10-994001 PDF.');
fs.mkdirSync(out,{recursive:true});
const initialOnly=process.argv.includes('--initial-only')||Boolean(process.env.RESEARCH_FOCUS_RESIZE_INITIAL_ONLY);
const hoverOnly=process.env.RESEARCH_HOVER_ONLY==='1';
const checks=[],failures=[],errors=[],external=[],measurements=[],dragMetrics=[];
let server,browser,page,targets;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const report=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:failures.length?'FAIL':'RUNNING',scope:hoverOnly?'paragraph-hover-only':initialOnly?'initial-focus-only':'full-focus-resize',fixture,sha256:createHash('sha256').update(bytes).digest('hex'),checks,failures,errors,external,measurements,dragMetrics},null,2));
async function check(name,run){if(hoverOnly!==name.startsWith('hover:')||initialOnly&&checks.length)return;try{await run();checks.push(name);console.log('PASS '+name);}catch(error){failures.push({name,error:String(error.stack||error)});console.error('FAIL '+name+' '+error.message);await page?.screenshot({path:path.join(out,'failure-'+failures.length+'.png')}).catch(()=>{});if(!process.env.RESEARCH_FOCUS_RESIZE_DIAGNOSTIC)throw error;}finally{report();}}
const source=()=>page.locator('.rpv-original-viewport');
const mode=()=>page.getByRole('group',{name:'科研阅读显示模式'});
async function capture(name){await page.mouse.move(700,28);await pause(80);await page.screenshot({path:path.join(out,name)});}
async function settle(){
 // A native smooth scroll may outlast the source's 180ms click arbitration.
 // Assert final geometry only after both panes stop moving; never sample an animation midpoint.
 await pause(220);await page.evaluate(()=>{window.__resizeSettle=undefined;});
 await page.waitForFunction(()=>{
  const source=document.querySelector('.rpv-original-viewport'),stream=document.querySelector('.research-reflow-scroll'),focus=document.querySelector('.rpv-paragraph-focus');
  if(focus&&!focus.closest('.page')?.querySelector('canvas'))return false;
  const nodes=[source,stream,focus,stream?.querySelector('.research-reflow-block.is-focused'),stream?.querySelector('.is-sentence-active')];
  const signature=JSON.stringify(nodes.map(el=>{if(!el)return null;const b=el.getBoundingClientRect();return [el.scrollTop,el.scrollLeft,b.x,b.y,b.width,b.height].map(n=>Math.round(n*4)/4);}));
  const now=performance.now(),last=window.__resizeSettle;if(!last||last.signature!==signature){window.__resizeSettle={signature,since:now};return false;}
  return now-last.since>=300;
 },undefined,{polling:100,timeout:5000});
}
async function measure(label){const value=await page.evaluate(()=>{
  const rect=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2};};
  const host=document.querySelector('.rpv-original-viewport'),focus=document.querySelector('.rpv-paragraph-focus'),sheet=focus?.closest('.page')||host?.querySelector('.page[data-page-number="1"]');
  const stream=document.querySelector('.research-reflow-scroll'),block=stream?.querySelector('.research-reflow-block.is-focused'),sentence=block?.querySelector('.is-sentence-active');
  return {source:{viewport:rect(host),page:rect(sheet),focus:rect(focus),id:focus?.dataset.focusedSource,kind:focus?.dataset.focusKind,top:host?.scrollTop,left:host?.scrollLeft,maxTop:host?host.scrollHeight-host.clientHeight:0,maxLeft:host?host.scrollWidth-host.clientWidth:0},target:{viewport:rect(stream),block:rect(block),sentence:rect(sentence),id:block?.dataset.blockId,text:block?.textContent.slice(0,180),top:stream?.scrollTop,maxTop:stream?stream.scrollHeight-stream.clientHeight:0},separators:[...document.querySelectorAll('[role="separator"]')].map(el=>({label:el.getAttribute('aria-label'),value:el.getAttribute('aria-valuenow'),rect:rect(el)}))};
});measurements.push({label,...value});if(process.env.RESEARCH_FOCUS_RESIZE_TRACE)fs.writeFileSync(path.join(out,'scroll-trace-'+label+'.json'),JSON.stringify(await page.evaluate(()=>window.__focusScrollTrace||[]),null,2));report();if(['assistant-open','three-pane-divider','ordinary-fit-assistant'].includes(label))await capture(label+'.png');return value;}
function centered(snapshot,{target=true,sourceAxis='both'}={}){
  const s=snapshot.source,t=snapshot.target;
  assert.ok(s.focus,'source paragraph has an active focus outline');
  if(sourceAxis==='both')assert.ok(Math.abs(s.focus.cx-s.viewport.cx)<=12,JSON.stringify({axis:'x',source:s}));
  assert.ok(Math.abs(s.focus.cy-s.viewport.cy)<=12,JSON.stringify({axis:'y',source:s}));
  if(target){const focus=t.sentence||t.block;assert.ok(focus,'corresponding target paragraph is focused');assert.ok(Math.abs(focus.cy-t.viewport.cy)<=12,JSON.stringify({axis:'target-y',target:t}));}
}
async function clearFocus(){const exit=page.getByRole('button',{name:'退出段落聚焦',exact:true});if(await exit.isVisible())await exit.click();await page.evaluate(()=>getSelection()?.removeAllRanges());await settle();}
async function clickSource(block,{reveal=true}={}){
  if(reveal){await source().evaluate((host,block)=>{const sheet=host.querySelector(`[data-page-number="${block.page}"]`),s=sheet.getBoundingClientRect(),v=host.getBoundingClientRect(),r=block.rects[Math.floor(block.rects.length/2)];host.scrollTop+=s.top+r.y*s.height+r.height*s.height/2-v.top-v.height/2;host.scrollLeft+=s.left+r.x*s.width+r.width*s.width/2-v.left-v.width/2;},block);await pause(140);}
  const point=await source().evaluate((host,block)=>{const sheet=host.querySelector(`[data-page-number="${block.page}"]`),s=sheet.getBoundingClientRect(),r=block.rects[Math.floor(block.rects.length/2)];return {x:s.x+(r.x+r.width*.5)*s.width,y:s.y+(r.y+r.height*.5)*s.height};},block);
  await page.mouse.click(point.x,point.y);
}
async function clickTarget(block){const direct=page.locator(`[data-block-id="${block.id}"]`);await direct.scrollIntoViewIfNeeded();await direct.locator('.research-reflow-translation [data-sentence-id]').first().click();}
async function dragDivider(dx,dy=0,label='调整双文档宽度'){
 const handle=page.getByRole('separator',{name:label,exact:true}),r=await handle.boundingBox();assert.ok(r,'divider is visible');
 const horizontal=await handle.getAttribute('aria-orientation')==='horizontal',x=r.x+r.width*(horizontal?.25:.5),y=r.y+r.height/2,before=await handle.getAttribute('aria-valuenow');
 let profiler,performanceBefore;
 if(dy&&process.env.RESEARCH_DRAG_PROFILE){profiler=await page.context().newCDPSession(page);await profiler.send('Performance.enable');performanceBefore=await profiler.send('Performance.getMetrics');await profiler.send('Profiler.enable');await profiler.send('Profiler.start');}
 // The stacked-layout buttons cover the center of the horizontal separator.
 assert.equal(await page.evaluate(({x,y,label})=>document.elementFromPoint(x,y)?.closest('[role="separator"]')?.getAttribute('aria-label')===label,{x,y,label}),true,'drag begins on the actual separator');
 await page.evaluate(()=>getSelection()?.removeAllRanges());await page.mouse.move(x,y);
 if(process.env.RESEARCH_DRAG_METRICS)await page.evaluate(()=>{
  const samples=[],state={samples,running:true,last:performance.now(),dragging:true,canvasChanges:0,canvasDuringDrag:0,textLayerChanges:0};window.__dragMetrics=state;
  let lastCanvas=null,lastTextLayer=null;
  const sample=now=>{if(!state.running)return;const source=document.querySelector('.rpv-original-viewport'),focus=document.querySelector('.rpv-paragraph-focus'),sheet=focus?.closest('.page')||source?.querySelector('.page'),canvas=sheet?.querySelector('canvas'),textLayer=sheet?.querySelector('.textLayer'),target=document.querySelector('.research-reflow-scroll'),active=target?.querySelector('.is-sentence-active')||target?.querySelector('.research-reflow-block.is-focused');const s=source?.getBoundingClientRect(),f=focus?.getBoundingClientRect(),v=target?.getBoundingClientRect(),a=active?.getBoundingClientRect();if(lastCanvas&&canvas!==lastCanvas){state.canvasChanges++;if(state.dragging)state.canvasDuringDrag++;}if(lastTextLayer&&lastTextLayer!==textLayer)state.textLayerChanges++;lastCanvas=canvas;lastTextLayer=textLayer;samples.push({time:now,dt:now-state.last,dragging:state.dragging,canvas:!!canvas&&canvas.width>0&&canvas.height>0,textLayer:!!textLayer,focus:focus?.dataset.focusedSource,width:s?.width,sourceX:s&&f?f.x+f.width/2-s.x-s.width/2:null,sourceY:s&&f?f.y+f.height/2-s.y-s.height/2:null,targetY:v&&a?a.y+a.height/2-v.y-v.height/2:null});state.last=now;requestAnimationFrame(t=>setTimeout(()=>sample(t),0));};requestAnimationFrame(t=>setTimeout(()=>sample(t),0));
 });
 await page.mouse.down();
 if(process.env.RESEARCH_DRAG_METRICS){for(let n=1;n<=36;n++){await page.mouse.move(x+dx*n/36,y+dy*n/36);await pause(16);}}
 else await page.mouse.move(x+dx,y+dy,{steps:14});
 if(process.env.RESEARCH_DRAG_METRICS)await page.evaluate(()=>{window.__dragMetrics.dragging=false;});await page.mouse.up();await settle();
 if(process.env.RESEARCH_DRAG_METRICS){const state=await page.evaluate(()=>{window.__dragMetrics.running=false;return window.__dragMetrics;}),{samples}=state;const sorted=samples.map(x=>x.dt).sort((a,b)=>a-b),metric={label,dx,dy,frames:samples.length,blankFrames:samples.filter(x=>!x.canvas).length,canvasChanges:state.canvasChanges,canvasDuringDrag:state.canvasDuringDrag,textLayerChanges:state.textLayerChanges,over50ms:samples.filter(x=>x.dt>50).length,maxFrameMs:Math.max(...sorted),p95FrameMs:sorted[Math.floor(sorted.length*.95)],maxSourceX:Math.max(...samples.map(x=>Math.abs(x.sourceX||0))),maxSourceY:Math.max(...samples.map(x=>Math.abs(x.sourceY||0))),maxTargetY:Math.max(...samples.map(x=>Math.abs(x.targetY||0))),samples};dragMetrics.push(metric);console.log('DRAG '+JSON.stringify({...metric,samples:undefined}));report();}
 const after=await handle.getAttribute('aria-valuenow'),moved=await handle.boundingBox();assert.ok(before!==null?before!==after:Math.abs(moved.x-r.x)+Math.abs(moved.y-r.y)>2,'drag must change the pane size');
 if(profiler){const {profile}=await profiler.send('Profiler.stop'),performanceAfter=await profiler.send('Performance.getMetrics');fs.writeFileSync(path.join(out,'vertical-drag.cpuprofile'),JSON.stringify(profile));const before=Object.fromEntries(performanceBefore.metrics.map(x=>[x.name,x.value])),metrics=Object.fromEntries(performanceAfter.metrics.filter(x=>/Duration|Count/.test(x.name)).map(x=>[x.name,x.value-(before[x.name]||0)])),self=new Map();for(let n=0;n<profile.samples.length;n++)self.set(profile.samples[n],(self.get(profile.samples[n])||0)+profile.timeDeltas[n]);const functions=profile.nodes.map(n=>({fn:n.callFrame.functionName,url:n.callFrame.url,line:n.callFrame.lineNumber+1,selfMs:(self.get(n.id)||0)/1000})).sort((a,b)=>b.selfMs-a.selfMs).slice(0,40);fs.writeFileSync(path.join(out,'vertical-profile-summary.json'),JSON.stringify({metrics,functions},null,2));await profiler.detach();}
}
try{
 server=await createServer({root:app,cacheDir:path.join(app,'test-results',`vite-focus-resize-${process.pid}`),configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}});page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
 await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
 await page.evaluate(async reader=>{const base='/@fs/'+reader,db=await import(base+'/lib/local-data/database.ts'),disk=await import(base+'/lib/local-data/disk-library.ts'),prefs=await import(base+'/lib/research-reading-preferences.ts');const owner='focus-resize-'+crypto.randomUUID();disk.useBrowserLibrary(owner);await prefs.updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true,sentenceHover:true});window.__resize={owner,db,prefs};},reader);
 await page.locator('nav[aria-label="阅读模式"] a[href="/research"]').click();await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'A rapid non-invasive method for fatigue detection.pdf',mimeType:'application/pdf',buffer:bytes});
 await page.locator('.rpv-continuous-pages [data-page-number="1"] .rpv-text-layer span').first().waitFor();
 targets=await page.evaluate(async({reader,base64})=>{
  const base='/@fs/'+reader,{owner,db}=window.__resize,[paper]=await db.localList(owner,'research:paper:');window.__resize.paper=paper.value.id;
  const {retainResearchTextDocument}=await import(base+'/lib/research-import-recognition.ts'),{readPdfTextContent}=await import(base+'/lib/pdf-text-content.ts'),{researchTranslationPageText}=await import(base+'/lib/research-translation-layout.ts'),{buildResearchTranslationBlocks}=await import(base+'/lib/research-translation-blocks.ts'),{buildResearchReflow}=await import(base+'/lib/research-reflow.ts'),{researchSentences}=await import(base+'/lib/research-sentence-links.ts'),cache=await import(base+'/lib/research-translation-cache.ts');
  const lease=retainResearchTextDocument(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))])),{pdf}=await lease.doc.ready,pages=[];
  for(let number=1;number<=pdf.numPages;number++){const p=await pdf.getPage(number),content=await readPdfTextContent(p);pages.push({page:number,text:researchTranslationPageText(content.items.filter(item=>'str'in item),p.view[2]-p.view[0])});}
  const built=await buildResearchTranslationBlocks(pages,pdf.numPages),identity=await(await(await import(base+'/lib/local-assist/research-client.ts')).assistResearchFetch('/api/research/translation',{headers:{'X-Reading-Owner':owner}})).json();await cache.saveResearchTranslationIdentity(owner,paper.value.id,identity);
  const blocks=built.blocks.map((block,index)=>({...block,translation:researchSentences(block.text).map((_,i)=>`研究段落${index+1}第${i+1}句：本项合成译文用于核对疲劳研究的段落位置与阅读布局，保留对应证据和测量方法。`).join(''),continuityVersion:2}));
  for(let at=0;at<blocks.length;at+=12)await cache.saveResearchTranslationCache(owner,paper.value.id,identity.cacheKey,blocks.slice(at,at+12));
  const first=await buildResearchReflow(pdf,1,[],[]);window.__resize.first=first;
  const body=first.filter(block=>block.rects.length&&block.rects.every(rect=>rect.x>.35)&&block.text.length>100);
  lease.release();window.dispatchEvent(new Event('transight-ai-connection-changed'));return {first,body,pages:pdf.numPages};
 },{reader,base64:bytes.toString('base64')});
 fs.writeFileSync(path.join(out,'first-page-blocks.json'),JSON.stringify(targets,null,2));assert.ok(targets.body.length>=3,'first page provides distinct right-column body paragraphs');
 await mode().getByRole('button',{name:'对照',exact:true}).click();await page.locator('.research-reflow-translation').first().waitFor();await settle();
 await measure('initial');await capture('initial.png');
 const [first,second,third]=targets.body;
 const hoverFrame=()=>page.locator('.rpv-paragraph-hover');
 async function hoverPoint(block,reveal=true){
  if(reveal){await source().evaluate((host,block)=>{const sheet=host.querySelector(`[data-page-number="${block.page}"]`),s=sheet.getBoundingClientRect(),v=host.getBoundingClientRect(),r=block.rects[Math.floor(block.rects.length/2)];host.scrollTop+=s.top+r.y*s.height+r.height*s.height/2-v.top-v.height/2;host.scrollLeft+=s.left+r.x*s.width+r.width*s.width/2-v.left-v.width/2;},block);await settle();}
  return source().evaluate((host,block)=>{const sheet=host.querySelector(`[data-page-number="${block.page}"]`),s=sheet.getBoundingClientRect(),r=block.rects[Math.floor(block.rects.length/2)];return{x:s.x+(r.x+r.width*.4)*s.width,y:s.y+(r.y+r.height*.5)*s.height};},block);
 }
 const still=(before,after)=>{for(const side of ['source','target'])for(const key of ['top','left'])if(before[side][key]!==undefined)assert.ok(Math.abs(before[side][key]-after[side][key])<=1,`${side} ${key} changed during hover`);assert.ok(Math.abs(before.source.page.width-after.source.page.width)<=1,'source zoom must not change during hover');};
 await check('hover: pointer draws a whole paragraph frame without scrolling or zooming either pane',async()=>{
  const point=await hoverPoint(second);await page.mouse.move(700,28);await settle();const before=await measure('hover-before');await page.mouse.move(point.x,point.y);await hoverFrame().waitFor();await pause(180);
  assert.equal(await hoverFrame().getAttribute('data-hovered-source'),second.id);assert.equal(await hoverFrame().evaluate(el=>getComputedStyle(el).pointerEvents),'none');assert.equal(await page.locator('.rpv-paragraph-focus').count(),0);still(before,await measure('hover-after'));await page.screenshot({path:path.join(out,'source-paragraph-hover.png')});
 });
 await check('hover: leaving source clears preview without creating a focused paragraph',async()=>{const before=await measure('hover-leave-before');await page.mouse.move(700,28);await hoverFrame().waitFor({state:'hidden'});still(before,await measure('hover-leave-after'));assert.equal(await page.locator('.rpv-paragraph-focus').count(),0);});
 await check('hover: touch movement and active selection do not display a mouse hover frame',async()=>{
  const point=await hoverPoint(second);await source().evaluate((el,p)=>{const target=document.elementFromPoint(p.x,p.y);target.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'touch',clientX:p.x,clientY:p.y}));},point);assert.equal(await hoverFrame().count(),0);
  await page.mouse.move(point.x,point.y);await hoverFrame().waitFor();await page.mouse.down();await page.mouse.move(point.x+50,point.y,{steps:8});await page.mouse.up();await pause(250);assert.ok(await page.evaluate(()=>getSelection()?.toString().length>0),'real mouse dragging still selects original PDF text');assert.equal(await hoverFrame().count(),0);assert.equal(await page.locator('.rpv-paragraph-focus').count(),0);await page.evaluate(()=>getSelection()?.removeAllRanges());await page.mouse.move(700,28);
 });
 await check('hover: clicking preview enters focus and moving away does not exit or reset it',async()=>{
  const point=await hoverPoint(second);await page.mouse.move(point.x,point.y);await hoverFrame().waitFor();await page.mouse.click(point.x,point.y);await settle();const before=await measure('hover-click-focus');assert.equal(before.source.id,second.id);centered(before);await page.mouse.move(700,28);await hoverFrame().waitFor({state:'hidden'});await settle();const after=await measure('hover-click-leave');assert.equal(after.source.id,second.id);still(before,after);await clickSource(second,{reveal:false});await settle();assert.equal((await measure('hover-repeat-click')).source.id,second.id);await capture('source-click-focus.png');
 });
 await check('hover: translated paragraph hover changes only decoration and clears after leaving',async()=>{
  const block=page.locator(`[data-block-id="${second.id}"]`);await block.scrollIntoViewIfNeeded();await settle();const before=await measure('target-hover-before');await block.hover();await pause(150);still(before,await measure('target-hover-after'));assert.equal((await measure('target-hover-focus')).source.id,second.id);await page.screenshot({path:path.join(out,'translated-paragraph-hover.png')});await page.mouse.move(700,28);await settle();still(before,await measure('target-hover-leave'));
 });
 if(process.env.RESEARCH_FOCUS_RESIZE_TRACE)await page.evaluate(()=>{
  const host=document.querySelector('.research-reflow-scroll'),original=host.scrollTo.bind(host);window.__focusScrollTrace=[];
  const record=(kind,args)=>{const active=host.querySelector('.research-reflow-block .is-sentence-active'),block=host.querySelector('.research-reflow-block.is-focused'),box=active?.getBoundingClientRect(),view=host.getBoundingClientRect();window.__focusScrollTrace.push({time:performance.now(),kind,args,top:host.scrollTop,id:block?.dataset.blockId,sentence:active?.dataset.sentenceId,dy:box?box.top+box.height/2-view.top-view.height/2:undefined,stack:kind==='scrollTo'?new Error().stack:undefined});if(window.__focusScrollTrace.length>1500)window.__focusScrollTrace.shift();};
  host.scrollTo=(...args)=>{record('scrollTo',args);return original(...args);};host.addEventListener('scroll',()=>record('scroll'));host.addEventListener('scrollend',()=>record('scrollend'));
 });
 await check('first-page source body click focuses its own paragraph and remains stable on repeat',async()=>{
  await clickSource(first);await settle();const a=await measure('source-body-first');if(Math.abs((a.target.sentence||a.target.block).cy-a.target.viewport.cy)>16){await pause(1000);await measure('source-body-first-late');}assert.equal(a.source.id,first.id);assert.equal(a.target.id,first.id);centered(a);
  await clickSource(first,{reveal:false});await settle();const b=await measure('source-body-repeat');assert.equal(b.source.id,first.id);assert.equal(b.target.id,first.id);for(const key of ['top','left'])assert.ok(Math.abs(a.source[key]-b.source[key])<=3,JSON.stringify({a:a.source,b:b.source}));assert.ok(Math.abs(a.source.page.width-b.source.page.width)<=2);await capture('first-body-focus.png');
 });
 await check('successive target body paragraphs center both documents without selecting metadata',async()=>{
  for(const block of [second,third,first]){await clickTarget(block);await settle();const m=await measure('target-body-'+block.id);assert.equal(m.source.id,block.id);assert.equal(m.target.id,block.id);centered(m);}
 });
 await check('rapid source then target click keeps the newest target after delayed work settles',async()=>{
  await clearFocus();await clickSource(first);await pause(30);await clickTarget(third);await settle();await pause(500);const m=await measure('rapid-source-target');assert.equal(m.source.id,third.id);assert.equal(m.target.id,third.id);centered(m);
 });
 await check('focused paragraph refits narrower and wider original panes during real divider drags',async()=>{
  await clickTarget(second);await settle();const a=await measure('before-divider');await dragDivider(-160);const b=await measure('after-divider-narrow');assert.ok(b.source.viewport.width<a.source.viewport.width-90);assert.equal(b.source.id,second.id);assert.ok(b.source.focus.width<=b.source.viewport.width-20,JSON.stringify(b.source));assert.ok(b.source.page.width<a.source.page.width-30,JSON.stringify({a:a.source,b:b.source}));centered(b);
  await dragDivider(290);const c=await measure('after-divider-wide');assert.ok(c.source.viewport.width>b.source.viewport.width+150);assert.ok(c.source.page.width>b.source.page.width+30);assert.equal(c.source.id,second.id);centered(c);await capture('resized-focus.png');
 });
 await check('AI sidebar open, resize, and close preserve and refit the focused paragraph',async()=>{
  await clickTarget(second);await settle();await page.getByRole('button',{name:'AI 助读',exact:true}).click();await page.getByRole('complementary',{name:'科研助手',exact:true}).waitFor();await settle();let m=await measure('assistant-open');assert.equal(m.source.id,second.id);assert.ok(m.source.focus.width<=m.source.viewport.width-16);centered(m);
  await dragDivider(-100,0,'调整科研助手宽度');m=await measure('assistant-resized');assert.equal(m.source.id,second.id);assert.ok(m.source.focus.width<=m.source.viewport.width-16);centered(m);
  await dragDivider(-60);m=await measure('three-pane-divider');assert.equal(m.source.id,second.id);assert.ok(m.source.focus.width<=m.source.viewport.width-16);centered(m);
  await page.getByRole('button',{name:'AI 助读',exact:true}).click();await settle();m=await measure('assistant-closed');assert.equal(m.source.id,second.id);centered(m);
 });
 await check('vertical comparison keeps source and target centered while divider height changes',async()=>{
  const assistant=page.getByRole('button',{name:'AI 助读',exact:true});if(await assistant.getAttribute('aria-pressed')==='true')await assistant.click();
  await page.getByRole('button',{name:'上下排列',exact:true}).click();await settle();await clickTarget(second);await settle();let m=await measure('vertical-focus');assert.equal(m.source.id,second.id);centered(m);
  const beforeHeight=m.source.viewport.height;await dragDivider(0,100,'调整双文档高度');m=await measure('vertical-resized');assert.ok(m.source.viewport.height>beforeHeight+70,'source pane actually grew vertically');assert.equal(m.source.id,second.id);centered(m);await capture('vertical-focus.png');
  await page.getByRole('button',{name:'左右排列',exact:true}).click();await settle();
 });
 await check('ordinary unfocused fit-width reading adapts after divider and assistant changes',async()=>{
  if(await page.getByRole('button',{name:'左右排列',exact:true}).isVisible())await page.getByRole('button',{name:'左右排列',exact:true}).click();await clearFocus();
  await mode().getByRole('button',{name:'原文',exact:true}).click();await page.getByRole('button',{name:'论文适应宽度',exact:true}).click();await mode().getByRole('button',{name:'对照',exact:true}).click();await settle();
  const a=await measure('ordinary-fit-before');await dragDivider(-130);const b=await measure('ordinary-fit-narrow');assert.ok(!b.source.focus);assert.ok(b.source.viewport.width<a.source.viewport.width-60);assert.ok(b.source.page.width<=b.source.viewport.width+2&&b.source.page.width>=b.source.viewport.width-45,JSON.stringify(b.source));assert.ok(b.source.page.width<a.source.page.width-50);
  await page.getByRole('button',{name:'AI 助读',exact:true}).click();await settle();const c=await measure('ordinary-fit-assistant');assert.ok(c.source.page.width<=c.source.viewport.width+2&&c.source.page.width>=c.source.viewport.width-45,JSON.stringify(c.source));
 });
 if(process.env.RESEARCH_DRAG_METRICS)await check('assistant keyboard width controls and pointer cancellation release live resize state',async()=>{
  if(await page.getByRole('button',{name:'AI 助读',exact:true}).getAttribute('aria-pressed')!=='true')await page.getByRole('button',{name:'AI 助读',exact:true}).click();
  await clickTarget(second);await settle();
  const handle=page.getByRole('separator',{name:'调整科研助手宽度',exact:true});await handle.focus();await page.keyboard.press('Home');await settle();const home=Number(await handle.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowLeft');await settle();assert.equal(Number(await handle.getAttribute('aria-valuenow')),home+20);centered(await measure('assistant-keyboard-left'));
  await page.keyboard.press('Home');await settle();assert.equal(Number(await handle.getAttribute('aria-valuenow')),home);
  const r=await handle.boundingBox();await page.evaluate(()=>{window.addEventListener('pointerdown',event=>{window.__cancelDragPointer=event.pointerId;},{once:true});});
  await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.mouse.move(r.x-40,r.y+r.height/2,{steps:8});
  await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:window.__cancelDragPointer,bubbles:true})));await page.mouse.up();await settle();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.readerPanelResizing),undefined);assert.equal(await page.evaluate(()=>document.body.style.cursor),'');
  const stopped=await handle.getAttribute('aria-valuenow');await page.mouse.move(600,500);await pause(60);assert.equal(await handle.getAttribute('aria-valuenow'),stopped);centered(await measure('assistant-drag-cancelled'));
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(failures,[]);const result=JSON.parse(fs.readFileSync(path.join(out,'report.json'),'utf8'));result.status='PASS';fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2));
}catch(error){if(!failures.length)failures.push({name:'setup-or-global',error:String(error.stack||error)});report();await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw error;}finally{await browser?.close();await server?.close();}
