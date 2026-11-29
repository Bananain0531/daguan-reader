// Production UI with an isolated synthetic library; no external requests or AI calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
const origin='http://127.0.0.1:1439';
const out=path.resolve(import.meta.dirname,'../test-results/xijie-skin');
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.EDGE_EXECUTABLE,headless:true});
const checks=[],errors=[],external=[];
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const settle=page=>page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'));
async function openSettings(page,mobile){if(mobile){if(await button(page,'设置').count())await button(page,'设置').click();else if(await button(page,'更多阅读操作').count())await button(page,'更多阅读操作').click();}await button(page,'阅读设置').filter({visible:true}).click();await page.getByRole('tab',{name:'外观',exact:true}).click();}
async function closeSettings(page){await button(page,'关闭阅读设置').click();await page.locator('.reading-settings-sheet').waitFor({state:'hidden'});}
try{
 for(const mobile of [false,true]){
  const label=mobile?'phone':'desktop';
  const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:960},hasTouch:mobile,isMobile:mobile});
  await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(/^https?:$/.test(u.protocol)&&u.origin!==origin){external.push(u.href);return route.abort();}return route.continue();});
  const page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/?layout='+label+'&design=4&theme=light',{waitUntil:'domcontentloaded'});
  await page.locator('.reading-shelf-tools input').waitFor();
  await openSettings(page,mobile);await page.locator('.reading-skins-disclosure>summary').click();
  await page.locator('[data-skin-option="xijie-print"]').click();await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='xijie-print');
  await button(page,'刺桐笺').click();await page.waitForFunction(()=>document.documentElement.dataset.readingPaper==='xijie-letter');
  await page.locator('[data-skin-option="ink-study"]').click();await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='ink-study');
  assert.equal(await page.locator('html').getAttribute('data-reading-paper'),'xijie-letter');
  await page.locator('[data-skin-option="xijie-print"]').click();await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='xijie-print');
  await closeSettings(page);await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.documentElement.dataset.appSkin==='xijie-print'&&document.documentElement.dataset.readingPaper==='xijie-letter');
  for(const file of ['scene.webp','paper.webp','ornament.webp'])assert(await page.evaluate(async file=>{const i=new Image();i.src='/skins/xijie/'+file;await i.decode();return i.naturalWidth>0;},file));
  checks.push(label+': skin and paper selected in settings, persisted after reload, all local assets decoded');
  const sizes=mobile?[390,320]:[1440,1024,800];
  for(const width of sizes){await page.setViewportSize({width,height:mobile?844:960});const boxes=[];
   for(const [name,selector] of [['英语阅读','.bookshelf'],['中文阅读','.zh-shelf'],['科研阅读','.research-shelf']]){
    const link=page.getByRole('link',{name,exact:true});if(await link.count())await link.click();
    const input=page.locator(selector+' .reading-shelf-tools input');await input.waitFor();
    const box=await input.evaluate(el=>({width:el.parentElement.getBoundingClientRect().width,x:el.parentElement.getBoundingClientRect().x,color:getComputedStyle(el).color,overflow:document.documentElement.scrollWidth>innerWidth}));
    assert(!box.overflow);boxes.push(box);await input.fill('xijie-skin-no-match');await page.getByText(/没有.*(找到|匹配)/).first().waitFor();await input.fill('');
   }
   assert(Math.max(...boxes.map(b=>b.width))-Math.min(...boxes.map(b=>b.width))<1);assert(Math.max(...boxes.map(b=>b.x))-Math.min(...boxes.map(b=>b.x))<1);
  }
  checks.push(label+': three modes retain equal search geometry and working filters across responsive sizes');
  await page.setViewportSize(mobile?{width:320,height:720}:{width:1440,height:960});
  await page.getByRole('link',{name:'英语阅读',exact:true}).click();
  await button(page,'继续阅读 The Letter by the River').click();const paper=page.locator('.paged-reader-paper').first();await paper.waitFor();
  const before=await paper.evaluate(el=>({width:el.clientWidth,height:el.clientHeight,text:el.innerText,image:getComputedStyle(el).backgroundImage}));assert(before.image.includes('/skins/xijie/paper.webp'));
  await openSettings(page,mobile);await button(page,'默认').click();await closeSettings(page);
  const after=await paper.evaluate(el=>({width:el.clientWidth,height:el.clientHeight,text:el.innerText,image:getComputedStyle(el).backgroundImage}));assert.equal(after.width,before.width);assert.equal(after.height,before.height);assert.equal(after.text,before.text);assert(!after.image.includes('/skins/xijie/paper.webp'));
  await openSettings(page,mobile);await button(page,'刺桐笺').click();await button(page,'夜间').click();await closeSettings(page);await settle(page);
  assert.equal(await page.locator('html').getAttribute('data-app-theme'),'dark');assert((await paper.evaluate(el=>getComputedStyle(el).backgroundImage)).includes('/skins/xijie/paper.webp'));
  await page.screenshot({path:path.join(out,label+'-paper-dark.png')});
  checks.push(label+': reading-paper changes preserve page geometry and text; night theme is applied');
  await page.goto(origin+'/?layout='+label+'&design=4&reader=research&skin=xijie-print&theme=dark&readingPaper=xijie-letter',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('.rpv-page canvas')?.dataset.renderedPage==='1'&&document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false');
  assert(!(await page.locator('.rpv-page').first().evaluate(el=>getComputedStyle(el).backgroundImage)).includes('/skins/xijie/paper.webp'));
  await button(page,'返回文献库').click();await button(page,mobile?'记录':'笔记与摘录').click();const records=page.locator('[data-hub-page=records]');await records.locator('.records-book-toggle').first().waitFor();
  assert.equal(await records.getByRole('button',{name:/^筛选/}).count(),0);assert(await records.getByRole('combobox',{name:'按记录类型筛选'}).isVisible());
  await records.getByRole('button',{name:'全部',exact:true}).click();await records.getByRole('combobox',{name:'按标记颜色筛选'}).waitFor();assert.equal(await records.locator('.mobile-record-list>li').count(),0);
  await records.getByRole('combobox',{name:'按记录类型筛选'}).selectOption('书签');await records.getByRole('button',{name:/The Letter by the River/}).click();await records.locator('.mobile-record-list>li').first().waitFor();
  await records.getByRole('button',{name:'返回笔记与摘录',exact:true}).click();
  await records.getByRole('button',{name:'清除筛选',exact:true}).click();assert.equal(await records.getByRole('combobox',{name:'按记录类型筛选'}).inputValue(),'');
  assert(!(await records.evaluate(el=>el.scrollWidth>el.clientWidth)));await settle(page);await page.screenshot({path:path.join(out,label+'-records.png')});
  checks.push(label+': PDF pixels unaffected, always-visible filters work, no redundant filter button or narrow-screen overflow');
  await ctx.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external},null,2));console.log('PASS '+checks.length+' skin, paper, search and record UI groups');
}catch(error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,error:String(error)},null,2));throw error;}finally{await browser.close();}
