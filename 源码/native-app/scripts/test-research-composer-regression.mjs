// Real research UI in an isolated library. Only AI transport/status are synthetic.
// This test never opens the user's preview or invokes a paid model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchFiguresSample} from './preview/research-figures-sample.mjs';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const out=path.resolve(process.env.RESEARCH_COMPOSER_OUT||path.join(app,'../../.impeccable/review/research-model-status-hover-20261127/legacy-chat'));
fs.mkdirSync(out,{recursive:true});
const model={id:'gpt-synthetic-regression',name:'Synthetic GPT',vision:true,efforts:['low','medium','high','xhigh']};
const checks=[],errors=[],external=[];
let browser,page;
const mock={name:'isolated-research-composer-provider',enforce:'pre',transform(code,id){
  const normalized=id.replaceAll('\\','/');
  if(normalized.endsWith('/local-assist/transport.ts')){
    const marker='const task = String(payload.task);';assert.ok(code.includes(marker));
    return code.replace(marker,marker+`if(task.startsWith('research'))return window.syntheticResearchProvider(payload,init.signal);`);
  }
  if(normalized.endsWith('/src/provider-ipc.ts')){
    const line=/export const providerAgentStatus=[^\n]+/;
    assert.ok(line.test(code));
    return code.replace(line,`export const providerAgentStatus=async(kind:string,model?:string)=>{window.__statusCalls=(window.__statusCalls||0)+1;await new Promise(resolve=>setTimeout(resolve,180));return {installed:true,authenticated:true,models:[${JSON.stringify(model)}]};};`);
  }
}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(app,'test-results','vite-chat-regression-'+process.pid),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
async function capture(name){await page.mouse.move(700,20);await page.screenshot({path:path.join(out,name+'.png')});}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1399,height:893},reducedMotion:'reduce'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await context.addInitScript(model=>{
    if(!localStorage.getItem('daguan:device-ai-connections:v2'))localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:model.id,vision:true,jsonMode:false,reasoningEffort:'default'}]}));
    window.__researchCalls=[];window.__statusCalls=0;window.__replyMode='waiting';
    window.syntheticResearchProvider=(payload,signal)=>{
      window.__researchCalls.push(payload);
      if(payload.task==='research-identity')return Response.json({cacheKey:'synthetic-composer',model:model.id});
      if(!['research','research-vision'].includes(payload.task))throw new Error('Unexpected test task '+payload.task);
      const question=payload.input.question;
      return new Promise((resolve,reject)=>{
        const finish=kind=>kind==='error'?resolve(Response.json({error:'合成失败，请重试。'},{status:503})):resolve(Response.json({result:{title:'合成回答',answer:'对应问题：'+question,sections:[],citedPages:[1],scope:'PDF 第 1 页图表区域 · 论文节选、用户选文 · 非全文审阅'}}));
        window.__releaseReply=finish;
        if(signal?.aborted)return reject(new DOMException('Aborted','AbortError'));
        signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
        if(window.__replyMode!=='waiting')finish(window.__replyMode);
      });
    };
  },model);
  page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  const paper=await page.evaluate(async({reader,pdf})=>{
    const base='/@fs/'+reader+'/lib/',{importResearchPaper}=await import(base+'research-storage.ts'),{saveResearchGuide}=await import(base+'research-guide-store.ts'),{useBrowserLibrary}=await import(base+'local-data/disk-library.ts'),{updateResearchReadingPreferences}=await import(base+'research-reading-preferences.ts');
    const owner='composer-regression-'+crypto.randomUUID();
    const paper=await importResearchPaper(owner,new File([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],'Research figures.pdf',{type:'application/pdf'}));
    await updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true});
    await saveResearchGuide(owner,paper.id,{version:1,pageCount:3,hasText:true,scannedPages:[],visionPages:[1,2,3],figures:[{id:'synthetic-figure-1',kind:'figure',label:'Fig. 1',caption:'Response in treated cells after twelve hours.',page:1,region:{x:.08,y:.20,width:.25,height:.21},references:[{page:2,text:'Figure 1 shows the difference between groups.'}]}],overview:null},new AbortController().signal);
    useBrowserLibrary(owner);window.__fixture={owner,id:paper.id};return paper.id;
  },{reader,pdf:researchFiguresSample()});
  await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();await page.locator('.research-shelf-open').filter({visible:true}).first().click();
  await page.locator('.rpv-text-layer span').first().waitFor();await button('AI 助读').click();
  await page.getByRole('tab',{name:'问答',exact:true}).click();
  const panel=page.getByRole('tabpanel').filter({visible:true}),input=page.getByRole('textbox',{name:'向科研助手提问',exact:true}),composer=page.locator('.research-question-form');
  const reasoning=page.getByRole('slider',{name:'AI 推理强度',exact:true});
  await button('模型与推理强度').click();await page.waitForFunction(()=>document.querySelector('[role="slider"][aria-label="AI 推理强度"]')?.getAttribute('aria-valuemax')==='4');
  await reasoning.focus();await page.keyboard.press('End');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('daguan:device-ai-connections:v2')).connections[0].reasoningEffort),'high');
  assert.ok(await page.evaluate(()=>window.__statusCalls)>0);checks.push('cold ChatGPT catalog loads actual model effort options and persists selection');

  async function attachBoth(){
    await button('选择图表').click();await button('查看 Fig. 1 · 第 1 页').click();await button('移除附图').waitFor();
    await page.locator('.rpv-text-layer span').filter({hasText:'Figure 1 shows'}).first().evaluate(span=>{const range=document.createRange();range.selectNodeContents(span);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));});
    await page.locator('.composer-quote').getByRole('button',{name:'引用',exact:true}).click();await page.locator('.composer-quote[aria-label="本次提问引用"]').waitFor();
  }
  async function send(text){const n=await page.evaluate(()=>window.__researchCalls.length);await input.fill(text);await button('发送').click();await page.waitForFunction(n=>window.__researchCalls.length>n,n);}
  async function release(kind='success'){await page.evaluate(kind=>window.__releaseReply(kind),kind);await button('发送').waitFor();await pause(120);}
  async function emptyDraft(){assert.equal(await input.inputValue(),'');assert.equal(await button('移除附图').count(),0);assert.equal(await page.locator('.composer-quote').count(),0);}
  await attachBoth();await send('这段选文与图表有什么联系？');await emptyDraft();
  assert.equal(await panel.locator('.research-user-turn').filter({hasText:'这段选文与图表有什么联系？'}).count(),1);
  await input.fill('继续写的新草稿');await release();assert.equal(await input.inputValue(),'继续写的新草稿');
  const turn=panel.locator('.research-user-turn').filter({hasText:'这段选文与图表有什么联系？'});
  assert.equal(await turn.locator('.research-image-message-sources button').count(),1);assert.equal(await turn.locator('.research-turn-excerpt').count(),1);
  const geometry=await turn.evaluate(el=>{const box=x=>{const r=x.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};};return {group:box(el),question:box(el.querySelector('.research-user-message')),image:box(el.querySelector('.research-image-message-sources')),quote:box(el.querySelector('.research-turn-excerpt'))};});
  assert.ok(geometry.image.top>=geometry.question.bottom-1);assert.ok(geometry.quote.top>=geometry.image.bottom-1);assert.ok(Math.abs(geometry.image.right-geometry.question.right)<=2);assert.ok(Math.abs(geometry.quote.right-geometry.question.right)<=2);
  assert.equal(await panel.locator('small.research-scope').count(),0);assert.equal(await panel.getByText('PDF 第 1 页图表区域 · 论文节选、用户选文 · 非全文审阅',{exact:true}).count(),0);
  const call=await page.evaluate(()=>window.__researchCalls.find(x=>x.input?.question==='这段选文与图表有什么联系？'));assert.ok(call.input.selection?.text);assert.ok(call.input.image?.region);
  await capture('sent-attachments-right');checks.push('send snapshots both attachments, clears draft immediately, groups them below user bubble and preserves a newer draft');checks.push('answer scope footer is absent');

  await input.fill('');await attachBoth();await send('失败时应恢复');await emptyDraft();await release('error');assert.equal(await input.inputValue(),'失败时应恢复');await button('移除附图').waitFor();await page.locator('.composer-quote[aria-label="本次提问引用"]').waitFor();checks.push('failed request restores an untouched empty composer with attachments');
  await send('取消时应恢复');await emptyDraft();await button('停止回答').click();await button('发送').waitFor();assert.equal(await input.inputValue(),'取消时应恢复');await button('移除附图').waitFor();await page.locator('.composer-quote[aria-label="本次提问引用"]').waitFor();checks.push('cancelled request restores an untouched empty composer with attachments');
  await send('失败时不能覆盖下一条草稿');await input.fill('下一条草稿保留');await release('error');assert.equal(await input.inputValue(),'下一条草稿保留');await panel.locator('.research-user-turn').filter({hasText:'失败时不能覆盖下一条草稿'}).waitFor();checks.push('failure preserves a new draft and retains original submission in history');
  await capture('failure-preserves-draft');
  await input.fill('');await attachBoth();await send('刷新时保留尚未完成的提问');await emptyDraft();await pause(650);await page.reload();await input.waitFor();
  const interrupted=panel.locator('.research-chat-turn').filter({hasText:'刷新时保留尚未完成的提问'});await interrupted.waitFor();assert.equal(await interrupted.locator('.research-user-turn .research-image-message-sources button').count(),1);assert.equal(await interrupted.locator('.research-turn-excerpt').count(),1);await interrupted.getByText('已取消',{exact:true}).waitFor();
  await button('模型与推理强度').click();await page.waitForFunction(()=>document.querySelector('[role="slider"][aria-label="AI 推理强度"]')?.getAttribute('aria-valuemax')==='4');assert.equal(await reasoning.getAttribute('aria-valuetext'),'高');await page.keyboard.press('Escape');checks.push('reload retains interrupted user turn and attachments, resets pending state, and restores selected effort');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',paper,checks,geometry,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' research composer checks');
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,failure:String(error.stack||error)},null,2));throw error;}finally{await browser?.close();await server.close();}
