// Real research UI in an isolated library. Only AI transport/status are synthetic.
// This test never opens the user's preview or invokes a paid model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchFiguresSample} from './preview/research-figures-sample.mjs';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const styleOnly=process.env.RESEARCH_MODEL_STYLE_ONLY==='1';
const out=path.resolve(app,'../../.impeccable/review/research-model-status-hover-20261127/'+(styleOnly?'styles':'chat'));
fs.mkdirSync(out,{recursive:true});
const model={id:'gpt-synthetic-regression',name:'Synthetic GPT',vision:true,efforts:['low','medium','high','xhigh']};
const otherModel={id:'gpt-synthetic-compact',name:'Synthetic Compact GPT',vision:false,efforts:['low','medium']};
const catalog=[model,otherModel,{id:'gpt-synthetic-fixed',name:'Synthetic Fixed GPT',vision:true,efforts:[]},...Array.from({length:9},(_,i)=>({id:'gpt-synthetic-extra-'+(i+1),name:'Synthetic Model '+(i+1),vision:true,efforts:['low','high']}))];
const checks=[],errors=[],external=[];
let browser,page;
const mock={name:'isolated-research-composer-provider',enforce:'pre',
configureServer(server){server.middlewares.use((req,res,next)=>{if(req.url?.split('?')[0]!=='/__thinking-fixture')return next();res.setHeader('Content-Type','text/html');res.end('<html><body><main id="root" style="width:280px;margin:40px"></main><script type="module" src="/__thinking-fixture.js"></script></body></html>');});},
resolveId(id){if(id==='/__thinking-fixture.js')return '\0thinking-fixture';},
load(id){if(id==='\0thinking-fixture')return `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{ResearchThinkingStatus}from'/@fs/${reader}/components/research-thinking-status.tsx';import'/@fs/${reader}/app/globals.css';function Fixture(){const[progress,set]=useState({phase:'preparing',completed:0,total:10});window.__phase=set;return React.createElement(ResearchThinkingStatus,{model:'Synthetic GPT',kind:'codex',progress,onCancel:()=>window.__phaseCancelled=true});}createRoot(document.getElementById('root')).render(React.createElement(Fixture));`;},
transform(code,id){
  const normalized=id.replaceAll('\\','/');
  if(normalized.endsWith('/local-assist/transport.ts')){
    const marker='const task = String(payload.task);';assert.ok(code.includes(marker));
    return code.replace(marker,marker+`if(task.startsWith('research'))return window.syntheticResearchProvider(payload,init.signal);`);
  }
  if(normalized.endsWith('/src/provider-ipc.ts')){
    const line=/export const providerAgentStatus=[^\n]+/;
    assert.ok(line.test(code));
    return code.replace(line,`export const providerAgentStatus=async(kind:string,model?:string)=>{window.__statusCalls=(window.__statusCalls||0)+1;await new Promise(resolve=>setTimeout(resolve,180));return {installed:true,authenticated:true,models:${JSON.stringify(catalog)}};};`);
  }
  if(normalized.endsWith('/local-assist/provider.ts')){
    const marker='export async function nativeCompletion(body: CompletionRequest, signal: AbortSignal | undefined, options: RequestOptions): Promise<Response> {';
    assert.ok(code.includes(marker));
    return code.replace(marker,marker+`window.__completionBody=body;return Response.json({synthetic:true});`);
  }
}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(app,'test-results','vite-chat-regression-'+process.pid),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
async function capture(name){await page.mouse.move(700,20);await pause(220);await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1399,height:893},reducedMotion:'no-preference',...(styleOnly?{hasTouch:true,isMobile:true}:{})});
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
  const menuButton=button('模型与推理强度'),menu=page.getByRole('dialog',{name:'模型与推理强度',exact:true});
  const reasoning=page.getByRole('slider',{name:'AI 推理强度',exact:true});
  const savedConnection=()=>page.evaluate(()=>{const state=JSON.parse(localStorage.getItem('daguan:device-ai-connections:v2'));return state.connections.find(c=>c.id===state.active);});
  async function openMenu(){if(!await menu.isVisible())await menuButton.click();await menu.waitFor();}
  async function chooseModel(name){await menu.getByRole('combobox',{name:'选择模型',exact:true}).click();await page.getByRole('option',{name,exact:true}).click();}
  if(styleOnly){
    await page.setViewportSize({width:375,height:812});await pause(300);await openMenu();await reasoning.waitFor();await pause(220);
    const geometry=await page.evaluate(()=>{const box=selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};};return {viewport:innerWidth,document:document.documentElement.scrollWidth,menu:box('.model-effort-panel'),composer:box('.research-question-form'),trigger:box('.model-effort-trigger'),model:box('.model-effort-model'),reset:box('.model-effort-heading button'),slider:box('.model-effort-slider'),input:box('.reader-chat-input')};});assert.equal(geometry.viewport,375);assert.ok(geometry.document<=375);assert.ok(geometry.menu.x>=0&&geometry.menu.x+geometry.menu.width<=375);assert.ok(geometry.composer.scrollWidth<=geometry.composer.clientWidth+1);assert.ok(geometry.trigger.height>=44);assert.ok(geometry.slider.height>=44);assert.ok(geometry.input.width>=180,'mobile text input must remain usable');assert.ok(geometry.model.height>=44);assert.ok(geometry.reset.height>=44);await capture('mobile-375-light');
    await chooseModel(otherModel.name);assert.equal((await savedConnection()).model,otherModel.id);await reasoning.focus();await page.keyboard.press('End');assert.equal((await savedConnection()).reasoningEffort,'medium');checks.push('375px touch layout has no viewport/composer overflow and supports model/effort changes');
    await page.evaluate(async reader=>{const {applyReadingAppearance}=await import('/@fs/'+reader+'/lib/reading-appearance.ts');applyReadingAppearance('dark',true);},reader);await capture('mobile-375-dark');assert.equal(await page.evaluate(()=>document.documentElement.dataset.appTheme),'dark');await menu.getByRole('combobox',{name:'选择模型',exact:true}).click();await capture('mobile-375-dark-models');await page.keyboard.press('Escape');await page.getByRole('listbox').waitFor({state:'hidden'});await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});checks.push('dark mobile menu/list remains readable and can close without closing assistant');
    await page.setViewportSize({width:1399,height:893});await pause(200);await openMenu();await capture('desktop-dark');checks.push('dark desktop combined menu remains inside viewport');assert.deepEqual(errors,[]);assert.deepEqual(external,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,geometry,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' model style checks');
  }else{
  await menuButton.focus();await page.keyboard.press('Enter');await menu.waitFor();
  await page.waitForFunction(()=>document.querySelector('[role="slider"][aria-label="AI 推理强度"]')?.getAttribute('aria-valuemax')==='4');
  assert.equal(await reasoning.getAttribute('aria-valuemin'),'0');assert.equal(await reasoning.getAttribute('aria-valuemax'),'4');
  await reasoning.focus();await page.keyboard.press('End');assert.equal((await savedConnection()).reasoningEffort,'xhigh');
  await chooseModel(otherModel.name);assert.equal((await savedConnection()).model,otherModel.id);assert.equal((await savedConnection()).vision,false);assert.equal((await savedConnection()).reasoningEffort,'default');assert.equal(await reasoning.getAttribute('aria-valuemax'),'2');
  await reasoning.focus();await page.keyboard.press('End');assert.equal((await savedConnection()).reasoningEffort,'medium');
  await chooseModel(model.name);assert.equal((await savedConnection()).reasoningEffort,'medium');assert.equal((await savedConnection()).vision,true);
  await reasoning.focus();await page.keyboard.press('ArrowRight');assert.equal((await savedConnection()).reasoningEffort,'high');
  await menu.getByRole('button',{name:'恢复默认推理强度',exact:true}).click();assert.equal((await savedConnection()).reasoningEffort,'default');
  await chooseModel(catalog[2].name);assert.equal(await reasoning.isDisabled(),true);assert.equal((await savedConnection()).reasoningEffort,'default');
  await chooseModel(model.name);await reasoning.focus();await page.keyboard.press('End');await page.keyboard.press('ArrowLeft');assert.equal((await savedConnection()).reasoningEffort,'high');
  await capture('model-effort-menu');await menu.getByRole('combobox',{name:'选择模型',exact:true}).click();await page.getByRole('option',{name:model.name,exact:true}).focus();await page.keyboard.press('End');await pause(100);const lastOption=await page.getByRole('option',{name:catalog.at(-1).name,exact:true}).boundingBox();const list=await page.getByRole('listbox').boundingBox();assert.ok(list.height<=350);assert.ok(lastOption.y>=list.y&&lastOption.y+lastOption.height<=list.y+list.height+1);await capture('model-catalog-long');await page.keyboard.press('Escape');await page.getByRole('listbox').waitFor({state:'hidden'});await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
  assert.ok(await page.evaluate(()=>window.__statusCalls)>0);checks.push('catalog models, capabilities and supported effort range update together; keyboard selection persists and unsupported effort resets');
  const completion=await page.evaluate(async reader=>{const {localProviderConfig}=await import('/@fs/'+reader+'/lib/local-assist/connection.ts');const config=await localProviderConfig(window.__fixture.owner,'research',window.__fixture.id);await config.request({model:config.model,system:'Synthetic regression',prompt:'No model invocation',images:[],thinking:config.thinking,stream:false});return window.__completionBody;},reader);assert.equal(completion.model,model.id);assert.equal(completion.connection.model,model.id);assert.equal(completion.connection.reasoningEffort,'high');checks.push('selected model and effort reach the completion request through the real provider configuration');
  const resize=page.getByRole('separator',{name:'调整科研助手宽度',exact:true});await resize.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await pause(100);
  assert.equal(await resize.getAttribute('aria-valuenow'),'320');await openMenu();const narrow=await menu.boundingBox();assert.ok(narrow.x>=0&&narrow.x+narrow.width<=1399);assert.equal(await menu.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);assert.equal(await composer.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);await capture('menu-320px-sidebar');await page.keyboard.press('Escape');checks.push('combined menu and composer remain usable in a 320px sidebar');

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
  const pending=panel.locator('.research-chat-turn').filter({hasText:'这段选文与图表有什么联系？'}),status=pending.locator('.research-thinking-status');await status.waitFor();
  const statusGeometry=await status.evaluate(el=>{const a=el.getBoundingClientRect(),b=el.previousElementSibling.getBoundingClientRect();return {top:a.top,bottom:a.bottom,height:a.height,previousBottom:b.bottom,scrollWidth:el.scrollWidth,width:el.clientWidth};});
  assert.ok(statusGeometry.top>=statusGeometry.previousBottom-1);assert.ok(statusGeometry.height<=36);assert.ok(statusGeometry.scrollWidth<=statusGeometry.width+1);assert.equal(await panel.locator('.research-ai-progress').count(),0);await status.getByRole('button',{name:'停止回答',exact:true}).waitFor();assert.match(await status.innerText(),/正在思考/);
  assert.ok(await status.evaluate(el=>el.getAnimations({subtree:true}).length)>0);await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await status.evaluate(el=>el.getAnimations({subtree:true}).length),0);await page.emulateMedia({reducedMotion:'no-preference'});
  await capture('pending-single-line');checks.push('pending status sits under its own user turn as one line with stop action and no duplicate progress block');
  await input.fill('继续写的新草稿');await release();assert.equal(await input.inputValue(),'继续写的新草稿');
  assert.equal(await panel.locator('.research-thinking-status').count(),0);
  const turn=panel.locator('.research-user-turn').filter({hasText:'这段选文与图表有什么联系？'});
  assert.equal(await turn.locator('.research-image-message-sources button').count(),1);assert.equal(await turn.locator('.research-turn-excerpt').count(),1);
  const geometry=await turn.evaluate(el=>{const box=x=>{const r=x.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};};return {group:box(el),question:box(el.querySelector('.research-user-message')),image:box(el.querySelector('.research-image-message-sources')),quote:box(el.querySelector('.research-turn-excerpt'))};});
  assert.ok(geometry.image.top>=geometry.question.bottom-1);assert.ok(geometry.quote.top>=geometry.image.bottom-1);assert.ok(Math.abs(geometry.image.right-geometry.question.right)<=2);assert.ok(Math.abs(geometry.quote.right-geometry.question.right)<=2);
  assert.equal(await panel.locator('small.research-scope').count(),0);assert.equal(await panel.getByText('PDF 第 1 页图表区域 · 论文节选、用户选文 · 非全文审阅',{exact:true}).count(),0);
  const call=await page.evaluate(()=>window.__researchCalls.find(x=>x.input?.question==='这段选文与图表有什么联系？'));assert.ok(call.input.selection?.text);assert.ok(call.input.image?.region);
  await capture('sent-attachments-right');checks.push('send snapshots both attachments, clears draft immediately, groups them below user bubble and preserves a newer draft');checks.push('answer scope footer is absent');

  await input.fill('');await attachBoth();await send('失败时应恢复');await emptyDraft();await release('error');assert.equal(await input.inputValue(),'失败时应恢复');await button('移除附图').waitFor();await page.locator('.composer-quote[aria-label="本次提问引用"]').waitFor();checks.push('failed request restores an untouched empty composer with attachments');
  await send('取消时应恢复');await emptyDraft();await button('停止回答').click();await button('发送').waitFor();assert.equal(await input.inputValue(),'取消时应恢复');await button('移除附图').waitFor();await page.locator('.composer-quote[aria-label="本次提问引用"]').waitFor();assert.equal(await panel.locator('.research-thinking-status').count(),0);checks.push('cancelled request removes pending status and restores an untouched empty composer with attachments');
  await send('失败时不能覆盖下一条草稿');await input.fill('下一条草稿保留');await release('error');assert.equal(await input.inputValue(),'下一条草稿保留');await panel.locator('.research-user-turn').filter({hasText:'失败时不能覆盖下一条草稿'}).waitFor();checks.push('failure preserves a new draft and retains original submission in history');
  assert.equal(await panel.locator('.research-thinking-status').count(),0);await capture('failure-preserves-draft');
  await send('会话切换期间的等待问题');await panel.locator('.research-thinking-status').waitFor();await button('新建对话').click();assert.equal(await panel.locator('.research-thinking-status').count(),0);assert.equal(await input.inputValue(),'');await button('切换对话').click();await button('打开对话 这段选文与图表有什么联系？').click();await panel.locator('.research-thinking-status').waitFor();await release();assert.equal(await panel.locator('.research-thinking-status').count(),0);checks.push('pending animation respects reduced motion, remains scoped to its conversation and disappears on completion');
  await input.fill('');await attachBoth();await send('刷新时保留尚未完成的提问');await emptyDraft();await pause(650);await page.reload();await input.waitFor();
  const interrupted=panel.locator('.research-chat-turn').filter({hasText:'刷新时保留尚未完成的提问'});await interrupted.waitFor();assert.equal(await interrupted.locator('.research-user-turn .research-image-message-sources button').count(),1);assert.equal(await interrupted.locator('.research-turn-excerpt').count(),1);await interrupted.getByText('已取消',{exact:true}).waitFor();
  await openMenu();await page.waitForFunction(()=>document.querySelector('[role="slider"][aria-label="AI 推理强度"]')?.getAttribute('aria-valuemax')==='4');assert.equal((await savedConnection()).reasoningEffort,'high');assert.equal(await reasoning.getAttribute('aria-valuetext'),'高');await page.keyboard.press('Escape');checks.push('reload retains interrupted user turn and attachments, resets pending state, and restores selected model effort');
  await page.goto(origin+'/__thinking-fixture');await page.getByRole('status',{name:/Synthetic GPT：正在准备文献/}).waitFor();assert.equal(await page.locator('.research-thinking-status').getAttribute('data-phase'),'reading');await page.evaluate(()=>window.__phase({phase:'reading',completed:3,total:10}));await page.getByRole('status',{name:/正在阅读文献…3 \/ 10 页/}).waitFor();await capture('reading-single-line');assert.ok((await page.locator('.research-thinking-status').boundingBox()).height<=36);await page.evaluate(()=>window.__phase(undefined));await page.getByRole('status',{name:/Synthetic GPT：正在思考/}).waitFor();assert.equal(await page.locator('.research-thinking-pages').count(),0);await button('停止回答').click();assert.equal(await page.evaluate(()=>window.__phaseCancelled),true);checks.push('preparing, reading-page progress and thinking states remain one line and expose a working stop action');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',paper,checks,geometry,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' research composer checks');
  }
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,failure:String(error.stack||error)},null,2));throw error;}finally{await browser?.close();await server.close();}
