import {restoreResearchAuth,waitResearchShelf,showResearchAssistant,openResearchLibraryPaper} from './research-ui-support.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.TRANSIGHT_RESEARCH_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Document UI tests only run against local preview.');
const output=path.resolve('tmp/research-document-ui');fs.mkdirSync(output,{recursive:true});
const checks=[],failures=[],pageErrors=[],remoteRequests=[],paidCalls=[],visualRequests=[],analysisRequests=[],held=[];
let page,failTitle='',failedOnce=false,holdTitle='',heldOnce=false,failAnalysisTitle='',analysisFailedOnce=false;
const cacheKey='fixture-v1';

/** Self-contained PDF: every figure/table is a vector path, never an embedded bitmap. */
function pdfFixture(title,count,nativeText=true){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pageIds=[];
  for(let number=1;number<=count;number++){
    const pageId=objects.length+1,streamId=pageId+1;pageIds.push(pageId);
    const text=nativeText?`BT /F1 20 Tf 50 735 Td (${title} - Page ${number}) Tj 0 -38 Td /F1 12 Tf (Research methods and results include vector figures and native text.) Tj 0 -22 Td (Figure ${number}: treatment response across groups. Values must match the figure.) Tj ET\n`:'';
    const bars=[70+number*7,125+number*9,180+number*11];
    const graphics=`q 0.2 0.4 0.35 rg 90 300 55 ${bars[0]} re f 200 300 55 ${bars[1]} re f 310 300 55 ${bars[2]} re f 0 0 0 RG 1.5 w 70 285 m 410 285 l S 70 285 m 70 580 l S 80 140 350 100 re S 80 190 m 430 190 l S 195 140 m 195 240 l S 310 140 m 310 240 l S Q\n`;
    const stream=text+graphics;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  }
  objects[1]=`<< /Type /Pages /Count ${count} /Kids [${pageIds.map(id=>`${id} 0 R`).join(' ')}] >>`;
  objects.push(`<< /Title (${title}) /Producer (Transight local QA fixture) >>`);
  let pdf='%PDF-1.4\n',offsets=[0];
  objects.forEach((object,index)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  pdf+=offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('');
  pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return {name:title+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf)};
}
const fixtures={global:pdfFixture('QA_global_vectors',5),retry:pdfFixture('QA_retry_vectors',5),textFailure:pdfFixture('QA_text_failure',5),textSuccess:pdfFixture('QA_text_success',5),scan:pdfFixture('QA_image_only',2,false),cancel:pdfFixture('QA_cancel_vectors',5),switch:pdfFixture('QA_switch_vectors',5)};
for(const fixture of Object.values(fixtures))fs.writeFileSync(path.join(output,fixture.name),fixture.buffer);
const visualFor=payload=>({cacheKey,pages:payload.sources.map(source=>({page:source.page,summary:`QA_VISUAL：第 ${source.page} 页矢量图、原生表格及其可见信息；明确的本地模拟证据。`,hasVisuals:true}))});
const analysisFor=payload=>({result:{title:`QA ${payload.action}（模拟响应）`,answer:`QA_DOCUMENT_${payload.action.toUpperCase()}：${payload.title}${payload.question?'；'+payload.question:''}。本地测试已收到 ${payload.visualPages?.length||0} 页视觉证据。`,sections:[{heading:'QA 来源核对',content:'这是测试响应，验证图文输入与原页跳转，未调用真实模型。\n'.repeat(payload.action==='question'?12:1),pages:[1]}],citedPages:[1],scope:'QA 本地模拟：正文与逐页视觉证据共同参与。'}});
async function check(name,action){
  try{await action();checks.push(name);console.log('PASS: '+name);}
  catch(error){failures.push({name,error:error.stack});console.error('FAIL: '+name+' — '+error.message);await page?.screenshot({path:path.join(output,`failure-${failures.length}.png`),fullPage:true}).catch(()=>{});}
}
async function settled(title){
  await page.waitForFunction(title=>document.querySelector('.research-toolbar-title')?.textContent===title,title,{timeout:45000});
  await page.waitForFunction(()=>document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false'&&!!document.querySelector('.rpv-page canvas'),null,{timeout:45000});
  await page.waitForFunction(()=>!document.querySelector('.rpv-footer')?.textContent?.includes('正在准备全文搜索')&&!document.querySelector('.rpv-footer')?.textContent?.includes('正在建立文字索引'),null,{timeout:45000});await showResearchAssistant(page);
}
async function importFixture(fixture){await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles(fixture);await settled(fixture.name.slice(0,-4));}
async function overview(){await showResearchAssistant(page);await page.getByRole('tab',{name:'概览',exact:true}).click();await page.getByRole('button',{name:/^(生成论文概览|重新提取要点)$/}).click();}
async function waitOverview(title){await page.getByText(`QA_DOCUMENT_OVERVIEW：${title}。本地测试已收到 ${title==='QA_image_only'?2:5} 页视觉证据。`,{exact:true}).waitFor({timeout:45000});}
async function ask(text){await showResearchAssistant(page);await page.getByRole('tab',{name:'问答',exact:true}).click();await page.locator('#research-question').fill(text);await page.locator('.research-question-form').getByRole('button',{name:'发送',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#research-question')?.value==='');await page.getByText(new RegExp('QA_DOCUMENT_QUESTION：.*'+text)).waitFor({timeout:45000});}
async function waitHeld(){await page.waitForFunction(()=>document.querySelector('.research-document-status')?.textContent?.includes('3 / 5 页'),null,{timeout:45000});for(let n=0;n<100&&!held.length;n++)await new Promise(resolve=>setTimeout(resolve,50));assert.ok(held.length,'Expected a delayed second visual batch.');}
async function releaseHeld(){const next=held.shift();assert.ok(next);await next.route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(visualFor(next.payload))});await page.waitForTimeout(200);}
function requestsFor(title){return visualRequests.filter(item=>item.payload.title===title);}

const browser=await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL||'msedge',headless:true});
try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1});
  await context.addInitScript(()=>{
    const nativeFetch=window.fetch.bind(window);
    window.fetch=(input,options)=>{
      const url=typeof input==='string'?input:input instanceof Request?input.url:String(input);
      if(window.__qaIgnoreResearchAbort&&new URL(url,location.href).pathname==='/api/research/document-vision')return nativeFetch(input,{...options,signal:undefined});
      return nativeFetch(input,options);
    };
  });
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(/^https?:/.test(url.protocol)&&url.origin!==origin){remoteRequests.push(url.origin);return route.abort();}
    if(url.pathname==='/api/research/document-vision'){
      if(request.method()==='GET')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({cacheKey})});
      assert.equal(request.method(),'POST');const payload=request.postDataJSON();visualRequests.push({payload,headers:request.headers()});
      if(payload.title===holdTitle&&!heldOnce&&payload.sources[0].page>3){heldOnce=true;held.push({route,payload});return;}
      if(payload.title===failTitle&&!failedOnce&&payload.sources[0].page>3){failedOnce=true;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'QA_TEST：第二批模拟失败，已读页面保留。'})});}
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(visualFor(payload))});
    }
    if(url.pathname==='/api/research'){
      assert.equal(request.method(),'POST');const payload=request.postDataJSON();analysisRequests.push({payload,headers:request.headers()});
      if(payload.title===failAnalysisTitle&&!analysisFailedOnce){analysisFailedOnce=true;return route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'QA_FINAL_ANALYSIS_FAILED：正文问答临时失败，请重试。'})});}
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(analysisFor(payload))});
    }
    if(/^\/api\/(research\/vision|analysis|chat|ai\/.*test)/.test(url.pathname)){paidCalls.push(url.pathname);return route.abort();}
    return route.continue();
  });
  page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  if(!await restoreResearchAuth(context)){
  const username='rdv_'+Date.now().toString(36)+'_'+randomBytes(3).toString('hex');
  const register=await context.request.post(origin+'/api/auth/sign-up/username',{headers:{Origin:origin},data:{username,password:'QA-'+randomBytes(20).toString('hex')}});
  assert.ok(register.ok(),`Local QA registration failed (${register.status()}).`);
  }
  await page.goto(origin+'/research',{waitUntil:'domcontentloaded'});await waitResearchShelf(page);

  await check('without manual selection, overview rasterizes every vector PDF page and includes all visual evidence',async()=>{
    await importFixture(fixtures.global);assert.equal(await page.locator('.research-image-selection').count(),0);await overview();await waitOverview('QA_global_vectors');
    const requests=requestsFor('QA_global_vectors');assert.equal(requests.length,2);
    assert.deepEqual(requests.flatMap(item=>item.payload.sources.map(source=>source.page)),[1,2,3,4,5]);
    for(const {payload,headers} of requests){assert.ok(headers['x-reading-owner']);assert.equal(headers['x-research-cache-key'],cacheKey);for(const source of payload.sources){assert.match(source.image.dataUrl,/^data:image\/jpeg;base64,\/9j/);assert.ok(source.image.width>400&&source.image.height>400);assert.deepEqual(source.image.region,{x:0,y:0,width:1,height:1});}}
    const payload=analysisRequests.at(-1).payload;assert.equal(payload.action,'overview');assert.equal(payload.pages.length,5);assert.deepEqual(payload.visualPages.map(value=>value.page),[1,2,3,4,5]);assert.ok(payload.visualPages.every(value=>value.summary.startsWith('QA_VISUAL')));assert.ok(payload.pages.every(value=>value.text.includes('Figure')));assert.ok(analysisRequests.at(-1).headers['x-reading-owner']);
    await page.locator('.research-document-status.is-ready').waitFor();await page.screenshot({path:path.join(output,'overview-1440.png'),fullPage:true});
  });
  await check('follow-up questions reuse full-document cache and clear the composer',async()=>{
    const before=visualRequests.length;await ask('QA_COMPARE_COMPARE 各图表共同支持什么结论');assert.equal(visualRequests.length,before);assert.equal(analysisRequests.at(-1).payload.visualPages.length,5);assert.equal(await page.locator('#research-question').inputValue(),'');
  });
  await check('reload retains page summaries and does not send image requests again',async()=>{
    const before=visualRequests.length;await page.reload({waitUntil:'domcontentloaded'});await settled('QA_global_vectors');await overview();await waitOverview('QA_global_vectors');assert.equal(visualRequests.length,before);
  });
  await check('failed second batch retains completed pages and retry only sends missing pages',async()=>{
    failTitle='QA_retry_vectors';failedOnce=false;await importFixture(fixtures.retry);const before=analysisRequests.length;await overview();await page.locator('.research-document-status.is-error').waitFor({timeout:45000});
    assert.match(await page.locator('.research-document-status').innerText(),/3 \/ 5 页/);assert.equal(analysisRequests.length,before,'A partial failed index must not masquerade as complete analysis');
    await page.getByRole('button',{name:'重试未完成页',exact:true}).click();await waitOverview('QA_retry_vectors');
    assert.deepEqual(requestsFor('QA_retry_vectors').map(item=>item.payload.sources.map(source=>source.page)),[[1,2,3],[4,5],[4,5]]);
  });
  await check('text-only fallback keeps the final analysis error visible and a new question resumes missing visual pages',async()=>{
    failTitle='QA_text_failure';failedOnce=false;failAnalysisTitle=failTitle;analysisFailedOnce=false;
    await importFixture(fixtures.textFailure);await page.getByRole('tab',{name:'问答',exact:true}).click();
    const question='QA_TEXT_ONLY_RETRY 正文能够支持什么结论';
    await page.locator('#research-question').fill(question);const analysesBefore=analysisRequests.length;
    await page.locator('.research-question-form').getByRole('button',{name:'发送',exact:true}).click();
    await page.locator('.research-document-status.is-error').waitFor({timeout:45000});
    assert.equal(analysisRequests.length,analysesBefore);assert.equal(await page.locator('#research-question').inputValue(),question);
    const imageCount=visualRequests.length;await page.getByRole('button',{name:'仅用正文继续',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'QA_FINAL_ANALYSIS_FAILED'}).waitFor();
    const status=page.locator('.research-document-status.is-text-only');await status.waitFor();
    assert.equal(await status.locator('.research-document-status-label').innerText(),'仅正文');
    assert.match(await status.innerText(),/未使用全文图表信息/);assert.equal(visualRequests.length,imageCount);
    assert.equal(analysisRequests.at(-1).payload.visualPages,undefined);assert.equal(analysisRequests.at(-1).headers['x-research-cache-key'],undefined);
    assert.equal(await page.locator('#research-question').inputValue(),question);assert.equal(await page.locator('.research-user-message').count(),0);
    await page.screenshot({path:path.join(output,'text-only-error.png'),fullPage:true});
    await ask(question);await page.locator('.research-document-status.is-ready').waitFor();
    assert.equal(await page.getByText(/QA_FINAL_ANALYSIS_FAILED/).count(),0);
    assert.deepEqual(requestsFor('QA_text_failure').map(item=>item.payload.sources.map(source=>source.page)),[[1,2,3],[4,5],[4,5]]);
    assert.deepEqual(analysisRequests.at(-1).payload.visualPages.map(value=>value.page),[1,2,3,4,5]);
  });
  await check('successful text-only overview is labelled accurately and the next overview resumes full visual coverage',async()=>{
    failTitle='QA_text_success';failedOnce=false;await importFixture(fixtures.textSuccess);await overview();
    await page.locator('.research-document-status.is-error').waitFor({timeout:45000});
    const imageCount=visualRequests.length;await page.getByRole('button',{name:'仅用正文继续',exact:true}).click();
    await page.getByText('QA_DOCUMENT_OVERVIEW：QA_text_success。本地测试已收到 0 页视觉证据。',{exact:true}).waitFor();
    await page.locator('.research-document-status.is-text-only').waitFor();assert.equal(visualRequests.length,imageCount);
    assert.equal(analysisRequests.at(-1).payload.visualPages,undefined);assert.equal(await page.locator('.research-ai-error').count(),0);
    await page.screenshot({path:path.join(output,'text-only-success.png'),fullPage:true});
    await overview();await waitOverview('QA_text_success');await page.locator('.research-document-status.is-ready').waitFor();
    assert.deepEqual(requestsFor('QA_text_success').map(item=>item.payload.sources.map(source=>source.page)),[[1,2,3],[4,5],[4,5]]);
  });
  await check('image-only PDF with no native text can produce full-document overview',async()=>{
    await importFixture(fixtures.scan);assert.equal(await page.locator('.rpv-text-layer span').count(),0);await overview();await waitOverview('QA_image_only');
    const payload=analysisRequests.at(-1).payload;assert.ok(payload.pages.every(value=>!value.text.trim()));assert.deepEqual(payload.visualPages.map(value=>value.page),[1,2]);
    await page.screenshot({path:path.join(output,'image-only-overview.png'),fullPage:true});
  });
  await check('cancelled read retains completed batch and late response cannot complete the task',async()=>{
    holdTitle='QA_cancel_vectors';heldOnce=false;await page.evaluate(()=>{window.__qaIgnoreResearchAbort=true;});await importFixture(fixtures.cancel);const before=analysisRequests.length;await overview();await waitHeld();
    await page.getByRole('button',{name:'停止读取',exact:true}).click();await page.locator('.research-document-status.is-cancelled').waitFor();await releaseHeld();assert.equal(analysisRequests.length,before);
    await page.getByRole('button',{name:'继续读取',exact:true}).click();await waitOverview('QA_cancel_vectors');
    assert.deepEqual(requestsFor('QA_cancel_vectors').map(item=>item.payload.sources.map(source=>source.page)),[[1,2,3],[4,5],[4,5]]);
    await page.evaluate(()=>{window.__qaIgnoreResearchAbort=false;});
  });
  await check('switching paper during pending images cannot leak old results into the new document',async()=>{
    holdTitle='QA_switch_vectors';heldOnce=false;await page.evaluate(()=>{window.__qaIgnoreResearchAbort=true;});await importFixture(fixtures.switch);const before=analysisRequests.length;await overview();await waitHeld();
    await openResearchLibraryPaper(page,'QA_global_vectors');await settled('QA_global_vectors');await releaseHeld();assert.equal(analysisRequests.length,before);assert.equal(await page.getByText(/QA_DOCUMENT_OVERVIEW：QA_switch_vectors/).count(),0);
    const imageCount=visualRequests.length;await ask('QA_SWITCH_RETURN 重新核对整篇图表');assert.equal(analysisRequests.at(-1).payload.title,'QA_global_vectors');assert.equal(visualRequests.length,imageCount);await page.evaluate(()=>{window.__qaIgnoreResearchAbort=false;});
  });
  await check('question composer remains reachable and fits desktop, compact desktop and mobile layouts',async()=>{
    await page.getByRole('tab',{name:'问答',exact:true}).click();
    for(const viewport of [{width:1440,height:1000},{width:1280,height:800},{width:390,height:844}]){
      await page.setViewportSize(viewport);await page.locator('#research-question').scrollIntoViewIfNeeded();
      const bounds=await page.evaluate(()=>{
        const form=document.querySelector('.research-assistant-body-question .research-question-form'),textarea=document.querySelector('#research-question'),body=document.querySelector('.research-assistant-body-question');
        if(!form||!textarea||!body)throw Error('Expected dedicated question panel and composer.');
        const f=form.getBoundingClientRect(),t=textarea.getBoundingClientRect();return {left:f.left,right:f.right,top:f.top,bottom:f.bottom,textLeft:t.left,textRight:t.right,viewport:innerWidth,viewportHeight:innerHeight,documentWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight};
      });
      assert.ok(bounds.left>=-1&&bounds.right<=bounds.viewport+1,JSON.stringify(bounds));assert.ok(bounds.textLeft>=bounds.left&&bounds.textRight<=bounds.right+1,JSON.stringify(bounds));assert.ok(bounds.documentWidth<=viewport.width+2,JSON.stringify(bounds));assert.ok(bounds.bottom<=bounds.viewportHeight+2&&bounds.top>=-2,JSON.stringify(bounds));
      await page.screenshot({path:path.join(output,`question-${viewport.width}.png`),fullPage:true});
    }
  });
  await check('test invokes no real models or remote services and causes no browser errors',async()=>{assert.deepEqual(paidCalls,[]);assert.deepEqual(remoteRequests,[]);assert.deepEqual(pageErrors,[]);});
}catch(error){failures.push({name:'test setup',error:error.stack});console.error(error.stack);}
finally{
  for(const pending of held)await pending.route.abort().catch(()=>{});
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,failures,pageErrors,remoteRequests,paidCalls,visualBatches:visualRequests.map(item=>({title:item.payload.title,pages:item.payload.sources.map(source=>source.page)})),analyses:analysisRequests.map(item=>({title:item.payload.title,action:item.payload.action,visualPages:item.payload.visualPages?.map(value=>value.page)}))},null,2));
  await browser.close();
}
if(failures.length)process.exitCode=1;
