// Runs the production UI with synthetic preview data; never connects a real AI provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const origin='http://127.0.0.1:1439',out=path.resolve(import.meta.dirname,'../test-results/settings-simplification');
const source='/@fs/'+path.resolve(import.meta.dirname,'../..').replaceAll('\\','/');
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',executablePath:process.env.EDGE_EXECUTABLE,headless:true}),checks=[],errors=[],external=[];
async function context(mobile){
 const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:960},hasTouch:mobile,isMobile:mobile});
 await ctx.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}
  if(url.pathname.includes('/lib/research-translation-workflow.ts')){
   const response=await route.fetch(),body=await response.text();
   const start=/const run = async \(page, scope, verify = false, resume = false\) => \{/;
   assert(start.test(body),'The production workflow instrumentation must match');
   return route.fulfill({response,body:body.replace(start,match=>match+' (window.__pageTranslationRequests ||= []).push({page,scope});')});
  }
  return route.continue();
 });
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));return {ctx,page};
}
const settled=page=>page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'));
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function closeSettings(page){await button(page,'关闭阅读设置').click();await page.locator('.reading-settings-sheet').waitFor({state:'hidden'});}
async function openSettings(page){await button(page,'设置').click();await button(page,'阅读设置').filter({visible:true}).click();await page.getByLabel('设置阅读模式',{exact:true}).waitFor();await settled(page);}
async function readPrefs(page){return page.evaluate(async source=>{const db=await import(source+'/lib/local-data/database.ts');assertOwner(db.activeLocalWorkspace());function assertOwner(owner){if(owner!=='design-preview-v4')throw Error('Expected synthetic workspace');}return (await db.localGet('design-preview-v4','preferences:reading')).preferences;},source);}
async function value(page,name,number){const slider=page.getByRole('slider',{name,exact:true});await slider.fill(String(number));await page.waitForFunction(()=>document.querySelector('.reading-settings-save-state')?.textContent==='已保存');}
try{
 const {ctx,page}=await context(true);
 await page.goto(origin+'/?layout=phone&design=4',{waitUntil:'domcontentloaded'});await button(page,'设置').waitFor();
 await openSettings(page);const currentUrl=page.url();
 const chooseMode=async mode=>{await page.getByRole('combobox',{name:'设置阅读模式'}).click();await page.locator('[role=option][data-choice='+mode+']').click();};
 await value(page,'英文字号',23);await chooseMode('chinese');await value(page,'中文字号',27);
 await page.getByLabel('中文行距',{exact:true}).fill('2.3');await chooseMode('research');await page.getByRole('radiogroup',{name:'PDF 默认显示'}).getByRole('radio',{name:'适合整页'}).check();
 await chooseMode('english');assert.equal(await page.getByLabel('英文字号',{exact:true}).inputValue(),'23');
 await chooseMode('chinese');assert.equal(await page.getByLabel('中文字号',{exact:true}).inputValue(),'27');assert.equal(await page.getByLabel('中文行距',{exact:true}).inputValue(),'2.3');
 assert.equal(page.url(),currentUrl);await closeSettings(page);
 await page.waitForTimeout(400);let prefs=await readPrefs(page);assert.equal(prefs.english.fontSize,23);assert.equal(prefs.chinese.fontSize,27);assert.equal(prefs.chinese.lineHeight,2.3);assert.equal(prefs.research.defaultFit,'page');
 checks.push('Phone settings edit three independent modes without navigating and persist all selected values');
 assert.equal(await page.getByRole('button',{name:/用量账本/}).count(),0);
 await openSettings(page);await chooseMode('research');await page.getByRole('tab',{name:'外观',exact:true}).click();await button(page,'夜间').click();await closeSettings(page);
 await page.reload();await button(page,'设置').waitFor();await openSettings(page);await chooseMode('chinese');assert.equal(await page.getByLabel('中文字号',{exact:true}).inputValue(),'27');
 prefs=await readPrefs(page);assert.equal(prefs.appearance.theme,'dark');assert.equal(prefs.research.defaultFit,'page');
 for(const viewport of [{width:320,height:568},{width:844,height:390}]){await page.setViewportSize(viewport);await chooseMode('chinese');const metrics=await page.locator('.reading-settings-sheet').evaluate(el=>({right:el.getBoundingClientRect().right,width:innerWidth,scroll:el.querySelector('.reading-settings-scroll').clientHeight}));assert(metrics.right<=metrics.width+1&&metrics.scroll>100);await page.locator('.reading-settings-reset').filter({visible:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'settings-'+viewport.width+'.png')});}
 await page.setViewportSize({width:390,height:844});await chooseMode('research');await page.screenshot({path:path.join(out,'phone-mode-picker.png')});await closeSettings(page);await ctx.close();
 checks.push('Saved mode typography and global theme survive reload; 320px portrait and short landscape controls stay reachable');
 for(const mobile of [true,false]){
  const {ctx,page}=await context(mobile);await page.goto(origin+'/?layout='+(mobile?'phone':'desktop')+'&design=4&reader=research',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false');
  await button(page,'AI 助读').click();await page.getByRole('tab',{name:'问答',exact:true}).click();await settled(page);
  assert.equal(await page.locator('.research-question-examples').count(),0);assert.equal(await page.getByText('全文图文',{exact:true}).count(),0);assert.equal(await page.locator('.research-document-status').count(),0);assert(await page.getByPlaceholder('输入问题…',{exact:true}).isVisible());
  await page.getByPlaceholder('输入问题…',{exact:true}).fill('本页研究结论是什么？');assert(await button(page,'发送').isEnabled());await page.screenshot({path:path.join(out,(mobile?'phone':'desktop')+'-question.png')});await button(page,'收起科研助手').click();
  await button(page,'论文下一页').click();await page.waitForFunction(()=>document.querySelector('.rpv-page canvas')?.dataset.renderedPage==='2'&&document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false');
  const bar=page.getByRole('region',{name:'翻译控制'});
  if(!await bar.isVisible())await button(page,'翻译').click();await settled(page);
  assert.equal(await button(page,'识别本页文字').count(),0);
  await button(page,'继续翻译').click();
  await page.waitForFunction(()=>window.__pageTranslationRequests?.length===1);assert.deepEqual(await page.evaluate(()=>window.__pageTranslationRequests),[{page:2,scope:'page'}]);
  await page.getByRole('combobox',{name:'页面翻译显示方式'}).click();await page.getByRole('option',{name:mobile?'译本':'中文译本',exact:true}).click();
  await page.waitForFunction(selector=>document.querySelector(selector+' canvas')?.dataset.renderedPage==='2'&&document.querySelector(selector)?.getAttribute('aria-busy')==='false',mobile?'.rpv-translated-page':'.rpv-page');
  if(!mobile){assert.equal(await page.getByLabel('设置阅读模式',{exact:true}).count(),0);await button(page,'阅读设置').click();assert.equal(await page.getByLabel('设置阅读模式',{exact:true}).count(),0);await closeSettings(page);}
  await button(page,'返回文献库').click();assert.equal(await page.getByRole('button',{name:/用量账本/}).count(),0);
  checks.push((mobile?'Phone':'Desktop')+' question is concise; translate-page targets original page 2 exactly once; usage ledger entries are absent');await ctx.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external,realModelCalls:0},null,2));console.log('PASS '+checks.length+' settings and simplification UI groups');
}catch(error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,error:String(error)},null,2));throw error;}finally{await browser.close();}
