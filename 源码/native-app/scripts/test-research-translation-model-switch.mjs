// Exercise the real reader and model menu with isolated storage and synthetic
// identities. Translation text is seeded locally; generation is forbidden.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {researchFiguresSample} from './preview/research-figures-sample.mjs';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const out=path.resolve(app,'../../.impeccable/review/translation-model-switch-20261127');
fs.mkdirSync(out,{recursive:true});
const models=[{id:'model-a',name:'Synthetic A',vision:true,efforts:['low','medium','high']},{id:'model-b',name:'Synthetic B',vision:true,efforts:['low','medium','high']}];
const checks=[],errors=[],external=[];
const mock={name:'translation-switch-fixture',enforce:'pre',transform(code,id){
  const file=id.replaceAll('\\','/');
  if(file.endsWith('/local-assist/transport.ts')){
    const marker='const task = String(payload.task);';assert.ok(code.includes(marker));
    return code.replace(marker,marker+`if(task.startsWith('research'))return window.syntheticResearchProvider(payload);`);
  }
  if(file.endsWith('/src/provider-ipc.ts'))return code.replace(/export const providerAgentStatus=[^\n]+/,`export const providerAgentStatus=async()=>({installed:true,authenticated:true,models:${JSON.stringify(models)}});`);
}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(app,'test-results','vite-translation-switch-'+process.pid),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
async function screenshot(name){await page.mouse.move(700,20);await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1399,height:893}});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await context.addInitScript(()=>{
    if(!localStorage.getItem('daguan:device-ai-connections:v2'))localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:'model-a',vision:true,jsonMode:false,reasoningEffort:'default'}]}));
    window.__identityRequests=[];window.__unexpectedRequests=[];
    window.syntheticResearchProvider=payload=>{
      if(payload.task!=='research-identity'){window.__unexpectedRequests.push(payload.task);throw new Error('No generation allowed in translation restoration QA');}
      const config=JSON.parse(localStorage.getItem('daguan:device-ai-connections:v2')),connection=config.connections.find(c=>c.id===config.active);
      const variant=connection.model==='model-a'?'1':connection.reasoningEffort==='high'?'3':'2';
      const identity={model:connection.model,providerRevision:'fixture-'+variant,cacheKey:'research-translation-v1:'+variant.repeat(64)};
      window.__identityRequests.push(identity);return Response.json(identity);
    };
  });
  page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  const fixture=await page.evaluate(async({reader,pdf})=>{
    const base='/@fs/'+reader+'/',lib=base+'lib/';
    const {importResearchPaper}=await import(lib+'research-storage.ts'),{useBrowserLibrary}=await import(lib+'local-data/disk-library.ts'),{updateResearchReadingPreferences}=await import(lib+'research-reading-preferences.ts');
    const {readPdfTextContent}=await import(lib+'pdf-text-content.ts'),{researchTranslationPageText}=await import(lib+'research-translation-layout.ts'),{buildResearchTranslationBlocks}=await import(lib+'research-translation-blocks.ts');
    const cache=await import(lib+'research-translation-cache.ts'),pdfjs=await import(base+'node_modules/pdfjs-dist/legacy/build/pdf.mjs');
    const owner='translation-switch-'+crypto.randomUUID(),bytes=Uint8Array.from(atob(pdf),c=>c.charCodeAt(0));
    const paper=await importResearchPaper(owner,new File([bytes],'中文译文保留测试.pdf',{type:'application/pdf'}));
    pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs?v=legacy-'+pdfjs.version;
    const document=await pdfjs.getDocument({data:bytes.slice(),useSystemFonts:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/'}).promise,pages=[];
    for(let page=1;page<=document.numPages;page++){const sheet=await document.getPage(page),content=await readPdfTextContent(sheet);pages.push({page,text:researchTranslationPageText(content.items.filter(item=>'str'in item),sheet.getViewport({scale:1}).width)});}
    const source=await buildResearchTranslationBlocks(pages,document.numPages);await document.destroy();
    const identity={model:'model-a',providerRevision:'fixture-1',cacheKey:'research-translation-v1:'+'1'.repeat(64)};
    for(let at=0;at<source.blocks.length;at+=12)await cache.saveResearchTranslationCache(owner,paper.id,identity.cacheKey,source.blocks.slice(at,at+12).map(block=>({...block,translation:'已保存的中文译文。研究通过对照实验分析观测结果，并结合数据说明结论。这段内容在切换聊天模型或推理强度后仍应保留。',continuityVersion:2})));
    await cache.saveResearchTranslationIdentity(owner,paper.id,identity);await updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true});
    useBrowserLibrary(owner);return {owner,paper:paper.id,blocks:source.blocks.length};
  },{reader,pdf:researchFiguresSample()});
  await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();await page.locator('.research-shelf-open').filter({visible:true}).first().click();await page.locator('.rpv-text-layer span').first().waitFor();
  await button('对照').click();await page.locator('.research-reflow-translation').first().waitFor();
  await button('AI 助读').click();await page.getByRole('tab',{name:'问答',exact:true}).click();await pause(400);
  const before=await page.locator('.research-reflow-paper').textContent();assert.ok(before.includes('已保存的中文译文'));
  await page.evaluate(()=>{window.__englishFlashes=[];const host=document.querySelector('.research-reflow-paper');window.__translationObserver=new MutationObserver(()=>{if(!host.textContent.includes('已保存的中文译文'))window.__englishFlashes.push(host.textContent);});window.__translationObserver.observe(host,{childList:true,subtree:true,characterData:true});});
  const menu=page.getByRole('dialog',{name:'模型与推理强度',exact:true});await button('模型与推理强度').click();await menu.getByRole('combobox',{name:'选择模型',exact:true}).click();await page.getByRole('option',{name:'Synthetic B',exact:true}).click();
  await page.waitForFunction(()=>window.__identityRequests.some(i=>i.providerRevision==='fixture-2'));await pause(350);assert.equal(await page.locator('.research-reflow-paper').textContent(),before);checks.push('changing the chat model retains all rendered Chinese text');
  const reasoning=page.getByRole('slider',{name:'AI 推理强度',exact:true});await reasoning.focus();await page.keyboard.press('End');await page.waitForFunction(()=>window.__identityRequests.some(i=>i.providerRevision==='fixture-3'));await pause(350);assert.equal(await page.locator('.research-reflow-paper').textContent(),before);
  assert.deepEqual(await page.evaluate(()=>window.__englishFlashes),[]);checks.push('changing reasoning strength does not flash original English while reloading identity');await screenshot('changed-model-and-effort');await page.keyboard.press('Escape');
  const variants=await page.evaluate(async({reader,fixture})=>{const cache=await import('/@fs/'+reader+'/lib/research-translation-cache.ts');return (await cache.loadResearchTranslationVariants(fixture.owner,fixture.paper)).map(v=>({key:v.cacheKey,count:v.blocks.length}));},{reader,fixture});
  assert.deepEqual(variants,[{key:'research-translation-v1:'+'1'.repeat(64),count:fixture.blocks}]);checks.push('reading retained translations does not write them under another model identity');
  assert.deepEqual(await page.evaluate(()=>window.__unexpectedRequests),[]);await page.reload();await page.locator('.research-reflow-translation').first().waitFor();await pause(400);assert.ok((await page.locator('.research-reflow-paper').textContent()).includes('已保存的中文译文'));await screenshot('restored-after-reload');checks.push('fresh reader load with the new model/effort restores existing Chinese');
  await button('重排').click();await page.locator('.research-reflow-translation').first().waitFor();await button('译文').click();await page.locator('.research-reflow-translation').first().waitFor();assert.ok((await page.locator('.research-reflow-paper').textContent()).includes('已保存的中文译文'));checks.push('reflow and translation modes share the restored Chinese text');
  assert.deepEqual(await page.evaluate(()=>window.__unexpectedRequests),[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' translation model-switch UI checks');
}catch(error){await screenshot('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,failure:String(error.stack||error),realModelCalls:0},null,2));throw error;}finally{await browser?.close();await server.close();}
