import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_TEST_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname),'This regression only runs against a local development app.');
const output=path.resolve('tmp/research-translation-recovery-ui');
await fs.mkdir(output,{recursive:true});
const identity={model:'mock-v2-recovery-ui',providerRevision:'qa-v2-recovery-r1',cacheKey:'research-translation-v1:'+'7'.repeat(64)};
const translation=block=>`【自动补译回归】第 ${block.page} 页第 ${block.index+1} 段：保留实验方法、样本范围和原始结论。`;
const delay=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
function nativePdf(){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for(let page=1;page<=3;page++){
    const stream=Array.from({length:10},(_,index)=>`BT /F1 11 Tf 48 ${730-index*62} Td (Page ${page} paragraph ${index+1} reports an independent experimental result and its evidence.) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length+2} 0 R >>`,`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let pdf='%PDF-1.4\n';const offsets=[0];
  for(let index=0;index<objects.length;index++){offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${objects[index]}\nendobj\n`;}
  const xref=Buffer.byteLength(pdf);
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}
const fixture=nativePdf();await fs.writeFile(path.join(output,'recovery-three-native-pages.pdf'),fixture);
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},storageState:'tmp/unified-ui-auth.json'}),page=await context.newPage();
const calls=[],identityCalls=[],forbidden=[],errors=[],checks=[],layout=[],accepted=new Map(),sources=new Map();
let incomplete=false,partial=false,partialMissing,partialAccepted=[],committedBeforeFailure=0;
let scenario='recover',stalledId,allowStalled=false,stalledRequests=0;
page.on('pageerror',error=>errors.push(error.message));
await page.clock.install();
await context.route('**/api/**',async route=>{
  const request=route.request(),pathname=new URL(request.url()).pathname;
  if(pathname==='/api/assist/v2'){
    const body=request.postDataJSON();
    if(body.task==='research-identity'&&body.kind==='translation'){identityCalls.push(body.task);return route.fulfill({json:identity});}
    if(body.task!=='research-translation'){forbidden.push({path:pathname,task:body.task});return route.abort();}
    const input=body.input;
    assert.ok(Array.isArray(input?.blocks)&&input.blocks.length>0,'Translation must use the actual v2 task/input contract.');
    const sequence=calls.length+1;
    calls.push({sequence,scenario,blocks:input.blocks.map(block=>({...block}))});
    if(scenario==='exhaust'){
      stalledId ||= input.blocks[0].id;
      if(!allowStalled&&input.blocks.some(block=>block.id===stalledId)){stalledRequests++;return route.fulfill({status:502,json:{error:'本段输出仍未完整返回，请重试。',errorCode:'research_translation_incomplete'}});}
      return route.fulfill({json:{...identity,translations:input.blocks.map(block=>({id:block.id,translation:translation(block)}))}});
    }
    for(const block of input.blocks)sources.set(block.id,block);
    if(sequence===2){incomplete=true;committedBeforeFailure=accepted.size;return route.fulfill({status:502,json:{error:'本批译文未完整返回，请重试。',errorCode:'research_translation_incomplete'}});}
    let translated=input.blocks;
    if(incomplete&&!partial&&input.blocks.length>1){partial=true;partialMissing=input.blocks.at(-1).id;translated=input.blocks.slice(0,-1);partialAccepted=translated.map(block=>block.id);}
    for(const block of translated)accepted.set(block.id,(accepted.get(block.id)||0)+1);
    return route.fulfill({json:{...identity,translations:translated.map(block=>({id:block.id,translation:translation(block)})),...(translated.length<input.blocks.length?{missingBlockIds:input.blocks.filter(block=>!translated.includes(block)).map(block=>block.id)}:{})}});
  }
  if(request.method()==='GET')return route.continue();
  forbidden.push({path:pathname,method:request.method()});return route.abort();
});
const controls=()=>page.getByRole('region',{name:'全文翻译控制',exact:true});
async function pumpUntil(predicate,message,{step=4500,timeout=35000}={}){
  const began=Date.now();
  while(!await predicate()){
    assert.ok(Date.now()-began<timeout,message);
    await page.clock.fastForward(step);await delay(65);
  }
}
async function settled(){await pumpUntil(()=>page.evaluate(()=>document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false'&&document.querySelector('.rpv-page canvas')?.dataset.renderedPage===document.querySelector('input[aria-label="论文页码"]')?.value&&!document.querySelector('.rpv-footer')?.textContent?.includes('正在准备全文搜索')),'The actual PDF renderer did not settle.',{step:100,timeout:45000});}
async function openTranslation(){
  if(await controls().isVisible())return;
  const button=page.getByRole('button',{name:'全文翻译与双语对照',exact:true});
  if(await button.isVisible())await button.click();else{await page.locator('.rpv-more-tools summary').click();await page.locator('.rpv-more-tools').getByRole('button',{name:'全文翻译与双语对照',exact:true}).click();}
  await controls().waitFor();await page.clock.runFor(200);await settled();
  await pumpUntil(()=>controls().getByRole('button',{name:'开始全文翻译',exact:true}).isEnabled(),'Translation controls did not finish their identity load.',{step:100});
}
async function inspect(name,{expectedAlerts=0}={}){
  const metrics=await controls().evaluate(node=>{
    const box=rect=>({x:rect.x,y:rect.y,width:rect.width,height:rect.height,right:rect.right,bottom:rect.bottom});
    const root=node.getBoundingClientRect(),viewport=document.querySelector('.rpv-viewport').getBoundingClientRect();
    const rows=[...node.querySelectorAll(':scope > .translation-control-main,:scope > .translation-control-reading,:scope > .translation-control-coverage,:scope > .translation-control-error')].map(item=>({className:item.className,...box(item.getBoundingClientRect())}));
    const notices=[...node.querySelectorAll('[role="alert"],.translation-control-coverage')].map(item=>({text:item.textContent,...box(item.getBoundingClientRect())}));
    return {root:box(root),viewport:box(viewport),rows,notices,overflow:node.scrollWidth>node.clientWidth+1,alerts:node.querySelectorAll('[role="alert"]').length};
  });
  assert.equal(metrics.overflow,false,name+' controls must not clip horizontally');assert.equal(metrics.alerts,expectedAlerts,name+' must have the expected bounded error display');
  assert.ok(metrics.root.bottom<=metrics.viewport.y+2,name+' controls and PDF viewport overlap');
  for(const row of metrics.rows)assert.ok(row.x>=metrics.root.x-2&&row.y>=metrics.root.y-2&&row.right<=metrics.root.right+2&&row.bottom<=metrics.root.bottom+2,name+' controls row exceeds its bounds: '+JSON.stringify(row));
  for(let index=1;index<metrics.rows.length;index++)assert.ok(metrics.rows[index].y>=metrics.rows[index-1].bottom-1,name+' adjacent control rows overlap');
  for(const notice of metrics.notices)assert.ok(notice.x>=metrics.root.x-2&&notice.y>=metrics.root.y-2&&notice.right<=metrics.root.right+2&&notice.bottom<=metrics.root.bottom+2,name+' notice exceeds its controls');
  layout.push({name,...metrics});
  await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
  await controls().screenshot({path:path.join(output,name+'-controls.png'),animations:'disabled'});
}
async function go(number){await page.getByLabel('论文页码',{exact:true}).fill(String(number));await page.getByLabel('论文页码',{exact:true}).press('Enter');await page.clock.runFor(200);await settled();}
try{
  await page.goto(origin+'/research',{waitUntil:'networkidle'});await page.locator('.research-shelf').waitFor({timeout:45000});
  await page.waitForFunction(()=>{const input=document.querySelector('input[aria-label="导入科研PDF"]');const prop=input&&Object.keys(input).find(key=>key.startsWith('__reactProps'));return !!prop&&input[prop].ref?.current===input;});
  await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'v2-translation-recovery-three-pages.pdf',mimeType:'application/pdf',buffer:fixture});
  await page.locator('.rpv-paper-wrap').waitFor({timeout:45000});await settled();await openTranslation();
  assert.equal(calls.length,0,'Opening the controls must not make a paid translation request.');
  await controls().getByRole('button',{name:'开始全文翻译',exact:true}).click();
  await pumpUntil(()=>Promise.resolve(incomplete),'The mock incomplete response was never exercised.');
  await pumpUntil(()=>controls().getByText('正在自动补译…',{exact:true}).isVisible(),'The actual UI never displayed automatic recovery.',{step:100});
  assert.ok(committedBeforeFailure>=3,'The error must occur after the small first batch has committed readable progress.');
  assert.ok(calls[0].blocks.length<=3&&calls[1].blocks.length>3,'Recovery must exercise a larger adaptive batch after the small initial batch.');
  assert.ok(Number(await controls().locator('progress').getAttribute('value'))>0,'Completed progress must remain visible during recovery.');
  await inspect('recovering-incomplete-response');
  checks.push('v2 incomplete output after accepted batches automatically shows recovery while retaining completed progress and no blocking alert');
  await pumpUntil(()=>controls().getByText('全文文字翻译完成',{exact:true}).isVisible(),'Automatic recovery did not finish the actual three-page document.');
  assert.equal(partial,true,'The mock partial missingBlockIds response must also be exercised.');
  const progress=await controls().locator('progress').evaluate(node=>({value:node.value,max:node.max}));
  assert.equal(progress.value,progress.max);assert.ok(progress.max>=25&&progress.max<=35,'The fixture must expose approximately thirty real PDF paragraphs.');
  assert.match(await controls().locator('.translation-control-progress').innerText(),/3\/3 页/);
  assert.equal(sources.size,progress.max);assert.equal(accepted.size,progress.max);assert.ok([...accepted.values()].every(count=>count===1),'A validated completed ID must never be translated again during recovery.');
  const failedIds=new Set(calls[1].blocks.map(block=>block.id));
  assert.ok(calls.slice(2).filter(call=>call.blocks.some(block=>failedIds.has(block.id))).every(call=>call.blocks.length===1),'The incomplete batch must automatically recover as isolated source blocks.');
  assert.equal(calls.flatMap(call=>call.blocks).filter(block=>block.id===partialMissing).length,2,'Only the missing part of a partial response needs another request.');
  for(const id of partialAccepted)assert.equal(calls.flatMap(call=>call.blocks).filter(block=>block.id===id).length,1,'Validated parts of a partial response must remain committed.');
  await inspect('completed-page1');
  for(const number of [1,2,3]){await go(number);await pumpUntil(()=>page.locator('.rpv-page-translation-content').first().isVisible(),'A translated original page has no rendered Chinese overlay.',{step:100});assert.match((await page.locator('.rpv-page-translation-content').allTextContents()).join(''),new RegExp('第 '+number+' 页'));assert.ok(await page.locator('.rpv-page-translation-mask').count()>0);await page.screenshot({path:path.join(output,'completed-native-page'+number+'.png'),animations:'disabled'});}
  checks.push('all three native PDF pages reach complete progress; incomplete blocks are isolated and a partial response resends only its missing ID');
  const beforeReload=calls.length;
  await page.reload({waitUntil:'networkidle'});await page.locator('.rpv-paper-wrap').waitFor({timeout:45000});await settled();
  if(!await controls().isVisible()){
    const button=page.getByRole('button',{name:'全文翻译与双语对照',exact:true});
    if(await button.isVisible())await button.click();else{await page.locator('.rpv-more-tools summary').click();await page.locator('.rpv-more-tools').getByRole('button',{name:'全文翻译与双语对照',exact:true}).click();}
  }
  await pumpUntil(()=>controls().getByText('全文文字翻译完成',{exact:true}).isVisible(),'Reload did not restore complete cached translations.',{step:100});
  const resume=controls().getByRole('button',{name:'继续翻译',exact:true});if(await resume.isEnabled())await resume.click();
  await page.clock.fastForward(9000);await delay(150);await settled();
  await pumpUntil(()=>controls().getByText('全文文字翻译完成',{exact:true}).isVisible(),'Cached native preparation did not settle as complete.',{step:100});
  assert.equal(calls.length,beforeReload,'Reload and explicit continuation of complete cached pages must not make a paid translation POST.');
  assert.equal(await controls().getByRole('alert').count(),0);await inspect('reloaded-cache-complete');
  checks.push('reload restores every completed block and an explicit continue performs no additional translation POST');
  const recoveryPosts=calls.length;
  scenario='exhaust';
  const exhaustedFixture=Buffer.concat([fixture,Buffer.from('\n% independent-exhausted-block-fixture\n')]),previousPaper=new URL(page.url()).searchParams.get('paper');
  await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'v2-translation-exhausted-one-block.pdf',mimeType:'application/pdf',buffer:exhaustedFixture});
  await pumpUntil(()=>Promise.resolve(new URL(page.url()).searchParams.get('paper')!==previousPaper),'The independent exhausted-block PDF did not open.',{step:100});
  await settled();await openTranslation();
  await controls().getByRole('button',{name:'开始全文翻译',exact:true}).click();
  await pumpUntil(()=>controls().getByRole('alert').isVisible(),'An exhausted paragraph did not finish with a visible recoverable alert.');
  const exhaustedProgress=await controls().locator('progress').evaluate(node=>({value:node.value,max:node.max}));
  assert.deepEqual(exhaustedProgress,{value:29,max:30},'One exhausted paragraph must leave the other twenty-nine complete.');
  assert.equal(stalledRequests,3,'A persistently incomplete paragraph must stop after exactly three attempts.');
  assert.match(await controls().getByRole('alert').innerText(),/仍有 1 段未完成/);
  assert.equal(await controls().getByText('部分内容待完成',{exact:true}).isVisible(),true);
  await inspect('exhausted-one-block-bounded-alert',{expectedAlerts:1});
  const beforeExplicitResume=calls.length;
  await page.clock.fastForward(18000);await delay(100);
  assert.equal(calls.length,beforeExplicitResume,'An exhausted block must not silently loop after its bounded attempts.');
  allowStalled=true;await controls().getByRole('button',{name:'重试未完成内容',exact:true}).click();
  await pumpUntil(()=>controls().getByText('全文文字翻译完成',{exact:true}).isVisible(),'Explicit retry did not complete the retained missing paragraph.');
  const resumedCalls=calls.slice(beforeExplicitResume);
  assert.equal(resumedCalls.length,1);assert.deepEqual(resumedCalls[0].blocks.map(block=>block.id),[stalledId],'Explicit retry must send only the unfinished paragraph.');
  assert.deepEqual(await controls().locator('progress').evaluate(node=>({value:node.value,max:node.max})),{value:30,max:30});
  await inspect('exhausted-one-block-explicit-resume-complete');
  checks.push('one persistently incomplete paragraph stops at three attempts while twenty-nine finish; its alert stays inside controls and explicit retry sends only the missing ID');
  assert.deepEqual(forbidden,[],'Every assistant task is mocked and no unrelated API mutation is permitted.');assert.deepEqual(errors,[]);
  const report={passed:true,checks,pages:3,paragraphs:progress.max,translationPosts:recoveryPosts,exhaustionCase:{paragraphs:30,completedBeforeResume:29,failedBlockAttempts:stalledRequests,explicitResumePosts:resumedCalls.length,finalCompleted:30,translationPosts:calls.length-recoveryPosts},identityRequests:identityCalls.length,committedBeforeFailure,incompleteResponse:true,partialResponse:true,postReloadTranslationPosts:recoveryPosts-beforeReload,forbiddenRequests:forbidden,pageErrors:errors,layout,mocked:true,realModelCalls:0};
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log('PASS',JSON.stringify({checks:checks.length,pages:3,paragraphs:progress.max,translationPosts:recoveryPosts,exhaustionCase:report.exhaustionCase,postReloadTranslationPosts:recoveryPosts-beforeReload,realModelCalls:0,output}));
}catch(error){
  await page.screenshot({path:path.join(output,'failure.png'),animations:'disabled'}).catch(()=>{});
  await fs.writeFile(path.join(output,'failure.json'),JSON.stringify({message:error.message,calls:calls.map(call=>({sequence:call.sequence,blocks:call.blocks.map(block=>({id:block.id,page:block.page,index:block.index}))})),forbidden,errors,controls:await controls().innerText({timeout:1000}).catch(()=>null)},null,2));
  throw error;
}finally{await context.close();await browser.close();}
