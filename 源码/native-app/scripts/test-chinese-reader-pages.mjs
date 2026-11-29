// Actual Chinese reader, local storage and ZIP. AI transport is synthetic; no paid requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {build,mergeConfig} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..'),out=path.join(app,'test-results/chinese-reader-pages');
fs.mkdirSync(out,{recursive:true});
const source=name=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));
const fixtureId='virtual:chinese-reader-pages.tsx';
const fixture=`
import React from 'react';import {createRoot} from 'react-dom/client';
import ChineseReader from ${source('components/chinese-reader.tsx')};import Preferences from ${source('components/reading-preferences-provider.tsx')};
import * as db from ${source('lib/local-data/database.ts')};import * as disk from ${source('lib/local-data/disk-library.ts')};import * as chinese from ${source('lib/local-data/chinese.ts')};import * as archive from ${source('lib/local-data/backup.ts')};import {readingPreferencesController} from ${source('lib/reading-preferences-client.ts')};
import ${source('app/globals.css')};import ${source('native-app/src/native.css')};import ${source('native-app/src/reader-skin.css')};
if(location.pathname!=='/chinese')history.replaceState(null,'','/chinese');
const owner=sessionStorage.getItem('zh-pages-owner')||'zh-pages-'+crypto.randomUUID();sessionStorage.setItem('zh-pages-owner',owner);
const book={id:'zh-pages-book',title:'分页与笔记合成样本',author:'Synthetic QA',format:'TXT',chapters:[{id:'first',title:'第一章 长段落',paragraphs:['豁然开朗。'+Array.from({length:230},(_,i)=>'第'+i+'句：山间的清风吹过树梢，读者沿着原文寻找前后的联系，留下自己的理解。').join(''),'第二段保留换行。\\n这一行也必须保持原文位置。','第三段很短。','第四段应自然填入页面。']},{id:'second',title:'第二章 继续阅读',paragraphs:Array.from({length:18},(_,i)=>'后续第'+i+'段。'+('阅读位置应当随着字号变化保持在同一段文字附近。'.repeat(8)))}]};
async function seed(){if(!await db.localGet(owner,'chinese:state:'+book.id))await chinese.saveLocalChineseBook(owner,book,new Blob(['Synthetic Chinese book'],{type:'text/plain'}));disk.useBrowserLibrary(owner);}
window.__aiCalls=[];window.__ui={owner,book,db,archive,chinese,preferences:()=>readingPreferencesController(owner),state:()=>db.localGet(owner,'chinese:state:'+book.id)};
seed().then(()=>createRoot(document.getElementById('root')).render(<Preferences><ChineseReader/></Preferences>));
`;
const mockTransport=`
export async function assistFetch(payload,init={},owner){init.signal?.throwIfAborted();window.__aiCalls.push({task:payload.task,input:payload.input,sources:payload.sources});if(payload.task==='chinese-lexical')return Response.json({result:{primary:'突然领悟。',term:payload.input.term,kind:'idiom',pinyin:'huò rán kāi lǎng',senses:[{meaning:'由狭窄幽暗转为开阔明亮，也形容突然领悟。',pinyin:'huò rán kāi lǎng'}],contextMeaning:'这里形容眼前景象变得开阔。',origin:{status:'known',source:'陶渊明《桃花源记》',explanation:'用于描述从狭窄通道进入开阔景象。'}}});if(payload.task==='chinese'){const sources=payload.sources.slice(0,2);return Response.json({result:{primary:'这是依据本轮原文生成的合成内容，真实测试不会调用付费服务。',title:payload.input.action==='summarize'?'内容梳理':'原文解读',sections:[{heading:'原文联系',content:'关键内容按本轮范围整理，保留可跳回的出处。',citations:sources.map(source=>source.id)}],citations:sources,scope:payload.input.scope,scopeKey:payload.input.scopeKey,contentRevision:payload.input.contentRevision}});}throw Error('Unexpected AI task: '+payload.task);}
export async function localAssistSettingsRequest(){return {settings:{},connection:{configured:true,model:'synthetic'}};}
`;
const config=(await import(pathToFileURL(path.join(app,'vite.config.ts')))).default;
await build(mergeConfig(config,{configFile:false,root:app,publicDir:false,logLevel:'error',plugins:[{name:'chinese-pages-synthetic-ai',enforce:'pre',resolveId(id,importer){if(id===fixtureId)return'\0'+fixtureId;if(importer&&id.endsWith('local-assist/transport'))return'\0chinese-pages-transport';},load(id){if(id==='\0'+fixtureId)return fixture;if(id==='\0chinese-pages-transport')return mockTransport;}}],build:{outDir:out,emptyOutDir:false,minify:false,sourcemap:false,rollupOptions:{input:fixtureId,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}}}));
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/,''),file=path.resolve(out,name);if(name&&file.startsWith(out+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('content-type',name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'application/octet-stream');res.end(fs.readFileSync(file));}else{res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><html class="transight-native"><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
let browser,page,context;const checks=[],errors=[],external=[];
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error,scope:'Production Chinese reader + pagination + annotations + local archive; synthetic AI only.'},null,2));}
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function waitForAsync(predicate){for(let attempt=0;attempt<150;attempt++){if(await page.evaluate(predicate))return;await page.waitForTimeout(100);}throw new Error('Timed out waiting for persisted local state');}

async function caretPoint(offset){return page.evaluate(offset=>{const elements=[...document.querySelectorAll('.paged-reader-viewport p[data-paragraph="0"]')],p=elements.find(p=>offset>=Number(p.dataset.start)&&offset<Number(p.dataset.end));if(!p)throw Error('Offset not on current paper: '+offset);const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);let node,remaining=offset-Number(p.dataset.start);while(node=walker.nextNode()){if(remaining<node.textContent.length){const range=document.createRange();range.setStart(node,remaining);range.setEnd(node,remaining+1);const rect=[...range.getClientRects()].find(r=>r.width>0&&r.height>0);return {x:rect.left+1,y:rect.top+rect.height/2};}remaining-=node.textContent.length;}throw Error('Text not found');},offset);}
async function mouseSelect(start,end){const a=await caretPoint(start),b=await caretPoint(end);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:12});await page.mouse.up();await page.getByRole('toolbar',{name:'选文操作',exact:true}).waitFor();}
async function activePage(){return page.locator('.paged-reader-viewport [data-reader-page]').evaluate(p=>Number(p.dataset.readerPage));}
async function firstPage(){for(let attempt=0;await activePage()>0;attempt++){assert.ok(attempt<100);await page.getByRole('button',{name:'上一页',exact:true}).click();}await page.waitForTimeout(100);}
try{
 browser=await chromium.launch({channel:'msedge',headless:true});context=await browser.newContext({viewport:{width:1366,height:1000}});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const origin='http://127.0.0.1:'+server.address().port;await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});await page.goto(origin);
 await page.getByRole('button',{name:'阅读 分页与笔记合成样本',exact:true}).click();await page.locator('.paged-reader-viewport p[data-paragraph="0"][data-start="0"]').waitFor();
 await check('single fixed paper and footer remain stationary while the chapter is paged without text loss',async()=>{
  const count=await page.locator('.paged-reader-counter').textContent();assert.match(count,/1 \/ (\d+)/);const pages=Number(count.match(/\/ (\d+)/)[1]);assert.ok(pages>3);let actual='';const firstFooter=await page.locator('.paged-reader-footer').boundingBox();
  for(let i=0;i<pages;i++){assert.equal(await page.locator('.paged-reader-viewport [data-reader-page]').count(),1);actual+=await page.locator('.paged-reader-viewport p[data-paragraph="0"]').allTextContents().then(parts=>parts.join(''));const footer=await page.locator('.paged-reader-footer').boundingBox();assert.equal(footer.y,firstFooter.y);const overflow=await page.locator('.paged-reader-viewport').evaluate(el=>el.scrollHeight>el.clientHeight+1);assert.equal(overflow,false);if(i<pages-1)await page.getByRole('button',{name:'下一页',exact:true}).click();}
  assert.equal(actual,await page.evaluate(()=>__ui.book.chapters[0].paragraphs[0]));await firstPage();
 });
 let savedRange;
 await check('direct notes use no highlight color and remain editable in place',async()=>{
   await mouseSelect(63,75);await page.getByRole('button',{name:'批注',exact:true}).click();await page.getByLabel('批注内容',{exact:true}).fill('单独原文批注');
   await page.getByRole('button',{name:'保存批注',exact:true}).click();await page.getByLabel('批注内容',{exact:true}).waitFor({state:'hidden'});
   const note=(await page.evaluate(()=>__ui.state())).annotations.find(a=>a.note==='单独原文批注');assert.equal(note.kind,'note');assert.equal(note.color,undefined);
   const mark=page.locator('mark[data-annotation-id="'+note.id+'"]').first();await mark.waitFor();
   assert.equal(await mark.getAttribute('data-color'),null);assert.equal(await mark.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
   await mark.click();await page.getByRole('button',{name:'批注',exact:true}).click();assert.equal(await page.getByLabel('批注内容',{exact:true}).inputValue(),note.note);
   await page.getByRole('button',{name:'保存批注',exact:true}).click();await page.getByLabel('批注内容',{exact:true}).waitFor({state:'hidden'});
 });
 await check('real mouse cross-page selection remains actionable and saves exact highlights and notes',async()=>{
  const firstEnd=Number(await page.locator('.paged-reader-viewport p[data-paragraph="0"]').first().getAttribute('data-end'));await mouseSelect(firstEnd-45,firstEnd-22);
  const tools=await page.getByRole('toolbar',{name:'选文操作',exact:true}).boundingBox(),footer=await page.locator('.paged-reader-footer').boundingBox();assert.ok(tools.y+tools.height<footer.y,'Selection toolbar must not cover paging controls');
  await page.getByRole('button',{name:'跨页选择',exact:true}).click();await page.getByRole('toolbar',{name:'选文操作',exact:true}).waitFor({state:'hidden'});await page.getByRole('button',{name:'下一页',exact:true}).click();await page.getByRole('button',{name:'下一页',exact:true}).click();
  const endStart=Number(await page.locator('.paged-reader-viewport p[data-paragraph="0"]').first().getAttribute('data-start')),point=await caretPoint(endStart+60);await page.mouse.click(point.x,point.y);await page.getByRole('button',{name:'划线',exact:true}).click();await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();
  const editor=page.locator('.zh-note-dialog');
  await editor.waitFor();assert.equal(await editor.getByRole('textbox').inputValue(),'');
  assert.ok(await editor.getByRole('textbox').evaluate(el=>el===document.activeElement));
  await editor.getByRole('button',{name:'保存批注',exact:true}).click();
  await editor.waitFor({state:'hidden'});
  await waitForAsync(async()=>((await __ui.state()).annotations.some(a=>a.kind==='highlight'&&a.note==='')));
  savedRange=(await page.evaluate(()=>__ui.state())).annotations.find(a=>a.kind==='highlight').range;assert.ok(savedRange.start.offset<firstEnd&&savedRange.end.offset>endStart);assert.equal(savedRange.text,await page.evaluate(range=>__ui.book.chapters[0].paragraphs[0].slice(range.start.offset,range.end.offset),savedRange));
  await page.locator('.paged-reader-viewport mark[data-annotation-id]').first().click();await page.getByRole('toolbar',{name:'选文操作',exact:true}).getByRole('button',{name:'深度解读',exact:true}).click();await page.getByRole('button',{name:'解读所选内容',exact:true}).click();await page.locator('.zh-content-result').waitFor();const crossCall=await page.evaluate(()=>__aiCalls.filter(call=>call.task==='chinese').at(-1));assert.equal(crossCall.input.action,'explain');assert.equal(crossCall.input.selection,savedRange.text);assert.ok(crossCall.sources.every(source=>source.chapter<savedRange.end.chapter||source.chapter===savedRange.end.chapter&&(source.paragraph<savedRange.end.paragraph||source.paragraph===savedRange.end.paragraph&&source.end<=savedRange.end.offset)));await page.getByRole('button',{name:'关闭AI助手',exact:true}).click();
  await page.locator('.paged-reader-viewport mark[data-annotation-id]').first().click();await page.getByRole('button',{name:'批注',exact:true}).click();assert.equal(await page.locator('.zh-note-dialog blockquote').textContent(),savedRange.text);const original=(await page.evaluate(()=>__ui.state())).annotations.find(a=>a.kind==='highlight');
  await page.getByRole('button',{name:'保存批注',exact:true}).click();await page.getByLabel('批注内容',{exact:true}).waitFor({state:'hidden'});
  const blank=(await page.evaluate(()=>__ui.state())).annotations.find(a=>a.id===original.id);
  assert.deepEqual(blank.range,original.range);assert.equal(blank.color,original.color);assert.equal(blank.kind,'highlight');assert.equal(blank.note,'');
  await page.locator('.paged-reader-viewport mark[data-annotation-id]').first().click();await page.getByRole('button',{name:'划线',exact:true}).click();
  await page.getByRole('dialog',{name:'划线颜色'}).getByRole('button',{name:'黄色',exact:true}).click();
  await page.getByLabel('批注内容',{exact:true}).fill('跨页笔记保持原文锚点。');await page.getByRole('button',{name:'保存批注',exact:true}).click();await waitForAsync(async()=>((await __ui.state()).annotations.some(a=>a.note==='跨页笔记保持原文锚点。')));
  const note=(await page.evaluate(()=>__ui.state())).annotations.find(a=>a.note==='跨页笔记保持原文锚点。');assert.deepEqual(note.range,savedRange);assert.equal(note.kind,'highlight');assert.equal(note.color,original.color);assert.equal(note.id,original.id);
 });
 await check('bookmarks distinguish pages within the same paragraph and survive font reflow',async()=>{
  await page.getByRole('button',{name:'添加书签',exact:true}).click();await waitForAsync(async()=>((await __ui.state()).annotations.filter(a=>a.kind==='bookmark').length===1));await page.getByRole('button',{name:'下一页',exact:true}).click();await page.getByRole('button',{name:'添加书签',exact:true}).click();await waitForAsync(async()=>((await __ui.state()).annotations.filter(a=>a.kind==='bookmark').length===2));
  await waitForAsync(async()=>{const value=await __ui.state();return value.position.offset===value.annotations.filter(a=>a.kind==='bookmark').at(-1).position.offset;});
  const before=await page.evaluate(()=>__ui.state()),marks=before.annotations.filter(a=>a.kind==='bookmark');assert.notEqual(marks[0].position.offset,marks[1].position.offset);await page.evaluate(()=>__ui.preferences().update('chinese',{fontSize:28}));await page.waitForTimeout(500);const after=await page.evaluate(()=>__ui.state());assert.deepEqual(after.annotations,before.annotations);assert.ok(Math.abs(after.position.offset-before.position.offset)<160);await page.evaluate(()=>__ui.preferences().update('chinese',{fontSize:20}));await page.waitForTimeout(150);await firstPage();
 });
 await check('lexical mode retains pinyin, origin and save-to-original-note behavior',async()=>{
  await mouseSelect(0,4);await page.getByRole('button',{name:'解释字词',exact:true}).click();await page.getByRole('tab',{name:'字词释义',exact:true}).waitFor();assert.equal(await page.getByLabel('阅读类型',{exact:true}).count(),0);await page.getByLabel('汉字、词语或成语',{exact:true}).fill('豁然开朗');await page.getByRole('button',{name:'查询',exact:true}).click();await page.locator('.zh-lexical-pinyin').waitFor();assert.equal(await page.locator('.zh-lexical-pinyin').textContent(),'huò rán kāi lǎng');await page.getByRole('button',{name:'保存为原文笔记',exact:true}).click();await page.getByRole('button',{name:'保存批注',exact:true}).click();await waitForAsync(async()=>((await __ui.state()).annotations.some(a=>a.note.includes('huò rán'))));assert.equal((await page.evaluate(()=>__ui.state())).annotations.find(a=>a.note.includes('huò rán')).color,undefined);
 });
 await check('content mode matches English module cards and has a dedicated summary result layout',async()=>{
  await page.getByRole('tab',{name:'内容梳理',exact:true}).click();for(const label of ['全书梳理','本章梳理','阅读提问','深度解读'])await page.getByRole('button',{name:label,exact:true}).waitFor();assert.equal(await page.locator('.zh-question-form').count(),0);assert.equal(await page.getByLabel('向中文AI提问',{exact:true}).count(),0);
  await page.getByRole('button',{name:'全书梳理',exact:true}).click();await page.getByRole('button',{name:'生成全书梳理',exact:true}).click();await page.locator('.zh-content-result').waitFor();const call=await page.evaluate(()=>__aiCalls.filter(call=>call.task==='chinese').at(-1));assert.equal(call.input.scope,'全书原文');assert.ok(call.sources.some(source=>source.chapter===0)&&call.sources.some(source=>source.chapter===1));assert.equal(call.input.characters,false);await page.screenshot({path:path.join(out,'content-summary.png')});
 });
 await check('current-chapter summary excludes previous chapters, and result evidence can become a note',async()=>{
  await page.getByRole('button',{name:'关闭AI助手',exact:true}).click();await page.getByRole('button',{name:'章节目录',exact:true}).click();await page.locator('.zh-directory button').filter({hasText:'第二章 继续阅读'}).click();await page.getByRole('button',{name:'打开AI助手',exact:true}).click();await page.getByRole('button',{name:'本章梳理',exact:true}).click();await page.getByLabel('附带简短角色关系',{exact:true}).check();await page.getByRole('button',{name:'生成本章梳理',exact:true}).click();await page.locator('.zh-content-result').waitFor();const call=await page.evaluate(()=>__aiCalls.filter(call=>call.task==='chinese').at(-1));assert.ok(call.sources.length>0&&call.sources.every(source=>source.chapter===1));assert.ok(call.input.scopeKey.startsWith('zh2:'));assert.equal(call.input.characters,true);await page.getByRole('button',{name:'保存为原文笔记',exact:true}).click();await page.getByRole('button',{name:'保存批注',exact:true}).click();await waitForAsync(async()=>((await __ui.state()).annotations.some(a=>a.note.includes('合成内容'))));
 });
 await check('question and depth modules have separate actions, original ranges and spoiler controls',async()=>{
  await page.getByRole('button',{name:'阅读提问',exact:true}).click();await page.getByLabel('向中文AI提问',{exact:true}).fill('当前内容为什么这样安排？');await page.getByRole('button',{name:'发送',exact:true}).click();await page.getByRole('log',{name:'中文阅读问答记录',exact:true}).waitFor();assert.equal(await page.getByLabel('防剧透模式',{exact:false}).isChecked(),true);await page.screenshot({path:path.join(out,'content-question.png')});
  await page.getByRole('button',{name:'深度解读',exact:true}).click();await page.getByRole('button',{name:'选中当前页首句',exact:true}).click();await page.getByRole('button',{name:'解读所选内容',exact:true}).click();await page.locator('.zh-content-result').waitFor();const call=await page.evaluate(()=>__aiCalls.filter(call=>call.task==='chinese').at(-1));assert.equal(call.input.action,'explain');assert.ok(call.input.selection);assert.ok(call.sources.every(source=>source.chapter<=1));await page.screenshot({path:path.join(out,'content-depth.png')});
  await page.getByRole('button',{name:'关闭AI助手',exact:true}).click();
 });
 await check('offline reading and saved annotations still migrate together in one ZIP',async()=>{
  await context.setOffline(true);await page.getByRole('button',{name:'下一页',exact:true}).click();await page.getByRole('button',{name:'打开笔记',exact:true}).click();await page.getByRole('tab',{name:'摘录与批注',exact:true}).click();await page.getByText('跨页笔记保持原文锚点。',{exact:true}).waitFor();await context.setOffline(false);
  // The backup panel is reached from the shelf, after the reader has flushed its pending progress.
  await page.getByRole('button',{name:'返回中文书架',exact:true}).click();
  await page.getByRole('button',{name:'阅读 分页与笔记合成样本',exact:true}).waitFor();
  const result=await page.evaluate(async()=>{const before=await __ui.state(),chunks=[];await __ui.archive.writeLocalArchive(__ui.owner,new WritableStream({write:chunk=>chunks.push(chunk)}));const target='zh-pages-restored-'+crypto.randomUUID();await __ui.archive.restoreLocalArchive(target,[new File(chunks,'book.zip')]);return {before,after:await __ui.db.localGet(target,'chinese:state:'+__ui.book.id)};});assert.deepEqual(result.after.annotations,result.before.annotations);
 });
 await check('opening a hundred-page unbroken paragraph measures just the viewed pages and keeps source boundaries contiguous',async()=>{
   await page.evaluate(async()=>{
     const long='风吹过湖面，倒映在水中的山影轻轻摇曳。'.repeat(4000);
     const text={id:'continuous-chapter',title:'连续长段落压力样本',author:'Synthetic',format:'TXT',
       chapters:Array.from({length:32},(_,i)=>({id:'c'+i,title:'章节'+i,paragraphs:i?[long.slice(0,28000)]:[long]}))};
     await __ui.chinese.saveLocalChineseBook(__ui.owner,text);
   });
   await page.reload();
   const open=page.getByRole('button',{name:'阅读 连续长段落压力样本',exact:true});
   await open.waitFor();
   await page.evaluate(()=>{
     window.__rangeQueries=0;
     window.__chineseBookReads=0;
     window.__chineseShelfScans=0;
     const get=IDBObjectStore.prototype.get, cursor=IDBObjectStore.prototype.openCursor;
     IDBObjectStore.prototype.get=function(key){
       if(typeof key==='string' && key.endsWith('chinese:book:continuous-chapter'))window.__chineseBookReads++;
       return get.apply(this,arguments);
     };
     IDBObjectStore.prototype.openCursor=function(range){
       if(typeof range?.lower==='string' && /chinese:(?:entry|state):$/.test(range.lower))window.__chineseShelfScans++;
       return cursor.apply(this,arguments);
     };
     const getRects=Range.prototype.getClientRects;
     Range.prototype.getClientRects=function(){window.__rangeQueries++;return getRects.call(this);};
   });
   await open.click();
   const first=page.locator('.paged-reader-viewport [data-reader-page="0"] p[data-paragraph="0"]');
   await first.waitFor();
   const firstEnd=await first.getAttribute('data-end');
   assert.ok(Number(firstEnd)>0);
   await page.getByRole('button',{name:'下一页',exact:true}).click();
   const second=page.locator('.paged-reader-viewport [data-reader-page="1"] p[data-paragraph="0"]');
   assert.equal(await second.getAttribute('data-start'),firstEnd);
   assert.ok((await page.evaluate(()=>window.__rangeQueries))<180,'Opening two pages must not measure text in every page of the chapter');
   await page.getByRole('button',{name:'返回中文书架',exact:true}).click();await open.waitFor();
   assert.deepEqual(await page.evaluate(()=>[window.__chineseBookReads,window.__chineseShelfScans]),[1,0],
     'Saving the current position and returning to the shelf must not load the book again or rescan the shelf');
 });
 await page.screenshot({path:path.join(out,'verified.png')});assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
