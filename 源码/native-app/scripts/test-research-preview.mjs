// Smoke-check the exact local URL shown to the user, using an isolated browser profile.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const out=path.resolve(import.meta.dirname,'../test-results/research-preview');fs.mkdirSync(out,{recursive:true});
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
const origin='http://127.0.0.1:1430',errors=[],external=[];
const browser=await chromium.launch({channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars']});
const page=await browser.newPage({viewport:{width:1500,height:950}});
page.on('pageerror',error=>errors.push(error.message));
page.on('request',request=>{const u=new URL(request.url());if(/^https?:$/.test(u.protocol)&&u.origin!==origin)external.push(u.href);});
try{
  await page.goto(origin);
  await page.locator('.rpv-comparison-pane .rpv-page-translation-region').first().waitFor();
  await page.waitForFunction(()=>document.querySelector('progress[aria-label="全文翻译进度"]')?.value===27);
  assert.equal(await page.getByRole('separator',{name:'调整双文档宽度',exact:true}).count(),1);
  assert.equal(await page.getByRole('scrollbar').count(),2);
  await page.screenshot({path:path.join(out,'preview-independent.png')});
  const rightScale=await page.getByLabel('论文缩放比例',{exact:true}).textContent();
  await page.getByRole('button',{name:'放大中文译本',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.rpv-translated-page')?.getAttribute('aria-busy')==='false');
  await page.getByRole('button',{name:'放大中文译本',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.rpv-translated-page')?.getAttribute('aria-busy')==='false');
  assert.equal(await page.getByLabel('论文缩放比例',{exact:true}).textContent(),rightScale);
  const bar=page.getByRole('scrollbar',{name:'中文译本横向滚动条',exact:true});await bar.press('End');
  await page.waitForFunction(()=>document.querySelector('.rpv-comparison-viewport').scrollLeft>30);
  assert.equal(await page.locator('.rpv-original-viewport').evaluate(element=>element.scrollLeft),0);
  await page.getByRole('button',{name:'论文下一页',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.rpv-page canvas')?.dataset.renderedPage==='2'&&document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false');
  assert.equal(await page.getByRole('spinbutton',{name:'中文译本页码',exact:true}).inputValue(),'1');
  await page.screenshot({path:path.join(out,'preview-independent-adjusted.png')});
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks:['Exact preview URL opens production App with 27 cached translated passages','Each document has its own controls and horizontal scrollbar','Left zoom and horizontal scroll leave the right document unchanged','Right page turn leaves translated document on its own page'],errors,external},null,2));
  console.log('PASS local preview URL, independent controls, cached sample, no external requests');
}finally{await browser.close();}
