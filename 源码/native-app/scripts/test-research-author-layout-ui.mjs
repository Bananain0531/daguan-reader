// Real Attention Is All You Need PDF and pre-change canonical cache, in an
// isolated library. Local synthetic translations only; generation is forbidden.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/'),root=path.resolve(app,'../..');
const fixtureRoot=path.join(root,'.build-cache/research-author-layout-20261127');
const fixtureData=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'attention-all-pages.json'),'utf8'));
const expected=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'expected-author-groups.json'),'utf8'));
const originalBlocks=fixtureData.pages.flatMap(page=>page.blocks);
const pdf=fs.readFileSync(path.join(fixtureRoot,'attention-is-all-you-need-v7.pdf')).toString('base64');
const out=path.join(root,'.impeccable/review/research-author-layout-20261127');fs.mkdirSync(out,{recursive:true});
const expectedHash='bdfaa68d8984f0dc02beaca527b76f207d99b666d31d1da728ee0728182df697';
const identity={model:'synthetic-layout-model',providerRevision:'local-fixture',cacheKey:'research-translation-v1:'+'4'.repeat(64)};
const checks=[],errors=[],external=[],geometry=[];
const mock={name:'research-author-layout-fixture',enforce:'pre',transform(code,id){
  const file=id.replaceAll('\\','/');
  if(file.endsWith('/local-assist/transport.ts')){
    const marker='const task = String(payload.task);';assert.ok(code.includes(marker));return code.replace(marker,marker+`if(task.startsWith('research'))return window.syntheticResearchProvider(payload);`);
  }
  if(file.endsWith('/src/provider-ipc.ts'))return code.replace(/export const providerAgentStatus=[^\n]+/,`export const providerAgentStatus=async()=>({installed:true,authenticated:true,models:[{id:'synthetic-layout-model',name:'Synthetic layout model',vision:true,efforts:['low','medium','high']}]});`);
}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),plugins:[mock],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser,page;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true});
const firstSheet=()=>page.locator('.research-reflow-sheet[data-reflow-page="1"]');
const authorRows=()=>firstSheet().locator('.research-reflow-row.is-metadata');
async function capture(name){await page.mouse.move(20,20);await pause(700);await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}
async function top(){await page.locator('.research-reflow-scroll').evaluate(node=>{node.scrollTop=0;node.dispatchEvent(new Event('scroll'));});await pause(200);}
async function assertAuthors(label){
  await page.waitForFunction(()=>document.querySelectorAll('.research-reflow-sheet[data-reflow-page="1"] .research-reflow-row.is-metadata').length===8);
  const rows=await authorRows().evaluateAll(nodes=>nodes.map(node=>{
    const block=node.querySelector('[data-block-id]'),serialized=block?.getAttribute('data-block-parts')||'';let parts=[];try{parts=JSON.parse(serialized);}catch{parts=serialized.split(/\s+/).filter(Boolean);}
    return {text:(node.querySelector('.research-reflow-translation')||node.querySelector('.research-reflow-source'))?.textContent||'',id:block?.getAttribute('data-block-id'),parts,markerLines:[...node.querySelectorAll('.research-reflow-attached-marker')].map(marker=>[...marker.getClientRects()].filter(rect=>rect.width>0&&rect.height>0).length)};
  }));
  assert.equal(rows.length,8);
  for(const [index,row] of rows.entries()){
    const author=expected[index],compact=row.text.replace(/\s+/g,'');
    assert.ok(row.text.includes(author.name),label+': author order '+author.name);assert.ok(row.text.includes(author.email),label+': author email '+author.name);
    for(const marker of author.marker.split(/\s+/))assert.ok(compact.includes(marker),label+': marker '+author.name);
    assert.ok(compact.indexOf(author.marker.replace(/\s+/g,''))<compact.indexOf(author.email),label+': marker must follow name before email');
    const wanted=author.indices.map(i=>fixtureData.pages[0].blocks[i].id).sort();assert.deepEqual([...row.parts].sort(),wanted,label+': stable canonical parts '+author.name);
    assert.equal(/^[\s∗*†‡]+$/u.test(row.text),false,label+': no marker-only author row');assert.ok(row.markerLines.length>0&&row.markerLines.every(lines=>lines===1),label+': author markers remain on the same rendered line as the preceding name token');
  }
  assert.equal(new Set(rows.flatMap(row=>row.parts)).size,30,label+': every original author part appears once');
  const afterAuthors=await authorRows().last().evaluate(node=>({heading:node.nextElementSibling?.classList.contains('is-heading'),text:node.nextElementSibling?.textContent||''}));assert.ok(afterAuthors.heading&&afterAuthors.text.includes('摘要'),label+': Abstract must immediately follow author metadata without the title preamble being reinserted');
  return rows;
}
async function durableState(fixture){return page.evaluate(async({reader,fixture,identity})=>{
  const base='/@fs/'+reader+'/lib/',cache=await import(base+'research-translation-cache.ts'),{readResearchFile}=await import(base+'research-storage.ts');
  const file=await readResearchFile(fixture.owner,fixture.paper),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');
  const blocks=await cache.loadResearchTranslationCache(fixture.owner,fixture.paper,identity.cacheKey);blocks.sort((a,b)=>a.page-b.page||a.index-b.index);
  return {hash,blocks};
},{reader,fixture,identity});}
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1399,height:893}});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
  await context.addInitScript(identity=>{
    if(!localStorage.getItem('daguan:device-ai-connections:v2'))localStorage.setItem('daguan:device-ai-connections:v2',JSON.stringify({active:'codex',connections:[{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:identity.model,vision:true,jsonMode:false,reasoningEffort:'default'}]}));
    window.__unexpectedRequests=[];window.syntheticResearchProvider=payload=>{if(payload.task==='research-identity')return Response.json(identity);window.__unexpectedRequests.push(payload.task);throw new Error('Real model work forbidden in layout regression');};
  },identity);
  page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);await page.getByRole('heading',{name:'选择资料保存文件夹',exact:true}).waitFor();
  const fixture=await page.evaluate(async({reader,pdf,originalBlocks,identity})=>{
    const base='/@fs/'+reader+'/lib/',{importResearchPaper}=await import(base+'research-storage.ts'),{useBrowserLibrary}=await import(base+'local-data/disk-library.ts'),{updateResearchReadingPreferences}=await import(base+'research-reading-preferences.ts'),cache=await import(base+'research-translation-cache.ts');
    const owner='author-layout-'+crypto.randomUUID(),paper=await importResearchPaper(owner,new File([Uint8Array.from(atob(pdf),c=>c.charCodeAt(0))],'Attention Is All You Need.pdf',{type:'application/pdf'}));
    function translated(block){const text=block.text.trim();if(text==='Attention Is All You Need')return '注意力机制就是一切';if(text==='Abstract')return '摘要';if(text==='Google Brain')return 'Google 大脑';if(text==='Google Research')return 'Google 研究院';if(text==='University of Toronto')return '多伦多大学';if(block.page===1&&block.index>=3&&block.index<=32)return text;if(/^[\s∗*†‡]+$/.test(text))return text;return '本段为本地排版测试使用的合成中文译文。研究使用注意力机制建立模型，通过实验比较不同方法的效果，并保留相应的数据与结论。';}
    for(let at=0;at<originalBlocks.length;at+=12)await cache.saveResearchTranslationCache(owner,paper.id,identity.cacheKey,originalBlocks.slice(at,at+12).map(block=>({...block,translation:translated(block),continuityVersion:2})));
    await cache.saveResearchTranslationIdentity(owner,paper.id,identity);await updateResearchReadingPreferences(owner,{autoTranslate:false,paragraphFocus:true,sentenceHover:true,fontSize:18,lineHeight:1.7});useBrowserLibrary(owner);return {owner,paper:paper.id};
  },{reader,pdf,originalBlocks,identity});
  assert.equal(fixture.paper,'pdf-'+expectedHash);const before=await durableState(fixture);
  await page.getByRole('link',{name:'科研阅读',exact:true}).filter({visible:true}).click();await page.locator('.research-shelf-open').filter({visible:true}).first().click();await page.locator('.rpv-text-layer span').first().waitFor();await button('对照').click();await page.locator('.research-reflow-translation').first().waitFor();await top();
  const rows=await assertAuthors('comparison');await capture('desktop-comparison');checks.push('matching real PDF displays eight correctly associated author rows from thirty unchanged canonical parts');
  const originalAuthor=page.locator('.rpv-text-layer span').filter({hasText:/^Aidan N\. Gomez$/}).first();await originalAuthor.scrollIntoViewIfNeeded();await originalAuthor.click();await page.waitForFunction(()=>document.querySelector('.research-reflow-block.is-focused')?.textContent.includes('Aidan N. Gomez'));await pause(400);
  const aidanId=await page.locator('.research-reflow-block.is-focused').getAttribute('data-block-id');assert.ok(rows[5].parts.includes(aidanId)||aidanId===rows[5].id);await originalAuthor.click();await pause(400);assert.equal(await page.locator('.research-reflow-block.is-focused').getAttribute('data-block-id'),aidanId);checks.push('clicking the original author focuses its complete translated group and repeated clicks retain focus');await capture('focused-author');
  const ashish=authorRows().filter({hasText:'Ashish Vaswani'}).locator('.research-reflow-block');await ashish.scrollIntoViewIfNeeded();await ashish.locator('.research-reflow-translation').click();await page.locator('.rpv-paragraph-focus').waitFor();assert.equal(await ashish.evaluate(node=>node.classList.contains('is-focused')),true);checks.push('clicking translated author metadata resolves to the corresponding original geometry');
  if(await button('退出段落聚焦').count())await button('退出段落聚焦').click();await top();
  await button('AI 助读').click();await page.getByRole('tab',{name:'问答',exact:true}).click();const resize=page.getByRole('separator',{name:'调整科研助手宽度',exact:true});await resize.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await pause(250);await assertAuthors('three panes');await top();
  const narrow=await page.locator('.research-reflow-scroll').evaluate(node=>({width:node.clientWidth,scrollWidth:node.scrollWidth,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth}));assert.ok(narrow.scrollWidth<=narrow.width+1);assert.ok(narrow.documentWidth<=narrow.viewport);geometry.push({mode:'three-pane',...narrow});await capture('narrow-three-pane');checks.push('author rows wrap within a narrow translated pane beside the AI assistant');
  await page.evaluate(async reader=>{const {applyReadingAppearance}=await import('/@fs/'+reader+'/lib/reading-appearance.ts');applyReadingAppearance('dark',true);},reader);await capture('dark-three-pane');await page.evaluate(async reader=>{const {applyReadingAppearance}=await import('/@fs/'+reader+'/lib/reading-appearance.ts');applyReadingAppearance('light',true);},reader);
  await button('AI 助读').click();await button('重排').click();await assertAuthors('reflow');await top();await capture('desktop-reflow');await button('译文').click();await assertAuthors('translation');await top();checks.push('comparison, reflow and translation modes preserve identical author group membership');
  await page.setViewportSize({width:375,height:812});await pause(250);await top();await assertAuthors('375px translation');const mobile=await page.locator('.research-reflow-scroll').evaluate(node=>({width:node.clientWidth,scrollWidth:node.scrollWidth,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth}));assert.ok(mobile.documentWidth<=375);assert.ok(mobile.scrollWidth<=mobile.width+1);geometry.push({mode:'375px',...mobile});await capture('mobile-translation');checks.push('375px translated reader preserves author names, markers and emails without horizontal overflow');
  await page.setViewportSize({width:1399,height:893});await pause(700);await button('译文').click();await page.locator('.research-reflow:not(.is-comparison)').waitFor();await assertAuthors('return to desktop translation');await pause(700);
  const legacyPart=fixtureData.pages[0].blocks[26].id;await page.evaluate(({fixture,legacyPart})=>sessionStorage.setItem('research-reflow-continuous:'+JSON.stringify([fixture.owner,fixture.paper,'translation',false]),JSON.stringify({page:1,blockId:legacyPart,offset:24})),{fixture,legacyPart});await page.reload();await page.locator('.research-reflow-translation').first().waitFor();await assertAuthors('reload');await pause(500);
  const restored=await authorRows().filter({hasText:'Aidan N. Gomez'}).evaluate(node=>{const host=node.closest('.research-reflow-scroll');return {top:node.getBoundingClientRect().top-host.getBoundingClientRect().top,height:node.getBoundingClientRect().height,host:host.clientHeight};});geometry.push({mode:'legacy-anchor',...restored});assert.ok(Math.abs(restored.top-24)<40,'Legacy child ID restores its grouped author row near the saved 24px offset: '+JSON.stringify(restored));checks.push('saved original fragment IDs remain recognized after grouping and refresh');await capture('restored-old-anchor');
  const after=await durableState(fixture);assert.deepEqual(after,before);assert.deepEqual(await page.evaluate(()=>window.__unexpectedRequests),[]);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);checks.push('display and refresh leave the original PDF bytes and all prior canonical translation cache rows unchanged');
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,geometry,errors,external,pdfHash:expectedHash,canonicalBlocks:originalBlocks.length,translationFixture:'Local synthetic Chinese; original author metadata preserved',realModelCalls:0},null,2));console.log('PASS '+checks.length+' author-layout UI checks');
}catch(error){await capture('failure').catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,geometry,errors,external,failure:String(error.stack||error),realModelCalls:0},null,2));throw error;}finally{await browser?.close();await server.close();}
