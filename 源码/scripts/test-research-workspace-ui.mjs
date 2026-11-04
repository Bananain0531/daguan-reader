import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'This test only runs against a local preview.');
const index = process.argv.indexOf('--pdf');
const pdfPath = path.resolve(index >= 0 ? process.argv[index+1] : 'public/samples/the-letter.pdf');
const secondPdf = path.resolve('public/samples/the-letter.pdf');
assert.ok(fs.existsSync(pdfPath),'Provide the test document using --pdf.');
const output = path.resolve('tmp/research-mode');fs.mkdirSync(output,{recursive:true});
const browser = await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge',headless:true});
const checks = [],failures = [],requests = [],pageErrors = [],held = [];
let holdNext = false, activePage;
function fixture(payload,marker='') {
  return {
    title:marker || `QA 测试结果 · ${payload.action}`,
    answer:marker || (payload.action==='translate'?'QA_FIXTURE_TRANSLATION：这是明确的测试译文，不来自真实模型。':payload.action==='question'?`QA_FIXTURE_ANSWER：${payload.question}`:'QA_FIXTURE_OVERVIEW：测试研究方法与证据概览。'),
    sections:[{heading:'QA 测试证据',content:'用于验证结果显示和页码跳转的测试内容。',pages:[Math.min(2,payload.pages.length)]}],
    citedPages:[Math.min(2,payload.pages.length)],scope:'仅本地自动化测试 fixture，未调用真实 AI',
  };
}
async function test(name,run) {
  try {await run();checks.push(name);console.log('PASS: '+name);}
  catch(error) {failures.push({name,error:error.message});console.error('FAIL: '+name+' — '+error.message);await activePage?.screenshot({path:path.join(output,'workspace-failure-'+failures.length+'.png'),fullPage:true}).catch(()=>{});}
}
try {
  const context = await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1});
  // Ignore AbortSignal only when explicitly enabled by a stale-response test.
  // Network replies can then arrive late, exercising the UI's identity guards.
  await context.addInitScript(() => {
    const nativeFetch=window.fetch.bind(window);
    window.fetch=(input,options)=>{
      const url=typeof input==='string'?input:input instanceof Request?input.url:String(input);
      if(window.__researchIgnoreAbort&&new URL(url,location.href).pathname==='/api/research')return nativeFetch(input,{...options,signal:undefined});
      return nativeFetch(input,options);
    };
  });
  await context.route('**/api/research',async route => {
    if(route.request().method()!=='POST'){await route.abort();return;}
    const payload=route.request().postDataJSON();requests.push(payload);
    if(holdNext){holdNext=false;held.push({route,payload});return;}
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:fixture(payload)})});
  });
  // Document overview/question now prepares every page's visual evidence first.
  // Keep this interaction suite entirely local and free of real model calls.
  await context.route('**/api/research/document-vision',async route=>{
    const cacheKey='workspace-fixture-v1';
    if(route.request().method()==='GET'){await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({cacheKey})});return;}
    const payload=route.request().postDataJSON();
    await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({cacheKey,pages:payload.sources.map(source=>({page:source.page,summary:`QA 工作台测试第 ${source.page} 页的模拟图文证据。`,hasVisuals:true}))})});
  });
  for(const pattern of ['**/api/analysis','**/api/analysis/dictionary'])await context.route(pattern,route=>route.abort());
  const page=await context.newPage();activePage=page;page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'欢迎回来',exact:true}).waitFor();
  await test('login no longer displays the legacy email sign-in entry',async()=>{
    assert.equal(await page.getByText('使用旧邮箱账号登录',{exact:true}).count(),0);
  });
  const username='rws_'+Date.now().toString(36)+'_'+randomBytes(3).toString('hex');
  const register=await context.request.post(origin+'/api/auth/sign-up/username',{headers:{Origin:origin},data:{username,password:'QA-'+randomBytes(20).toString('hex')}});
  assert.ok(register.ok(),`Local QA registration failed (${register.status()}).`);
  await page.goto(origin+'/research',{waitUntil:'domcontentloaded'});
  await page.locator('.research-empty').waitFor({timeout:45000});
  async function settled(number) {
    await page.waitForFunction(number=>{
      const host=document.querySelector('.rpv-page'),layer=host?.querySelector('.rpv-text-layer');
      return host?.getAttribute('aria-busy')==='false'&&layer?.getAttribute('aria-label')===`论文第 ${number} 页可选文字`&&layer.querySelectorAll('span').length>2;
    },number,{timeout:45000});
    await page.waitForFunction(()=>!document.querySelector('.rpv-footer')?.textContent?.includes('正在准备全文搜索'),null,{timeout:45000});
  }
  async function selectNativeText(edge='first',contains='') {
    await page.waitForFunction(()=>document.querySelector('.rpv-page')?.getAttribute('aria-busy')==='false');
    return page.evaluate(({edge,contains})=>{
      const spans=[...document.querySelectorAll('.rpv-text-layer span')];
      const candidates=spans.filter(span=>span.textContent.trim().length>35&&span.firstChild?.nodeType===Node.TEXT_NODE);
      const target=(contains&&candidates.find(span=>span.textContent.includes(contains)))||(edge==='last'?candidates.at(-1):candidates[0]);
      if(!target)throw Error('No PDF text span available for workspace selection.');
      const range=document.createRange();range.selectNodeContents(target);const selected=window.getSelection();selected.removeAllRanges();selected.addRange(range);document.dispatchEvent(new Event('selectionchange'));
      return selected.toString().replace(/\s+/g,' ').trim();
    },{edge,contains});
  }
  async function selectText(edge='first') {
    const expected=await selectNativeText(edge);
    await page.waitForFunction(text=>document.querySelector('.research-selected blockquote')?.textContent.trim()===text,expected,{timeout:5000});
    return expected;
  }
  async function go(number) {const input=page.getByLabel('论文页码',{exact:true});await input.fill(String(number));await input.press('Enter');await settled(number);}
  async function releaseLate(marker) {
    const item=held.shift();assert.ok(item,'Expected a held AI request.');
    await item.route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:fixture(item.payload,marker)})});
    await page.waitForTimeout(250);
    assert.equal(await page.getByText(marker,{exact:true}).count(),0,'A late result leaked into the current UI.');
  }
  await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles(pdfPath);await settled(1);
  await test('upload, selection, translation payload and visible fixture',async()=>{
    await go(2);const text=await selectText();const before=requests.length;
    await page.getByRole('button',{name:'翻译选文',exact:true}).click();
    await page.getByText('QA_FIXTURE_TRANSLATION：这是明确的测试译文，不来自真实模型。',{exact:true}).waitFor();
    assert.equal(requests.length,before+1);const payload=requests.at(-1);
    assert.equal(payload.action,'translate');assert.equal(payload.selection.page,2);assert.equal(payload.selection.text,text);
    assert.ok(payload.pages.length>=2);assert.ok(payload.pages.every(item=>Number.isInteger(item.page)&&typeof item.text==='string'));
    assert.ok(payload.selection.context.length>0);assert.ok(payload.title.length>0);
    await page.screenshot({path:path.join(output,'workspace-translation.png'),fullPage:true});
  });
  await test('save complete analysis while retaining manual draft, then restore after reload',async()=>{
    const manualDraft='QA_MANUAL_DRAFT_KEEP_单独保存解读时保留';
    await page.getByRole('tab',{name:/笔记/}).click();
    await page.getByRole('textbox',{name:'阅读笔记内容',exact:true}).fill(manualDraft);
    await page.getByRole('tab',{name:'选文',exact:true}).click();
    await page.getByRole('button',{name:'保存选文与解读',exact:true}).click();
    await page.getByText('已加入阅读笔记',{exact:true}).waitFor();
    await page.getByRole('tab',{name:/笔记/}).click();
    assert.equal(await page.locator('.research-note').count(),1);
    assert.equal(await page.getByRole('textbox',{name:'阅读笔记内容',exact:true}).inputValue(),manualDraft,'Saving AI analysis cleared the independent manual draft.');
    const complete=await page.locator('.research-note').innerText();
    for(const expected of ['QA_FIXTURE_TRANSLATION','QA 测试证据','用于验证结果显示和页码跳转的测试内容。','原文：第 2 页'])assert.ok(complete.includes(expected),'Saved analysis omitted '+expected);
    assert.ok(!complete.includes(manualDraft),'The independent draft was incorrectly included in the AI note.');
    await page.screenshot({path:path.join(output,'workspace-complete-analysis-note.png'),fullPage:true});
    await page.getByRole('textbox',{name:'阅读笔记内容',exact:true}).fill('');
    await page.reload({waitUntil:'domcontentloaded'});await settled(2);
    await page.getByRole('tab',{name:/笔记/}).click();
    await page.locator('.research-note').waitFor();
    const restored=await page.locator('.research-note').innerText();
    for(const expected of ['QA_FIXTURE_TRANSLATION','QA 测试证据','用于验证结果显示和页码跳转的测试内容。','原文：第 2 页'])assert.ok(restored.includes(expected),'Reloaded note omitted '+expected);
  });
  await test('overview evidence link navigates to source page',async()=>{
    await go(1);await page.getByRole('tab',{name:'概览',exact:true}).click();
    await page.getByRole('button',{name:'生成论文概览',exact:true}).click();
    await page.getByText('QA_FIXTURE_OVERVIEW：测试研究方法与证据概览。',{exact:true}).waitFor();
    assert.equal(requests.at(-1).action,'overview');
    await page.getByRole('button',{name:'依据 · 第 2 页',exact:true}).click();await settled(2);
    assert.equal(await page.getByLabel('论文页码',{exact:true}).inputValue(),'2');
    await page.screenshot({path:path.join(output,'workspace-overview.png'),fullPage:true});
  });
  await test('two-round questions retain prior user and assistant messages',async()=>{
    await page.getByRole('tab',{name:'问答',exact:true}).click();
    const input=page.getByLabel('提问或继续追问',{exact:true});
    await input.fill('  QA 第一轮：研究方法是什么？  ');await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('QA_FIXTURE_ANSWER：QA 第一轮：研究方法是什么？',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'','The sent question was not cleared.');
    assert.deepEqual(requests.at(-1).history,[]);
    await input.fill('QA 第二轮：该方法的局限呢？');await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('QA_FIXTURE_ANSWER：QA 第二轮：该方法的局限呢？',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'');
    assert.deepEqual(requests.at(-1).history,[{role:'user',content:'QA 第一轮：研究方法是什么？'},{role:'assistant',content:'QA_FIXTURE_ANSWER：QA 第一轮：研究方法是什么？'}]);
    await page.screenshot({path:path.join(output,'workspace-conversation.png'),fullPage:true});
  });
  await test('question clears before a delayed answer and preserves the next draft',async()=>{
    const input=page.getByLabel('提问或继续追问',{exact:true});
    await input.fill('QA 延迟回答问题');holdNext=true;
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#research-question')?.value==='');
    await page.locator('.research-ai-progress').waitFor();
    await input.fill('QA 下一轮未发送草稿');
    const item=held.shift();assert.ok(item,'Expected a held question request.');
    await item.route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result:fixture(item.payload)})});
    await page.getByText('QA_FIXTURE_ANSWER：QA 延迟回答问题',{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'QA 下一轮未发送草稿','A successful answer cleared a newer draft.');
    await input.fill('');
  });
  await test('failed question restores its text without overwriting a newer or cleared draft',async()=>{
    const input=page.getByLabel('提问或继续追问',{exact:true});
    for(const changed of ['unchanged','newer','cleared']) {
      const submitted='QA 失败问题 '+changed;
      await input.fill(submitted);holdNext=true;
      await page.getByRole('button',{name:'发送',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('#research-question')?.value==='');
      await page.locator('.research-ai-progress').waitFor();
      if(changed!=='unchanged')await input.fill('QA 用户正在编辑的新草稿');
      if(changed==='cleared')await input.fill('');
      const item=held.shift();assert.ok(item,'Expected a held failing question request.');
      await item.route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:'QA 模拟问答失败 '+changed})});
      await page.getByText('QA 模拟问答失败 '+changed,{exact:true}).waitFor();
      assert.equal(await input.inputValue(),changed==='unchanged'?submitted:changed==='newer'?'QA 用户正在编辑的新草稿':'');
      assert.equal(await page.locator('.research-user-message').filter({hasText:submitted}).count(),0);
    }
    await input.fill('');
  });
  await test('failed note save preserves draft and retries the same pending note',async()=>{
    await page.getByRole('tab',{name:/笔记/}).click();
    const draft='QA_PENDING_NOTE_唯一重试笔记';const newer='QA_NEWER_DRAFT_失败后继续编辑';
    const editor=page.getByRole('textbox',{name:'阅读笔记内容',exact:true});await editor.fill(draft);
    await page.evaluate(marker=>{
      const original=IDBObjectStore.prototype.put;window.__researchOriginalPut=original;window.__researchFailNote=true;
      IDBObjectStore.prototype.put=function(value,...args){if(this.name==='papers'&&window.__researchFailNote&&value.notes?.some(note=>note.content===marker))throw new DOMException('QA injected quota failure','QuotaExceededError');return original.call(this,value,...args);};
    },draft);
    await page.getByRole('button',{name:'保存笔记',exact:true}).click();
    await page.getByRole('button',{name:'重试保存',exact:true}).waitFor();assert.equal(await editor.inputValue(),draft);
    await editor.fill(newer);await go(3);
    await page.evaluate(()=>{window.__researchFailNote=false;});
    await page.getByRole('button',{name:'重试保存',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.research-banner')?.textContent?.includes('本机保存失败'));
    assert.equal(await editor.inputValue(),newer,'Retry overwrote a newer unsaved draft.');
    assert.equal(await page.locator('.research-note').filter({hasText:draft}).count(),1);
    assert.equal(await page.locator('.research-note').count(),2);
    await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__researchOriginalPut;});
    await page.screenshot({path:path.join(output,'workspace-note-retry.png'),fullPage:true});
    // Persist the newer draft as its own note before reloading; no draft is discarded.
    await page.getByRole('button',{name:'保存笔记',exact:true}).click();await page.getByText('已加入阅读笔记',{exact:true}).waitFor();
    await page.reload({waitUntil:'domcontentloaded'});await settled(3);await page.getByRole('tab',{name:/笔记/}).click();
    assert.equal(await page.locator('.research-note').filter({hasText:draft}).count(),1);assert.equal(await page.locator('.research-note').filter({hasText:newer}).count(),1);assert.equal(await page.locator('.research-note').count(),3);
  });
  await test('cancel prevents a late successful AI response from rendering',async()=>{
    await page.evaluate(()=>{window.__researchIgnoreAbort=true;});await selectText();holdNext=true;
    await page.getByRole('button',{name:'翻译选文',exact:true}).click();
    await page.locator('.research-ai-progress').waitFor();
    await page.locator('.research-ai-progress').getByRole('button',{name:'取消',exact:true}).click();
    await releaseLate('QA_LATE_CANCEL_MUST_NOT_RENDER');
    assert.equal(await page.locator('.research-ai-progress').count(),0);
  });
  await test('turning a page prevents a late selected-text result from rendering',async()=>{
    await selectText();holdNext=true;await page.getByRole('button',{name:'翻译选文',exact:true}).click();await page.locator('.research-ai-progress').waitFor();
    await go(2);await releaseLate('QA_LATE_PAGE_MUST_NOT_RENDER');assert.equal(await page.locator('.research-selected').count(),0);
  });
  await test('cross-page selections translate and persist both source pages, while ordinary selection still replaces',async()=>{
    // Use pages present in the bundled three-page fixture as well as longer PDFs.
    await go(2);
    const first=await selectText('last');
    await page.getByRole('button',{name:'跨页接续选文',exact:true}).click();
    await page.getByRole('button',{name:'结束接续',exact:true}).waitFor();
    await go(3);
    assert.ok((await page.locator('.research-selected').innerText()).includes(first),'Turning a page cleared a locked fragment.');
    const second=await selectNativeText('first','several types of audio features');
    await page.waitForFunction(text=>document.querySelector('.research-assistant')?.textContent.includes(text),second);
    assert.ok(await page.getByRole('button',{name:'翻译选文',exact:true}).isDisabled(),'Analysis was enabled before the candidate was added.');
    await page.getByRole('button',{name:'加入选文',exact:true}).click();
    await page.waitForFunction(text=>document.querySelector('.research-selected blockquote')?.textContent.includes(text),second);
    const merged=await page.locator('.research-selected blockquote').innerText();
    assert.ok(merged.includes(first)&&merged.includes(second),'The combined quote omitted one of its pages.');
    assert.ok((await page.locator('.research-selected').innerText()).includes('第 2、3 页'),'Combined selection did not show both page numbers.');
    // Dragging the same fragment again must require an explicit action and must not duplicate it.
    await selectNativeText('first','several types of audio features');
    await page.waitForTimeout(230);
    const add=page.getByRole('button',{name:'加入选文',exact:true});
    if(await add.isVisible()) {
      if(await add.isEnabled())await add.click();
      const cancel=page.getByRole('button',{name:'取消本段',exact:true});
      if(await cancel.isVisible())await cancel.click();
    }
    assert.equal(await page.locator('.research-selected blockquote').innerText(),merged,'A repeated native selection duplicated the fragment.');
    await page.getByRole('button',{name:'结束接续',exact:true}).click();
    const before=requests.length;
    await page.getByRole('button',{name:'翻译选文',exact:true}).click();
    await page.getByText('QA_FIXTURE_TRANSLATION：这是明确的测试译文，不来自真实模型。',{exact:true}).waitFor();
    assert.equal(requests.length,before+1);
    const request=requests.at(-1);
    assert.equal(request.selection.page,2);
    assert.deepEqual(request.selection.segments.map(value=>value.page),[2,3]);
    assert.deepEqual(request.selection.segments.map(value=>value.text),[first,second]);
    assert.ok(request.selection.text.includes(first)&&request.selection.text.includes(second));
    await page.getByRole('button',{name:'保存选文与解读',exact:true}).click();
    await page.getByText('已加入阅读笔记',{exact:true}).waitFor();
    await page.getByRole('tab',{name:/笔记/}).click();
    let saved=page.locator('.research-note').filter({hasText:first}).filter({hasText:second});
    await saved.waitFor();
    assert.equal(await saved.count(),1);
    await page.screenshot({path:path.join(output,'workspace-cross-page-note.png'),fullPage:true});
    await page.reload({waitUntil:'domcontentloaded'});await settled(3);
    await page.getByRole('tab',{name:/笔记/}).click();
    saved=page.locator('.research-note').filter({hasText:first}).filter({hasText:second});
    await saved.waitFor();
    assert.equal(await saved.count(),1,'The cross-page note was not restored after reload.');
    const stored=await page.evaluate(async ({first,second})=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('transight-research');request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{const db=request.result;const tx=db.transaction('papers','readonly');const all=tx.objectStore('papers').getAll();all.onsuccess=()=>resolve(all.result.flatMap(paper=>paper.notes).find(note=>note.quote.includes(first)&&note.quote.includes(second)));all.onerror=()=>reject(all.error);tx.oncomplete=()=>db.close();};
    }),{first,second});
    assert.deepEqual(stored.pages,[2,3],'IndexedDB lost cross-page note source metadata.');
    const downloadEvent=page.waitForEvent('download');
    await page.getByRole('button',{name:'导出 Markdown',exact:true}).click();
    const download=await downloadEvent,exportedPath=path.join(output,'workspace-cross-page-notes.md');
    await download.saveAs(exportedPath);
    const exported=fs.readFileSync(exportedPath,'utf8');
    assert.ok(exported.includes('第 2、3 页')&&exported.includes(first)&&exported.includes(second),'Markdown export lost the combined quote or its pages.');
    await saved.getByRole('button',{name:'第 2 页',exact:true}).click();await settled(2);
    await saved.getByRole('button',{name:'第 3 页',exact:true}).click();await settled(3);
    await page.getByRole('tab',{name:'选文',exact:true}).click();
    const ordinaryFirst=await selectText();
    const ordinarySecond=await selectText('last');
    assert.notEqual(ordinaryFirst,ordinarySecond);
    assert.equal((await page.locator('.research-selected blockquote').innerText()).trim(),ordinarySecond,'Ordinary selection unexpectedly appended to an earlier quote.');
  });
  await test('a new cross-page candidate rejects a late AI reply and can be bookmarked without analysis',async()=>{
    await go(3);const first=await selectText('last');
    holdNext=true;await page.getByRole('button',{name:'翻译选文',exact:true}).click();await page.locator('.research-ai-progress').waitFor();
    await page.getByRole('button',{name:'跨页接续选文',exact:true}).click();
    await go(2);const second=await selectNativeText();
    await page.waitForFunction(text=>document.querySelector('.research-assistant')?.textContent.includes(text),second);
    await releaseLate('QA_LATE_CROSS_PAGE_MUST_NOT_RENDER');
    await page.getByRole('button',{name:'加入选文',exact:true}).click();
    await page.getByRole('button',{name:'结束接续',exact:true}).click();
    const before=requests.length;
    await page.getByRole('button',{name:'收藏选文',exact:true}).click();
    await page.getByText('已加入阅读笔记',{exact:true}).waitFor();
    assert.equal(requests.length,before,'Bookmarking an excerpt unexpectedly called an AI endpoint.');
    await page.getByRole('tab',{name:/笔记/}).click();
    let saved=page.locator('.research-note').filter({hasText:first}).filter({hasText:second});
    await saved.waitFor();assert.equal(await saved.count(),1);
    await page.reload({waitUntil:'domcontentloaded'});await settled(2);
    await page.getByRole('tab',{name:/笔记/}).click();
    saved=page.locator('.research-note').filter({hasText:first}).filter({hasText:second});await saved.waitFor();
    assert.equal(await saved.count(),1);
    assert.equal(await saved.getByRole('button',{name:'第 2 页',exact:true}).count(),1);
    assert.equal(await saved.getByRole('button',{name:'第 3 页',exact:true}).count(),1);
    await page.screenshot({path:path.join(output,'workspace-cross-page-bookmark.png'),fullPage:true});
  });
  await test('switching document prevents a late result and clears temporary conversation',async()=>{
    await selectText();holdNext=true;await page.getByRole('button',{name:'翻译选文',exact:true}).click();await page.locator('.research-ai-progress').waitFor();
    if(path.resolve(secondPdf)===path.resolve(pdfPath)){
      const altered=Buffer.concat([fs.readFileSync(pdfPath),Buffer.from('\n% QA separate document\n')]);
      await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles({name:'workspace-second.pdf',mimeType:'application/pdf',buffer:altered});
    }else await page.getByLabel('导入科研PDF',{exact:true}).setInputFiles(secondPdf);
    await settled(1);await releaseLate('QA_LATE_DOCUMENT_MUST_NOT_RENDER');
    assert.equal(await page.locator('.research-paper-list article').count(),2);assert.equal(await page.locator('.research-selected').count(),0);
    await page.getByRole('tab',{name:'问答',exact:true}).click();assert.equal(await page.locator('.research-user-message').count(),0);
  });
  await test('390px mobile automatically closes library on resize and reload, with no horizontal overflow',async()=>{
    await page.setViewportSize({width:390,height:844});await settled(1);
    await page.waitForFunction(()=>!document.querySelector('.research-library'));
    assert.equal(await page.locator('.research-library').count(),0,'Library did not automatically collapse below 900px.');
    await page.reload({waitUntil:'domcontentloaded'});await settled(1);
    assert.equal(await page.locator('.research-library').count(),0,'Library was open by default on a mobile load.');
    const dimensions=await page.evaluate(()=>({viewport:innerWidth,html:document.documentElement.scrollWidth,body:document.body.scrollWidth}));
    assert.ok(dimensions.html<=dimensions.viewport+1&&dimensions.body<=dimensions.viewport+1,JSON.stringify(dimensions));
    await page.screenshot({path:path.join(output,'workspace-mobile.png'),fullPage:true});
  });
  await test('no browser runtime errors',async()=>assert.deepEqual(pageErrors,[]));
  const report={passed:!failures.length,checks,failures,requests:requests.map(request=>({action:request.action,pages:request.pages.length,selectionPage:request.selection?.page,selectionPages:request.selection?.segments?.map(segment=>segment.page),historyItems:request.history?.length})),realAICalls:0,pageErrors};
  fs.writeFileSync(path.join(output,'workspace-test-report.json'),JSON.stringify(report,null,2));
  assert.equal(failures.length,0,JSON.stringify(failures,null,2));
  console.log(JSON.stringify(report));
} catch(error) {
  await activePage?.screenshot({path:path.join(output,'workspace-fatal.png'),fullPage:true}).catch(()=>{});
  if(activePage)fs.writeFileSync(path.join(output,'workspace-fatal.txt'),await activePage.locator('body').innerText().catch(()=>''));
  throw error;
} finally {
  for(const item of held)await item.route.abort().catch(()=>{});
  await browser.close();
}



