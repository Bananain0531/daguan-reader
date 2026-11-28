// Real PDF + old cached canonical blocks, with a new isolated browser library.
// This exercises the actual Notes UI; every model call is rejected.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchPreviewSample} from './preview/research-sample.mjs';
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/'),root=path.resolve(app,'../..');
const fixtures=path.join(root,'.build-cache/research-author-layout-20261127'),data=JSON.parse(fs.readFileSync(path.join(fixtures,'attention-all-pages.json'),'utf8'));
const pdf=fs.readFileSync(path.join(fixtures,'attention-is-all-you-need-v7.pdf')).toString('base64'),blocks=data.pages.flatMap(p=>p.blocks);
const notes=[data.pages[0].derived.find(b=>b.text.includes('aidan@cs.toronto.edu')),data.pages[4].derived.find(b=>b.text.startsWith('and queries come from'))].map((block,index)=>{assert.ok(block);return {id:'alignment-note-'+index,page:block.page,quote:block.text,content:'定位测试 '+index,createdAt:Date.now()+index,segments:[{page:block.page,text:block.text,rects:block.rects}]};});
// The same source-aligned cached Chinese fragments used by the continuity UI
// regression: the second bullet crosses canonical blocks 28 and 29.
const alignedTranslations={
  27:'• 在“编码器—解码器注意力”层中，查询来自解码器的前一层，',
  28:'而记忆键和值来自编码器的输出。这使解码器中的每个位置能够关注输入序列中的所有位置。这模拟了序列到序列模型中典型的编码器—解码器注意力机制。\n• 编码器包含自注意力层。在自注意力层中，所有键、值',
  29:'和查询均来自同一位置，在这里即编码器前一层的输出。编码器中的每个位置都可以关注前一层中的所有位置。\n• 类似地，解码器中的自注意力层允许解码器中的每个位置关注',
  30:'解码器中截至当前位置的所有位置。为保留自回归性质，需要阻止向左的信息流。实现方法是在缩放点积注意力内部，将 softmax 输入中对应非法连接的值设为负无穷。参见图2。',
};
const identity={model:'synthetic-note-model',providerRevision:'isolated',cacheKey:'research-translation-v1:'+'7'.repeat(64)};
const out=path.join(root,'.impeccable/review/research-note-alignment-20261127');fs.mkdirSync(out,{recursive:true});
const errors=[],external=[],checks=[],geometry=[];
const mock={name:'note-alignment-fixture',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/');if(file.endsWith('/local-assist/transport.ts'))return code.replace('const task = String(payload.task);',`const task = String(payload.task);if(task.startsWith('research'))return window.noteFixtureProvider(payload);`);if(file.endsWith('/src/provider-ipc.ts'))return code.replace(/export const providerAgentStatus=[^\n]+/,`export const providerAgentStatus=async()=>({installed:true,authenticated:true,models:[{id:'synthetic-note-model',name:'Synthetic',vision:true,efforts:['low','medium','high']}]});`);}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser,page;const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
async function capture(name){await page.mouse.move(12,12);await pause(150);await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
async function position(){return page.evaluate(()=>({source:document.querySelector('.rpv-continuous-viewport')?.scrollTop,translation:document.querySelector('.research-reflow-scroll')?.scrollTop,mode:document.querySelector('[aria-label="科研阅读显示模式"] [aria-pressed="true"]')?.textContent}));}
async function locate(index){
  const panel=page.getByRole('complementary',{name:'科研笔记与书签'});
  if(!await panel.isVisible())await button('阅读笔记').click();
  if(await panel.getByRole('button',{name:'返回列表',exact:true}).isVisible())await panel.getByRole('button',{name:'返回列表',exact:true}).click();
  await panel.locator('.panel-record-row').filter({hasText:'定位测试 '+index}).click();await panel.getByRole('button',{name:'查看原文',exact:true}).click();
  await button('返回原页').waitFor();
}
async function expectHints(label){
  const source=page.locator('.rpv-location-hint'),target=page.locator('.research-reflow-block.is-location-target');
  await source.waitFor({state:'attached'});await target.waitFor({state:'attached'});assert.equal(await source.count(),1);assert.equal(await target.count(),1);
  if(await target.getAttribute('data-block-page')==='5'){const chinese=await target.locator('.research-reflow-translation').innerText();assert.match(chinese,/编码器包含自注意力层/);assert.match(chinese,/键、值\s*和查询均来自同一位置/);assert.ok(!chinese.includes('类似地'));assert.equal(await target.locator('.research-reflow-status').count(),0);}
  const styles=await target.evaluate(node=>{const style=getComputedStyle(node),before=node.getBoundingClientRect().toJSON();node.classList.remove('is-location-target');const plain=node.getBoundingClientRect().toJSON();node.classList.add('is-location-target');return {background:style.backgroundColor,shadow:style.boxShadow,before,plain};});
  assert.notEqual(styles.background,'rgba(0, 0, 0, 0)');assert.notEqual(styles.shadow,'none');assert.deepEqual(styles.before,styles.plain,label+': hint must not change layout');
  assert.notEqual(await source.evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.equal(await source.evaluate(node=>getComputedStyle(node).pointerEvents),'none');
}
async function expectNoHints(){assert.equal(await page.locator('.rpv-location-hint,.research-reflow-block.is-location-target').count(),0);}
async function expectAligned(index,label){
  const note=notes[index];
  const metrics=()=>page.evaluate(async({reader,note})=>{
    const host=document.querySelector('.research-reflow-scroll');if(!host)return null;
    const sheet=host.querySelector(`[data-reflow-page="${note.page}"]`);if(!sheet||sheet.dataset.ready!=='true')return null;
    const {researchReflowLocation}=await import('/@fs/'+reader+'/lib/research-reflow-location.ts');
    const {buildResearchReflow}=await import('/@fs/'+reader+'/lib/research-reflow.ts');
    const resolved=researchReflowLocation(await buildResearchReflow(window.noteFixturePdf,note.page,[],[]),note.segments[0].rects[0]);
    const blocks=[...sheet.querySelectorAll('[data-block-id]')];
    const block=blocks.find(node=>node.dataset.blockId===resolved.blockId)||blocks.find(node=>(node.dataset.blockParts||'').split(' ').includes(resolved.blockId));if(!block)return null;
    const bounds=block.getBoundingClientRect(),view=host.getBoundingClientRect();
    const desired=bounds.top+resolved.fraction*block.clientHeight-view.top;
    return {target:resolved.blockId,fraction:resolved.fraction,delta:desired-host.clientHeight/2,top:bounds.top-view.top,bottom:bounds.bottom-view.top,height:host.clientHeight};
  },{reader,note});
  let found;for(let i=0;i<40;i++){found=await metrics();if(found&&Math.abs(found.delta)<45)break;await pause(150);}
  geometry.push({label,...found});assert.ok(found&&Math.abs(found.delta)<45,label+': translated selection must be centered '+JSON.stringify(found));
}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1399,height:893}});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await context.addInitScript(identity=>{localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:identity.model,vision:true,jsonMode:false,reasoningEffort:'default'}]}));window.noteCalls=[];window.noteFixtureProvider=payload=>{if(payload.task==='research-identity')return Response.json(identity);window.noteCalls.push(payload.task);throw new Error('Model calls forbidden');};},identity);
  page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  await page.evaluate(async({reader,pdf,blocks,notes,identity,alignedTranslations})=>{
    const base='/@fs/'+reader+'/lib/',storage=await import(base+'research-storage.ts'),{useBrowserLibrary}=await import(base+'local-data/disk-library.ts'),{updateResearchReadingPreferences}=await import(base+'research-reading-preferences.ts'),cache=await import(base+'research-translation-cache.ts');
    const owner='notes-alignment-'+crypto.randomUUID(),bytes=Uint8Array.from(atob(pdf),c=>c.charCodeAt(0)),paper=await storage.importResearchPaper(owner,new File([bytes],'Attention note alignment.pdf',{type:'application/pdf'}));
    for(let at=0;at<blocks.length;at+=12)await cache.saveResearchTranslationCache(owner,paper.id,identity.cacheKey,blocks.slice(at,at+12).map(block=>({...block,translation:block.page===5&&alignedTranslations[block.index]||'第 '+block.page+' 页第 '+block.index+' 段。'+('本段为本地导航测试的合成中文内容，保留对应原文位置。').repeat(Math.max(1,Math.min(12,Math.ceil(block.text.length/100)))),continuityVersion:2})));
    const highlights=[{id:'preserved-blue-note',color:'blue',quote:notes[1].quote,segments:notes[1].segments,createdAt:Date.now()}];
    await cache.saveResearchTranslationIdentity(owner,paper.id,identity);await storage.updateResearchPaper(owner,paper.id,{page:1,pageCount:15,notes,highlights});await updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true,sentenceHover:true,fontSize:18,lineHeight:1.7});
    window.noteFixtureOwner=owner;window.noteRecordState=async()=>{const saved=await storage.getResearchPaper(owner,paper.id),raw=await storage.readResearchFile(owner,paper.id),rows=await cache.loadResearchTranslationCache(owner,paper.id,identity.cacheKey);rows.sort((a,b)=>a.page-b.page||a.index-b.index);return {notes:saved.notes,highlights:saved.highlights,rows,hash:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await raw.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('')};};window.noteRecordBefore=await window.noteRecordState();
    const pdfjs=await import('/@fs/'+reader+'/node_modules/pdfjs-dist/legacy/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/@fs/'+reader+'/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';window.noteFixturePdf=await pdfjs.getDocument({data:bytes.slice()}).promise;useBrowserLibrary(owner);
  },{reader,pdf,blocks,notes,identity,alignedTranslations});
  await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();await page.locator('.research-shelf-open:visible').first().click();await page.locator('.rpv-text-layer span').first().waitFor();await button('对照').click();await page.locator('.research-reflow-translation').first().waitFor();
  await button('阅读笔记').click();await pause(700);const start=await position();
  await locate(0);await expectAligned(0,'same-page grouped author note');await expectHints('same-page note');await pause(6800);await expectHints('persistent note cue');await capture('same-page-note');checks.push('same-page grouped note has persistent source and target shading without layout changes');
  await button('返回原页').click();await pause(1000);await expectNoHints();const restored=await position();assert.ok(Math.abs(restored.translation-start.translation)<45,'return restores translated reading position');checks.push('return restores both-pane position and clears both temporary cues');
  const originalAuthor=page.locator('.rpv-text-layer span').filter({hasText:/^Aidan N\. Gomez$/}).first();await originalAuthor.scrollIntoViewIfNeeded();await originalAuthor.click();await button('退出段落聚焦').waitFor();await pause(350);
  await locate(1);await expectAligned(1,'cross-page body note');await expectHints('cross-page three-column note');assert.equal(await button('退出段落聚焦').count(),0);assert.ok(await page.locator('.rpv-saved-highlights [data-color="blue"]').count()>0);await capture('cross-page-note');checks.push('cross-page three-column note shades both correct paragraphs, keeps existing blue marks, and leaves focus unlocked');
  const bounds=await page.locator('.research-reflow-scroll').boundingBox();await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.wheel(0,70);await pause(400);await expectHints('wheel preserves target cue');checks.push('ordinary wheel scrolling keeps both location cues visible');
  await page.evaluate(async reader=>{const {applyReadingAppearance}=await import('/@fs/'+reader+'/lib/reading-appearance.ts');applyReadingAppearance('dark',true);},reader);await expectHints('dark appearance');await capture('cross-page-note-dark');await page.evaluate(async reader=>{const {applyReadingAppearance}=await import('/@fs/'+reader+'/lib/reading-appearance.ts');applyReadingAppearance('light',true);},reader);checks.push('source and target cues remain distinct in light and dark appearances');
  const target=page.locator('.research-reflow-block.is-location-target');await target.click();await pause(300);await expectNoHints();checks.push('actively selecting a reading paragraph clears both temporary location cues');
  await button('返回原页').click();await pause(700);await button('重排').click();await pause(500);await locate(1);await expectAligned(1,'reflow body note');await expectHints('reflow note');assert.equal((await position()).mode,'重排');checks.push('reflow note keeps mode and shades the precise target');
  await button('返回原页').click();await pause(500);await button('译文').click();await pause(500);await locate(1);await expectAligned(1,'translation body note');await expectHints('translation-only note');assert.equal((await position()).mode,'译文');checks.push('translation-only note keeps mode and shades the precise target');
  await capture('translation-note');await button('确认跳转此页').click();await pause(400);await expectNoHints();checks.push('confirming the visit clears temporary cues without writing persistent highlights');
  await locate(1);await expectHints('before changing document');await page.evaluate(async({reader,pdf})=>{const storage=await import('/@fs/'+reader+'/lib/research-storage.ts');const paper=await storage.importResearchPaper(window.noteFixtureOwner,new File([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],'Other note test.pdf',{type:'application/pdf'}));await storage.updateResearchPaper(window.noteFixtureOwner,paper.id,{userTitle:'Other note test'});},{reader,pdf:researchPreviewSample().pdf});await button('返回文献库').click();await button('阅读 Other note test').click();await page.locator('.rpv-text-layer span').first().waitFor();await expectNoHints();checks.push('changing to a different paper leaves no stale location cue');
  assert.deepEqual(await page.evaluate(()=>window.noteRecordState()),await page.evaluate(()=>window.noteRecordBefore));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(await page.evaluate(()=>window.noteCalls),[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,geometry,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' real PDF note-navigation UI checks');
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,geometry,errors,external,failure:String(error.stack||error)},null,2));throw error;}finally{await browser?.close();await server.close();}
