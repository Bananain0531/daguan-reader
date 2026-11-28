// Isolated real research UI; provider activity and answers are synthetic.
// No user library, authenticated browser profile, or real model is accessed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchFiguresSample} from './preview/research-figures-sample.mjs';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const out=path.resolve(app,'../../.impeccable/review/research-activity-20261127/ui');
fs.mkdirSync(out,{recursive:true});
const model={id:'gpt-synthetic-activity',name:'Synthetic GPT',vision:true,efforts:['low','medium','high','xhigh']};
const checks=[],errors=[],external=[],geometry=[];
let browser,page;
const mock={name:'isolated-research-activity-provider',enforce:'pre',transform(code,id){
  const file=id.replaceAll('\\','/');
  if(file.endsWith('/local-assist/transport.ts')){
    const marker='const task = String(payload.task);';assert.ok(code.includes(marker));
    return code.replace(marker,marker+`if(task.startsWith('research'))return window.syntheticResearchProvider(payload,init.signal,onActivity);`);
  }
  if(file.endsWith('/src/provider-ipc.ts')){
    const line=/export const providerAgentStatus=[^\n]+/;assert.ok(line.test(code));
    return code.replace(line,`export const providerAgentStatus=async()=>({installed:true,authenticated:true,models:${JSON.stringify([model])}});`);
  }
}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(app,'test-results','vite-activity-'+process.pid),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
const turnFor=question=>page.locator('.research-chat-turn').filter({has:page.locator('.research-user-message').filter({hasText:question})});
const statusFor=question=>turnFor(question).locator('.research-thinking-status');
async function capture(name){await page.mouse.move(700,20);await pause(100);await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1399,height:893},reducedMotion:'no-preference'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await context.addInitScript(model=>{
    if(!localStorage.getItem('daguan:device-ai-connections:v2'))localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:model.id,vision:true,jsonMode:false,reasoningEffort:'default'}]}));
    window.__researchRequests=[];
    window.syntheticResearchProvider=(payload,signal,onActivity)=>{
      if(payload.task==='research-identity')return Response.json({cacheKey:'synthetic-activity',model:model.id});
      if(!['research','research-vision'].includes(payload.task))throw new Error('Unexpected fixture task '+payload.task);
      return new Promise((resolve,reject)=>{
        const request={payload,aborted:false,emit:event=>onActivity?.(event),finish:kind=>kind==='error'?resolve(Response.json({error:'合成失败，请重试。'},{status:503})):resolve(Response.json({result:{title:'合成回答',answer:'对应问题：'+payload.input.question,sections:[],citedPages:[],scope:'合成一般交流'}}))};
        window.__researchRequests.push(request);
        const abort=()=>{request.aborted=true;reject(new DOMException('Aborted','AbortError'));};
        if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
      });
    };
  },model);
  page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  const paper=await page.evaluate(async({reader,pdf})=>{
    const base='/@fs/'+reader+'/lib/',{importResearchPaper}=await import(base+'research-storage.ts'),{saveResearchGuide}=await import(base+'research-guide-store.ts'),{useBrowserLibrary}=await import(base+'local-data/disk-library.ts'),{updateResearchReadingPreferences}=await import(base+'research-reading-preferences.ts');
    const owner='activity-regression-'+crypto.randomUUID();
    const paper=await importResearchPaper(owner,new File([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],'Activity fixture.pdf',{type:'application/pdf'}));
    await updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true});
    await saveResearchGuide(owner,paper.id,{version:1,pageCount:3,hasText:true,scannedPages:[],visionPages:[1,2,3],figures:[{id:'synthetic-figure-1',kind:'figure',label:'Fig. 1',caption:'Response in treated cells after twelve hours.',page:1,region:{x:.08,y:.20,width:.25,height:.21},references:[{page:2,text:'Figure 1 shows the difference between groups.'}]}],overview:null},new AbortController().signal);
    useBrowserLibrary(owner);window.__fixture={owner,id:paper.id};return paper.id;
  },{reader,pdf:researchFiguresSample()});
  await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();await page.locator('.research-shelf-open').filter({visible:true}).first().click();
  await page.locator('.rpv-text-layer span').first().waitFor();await button('AI 助读').click();await page.getByRole('tab',{name:'问答',exact:true}).click();
  const input=page.getByRole('textbox',{name:'向科研助手提问',exact:true}),composer=page.locator('.research-question-form');
  async function send(question){const n=await page.evaluate(()=>window.__researchRequests.length);await input.fill(question);await button('发送').click();await page.waitForFunction(n=>window.__researchRequests.length>n,n);return n;}
  async function emit(index,event){await page.evaluate(({index,event})=>window.__researchRequests[index].emit(event),{index,event});await pause(80);}
  async function release(index,kind='success'){await page.evaluate(({index,kind})=>window.__researchRequests[index].finish(kind),{index,kind});await button('发送').waitFor();await pause(100);}
  async function detail(question){const status=statusFor(question);await status.waitFor();if(!await status.evaluate(el=>el.open))await status.locator(':scope > summary').click();return status;}
  async function assertSummary(question,text){await page.waitForFunction(({question,text})=>Array.from(document.querySelectorAll('.research-chat-turn')).some(turn=>turn.querySelector('.research-user-message')?.textContent===question&&Array.from(turn.querySelectorAll('.research-thinking-summary')).some(el=>el.textContent===text)),{question,text});}

  const first='图表与选文的关系';
  await button('选择图表').click();await button('查看 Fig. 1 · 第 1 页').click();await button('移除附图').waitFor();
  await input.fill(first);await button('发送').evaluate(el=>window.__originalSend=el);const sendBox=await button('发送').boundingBox();const firstIndex=await send(first);
  await button('停止回答').waitFor();assert.equal(await button('停止回答').evaluate(el=>el===window.__originalSend),true);const stopBox=await button('停止回答').boundingBox();assert.ok(Math.abs(sendBox.y-stopBox.y)<=2);assert.ok(Math.abs(sendBox.x+sendBox.width-stopBox.x-stopBox.width)<=2);assert.equal(await statusFor(first).getByRole('button',{name:'停止回答',exact:true}).count(),0);
  assert.equal(await input.inputValue(),'');assert.equal(await button('移除附图').count(),0);assert.equal(await page.evaluate(()=>window.__researchRequests[0].payload.task),'research-vision');checks.push('vision request clears attachments and reuses the original send control as stop');
  await emit(firstIndex,{kind:'stage',id:'reading',operation:'replace',text:'正在阅读所选图表…'});
  let status=await detail(first);assert.ok((await status.textContent()).includes('正在阅读所选图表…'));
  await emit(firstIndex,{kind:'summary',id:'public-1',operation:'append',text:'先核对图注，'});
  await emit(firstIndex,{kind:'summary',id:'public-1',operation:'append',text:'再对照选文中的条件。'});
  await assertSummary(first,'先核对图注，再对照选文中的条件。');assert.equal(await status.locator('.research-thinking-summary').count(),1);
  await emit(firstIndex,{kind:'summary',id:'public-1',operation:'replace',text:'图注与选文描述的实验条件不同。'});await assertSummary(first,'图注与选文描述的实验条件不同。');assert.equal(await status.locator('.research-thinking-summary').count(),1);
  await emit(firstIndex,{kind:'reasoning',id:'raw-private',operation:'append',text:'RAW_PRIVATE_REASONING_MUST_NOT_RENDER'});
  assert.equal(await page.locator('body').textContent().then(text=>text.includes('RAW_PRIVATE_REASONING_MUST_NOT_RENDER')),false);checks.push('expandable public summary appends and replaces by id; unsupported raw reasoning is ignored');
  assert.ok(await status.evaluate(el=>el.getAnimations({subtree:true}).length)>0);await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await status.evaluate(el=>el.getAnimations({subtree:true}).length),0);await page.emulateMedia({reducedMotion:'no-preference'});checks.push('pending model feedback respects reduced motion');
  await capture('pending-expanded');await input.fill('下一条问题的新草稿');await release(firstIndex);assert.equal(await input.inputValue(),'下一条问题的新草稿');await statusFor(first).locator(':scope > summary').getByText('思考摘要',{exact:true}).waitFor();await assertSummary(first,'图注与选文描述的实验条件不同。');assert.equal(await statusFor(first).getAttribute('data-pending'),null);checks.push('completed answer retains public summary and preserves a newer input draft');

  const cancelled='停止回答并保留新草稿',cancelIndex=await send(cancelled);await emit(cancelIndex,{kind:'summary',id:'cancel-summary',operation:'append',text:'已阅读当前问题。'});await input.fill('停止时也不要覆盖的新草稿');await button('停止回答').click();await button('发送').waitFor();assert.equal(await input.inputValue(),'停止时也不要覆盖的新草稿');assert.equal(await page.evaluate(i=>window.__researchRequests[i].aborted,cancelIndex),true);await statusFor(cancelled).locator(':scope > summary').getByText('已停止',{exact:true}).waitFor();await emit(cancelIndex,{kind:'summary',id:'late',operation:'append',text:'CANCELLED_LATE_EVENT'});assert.equal((await statusFor(cancelled).textContent()).includes('CANCELLED_LATE_EVENT'),false);checks.push('stop aborts the request, retains its existing summary, and rejects late events without replacing a new draft');

  const switched='会话隔离期间的提问',switchIndex=await send(switched);await emit(switchIndex,{kind:'summary',id:'switch-summary',operation:'append',text:'仅属于第一段对话。'});await button('新建对话').click();assert.equal(await page.locator('.research-thinking-status').count(),0);assert.equal(await input.inputValue(),'');await emit(switchIndex,{kind:'summary',id:'switch-summary',operation:'append',text:'这是后台到达的摘要。'});assert.equal((await page.locator('.research-conversation').textContent()).includes('仅属于第一段对话'),false);await page.evaluate(i=>window.__researchRequests[i].finish('success'),switchIndex);await pause(150);
  await button('切换对话').click();await button('打开对话 '+first).click();await assertSummary(switched,'仅属于第一段对话。这是后台到达的摘要。');assert.equal(await statusFor(switched).getAttribute('data-pending'),null);checks.push('background activity remains bound to its original conversation and completes there');
  await pause(750);await page.reload();await input.waitFor();await detail(first);await assertSummary(first,'图注与选文描述的实验条件不同。');await detail(switched);await assertSummary(switched,'仅属于第一段对话。这是后台到达的摘要。');assert.equal(await page.locator('.research-thinking-status[data-pending]').count(),0);checks.push('completed summaries survive library persistence and page reload');await capture('completed-restored');

  const noSummary='没有公开摘要时只显示真实阶段',emptyIndex=await send(noSummary);await emit(emptyIndex,{kind:'stage',id:'waiting',operation:'replace',text:'正在等待模型…'});await release(emptyIndex);status=await detail(noSummary);assert.equal(await status.locator('.research-thinking-summary').count(),0);assert.ok((await status.textContent()).includes('处理记录'));checks.push('providers without public summaries show request stages without inventing reasoning');

  const failure='失败后保留处理记录',failedIndex=await send(failure);await emit(failedIndex,{kind:'stage',id:'connecting',operation:'replace',text:'已发送问题，等待服务响应。'});await release(failedIndex,'error');assert.equal(await input.inputValue(),failure);await statusFor(failure).locator(':scope > summary').getByText('处理未完成',{exact:true}).waitFor();checks.push('failed request preserves its stage record and restores an untouched draft');
  await input.fill('');
  const longQuestion='窄屏思考摘要',longIndex=await send(longQuestion);await emit(longIndex,{kind:'summary',id:'long',operation:'replace',text:'公开摘要中的长内容应自动换行。'.repeat(80)+'x'.repeat(500)});await detail(longQuestion);
  for(const theme of ['light','dark']){
    await page.evaluate(async({reader,theme})=>{const {applyReadingAppearance}=await import('/@fs/'+reader+'/lib/reading-appearance.ts');applyReadingAppearance(theme,true);},{reader,theme});
    await page.setViewportSize({width:375,height:812});await pause(200);const dimensions=await page.evaluate(()=>{const read=selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth};};return {theme:document.documentElement.dataset.appTheme,viewport:innerWidth,document:document.documentElement.scrollWidth,composer:read('.research-question-form'),status:read('.research-thinking-status[data-pending]'),details:read('.research-thinking-status[data-pending] .research-thinking-details')};});
    assert.equal(dimensions.viewport,375);assert.ok(dimensions.document<=375);for(const key of ['composer','status','details'])assert.ok(dimensions[key].scrollWidth<=dimensions[key].clientWidth+1,key+' should not overflow');assert.ok(dimensions.status.x>=0&&dimensions.status.x+dimensions.status.width<=375);geometry.push(dimensions);await capture('mobile-'+theme);
  }
  await button('停止回答').click();await button('发送').waitFor();checks.push('375px light/dark activity details and composer remain inside the viewport with long content');
  await page.setViewportSize({width:1399,height:893});await capture('desktop-dark');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',paper,checks,geometry,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' research activity checks');
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,geometry,errors,external,failure:String(error.stack||error),realModelCalls:0},null,2));throw error;}finally{await browser?.close();await server.close();}
