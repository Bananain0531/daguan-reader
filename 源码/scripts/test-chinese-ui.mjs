import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_CHINESE_ORIGIN||'http://127.0.0.1:5173';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Chinese UI tests use a local preview only.');
const output=path.resolve('tmp/chinese-ui');fs.mkdirSync(output,{recursive:true});
const checks=[],failures=[],errors=[],remoteRequests=[],modelRequests=[],unexpectedAI=[],legacyPreferenceRequests=[];
let page,context,bookId,firstMark;
const txtFixture='测试书名\n\n第一章 雨后\n\n中文导入与繁體、生僻字𠮷及 English 2026 混排。\n\n山光悦鸟性，\n潭影空人心。\n\n第二章 继续\n\n这是一段新的正文。';
const browser=await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL||'msedge',headless:true});
const btn=name=>page.getByRole('button',{name,exact:true});
async function check(name,run){try{await run();checks.push(name);console.log('PASS: '+name);}catch(error){failures.push({name,error:error.stack});console.error('FAIL: '+name+' — '+error.message);await page?.screenshot({path:path.join(output,'failure-'+failures.length+'.png'),fullPage:true}).catch(()=>{});}}
async function register(client){
  const response=await client.request.post(origin+'/api/auth/sign-up/username',{headers:{Origin:origin},data:{username:'zhqa_'+Date.now().toString(36)+'_'+randomBytes(3).toString('hex'),password:'QA-'+randomBytes(20).toString('hex')}});
  assert.ok(response.ok(),'Local QA account creation failed ('+response.status()+').');
}
async function state(id=bookId){const response=await context.request.get(origin+'/api/chinese/books/'+id);assert.ok(response.ok(),'State GET '+response.status());return (await response.json()).state;}
async function saved(predicate,id=bookId){for(let n=0;n<100;n++){const value=await state(id);if(predicate(value))return value;await page.waitForTimeout(100);}throw Error('Timed out waiting for committed Chinese state.');}
async function ready(){await page.locator('.zh-reading-scroll p[data-zh-paragraph]').first().waitFor({timeout:45000});}
async function drag(paragraph=0,start=2,end=18){
  const target=page.locator(`.zh-reading-scroll p[data-zh-paragraph="${paragraph}"]`).first();await target.scrollIntoViewIfNeeded();
  // DOM Ranges measure glyph positions only. The selection itself is a real mouse drag.
  const points=await target.evaluate((element,{start,end})=>{
    const nodes=[],walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);let node;while((node=walker.nextNode()))nodes.push(node);
    const point=offset=>{let n=offset;for(const node of nodes){if(n<=node.textContent.length){const range=document.createRange();range.setStart(node,n);range.collapse(true);const box=range.getBoundingClientRect();return {x:box.x,y:box.y+box.height/2};}n-=node.textContent.length;}throw Error('Selection offset out of range');};
    return {start:point(start),end:point(end)};
  },{start,end});
  await page.mouse.move(points.start.x+.5,points.start.y);await page.mouse.down();await page.mouse.move(points.end.x+.5,points.end.y,{steps:15});await page.mouse.up();
  await page.getByLabel('选文操作',{exact:true}).waitFor();
  const selected=await page.evaluate(()=>window.getSelection()?.toString().trim());assert.ok(selected?.length>3,'Native drag did not select meaningful text.');return selected;
}
async function openNotes(){if(!await page.getByLabel('阅读笔记',{exact:true}).isVisible().catch(()=>false))await btn('打开笔记').click();}
async function installRoutes(client){await client.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(/^https?:/.test(url.protocol)&&url.origin!==origin){remoteRequests.push(url.origin);return route.abort();}
  if(url.pathname==='/api/chinese/preferences'){legacyPreferenceRequests.push(route.request().method());return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'QA: legacy preferences unavailable'})});}
  if(url.pathname==='/api/chinese-analysis'&&route.request().method()==='POST'){
    const input=route.request().postDataJSON();modelRequests.push(input);
    const position=input.selection?.start||input.position,text=input.selection?.text||'雨停的时候，林遥刚好走到巷口。';
    const result={title:'QA 模拟中文解读',primary:'QA 模拟结果：这段文字通过细节描写呈现人物的观察与心境。',sections:[{heading:'结合原文',content:'QA 模拟说明，仅用于界面验证，不代表真实模型效果。',citations:['qa-source']}],citations:[{id:'qa-source',chapter:position.chapter,paragraph:position.paragraph,start:position.offset||0,end:(position.offset||0)+text.length,text,chapterTitle:'第一章 旧书店'}],scope:input.scope==='book'?'全书':'读到这里',scopeKey:'qa-'+input.scope+'-'+position.chapter+'-'+position.paragraph+'-'+position.offset,contentRevision:input.contentRevision||'qa-revision'};
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({result})});
  }
  if(route.request().method()==='POST'&&/^\/api\/(research|analysis|chat)/.test(url.pathname)){unexpectedAI.push(url.pathname);return route.abort();}
  return route.continue();
});}

try{
  context=await browser.newContext({viewport:{width:1395,height:884},deviceScaleFactor:1});await installRoutes(context);page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});await register(context);await context.storageState({path:path.resolve('tmp/unified-ui-auth.json')});
  const session=await(await context.request.get(origin+'/api/auth/get-session')).json(),legacyKey=`transight-chinese-draft:v1:transight:${session.user.id}:preferences`,legacyDraft=JSON.stringify({fontSize:30,theme:'dark'});
  await page.addInitScript(({key,draft})=>localStorage.setItem(key,draft),{key:legacyKey,draft:legacyDraft});await page.goto(origin+'/chinese',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor({timeout:45000});
  await btn('阅读原创示例').click();await ready();
  const shelf=await context.request.get(origin+'/api/chinese/library');const entries=(await shelf.json()).entries;assert.equal(entries.length,1);bookId=entries[0].id;
  await check('Chinese original sample opens with continuous native text and independent mode state',async()=>{
    assert.equal(await page.locator('.zh-reading-scroll p[data-zh-paragraph]').count(),7);
    assert.equal(await page.locator('.zh-prose').getAttribute('lang'),'zh-CN');
    const before=await state();assert.equal(before.annotations.length,0);
    const english=await context.request.get(origin+'/api/library?profile=english');assert.ok(!(await english.json()).entries.some(entry=>entry.id===bookId));
    assert.equal(modelRequests.length,0,'Importing and reading must not invoke an AI model.');
    assert.deepEqual(legacyPreferenceRequests,[],'Shared preference UI must not read or write the obsolete endpoint.');
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),legacyKey),legacyDraft,'The old local preference draft must remain available for deliberate recovery.');
    assert.equal(await page.getByRole('alert').filter({hasText:'QA: legacy preferences unavailable'}).count(),0);
  });
  await check('real mouse selection persists exact text anchor and a visible highlight',async()=>{
    await drag();await btn('高亮选文').click();const value=await saved(state=>state.annotations.length===1);firstMark=value.annotations[0];
    assert.equal(firstMark.kind,'highlight');assert.equal(firstMark.range.start.paragraph,0);assert.ok(firstMark.range.text.length>3);
    await page.waitForFunction(()=>document.querySelector('.zh-reading-scroll mark,[data-zh-highlight]'));
  });
  await check('font changes and reload preserve source highlight and account preferences',async()=>{
    await btn('阅读设置').click();const size=page.getByLabel('中文字号',{exact:true});await size.focus();for(let step=0;step<4;step++)await size.press('ArrowRight');
    await page.waitForFunction(()=>document.querySelector('.zh-prose')&&getComputedStyle(document.querySelector('.zh-prose')).fontSize==='24px');
    for(let n=0;n<80;n++){const response=await context.request.get(origin+'/api/reading-preferences');if((await response.json()).preferences.chinese.fontSize===24)break;await page.waitForTimeout(100);if(n===79)throw Error('Preference was not committed.');}
    await page.reload({waitUntil:'domcontentloaded'});
    assert.equal(new URL(page.url()).searchParams.get('book'),bookId,'Refresh must keep the explicit book URL.');
    await ready();assert.deepEqual((await state()).annotations[0].range,firstMark.range);await page.waitForFunction(()=>document.querySelector('.zh-reading-scroll mark,[data-zh-highlight]'));
  });
  await check('annotations and bookmarks save, locate and export with original chapter text',async()=>{
    await drag(1);await btn('写批注').click();await page.getByLabel('批注内容',{exact:true}).fill('QA 个人批注：观察细节和直接下结论应当分开。');await btn('保存批注').click();
    const noted=await saved(value=>value.annotations.some(note=>note.note.includes('QA 个人批注')));assert.equal(noted.annotations.length,2);
    await btn('添加书签').click();await saved(value=>value.annotations.some(note=>note.kind==='bookmark'));
    await openNotes();const panel=page.getByLabel('阅读笔记',{exact:true});await panel.getByText('QA 个人批注：观察细节和直接下结论应当分开。',{exact:true}).waitFor();
    const download=page.waitForEvent('download');await panel.getByRole('button',{name:'导出笔记',exact:true}).click();const file=await download,filename=path.join(output,file.suggestedFilename());await file.saveAs(filename);const markdown=fs.readFileSync(filename,'utf8');assert.match(markdown,/雨停之后/);assert.match(markdown,/QA 个人批注/);assert.match(markdown,/第一章/);
  });
  await check('failed highlight save retains a retryable draft and deletion updates committed notes',async()=>{
    await drag(3);const before=await state();let blocked=false;
    const outage=async route=>{if(!blocked&&route.request().method()==='PUT'){blocked=true;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'QA 保存暂时不可用'})});}return route.continue();};
    await page.route('**/api/chinese/books/*',outage);
    try{
      await btn('高亮选文').click();await btn('重试保存').waitFor({timeout:10000});assert.equal((await state()).annotations.length,before.annotations.length,'Failed request must not claim a committed mark.');
      assert.ok(await page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('transight-chinese-draft:')&&localStorage.getItem(key).includes('annotations'))));
    }finally{await page.unroute('**/api/chinese/books/*',outage);}
    await btn('重试保存').click();await saved(value=>value.annotations.length===before.annotations.length+1);
    await openNotes();await page.getByRole('button',{name:'删除笔记 '+firstMark.id,exact:true}).click();await saved(value=>!value.annotations.some(note=>note.id===firstMark.id));
    assert.ok((await state()).annotations.some(note=>note.note.includes('QA 个人批注')),'Deleting a mark must preserve other notes.');
  });
  await check('concurrent edits require explicit retry and merge unrelated notes without losing either tab',async()=>{
    await page.waitForTimeout(900);const snapshot=await state(),now=Date.now();
    const remote={id:'qa-other-tab-bookmark',kind:'bookmark',contentRevision:snapshot.contentRevision,position:{chapter:0,paragraph:6,offset:0},color:'blue',note:'QA 另一页面的记录',createdAt:now,updatedAt:now};
    const response=await context.request.put(origin+'/api/chinese/books/'+bookId,{headers:{Origin:origin},data:{contentRevision:snapshot.contentRevision,expectedVersion:snapshot.version,annotations:[...snapshot.annotations,remote]}});assert.ok(response.ok());
    await drag(4);let writes=0;const count=request=>{if(request.method()==='PUT'&&new URL(request.url()).pathname==='/api/chinese/books/'+bookId)writes++;};page.on('request',count);
    try{
      await btn('高亮选文').click();await page.getByText(/其他页面已更新阅读记录/).waitFor({timeout:10000});const conflictedWrites=writes;
      await page.locator('.zh-reading-scroll').evaluate(element=>{element.dispatchEvent(new Event('scroll'));});await page.waitForTimeout(1100);assert.equal(writes,conflictedWrites,'A conflict must not auto-overwrite the other tab.');
      await btn('重试保存').click();const merged=await saved(value=>value.annotations.length===snapshot.annotations.length+2);assert.ok(merged.annotations.some(note=>note.id===remote.id));assert.ok(merged.annotations.some(note=>note.range?.start.paragraph===4));
    }finally{page.off('request',count);}
  });
  await check('Chinese AI selection and follow-up preserve earlier answers across chapter navigation',async()=>{
    await btn('打开AI助手').click();await drag(2);await btn('AI解读').click();await page.getByText('QA 模拟结果：这段文字通过细节描写呈现人物的观察与心境。',{exact:true}).first().waitFor({timeout:15000});
    assert.equal(modelRequests.at(-1).action,'explain');assert.equal(modelRequests.at(-1).scope,'read');assert.ok(modelRequests.at(-1).selection?.text);
    await btn('章节目录').click();await page.getByLabel('目录与搜索',{exact:true}).getByRole('button',{name:/第二章 一条没有名字的路/}).click();await ready();await btn('打开AI助手').click();
    assert.ok(await page.getByText('QA 模拟结果：这段文字通过细节描写呈现人物的观察与心境。',{exact:true}).count()>0,'Changing chapters cleared the conversation.');
    const question=page.getByLabel('向中文AI提问',{exact:true});await question.fill('林遥如何区分观察和判断？');await btn('发送').click();await page.waitForFunction(()=>document.querySelector('[aria-label="向中文AI提问"]')?.value==='');
    assert.equal(modelRequests.at(-1).action,'question');assert.ok(modelRequests.at(-1).history.length>=1,'Follow-up lacks earlier conversation.');
  });
  await check('desktop and mobile reading remain inside viewport and preserve source state',async()=>{
    for(const viewport of [{width:1395,height:884},{width:1280,height:800},{width:390,height:844}]){
      await page.setViewportSize(viewport);await page.waitForTimeout(250);
      const metrics=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,text:document.querySelector('.zh-reading-scroll')?.getBoundingClientRect().width}));assert.ok(metrics.width<=viewport.width+2,'Horizontal document overflow: '+JSON.stringify(metrics));assert.ok(metrics.text>250,'Text collapsed into a narrow column.');
      await page.screenshot({path:path.join(output,'reading-'+viewport.width+'.png'),fullPage:true});
    }
    await page.setViewportSize({width:1395,height:884});
  });
  await check('a second account cannot read first account state or preferences',async()=>{
    const other=await browser.newContext();await installRoutes(other);await register(other);
    const forbidden=await other.request.get(origin+'/api/chinese/books/'+bookId);assert.equal(forbidden.status(),404);
    const prefs=await other.request.get(origin+'/api/reading-preferences');assert.equal((await prefs.json()).preferences.chinese.fontSize,20);
    const library=await other.request.get(origin+'/api/chinese/library');assert.equal((await library.json()).entries.length,0);await other.close();
  });
  await check('UTF8 chapter import preserves Chinese mixed text and chapter structure',async()=>{
    await btn('返回中文书架').click();await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor();
    await page.getByLabel('导入中文书籍文件',{exact:true}).setInputFiles({name:'QA中文导入.txt',mimeType:'text/plain',buffer:Buffer.from(txtFixture)});
    const preview=page.getByRole('button',{name:'确认导入',exact:true});await Promise.race([ready(),preview.waitFor({timeout:15000}).then(()=>preview.click())]);await ready();
    await btn('章节目录').click();await page.getByLabel('目录与搜索',{exact:true}).getByRole('button',{name:/第一章 雨后/}).click();await ready();
    assert.match(await page.locator('.zh-reading-scroll').innerText(),/繁體.*𠮷.*English/);await btn('章节目录').click();assert.ok(await page.getByRole('button',{name:/第二章 继续/}).count()>0);
  });
  await check('reimporting the same Chinese source reuses the book and retains its notes',async()=>{
    await btn('章节目录').click();await drag(0,2,16);await btn('高亮选文').click();
    const before=(await(await context.request.get(origin+'/api/chinese/library')).json()).entries,entry=before.find(item=>item.id!==bookId);assert.ok(entry);
    const marked=await saved(value=>value.annotations.length===1,entry.id),markId=marked.annotations[0].id;
    await page.getByLabel('导入中文书籍文件',{exact:true}).setInputFiles({name:'QA中文导入.txt',mimeType:'text/plain',buffer:Buffer.from(txtFixture)});
    await page.getByText(/正在解析|正在保存/).waitFor({state:'hidden',timeout:30000}).catch(()=>{});await page.waitForTimeout(500);
    const after=(await(await context.request.get(origin+'/api/chinese/library')).json()).entries;assert.equal(after.length,before.length);assert.ok((await state(entry.id)).annotations.some(item=>item.id===markId));
  });
  await check('switching books keeps conversations separate and restores the earlier book history',async()=>{
    await btn('打开AI助手').click();assert.equal(await page.locator('.zh-chat').count(),0,'New book inherited another book conversation.');
    await page.getByLabel('向中文AI提问',{exact:true}).fill('这份测试文本包括哪些内容？');await btn('发送').click();await page.locator('.zh-chat').waitFor();
    assert.equal(modelRequests.at(-1).history.length,0,'New book sent another book history.');
    await btn('返回中文书架').click();await page.getByRole('button',{name:'阅读 雨停之后',exact:true}).click();await ready();if(!await page.getByLabel('中文AI助手',{exact:true}).isVisible().catch(()=>false))await btn('打开AI助手').click();
    assert.equal(await page.locator('.zh-chat').count(),2,'Original book conversation was not restored.');assert.equal(await page.getByText('这份测试文本包括哪些内容？',{exact:true}).count(),0,'New book question leaked back into original book.');
  });
  await check('Chinese shelves remove both cross-mode transfer controls and keep ordinary reading notes intact',async()=>{
    const before=await state();await page.getByTitle('书籍信息',{exact:true}).click();
    assert.equal(await btn('移到英语书架').count(),0,'Book information must not move the source to a different shelf.');
    await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'书籍信息',exact:true}).waitFor({state:'hidden'});
    await btn('返回中文书架').click();await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor();
    assert.equal(await page.locator('.zh-available').count(),0);
    assert.equal(await btn('从已有书籍以中文模式打开').count(),0,'The Chinese shelf must not offer an English-book transfer.');
    await page.getByRole('button',{name:'阅读 雨停之后',exact:true}).click();await ready();
    const restored=await state();assert.equal(restored.readingProfile,'chinese');assert.deepEqual(restored.annotations,before.annotations);
  });
  await check('a real mouse drag across paragraphs saves one exact newline-joined source range',async()=>{
    await btn('章节目录').click();await page.getByLabel('目录与搜索',{exact:true}).getByRole('button',{name:/第一章 旧书店/}).click();await ready();
    const points=await page.locator('.zh-prose').evaluate(element=>{
      const point=(paragraph,offset)=>{const parent=element.querySelector(`[data-zh-paragraph="${paragraph}"]`),walker=document.createTreeWalker(parent,NodeFilter.SHOW_TEXT);let node,n=offset;while((node=walker.nextNode())){if(n<=node.textContent.length){const range=document.createRange();range.setStart(node,n);range.collapse(true);const box=range.getBoundingClientRect();return {x:box.x,y:box.y+box.height/2};}n-=node.textContent.length;}throw Error('Missing source text');};
      return {start:point(0,4),end:point(1,12)};
    });
    const before=await state();await page.mouse.move(points.start.x+.5,points.start.y);await page.mouse.down();await page.mouse.move(points.end.x+.5,points.end.y,{steps:25});await page.mouse.up();await page.getByLabel('选文操作',{exact:true}).waitFor();await btn('高亮选文').click();
    const updated=await saved(value=>value.annotations.length===before.annotations.length+1),range=updated.annotations.find(value=>!before.annotations.some(old=>old.id===value.id)).range;
    assert.equal(range.start.paragraph,0);assert.equal(range.end.paragraph,1);assert.ok(range.text.includes('\n'));
    const source=(await(await context.request.get(origin+'/api/library/'+bookId)).json()).book;
    assert.equal(range.text,source.chapters[0].paragraphs[0].slice(range.start.offset)+'\n'+source.chapters[0].paragraphs[1].slice(0,range.end.offset));
  });
  await check('clean shelf and reading screenshots show the original sample without simulated AI output',async()=>{
    await btn('阅读设置').click();const size=page.getByLabel('中文字号',{exact:true});await size.focus();for(let step=0;step<4;step++)await size.press('ArrowLeft');await btn('关闭阅读设置').click();
    await btn('章节目录').click();await page.getByLabel('目录与搜索',{exact:true}).getByRole('button',{name:/第一章 旧书店/}).click();await page.waitForTimeout(4200);
    await page.screenshot({path:path.join(output,'clean-reader-1395.png'),fullPage:true});
    await btn('返回中文书架').click();await page.getByRole('heading',{name:'中文书架',exact:true}).waitFor();
    const testBook=(await(await context.request.get(origin+'/api/chinese/library')).json()).entries.find(item=>item.title==='QA中文导入');assert.ok(testBook,'The specific import fixture must be present before cleanup.');
    await btn('删除书籍 QA中文导入').click();await btn('删除书籍').click();await btn('阅读 QA中文导入').waitFor({state:'hidden'});assert.equal((await context.request.get(origin+'/api/chinese/books/'+testBook.id)).status(),404);
    await page.waitForTimeout(300);await page.screenshot({path:path.join(output,'clean-shelf-1395.png'),fullPage:true});
  });
  await check('no runtime errors, legacy preference requests or real model requests occurred',async()=>{assert.deepEqual(errors,[]);assert.deepEqual(remoteRequests,[]);assert.deepEqual(unexpectedAI,[]);assert.deepEqual(legacyPreferenceRequests,[]);assert.ok(modelRequests.length>=2);});
}catch(error){failures.push({name:'setup',error:error.stack});console.error(error.stack);await page?.screenshot({path:path.join(output,'setup-failure.png'),fullPage:true}).catch(()=>{});}
finally{fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,failures,errors,remoteRequests,unexpectedAI,mockedModelRequests:modelRequests.length},null,2));await browser.close();}
if(failures.length)process.exitCode=1;

