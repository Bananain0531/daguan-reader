import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_CHINESE_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Mode isolation checks only use the local preview.');
const output=path.resolve('tmp/chinese-mode-isolation-ui');fs.mkdirSync(output,{recursive:true});
const fixture='第一章 阅读\n\n这是一份专门检验模式隔离的测试原文。英语书架中的原书应保持原有阅读位置，中文阅读另行导入。\n\n第二段包含 English words 与中文，不能因打开旧链接而改变书架归属。\n\n第二章 继续\n\n同一中文文件重新导入应保留自己的笔记。';
const browser=await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL||'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1395,height:884}}),page=await context.newPage();
const checks=[],errors=[],modelCalls=[],createdIds=new Set();
page.on('pageerror',error=>errors.push(error.message));
await context.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url());
  if(/^https?:/.test(url.protocol)&&url.origin!==origin)return route.abort();
  if(request.method()==='POST'&&/^\/api\/(analysis|chinese-analysis|research|chat)(\/|$)/.test(url.pathname)&&!url.pathname.startsWith('/api/research/library')){modelCalls.push(url.pathname);return route.abort();}
  return route.continue();
});
async function json(method,url,data,expected=200){
  const response=await context.request.fetch(origin+url,{method,headers:{Origin:origin},...(data!==undefined?{data}:{})});
  const value=await response.json();assert.equal(response.status(),expected,JSON.stringify({url,status:response.status(),error:value.error}));return value;
}
const state=async id=>(await json('GET','/api/chinese/books/'+id)).state;
const english=async()=>(await json('GET','/api/library?profile=english')).entries;
const chinese=async()=>(await json('GET','/api/chinese/library')).entries;
async function shelf(){
  if(await page.getByRole('button',{name:'返回中文书架',exact:true}).isVisible().catch(()=>false))await page.getByRole('button',{name:'返回中文书架',exact:true}).click();
  else await page.goto(origin+'/chinese',{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor();
  assert.equal(await page.locator('.zh-available').count(),0);
  assert.equal(await page.getByRole('button',{name:'从已有书籍以中文模式打开',exact:true}).count(),0);
}
async function importFile(title){
  if(await page.getByRole('button',{name:'返回中文书架',exact:true}).isVisible().catch(()=>false))await shelf();
  await page.getByLabel('导入中文书籍文件',{exact:true}).setInputFiles({name:title+'.txt',mimeType:'text/plain',buffer:Buffer.from(fixture)});
  const preview=page.getByRole('button',{name:'确认导入',exact:true});
  await Promise.race([page.locator('.zh-reading-scroll p[data-zh-paragraph]').first().waitFor({timeout:30000}),preview.waitFor({timeout:15000}).then(()=>preview.click())]);
  await page.locator('.zh-reading-scroll p[data-zh-paragraph]').first().waitFor({timeout:30000});
  await page.locator('.zh-import-status').waitFor({state:'hidden'});await page.waitForURL(url=>url.searchParams.has('book'));
  const id=new URL(page.url()).searchParams.get('book');assert.ok(id);createdIds.add(id);return id;
}
async function guardedLink(id){
  const before=await state(id),beforeEnglish=(await english()).find(entry=>entry.id===id);assert.ok(beforeEnglish);
  const writes=[];const onRequest=request=>{if(request.method()==='PUT'&&new URL(request.url()).pathname==='/api/chinese/books/'+id)writes.push(request.url());};
  page.on('request',onRequest);
  try{
    await page.goto(origin+'/chinese?book='+encodeURIComponent(id),{waitUntil:'networkidle'});
    await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor();await page.waitForTimeout(700);
    assert.equal(await page.locator('.zh-reading-scroll').count(),0,'An English source must not open as a Chinese book through an old URL.');
    assert.deepEqual(writes,[],'An old Chinese URL must never initialize or reclassify an English source.');
    assert.deepEqual(await state(id),before);
    assert.deepEqual((await english()).find(entry=>entry.id===id),beforeEnglish);
  }finally{page.off('request',onRequest);}
}
let report;
try{
  await json('POST','/api/auth/sign-up/username',{username:'modeqa_'+randomBytes(7).toString('hex'),password:'QA-'+randomBytes(20).toString('hex')});
  await shelf();checks.push('the Chinese shelf has no entry that opens or transfers existing English books');

  const legacyTitle='QA legacy mode source',legacyId=await importFile(legacyTitle);await shelf();
  const original=await state(legacyId),now=Date.now();
  const note={id:'isolation-retained-note',kind:'bookmark',contentRevision:original.contentRevision,position:{chapter:0,paragraph:0,offset:0},color:'green',note:'The former Chinese note must stay attached to its original source.',createdAt:now,updatedAt:now};
  const legacy=(await json('PUT','/api/chinese/books/'+legacyId,{contentRevision:original.contentRevision,expectedVersion:original.version,readingProfile:'english',annotations:[note]})).state;
  await json('PATCH','/api/library/'+legacyId,{chapter:1,page:0});
  const legacyEnglish=(await english()).find(entry=>entry.id===legacyId);assert.ok(legacyEnglish);assert.equal((await chinese()).length,0);
  await guardedLink(legacyId);checks.push('a legacy English-profile source cannot be moved back by an old Chinese book URL; its original note and English progress are unchanged');

  const separateId=await importFile(legacyTitle);assert.notEqual(separateId,legacyId,'Reimport must create a separate Chinese source instead of claiming an English-profile source.');
  assert.deepEqual((await english()).find(entry=>entry.id===legacyId),legacyEnglish);assert.deepEqual(await state(legacyId),legacy);
  const separate=await state(separateId);assert.equal(separate.readingProfile,'chinese');assert.deepEqual(separate.annotations,[]);
  checks.push('importing the same former-English file creates an independent Chinese ID and preserves the original English book, progress and legacy notes');

  await page.getByTitle('书籍信息',{exact:true}).click();assert.equal(await page.getByRole('button',{name:'移到英语书架',exact:true}).count(),0);await page.keyboard.press('Escape');
  await page.getByRole('dialog',{name:'书籍信息',exact:true}).waitFor({state:'hidden'});await shelf();checks.push('Chinese book information has no reverse transfer control');

  const chineseBefore=await state(separateId),chineseMark={...note,id:'isolation-chinese-note',contentRevision:chineseBefore.contentRevision,note:'Only the Chinese copy owns this note.'};
  await json('PUT','/api/chinese/books/'+separateId,{contentRevision:chineseBefore.contentRevision,expectedVersion:chineseBefore.version,annotations:[chineseMark]});
  const count=(await chinese()).length,reusedId=await importFile(legacyTitle);assert.equal(reusedId,separateId);assert.equal((await chinese()).length,count);assert.deepEqual((await state(separateId)).annotations,[chineseMark]);
  assert.deepEqual((await english()).find(entry=>entry.id===legacyId),legacyEnglish);checks.push('a current Chinese file still reuses its own ID and retains notes without changing the English original');

  await shelf();const source=(await json('GET','/api/library/'+legacyId)).book,englishOnlyTitle='QA English only mode source';
  const added=await json('POST','/api/library',{...source,title:englishOnlyTitle},201),englishOnlyId=added.book.id;createdIds.add(englishOnlyId);
  await json('PATCH','/api/library/'+englishOnlyId,{chapter:1,page:0});const englishOnlyBefore=(await english()).find(entry=>entry.id===englishOnlyId);assert.ok(englishOnlyBefore);assert.equal((await state(englishOnlyId)).version,0);
  await guardedLink(englishOnlyId);checks.push('an English-only source with no Chinese state cannot be initialized by visiting a Chinese URL');
  const englishOnlyCopy=await importFile(englishOnlyTitle);assert.notEqual(englishOnlyCopy,englishOnlyId);assert.deepEqual((await english()).find(entry=>entry.id===englishOnlyId),englishOnlyBefore);assert.equal((await state(englishOnlyId)).version,0);
  assert.ok((await chinese()).some(entry=>entry.id===englishOnlyCopy));checks.push('importing an English-only file into Chinese creates a separate source while leaving English progress and membership unchanged');

  assert.deepEqual(errors,[]);assert.deepEqual(modelCalls,[]);
  await page.screenshot({path:path.join(output,'independent-chinese-reader.png'),fullPage:true});
  report={passed:true,checks,errors,realModelCalls:0,productionChanged:false};console.log(JSON.stringify(report));
}catch(error){
  report={passed:false,checks,errors,error:error.stack,realModelCalls:modelCalls.length,productionChanged:false};
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});throw error;
}finally{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report||{passed:false,checks,errors},null,2));
  for(const id of createdIds)await context.request.delete(origin+'/api/library/'+id,{headers:{Origin:origin}}).catch(()=>{});
  await browser.close();
}
