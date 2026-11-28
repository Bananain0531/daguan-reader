// Real Attention PDF and original canonical translation blocks in a disposable
// library. No generation, external requests, or user library access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/'),root=path.resolve(app,'../..');
const fixtureRoot=path.join(root,'.build-cache/research-author-layout-20261127');
const data=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'attention-all-pages.json'),'utf8'));
const blocks=data.pages.flatMap(p=>p.blocks),pdf=fs.readFileSync(path.join(fixtureRoot,'attention-is-all-you-need-v7.pdf')).toString('base64');
const hash='bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697';
const source=data.pages[4].derived.find(block=>block.text.startsWith('and queries come from'));
assert.ok(source?.rects.length,'actual source geometry required');
const note={id:'continuity-note',page:5,quote:source.text.split('\n•')[0],content:'自注意力的查询来源',createdAt:1700000000000,segments:[{page:5,text:source.text.split('\n•')[0],rects:[source.rects[0]]}]};
const translations={
  27:'• 在“编码器—解码器注意力”层中，查询来自解码器的前一层，',
  28:'而记忆键和值来自编码器的输出。这使解码器中的每个位置能够关注输入序列中的所有位置。这模拟了序列到序列模型中典型的编码器—解码器注意力机制。\n• 编码器包含自注意力层。在自注意力层中，所有键、值',
  29:'和查询均来自同一位置，在这里即编码器前一层的输出。编码器中的每个位置都可以关注前一层中的所有位置。\n• 类似地，解码器中的自注意力层允许解码器中的每个位置关注',
  30:'解码器中截至当前位置的所有位置。为保留自回归性质，需要阻止向左的信息流。实现方法是在缩放点积注意力内部，将 softmax 输入中对应非法连接的值设为负无穷。参见图2。',
};
const identity={model:'synthetic-continuity-model',providerRevision:'local-fixture',cacheKey:'research-translation-v1:'+'8'.repeat(64)};
const out=path.join(root,'.impeccable/review/research-notes-continuity-20261127');fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],external=[],evidence=[];
const mock={name:'notes-continuity-fixture',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/');if(file.endsWith('/local-assist/transport.ts')){const marker='const task = String(payload.task);';assert.ok(code.includes(marker));return code.replace(marker,marker+`if(task.startsWith('research'))return window.continuityProvider(payload);`);}if(file.endsWith('/src/provider-ipc.ts'))return code.replace(/export const providerAgentStatus=[^\n]+/,`export const providerAgentStatus=async()=>({installed:true,authenticated:true,models:[{id:'synthetic-continuity-model',name:'Local continuity',vision:true,efforts:['low','medium','high']}]});`);}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
const sheet=number=>page.locator(`.research-reflow-sheet[data-reflow-page="${number}"]`);
const secondItem=()=>sheet(5).locator('.research-reflow-row').filter({hasText:'编码器包含自注意力层'});
const notesPanel=()=>page.getByRole('complementary',{name:'科研笔记与书签'});
async function capture(name){await page.mouse.move(12,12);await pause(250);await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
async function showPage(number){
  await page.locator('.research-reflow-scroll').dispatchEvent('wheel',{deltaY:1});await pause(160);
  await sheet(number).scrollIntoViewIfNeeded();await page.waitForFunction(n=>document.querySelector(`.research-reflow-sheet[data-reflow-page="${n}"]`)?.dataset.ready==='true',number);await pause(350);await sheet(number).scrollIntoViewIfNeeded();
}
async function listRows(label){
  await showPage(5);
  const rows=await sheet(5).locator('.research-reflow-row').evaluateAll(nodes=>nodes.map(node=>({text:node.querySelector('.research-reflow-translation')?.textContent||'',source:node.querySelector('.research-reflow-source')?.textContent||'',id:node.querySelector('[data-block-id]')?.getAttribute('data-block-id'),parts:node.querySelector('[data-block-parts]')?.getAttribute('data-block-parts')})));
  const first=rows.filter(row=>row.text.includes('在“编码器—解码器注意力”层中'));
  const second=rows.filter(row=>row.text.includes('编码器包含自注意力层'));
  const third=rows.filter(row=>row.text.includes('类似地，解码器中的自注意力层'));
  assert.equal(first.length,1,label+': first list item');assert.equal(second.length,1,label+': second list item');assert.equal(third.length,1,label+': third list item');
  assert.equal(new Set([first[0].id,second[0].id,third[0].id]).size,3,label+': three independent list rows');
  assert.match(second[0].text,/键、值\s*和查询均来自同一位置/);assert.ok(second[0].text.includes('前一层中的所有位置'));
  assert.ok(first[0].text.includes('典型的编码器—解码器注意力机制'));assert.ok(third[0].text.includes('参见图2'));
  assert.ok(!rows.some(row=>/^\s*[•·]?\s*和查询/.test(row.text)),label+': continuation cannot be an orphan paragraph');
  assert.ok(!first[0].text.includes('编码器包含自注意力层')&&!second[0].text.includes('类似地'));
  evidence.push({case:label,rows:[first[0],second[0],third[0]]});await secondItem().scrollIntoViewIfNeeded();await pause(300);return [first[0],second[0],third[0]];
}
async function durable(fixture){return page.evaluate(async({reader,fixture,identity})=>{const base='/@fs/'+reader+'/lib/',storage=await import(base+'research-storage.ts'),cache=await import(base+'research-translation-cache.ts');const raw=await storage.readResearchFile(fixture.owner,fixture.paper),paper=await storage.getResearchPaper(fixture.owner,fixture.paper),rows=await cache.loadResearchTranslationCache(fixture.owner,fixture.paper,identity.cacheKey);rows.sort((a,b)=>a.page-b.page||a.index-b.index);return {hash:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await raw.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join(''),notes:paper.notes,highlights:paper.highlights||[],rows};},{reader,fixture,identity});}
async function position(){return page.evaluate(()=>({source:document.querySelector('.rpv-continuous-viewport')?.scrollTop,translation:document.querySelector('.research-reflow-scroll')?.scrollTop,mode:document.querySelector('[aria-label="科研阅读显示模式"] [aria-pressed="true"]')?.textContent}));}
async function openNotes(){if(!await notesPanel().isVisible())await button('阅读笔记').click();if(await notesPanel().getByRole('button',{name:'返回列表',exact:true}).isVisible())await notesPanel().getByRole('button',{name:'返回列表',exact:true}).click();await pause(400);}
async function noteVisit(label){
  await openNotes();await showPage(1);
  await page.locator('.research-reflow-scroll').evaluate(node=>{node.dispatchEvent(new WheelEvent('wheel',{deltaY:100}));node.scrollTop=100;node.dispatchEvent(new Event('scroll'));});await pause(700);
  const before=await position();await notesPanel().locator('.panel-record-row').filter({hasText:note.content}).click();await notesPanel().getByRole('button',{name:'查看原文',exact:true}).click();await button('返回原页').waitFor();
  await page.waitForFunction(()=>document.querySelector('.research-reflow-sheet[data-reflow-page="5"]')?.dataset.ready==='true');
  let alignment;
  for(let n=0;n<35;n++){
    alignment=await secondItem().evaluate(node=>{const host=node.closest('.research-reflow-scroll'),rect=node.getBoundingClientRect(),view=host.getBoundingClientRect();return {top:rect.top-view.top,bottom:rect.bottom-view.top,height:host.clientHeight,rows:host.querySelectorAll('.research-reflow-row').length};});
    if(alignment.top<alignment.height*.7&&alignment.bottom>alignment.height*.3)break;await pause(160);
  }
  assert.ok(alignment.top<alignment.height*.7&&alignment.bottom>alignment.height*.3,label+': second item is around the viewport center '+JSON.stringify(alignment));
  assert.equal((await position()).mode,before.mode,label+': note does not switch display mode');
  evidence.push({case:label,...alignment});await capture(label);
  await button('返回原页').click();await pause(850);const after=await position();
  assert.equal(after.mode,before.mode);assert.ok(Math.abs(after.translation-before.translation)<60,label+': restored translation position '+JSON.stringify({before,after}));
  if(before.mode==='对照')assert.ok(Math.abs(after.source-before.source)<60,label+': restored original position '+JSON.stringify({before,after}));
  evidence.push({case:label+'-return',before,after});
}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1399,height:893}});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await context.addInitScript(identity=>{localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:identity.model,vision:true,jsonMode:false,reasoningEffort:'default'}]}));window.continuityCalls=[];window.continuityProvider=payload=>{if(payload.task==='research-identity')return Response.json(identity);window.continuityCalls.push(payload.task);throw new Error('Real generation forbidden');};},identity);
  page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  const fixture=await page.evaluate(async({reader,pdf,blocks,note,translations,identity})=>{
    const base='/@fs/'+reader+'/lib/',storage=await import(base+'research-storage.ts'),cache=await import(base+'research-translation-cache.ts'),{useBrowserLibrary}=await import(base+'local-data/disk-library.ts'),{updateResearchReadingPreferences}=await import(base+'research-reading-preferences.ts');
    const owner='notes-continuity-'+crypto.randomUUID(),paper=await storage.importResearchPaper(owner,new File([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],'Attention Is All You Need.pdf',{type:'application/pdf'}));
    function translated(block){if(block.page===5&&translations[block.index])return translations[block.index];if(block.page===1&&block.index>=3&&block.index<=32)return block.text;if(block.text.trim()==='Abstract')return '摘要';if(block.text.trim()==='Attention Is All You Need')return '注意力机制就是一切';return '本段为本地阅读布局验证使用的合成中文译文。通过比较不同注意力方法，说明模型结构与实验结论。'.repeat(Math.max(1,Math.min(5,Math.ceil(block.text.length/250))));}
    for(let at=0;at<blocks.length;at+=12)await cache.saveResearchTranslationCache(owner,paper.id,identity.cacheKey,blocks.slice(at,at+12).map(block=>({...block,translation:translated(block),continuityVersion:2})));
    await cache.saveResearchTranslationIdentity(owner,paper.id,identity);await storage.updateResearchPaper(owner,paper.id,{page:1,pageCount:15,notes:[note]});await updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true,sentenceHover:true,fontSize:18,lineHeight:1.7});useBrowserLibrary(owner);return {owner,paper:paper.id};
  },{reader,pdf,blocks,note,translations,identity});
  assert.equal(fixture.paper,'pdf-'+hash);const before=await durable(fixture);
  await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();await page.locator('.research-shelf-open:visible').first().click();await page.locator('.rpv-text-layer span').first().waitFor();await button('对照').click();await page.locator('.research-reflow-translation').first().waitFor();
  const rows=await listRows('comparison');checks.push('Four original cache blocks display three complete list items without an orphan and-queries continuation');await capture('desktop-comparison-list');
  await secondItem().locator('.research-reflow-translation').click();await pause(600);assert.equal(await page.locator('.research-reflow-block.is-focused').count(),1);const focused=await page.locator('.research-reflow-block.is-focused').getAttribute('data-block-id');assert.equal(focused,rows[1].id);assert.ok(!await page.locator('.research-reflow-block.is-focused').evaluate(node=>node.textContent.includes('类似地')));
  const sourceFocus=await page.locator('.rpv-paragraph-focus').evaluate(node=>({id:node.dataset.focusedSource,top:parseFloat(node.style.top)/100,height:parseFloat(node.style.height)/100}));assert.equal(sourceFocus.id,rows[1].id);assert.ok(sourceFocus.top>.47&&sourceFocus.top<.49&&sourceFocus.height<.07,'source focus must cover only the second bullet '+JSON.stringify(sourceFocus));evidence.push({case:'independent-focus',...sourceFocus});
  const originalContinuation=page.locator('.rpv-page[data-research-page="5"] .rpv-text-layer span').filter({hasText:/^and queries come from/}).first();await originalContinuation.click();await pause(500);assert.equal(await page.locator('.research-reflow-block.is-focused').getAttribute('data-block-id'),rows[1].id);await capture('independent-second-item-focus');checks.push('Clicking either the second translated item or its original continuation focuses only the same independent paragraph');
  if(await button('退出段落聚焦').isVisible())await button('退出段落聚焦').click();
  await noteVisit('comparison-note-three-pane');checks.push('A legacy rectangle note lands on the second list item in three-pane comparison and return restores both panes');
  await page.keyboard.press('Escape');await button('重排').click();await listRows('reflow');await capture('desktop-reflow-list');await button('译文').click();await listRows('translation');checks.push('Reflow and translation modes retain the same three intact list items from old cached Chinese');
  await noteVisit('translation-note');checks.push('Translation-only note visit preserves its mode and returns to the saved reading position');await page.keyboard.press('Escape');
  await showPage(3);const figure=sheet(3).locator('.research-reflow-figure').first();await figure.locator('img').waitFor();await figure.scrollIntoViewIfNeeded();const originalImage=await figure.locator('img').getAttribute('src');assert.ok(originalImage?.startsWith('data:image/'));assert.equal(await page.locator('.research-figure-translation-layer,.research-figure-unplaced-translations').count(),0);assert.equal(await page.getByText('图中文字',{exact:true}).count(),0);await capture('original-figure');
  await button('对照').click();await showPage(3);assert.equal(await sheet(3).locator('.research-reflow-figure img').first().getAttribute('src'),originalImage);checks.push('Translated reading renders the original chart image without Chinese overlays or extra figure-text controls');
  const after=await durable(fixture);assert.deepEqual(after,before);await page.reload();await page.locator('.research-reflow-translation').first().waitFor();assert.deepEqual(await durable(fixture),before);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(await page.evaluate(()=>window.continuityCalls),[]);checks.push('Display, note visits and refresh preserve the PDF, saved notes and all canonical translation cache rows');
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,evidence,errors,external,pdfHash:hash,canonicalBlocks:blocks.length,realModelCalls:0},null,2));console.log('PASS '+checks.length+' real Attention notes-continuity checks');
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,evidence,errors,external,failure:String(error.stack||error),realModelCalls:0},null,2));throw error;}finally{await browser?.close();await server.close();}
