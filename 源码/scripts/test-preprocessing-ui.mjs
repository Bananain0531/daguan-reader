import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_TEST_ORIGIN||'http://127.0.0.1:5173',output=path.resolve('output/preprocessing-fix');fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
// A fresh, nonpersistent context never reads or changes the user's browser data.
const context=await browser.newContext({viewport:{width:1440,height:1120}}),apiRequests=[],modelRequests=[],blockedExternal=[],errors=[],checks=[];
await context.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin&&/^https?:/.test(url.protocol)){blockedExternal.push(url.origin+url.pathname);return route.abort();}
  if(url.pathname.startsWith('/api/')){
    apiRequests.push({method:request.method(),path:url.pathname});
    if(url.pathname==='/api/assist/v2/connection')return route.fulfill({contentType:'application/json',body:JSON.stringify({connection:{source:'platform',configured:true,hasKey:true,model:'deepseek-flash',revision:'ui-mock-platform',platformConfigured:true}})});
    if(url.pathname==='/api/assist/v2'){modelRequests.push(request.postDataJSON());return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'UI tests never request model output'})});}
    return route.fulfill({contentType:'application/json',body:JSON.stringify({account:null,entries:[],favorites:[],reviews:[]})});
  }
  return route.continue();
});
const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
const owner='qa-preprocessing-ui-isolated',bookId='qa-preprocessing-42',otherId='zz-qa-preprocessing-other';
const snapshot=async filename=>{await page.getByLabel('预处理token预算').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,filename)});};
const text=async value=>page.getByText(value,{exact:true}).waitFor();
// Freeze seeded status snapshots against stale-run recovery; no scheduler is started.
const taskPatch=async patch=>page.evaluate(async({owner,bookId,patch})=>{
  const db=await import('/lib/local-data/database.ts');
  await db.localMutate(owner,'preprocess:task:'+bookId,current=>({...current,...patch,updatedAt:Date.now()+120000}));
  window.dispatchEvent(new Event('transight-preprocess-changed'));
},{owner,bookId,patch});
async function expectBudget(value,message){assert.equal(await page.getByLabel('预处理token预算').inputValue(),value,message);}
try{
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  const fixture=await page.evaluate(async({owner,bookId,otherId})=>{
    const db=await import('/lib/local-data/database.ts'),library=await import('/lib/local-data/library.ts'),preprocessing=await import('/lib/local-assist/preprocessing.ts');
    db.setActiveLocalWorkspace(owner);
    const book={id:bookId,title:'预处理恢复验证 · 42 批',author:'Isolated QA',format:'TXT',chapters:Array.from({length:42},(_,index)=>({id:'chapter-'+index,title:'测试片段 '+String(index+1).padStart(2,'0'),paragraphs:['Mara waited at the grocery checkout. This is local UI fixture chapter '+(index+1)+'.']}))};
    const other={...book,id:otherId,title:'另一册隔离测试书',chapters:[{id:'other-1',title:'另一册第一节',paragraphs:['Another isolated local UI fixture.']}]};
    await library.saveLocalBook(owner,book);await library.saveLocalBook(owner,other);
    const prepared=await preprocessing.prepareBookPreprocessing(book);
    const task={bookId,title:book.title,revision:prepared.revision,spec:prepared.batches[0].id.split(':c')[0],status:'failed',processed:42,completed:40,total:42,partialBatches:1,failedBatches:1,input:42000,output:12000,budget:600000,reserved:0,unconfirmed:0,connection:'ui-mock',updatedAt:Date.now(),error:'其余批次已处理，仍有 2 批待补全；继续时只处理未完成内容。'};
    await db.localSet(owner,'preprocess:task:'+bookId,task);return {batches:prepared.batches.length,revision:prepared.revision};
  },{owner,bookId,otherId});
  assert.equal(fixture.batches,42,'Fixture must exercise the actual 42-batch preparation');
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'英语书架',exact:true}).waitFor();
  await page.locator('[data-book-id="'+bookId+'"] .shelf-book-open').waitFor();
  await page.getByRole('button',{name:'更多操作',exact:true}).click();
  await page.getByRole('menuitem',{name:'AI 深度预处理',exact:true}).click();
  await page.getByRole('heading',{name:'AI 深度预处理',level:2,exact:true}).waitFor();
  await page.getByLabel('预处理书籍').selectOption(bookId);
  await text('已处理，部分待补 · 已处理 42/42 批');await text('完整 40 批 · 待补 2 批');
  assert.equal(await page.getByRole('progressbar',{name:'预处理已处理批次'}).getAttribute('value'),'42');
  assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isEnabled(),true);
  await page.getByLabel('预处理token预算').fill('1234567');
  await snapshot('代表状态.png');checks.push('actual EnglishShelf menu opens 42/42 processed, 40 complete and 2 pending without treating the first error as terminal');

  await taskPatch({status:'running',processed:11,completed:9,partialBatches:1,failedBatches:1,retry:{batchId:'fixture-batch-11',batchNumber:11,attempt:2,maxAttempts:3,reason:'正在补全可核对的场景。'},error:undefined});
  await text('自动补全：第 11/42 批，第 2/3 次尝试。正在补全可核对的场景。');
  await expectBudget('1234567','Task refresh must retain the entered budget');
  assert.equal(await page.getByRole('button',{name:'后台处理中',exact:true}).isDisabled(),true);
  await snapshot('自动补全.png');checks.push('automatic repair shows batch/attempt progress and retains the budget through task refreshes');

  await taskPatch({status:'budget-paused',retry:undefined,error:'本次预算不足以开始下一批，可提高预算继续。'});
  await text('本次预算不足以开始下一批，可提高预算继续。');await expectBudget('1234567','Budget warning must not reset user input');
  await page.getByLabel('预处理token预算').fill('275000');
  await taskPatch({error:'本次预算不足以开始下一批，可提高预算继续。当前输入已保留。',input:42001});
  await text('本次预算不足以开始下一批，可提高预算继续。当前输入已保留。');await expectBudget('275000','Changing budget guidance must not discard the draft');
  await snapshot('预算草稿保留.png');checks.push('changing budget-paused guidance and statistics preserves the reader\'s edited budget');

  await taskPatch({status:'uncertain',unconfirmed:17000,reserved:0,inFlight:undefined,usageEstimated:true,error:'请求结果与用量尚未确认，已保留已完成批次。确认后可继续。'});
  await text('未确认请求另保留估算 17,000 tokens；结果与费用尚未确认。');
  const acknowledgement=page.getByRole('checkbox',{name:'我已了解重试未确认批次可能再次计费'});
  assert.equal(await acknowledgement.isChecked(),false);assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isDisabled(),true);
  await acknowledgement.check();assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isEnabled(),true);await acknowledgement.uncheck();assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isDisabled(),true);
  await snapshot('未确认结果.png');checks.push('unknown outcomes retain conservative token estimates and require acknowledgement without making any model request');
  await taskPatch({unconfirmed:undefined,reserved:4000,inFlight:'legacy-in-flight'});
  await text('未确认请求另保留估算 4,000 tokens；结果与费用尚未确认。');checks.push('legacy uncertain tasks display their retained reservation');

  await taskPatch({status:'cancelled',needsAcknowledgement:true,unconfirmed:22000,reserved:0,inFlight:undefined,error:'任务已取消，但该请求结果与费用尚未确认。'});
  await text('已取消 · 已处理 11/42 批');await text('未确认请求另保留估算 22,000 tokens；结果与费用尚未确认。');
  assert.equal(await acknowledgement.isChecked(),false,'Cancelling an unknown request must require fresh acknowledgement');
  assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isDisabled(),true,'Cancelled status cannot bypass the unknown-request safeguard');
  await acknowledgement.check();assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isEnabled(),true);
  await acknowledgement.uncheck();assert.equal(await page.getByRole('button',{name:'继续后台处理',exact:true}).isDisabled(),true);
  await expectBudget('275000','Cancellation uncertainty must retain the user budget');
  await snapshot('取消后未确认.png');checks.push('cancelled requests with needsAcknowledgement retain unknown usage and cannot resume before explicit acknowledgement');

  await taskPatch({status:'completed',needsAcknowledgement:false,processed:42,completed:42,partialBatches:0,failedBatches:0,unconfirmed:0,reserved:0,inFlight:undefined,retry:undefined,error:undefined});
  await text('完整 42 批 · 待补 0 批');assert.equal(await page.getByRole('button',{name:'所选范围已完成',exact:true}).isDisabled(),true);
  await expectBudget('275000','Completing a task must preserve the selected scope\'s budget');
  await snapshot('已完成范围.png');checks.push('completed scope is explicitly labelled and disabled instead of dispatching duplicate work');

  await page.getByLabel('预处理范围').selectOption('0');
  await page.getByRole('button',{name:'开始后台处理',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('button[disabled]')||Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='开始后台处理'&&!button.disabled));
  assert.equal(await page.locator('.local-preprocess-status').count(),0,'Whole-book status must not appear in a single-chapter scope');
  assert.equal(await page.getByRole('button',{name:'开始后台处理',exact:true}).isEnabled(),true,'A different scope must not inherit the completed task lockout');
  await page.getByLabel('预处理token预算').fill('99999');
  await page.getByLabel('预处理范围').selectOption('1');await page.getByLabel('预处理范围').selectOption('all');
  await page.getByRole('button',{name:'所选范围已完成',exact:true}).waitFor();await expectBudget('275000','Whole-book budget draft must survive scope changes');
  await page.getByLabel('预处理范围').selectOption('0');
  await page.getByRole('button',{name:'开始后台处理',exact:true}).waitFor();await expectBudget('99999','Chapter budget draft must survive rapid scope changes');
  assert.equal(await page.locator('.local-preprocess-status').count(),0);
  await snapshot('范围切换.png');checks.push('rapid scope changes reject stale status/preparation and preserve independent budget drafts');

  await page.getByLabel('预处理书籍').selectOption(otherId);
  await page.getByRole('button',{name:'开始后台处理',exact:true}).waitFor();
  assert.equal(await page.locator('.local-preprocess-status').count(),0,'Another book must not inherit the previous task');
  await page.getByLabel('预处理token预算').fill('222222');await page.getByLabel('预处理书籍').selectOption(bookId);
  await page.getByRole('button',{name:'所选范围已完成',exact:true}).waitFor();await expectBudget('275000','Book switches must preserve the original whole-book budget draft');
  checks.push('book changes cannot display another book\'s task or overwrite its budget');

  await taskPatch({status:'failed',processed:undefined,completed:11,partialBatches:undefined,failedBatches:undefined,unconfirmed:undefined,usageEstimated:undefined,error:'旧任务保留的原文核对提示。'});
  await text('已处理，部分待补 · 已处理 11/42 批');await text('完整 11 批 · 待补批数将在继续时核对');
  assert.ok(!(await page.locator('.local-preprocess-status').innerText()).includes('NaN'));checks.push('older task records without the new optional counters remain readable');
  await taskPatch({status:'failed',processed:42,completed:40,partialBatches:1,failedBatches:1,unconfirmed:0,error:'其余批次已处理，仍有 2 批待补全；继续时只处理未完成内容。'});
  await text('已处理，部分待补 · 已处理 42/42 批');
  assert.deepEqual(modelRequests,[],'Inspecting UI and seeded states must never launch model work');assert.deepEqual(errors,[],'UI must not throw browser errors');
  fs.writeFileSync(path.join(output,'ui-report.json'),JSON.stringify({passed:true,isolatedIncognitoContext:true,actualEntry:'EnglishShelf > 更多操作 > AI 深度预处理',batches:fixture.batches,checks,apiRequests,modelRequests:0,externalRequests:0,blockedExternal,errors},null,2));
  fs.rmSync(path.join(output,'ui-failure.png'),{force:true});
  console.log('PASS isolated preprocessing UI: '+checks.length+' checks, real bookshelf entry, 42 batches, retained budgets, zero model/external requests.');
}catch(error){await page.screenshot({path:path.join(output,'ui-failure.png')}).catch(()=>{});throw error;}finally{await browser.close();}
