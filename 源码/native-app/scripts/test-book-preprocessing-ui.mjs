// Production components + scheduler + archive, isolated IndexedDB/OPFS.
// Only connection/AI transport and read instrumentation are test-only Vite plugins.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {build,mergeConfig} from 'vite';
import {researchFiguresSample} from './preview/research-figures-sample.mjs';
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..'),out=path.join(app,'test-results/book-preprocessing-ui');fs.mkdirSync(out,{recursive:true});
const source=name=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));
const fixtureId='virtual:book-preprocessing-ui.tsx';
const fixture=`
import React from 'react';import {createRoot} from 'react-dom/client';
import Reader from ${source('components/reader.tsx')};import ResearchReader from ${source('components/research-reader.tsx')};import ChineseReader from ${source('components/chinese-reader.tsx')};import Preferences from ${source('components/reading-preferences-provider.tsx')};
import {useLocation,navigate} from ${source('native-app/src/router.ts')};import * as research from ${source('lib/research-storage.ts')};import * as db from ${source('lib/local-data/database.ts')};import * as disk from ${source('lib/local-data/disk-library.ts')};import * as english from ${source('lib/local-data/library.ts')};import * as chinese from ${source('lib/local-data/chinese.ts')};import * as archive from ${source('lib/local-data/backup.ts')};import * as preprocessing from ${source('lib/local-assist/preprocessing.ts')};
import ${source('app/globals.css')};import ${source('native-app/src/native.css')};import ${source('native-app/src/reader-skin.css')};
window.__testReads=[];window.__mockRequests=[];const owner='ui-preprocessing-'+crypto.randomUUID();
const make=(id,title,zh=false)=>({id,title,author:'Synthetic QA',format:'TXT',chapters:Array.from({length:3},(_,c)=>({id:'chapter-'+(c+1),title:(zh?'中文第':'English chapter ')+(c+1),paragraphs:[zh?'这是用于保护笔记和高亮的合成原文。人物在图书馆安静阅读，第'+(c+1)+'章。':'The synthetic reader keeps notes and highlights safe. This is English chapter '+(c+1)+'.','Another paragraph remains immutable for saved anchors.']}))});
async function seed(){
for(let i=0;i<5;i++){const en=make('en-'+i,'English protected '+i);if(i===4)en.chapters[1].paragraphs[0]+=' Only the fourth English book contains this sentence.';await english.saveLocalBook(owner,en,new Blob([en.chapters.map(c=>c.paragraphs.join(' ')).join(' ')],{type:'text/plain'}));await english.saveLocalPosition(owner,en,{chapter:1,page:0});const zh=await chinese.saveLocalChineseBook(owner,make('zh-'+i,'中文保护样本 '+i,true),new Blob(['Synthetic Chinese original '+i],{type:'text/plain'}));const state=await chinese.getLocalChineseState(owner,zh.book.id);const text=zh.book.chapters[1].paragraphs[0].slice(0,12);await db.localSet(owner,'chinese:state:'+zh.book.id,{...state,position:{chapter:1,paragraph:0,offset:5},progress:50,annotations:[{id:'highlight-'+i,kind:'highlight',contentRevision:state.contentRevision,color:'yellow',note:'保留的高亮',range:{start:{chapter:1,paragraph:0,offset:0},end:{chapter:1,paragraph:0,offset:12},text},createdAt:100,updatedAt:100},{id:'note-'+i,kind:'note',contentRevision:state.contentRevision,color:'green',note:'保留的阅读笔记',range:{start:{chapter:1,paragraph:0,offset:0},end:{chapter:1,paragraph:0,offset:12},text},createdAt:100,updatedAt:100},{id:'bookmark-'+i,kind:'bookmark',contentRevision:state.contentRevision,color:'blue',note:'',position:{chapter:1,paragraph:0,offset:5},createdAt:100,updatedAt:100}]});}
await db.localSet(owner,'notes:en-2',{text:'Existing English note',anchor:{start:{chapter:1,paragraph:0,offset:4},end:{chapter:1,paragraph:0,offset:13}}});
await db.localSet(owner,'favorites:word-fixture',{id:'word-fixture',bookId:'en-2',kind:'word',bookTitle:'English protected 2',chapterTitle:'English chapter 2',text:'synthetic',meaning:'合成的',context:make('x','x').chapters[1].paragraphs[0],anchor:{start:{chapter:1,paragraph:0,offset:4},end:{chapter:1,paragraph:0,offset:13}},word:'synthetic',createdAt:100,available:true,details:{}});
const duplicate=make('en-2','English protected 2',true);
duplicate.chapters.forEach(ch=>ch.paragraphs[0]+=' 这是跨架重名书的合成原文。');
const copy=await chinese.saveLocalChineseBook(owner,duplicate,new Blob(['合成正文']));
const copyState=await chinese.getLocalChineseState(owner,copy.book.id);
await db.localSet(owner,'chinese:state:'+copy.book.id,{...copyState,position:{chapter:2,paragraph:0,offset:0}});
window.__testPaperId=(await research.importResearchPaper(owner,new File([Uint8Array.from(atob('${researchFiguresSample()}'),c=>c.charCodeAt(0))],'架间选择.pdf',{type:'application/pdf'}))).id;
disk.useBrowserLibrary(owner);}
async function protectedSnapshot(target=owner){const keys=['english:book:en-2','english:entry:en-2','chinese:book:zh-2','chinese:state:zh-2','notes:en-2','favorites:word-fixture'];return Object.fromEntries(await Promise.all(keys.map(async key=>[key,await db.localGet(target,key)])));}
function Host(){const path=useLocation();return <Preferences>{path.startsWith('/chinese')?<ChineseReader/>:path.startsWith('/research')?<ResearchReader/>:<Reader/>}</Preferences>;}
const root=createRoot(document.getElementById('root'));window.__ui={owner,db,archive,preprocessing,protectedSnapshot,navigate};
seed().then(()=>root.render(<Host/>));
`;
const transport=`
export async function assistFetch(payload,init={},workspace){init.signal?.throwIfAborted();if(payload.task!=='preprocess')throw Error('Unexpected interactive AI request');window.__mockRequests.push({bookId:payload.bookId,sources:payload.sources,workspace});await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,60);init.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('cancelled','AbortError'));},{once:true});});return Response.json({scenes:payload.sources.map(s=>({summary:'Grounded synthetic index',entities:['reader'],locations:[],events:['reading'],keywords:['synthetic'],sourceIds:[s.id],quotes:[{sourceId:s.id,quote:s.text.slice(0,30)}],status:'explicit'})),usage:{prompt_tokens:100,completion_tokens:30}});}
export async function localAssistSettingsRequest(){return {settings:{},connection:{configured:true,model:'deepseek-flash'}};}
`;
const connection=`export async function localConnectionInfo(){return {configured:true,source:'custom',model:'deepseek-flash',revision:'ui-test-v1'};}export async function cachedLocalConnection(){return {profileId:'deepseek',revision:'ui-test-v1'};}export async function localProviderConfig(){throw Error('No native AI in this UI test');}`;
const config=(await import(pathToFileURL(path.join(app,'vite.config.ts')))).default;
await build(mergeConfig(config,{configFile:false,root:app,publicDir:false,logLevel:'error',plugins:[{name:'isolated-book-preprocessing-ui',enforce:'pre',resolveId(id,importer){if(id===fixtureId)return'\0'+fixtureId;if(importer&&/local-assist\//.test(importer.replaceAll('\\','/'))){if(id==='./transport')return'\0mock-preprocessing-transport';if(id==='./connection')return'\0mock-preprocessing-connection';}},load(id){if(id==='\0'+fixtureId)return fixture;if(id==='\0mock-preprocessing-transport')return transport;if(id==='\0mock-preprocessing-connection')return connection;},transform(code,id){if(!id.replaceAll('\\','/').endsWith('/lib/local-data/database.ts'))return;return code.replace(/(export async function localGet[^\n]*\{)\r?\n/,'$1\n  window.__testReads?.push({kind:"get",key});\n').replace(/(export async function localList[^\n]*\{)\r?\n/,'$1\n  window.__testReads?.push({kind:"list",key:prefix});\n');}}],build:{outDir:out,emptyOutDir:false,minify:false,sourcemap:false,rollupOptions:{input:fixtureId,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}}}));
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),name=decodeURIComponent(url.pathname).replace(/^\/+/,''),file=path.resolve(out,name);if(name&&file.startsWith(out+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('content-type',name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'application/octet-stream');res.end(fs.readFileSync(file));}else{res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><html class="transight-native"><head></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
let browser,page;const checks=[],errors=[],external=[];function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error,scope:'Three shelf modes + reading assistants + text preprocessing scheduler + ZIP write/restore, isolated IndexedDB/OPFS. Only test Vite plugins provide AI and connection responses.'},null,2));}async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}
async function closeSheet(){await page.keyboard.press('Escape');await page.getByLabel('预处理书籍').waitFor({state:'hidden'});}
async function selectChapters(indices) {
  const choices=page.getByRole('group',{name:'预处理多个章节'}).getByRole('checkbox');
  await choices.first().waitFor();
  for (let i=0;i<await choices.count();i++) await choices.nth(i).setChecked(indices.includes(i));
}
async function selectedBook(key){await page.waitForFunction(key=>document.querySelector('[aria-label="预处理书籍"]')?.value===key,key);}
async function runAndWait(bookId){const action=page.getByRole('button',{name:/^(开始后台处理|继续后台处理)$/});await action.waitFor();const estimate=page.getByLabel('本次预处理估算');await estimate.waitFor();assert.match(await estimate.innerText(),/预计用量[\s\S]*tokens[\s\S]*预计费用[\s\S]*¥/);assert.equal(await page.getByLabel('预处理token预算').count(),0);await action.click();await page.waitForFunction(async id=>(await __ui.preprocessing.getPreprocessTask(__ui.owner,id))?.status==='completed',bookId,{timeout:15000});await page.getByRole('button',{name:'所选范围已完成',exact:true}).waitFor();}
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1366,height:1000}});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const origin='http://127.0.0.1:'+server.address().port;await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});await page.goto(origin);await page.getByRole('button',{name:'AI 预处理 English protected 2',exact:true}).waitFor();
 await check('per-book shelf action selects the correct imported English book and reads only selected body',async()=>{await page.evaluate(()=>{__testReads=[];});await page.getByRole('button',{name:'AI 预处理 English protected 2',exact:true}).click();await selectedBook('english:en-2');await page.getByRole('button',{name:'开始后台处理',exact:true}).waitFor();const reads=await page.evaluate(()=>__testReads.filter(r=>/:book:/.test(r.key)));assert.ok(reads.some(r=>r.key==='english:book:en-2'));assert.ok(reads.every(r=>r.kind==='get'&&r.key==='english:book:en-2'),JSON.stringify(reads));});
 await check('current-chapter AI processing preserves half-read English position, original text, note and favorite',async()=>{const before=await page.evaluate(()=>__ui.protectedSnapshot());await page.getByLabel('预处理范围').selectOption('current');await runAndWait('english:en-2');const calls=await page.evaluate(()=>__mockRequests.filter(r=>r.bookId==='en-2'));assert.equal(calls.length,1);assert.ok(calls.every(r=>r.sources.every(s=>s.anchor.chapter===1)));assert.deepEqual(await page.evaluate(()=>__ui.protectedSnapshot()),before);await closeSheet();});
 await check('reading assistant targets the current book; multiselect processes selected missing chapters only',async()=>{await page.getByRole('button',{name:'继续阅读 English protected 2',exact:true}).click();await page.getByLabel('书籍正文').waitFor();await page.getByRole('button',{name:'打开阅读助手',exact:true}).click();await page.getByRole('button',{name:'AI 深度预处理',exact:true}).click();await selectedBook('english:en-2');await page.getByLabel('预处理范围').selectOption('selected');await selectChapters([0,2]);const before=await page.evaluate(()=>__ui.protectedSnapshot());await runAndWait('english:en-2');const chapters=await page.evaluate(()=>__mockRequests.filter(r=>r.bookId==='en-2').flatMap(r=>r.sources.map(s=>s.anchor.chapter)));assert.deepEqual([...new Set(chapters)].sort(),[0,1,2]);assert.equal((await page.evaluate(()=>__mockRequests.filter(r=>r.bookId==='en-2'))).length,3);const after=await page.evaluate(()=>__ui.protectedSnapshot());assert.deepEqual(after['english:book:en-2'],before['english:book:en-2']);assert.deepEqual(after['notes:en-2'],before['notes:en-2']);assert.deepEqual(after['favorites:word-fixture'],before['favorites:word-fixture']);assert.equal(after['english:entry:en-2'].chapter,before['english:entry:en-2'].chapter);await closeSheet();await page.getByRole('button',{name:'AI 深度预处理',exact:true}).click();await selectedBook('english:en-2');await closeSheet();});
 await page.getByRole('button',{name:'返回书架',exact:true}).click();await page.getByRole('link',{name:'中文阅读',exact:true}).click();await page.getByRole('button',{name:'AI 预处理 中文保护样本 2',exact:true}).waitFor();
 await check('Chinese per-book action uses saved halfway chapter and preserves highlights, notes and bookmarks',async()=>{await page.evaluate(()=>{__testReads=[];});await page.getByRole('button',{name:'AI 预处理 中文保护样本 2',exact:true}).click();await selectedBook('chinese:zh-2');await page.getByRole('button',{name:'开始后台处理',exact:true}).waitFor();const reads=await page.evaluate(()=>__testReads.filter(r=>/:book:/.test(r.key)));assert.ok(reads.length>0);assert.ok(reads.every(r=>r.kind==='get'&&r.key==='chinese:book:zh-2'));const before=await page.evaluate(()=>__ui.protectedSnapshot());await page.getByLabel('预处理范围').selectOption('current');await runAndWait('zh-2');const calls=await page.evaluate(()=>__mockRequests.filter(r=>r.bookId==='zh-2'));assert.equal(calls.length,1);assert.ok(calls[0].sources.every(s=>s.anchor.chapter===1));assert.deepEqual(await page.evaluate(()=>__ui.protectedSnapshot()),before);await closeSheet();});
 await check('existing highlighted Chinese reader exposes preprocessing without reimporting and reuses completed work',async()=>{await page.getByRole('button',{name:'阅读 中文保护样本 2',exact:true}).click();await page.getByLabel('中文正文').waitFor();await page.locator('mark[data-annotation-id]').first().waitFor();const before=await page.evaluate(()=>__ui.protectedSnapshot());await page.getByRole('button',{name:'打开AI助手',exact:true}).click();await page.getByRole('button',{name:'AI 深度预处理',exact:true}).click();await selectedBook('chinese:zh-2');await runAndWait('zh-2');assert.equal((await page.evaluate(()=>__mockRequests.filter(r=>r.bookId==='zh-2'))).length,3);const after=await page.evaluate(()=>__ui.protectedSnapshot());assert.deepEqual(after['chinese:book:zh-2'],before['chinese:book:zh-2']);assert.deepEqual(after['chinese:state:zh-2'].annotations,before['chinese:state:zh-2'].annotations);assert.deepEqual(after['chinese:state:zh-2'].position,before['chinese:state:zh-2'].position);await closeSheet();await page.locator('mark[data-annotation-id]').first().waitFor();});
 await check('from the Chinese reader, switch shelves, select a same-title same-ID book, and use its own chapter and task', async()=>{
   await page.getByRole('button',{name:'AI 深度预处理',exact:true}).click();
   const shelf=page.getByLabel('预处理书架');
   assert.equal(await shelf.inputValue(),'chinese');
   await shelf.selectOption('english');await page.waitForFunction(()=>document.querySelector('[aria-label="预处理书籍"]')?.value.startsWith('english:'));
   assert.equal(await page.getByLabel('预处理书籍').locator('option').count(),5);
   await page.getByLabel('预处理书籍').selectOption('english:en-2');
   await page.getByLabel('预处理范围').selectOption('selected');
   await selectChapters([0,2]);
   await page.getByRole('button',{name:'所选范围已完成',exact:true}).waitFor();
   await shelf.selectOption('research');
   await page.waitForFunction(()=>document.querySelector('[aria-label="选择文献"]')?.value==='research:'+window.__testPaperId);
   assert.equal(await page.getByLabel('预处理范围').count(),0);
   await page.getByRole('button',{name:'开始预处理',exact:true}).waitFor();
   await shelf.selectOption('chinese');await selectedBook('chinese:zh-2');
   await page.getByLabel('预处理书籍').selectOption('chinese:en-2');
   await page.getByLabel('预处理范围').selectOption('current');
   const before=await page.evaluate(()=>__ui.db.localGet(__ui.owner,'preprocess:task:english:en-2'));
   await runAndWait('chinese:en-2');
   const calls=await page.evaluate(()=>__mockRequests.filter(row=>row.bookId==='en-2'));
   assert.ok(calls.at(-1).sources.every(source=>source.anchor.chapter===2));
   assert.ok(calls.at(-1).sources.some(source=>source.text.includes('合成原文')));
   assert.deepEqual(await page.evaluate(()=>__ui.db.localGet(__ui.owner,'preprocess:task:english:en-2')),before);
   await closeSheet();
 });
 await check('single ZIP export/restore keeps original books, halfway progress, annotations, notes, favorites and AI index',async()=>{const result=await page.evaluate(async()=>{const before=await __ui.protectedSnapshot(),chunks=[];const saved=await __ui.archive.writeLocalArchive(__ui.owner,new WritableStream({write:chunk=>chunks.push(chunk)}));const target='ui-restored-'+crypto.randomUUID();await __ui.archive.restoreLocalArchive(target,[new File(chunks,'Transight.zip')]);const after=await __ui.protectedSnapshot(target);return {before,after,records:saved.records,tasks:(await __ui.db.localList(target,'preprocess:task:')).map(r=>r.value),batches:(await __ui.db.localList(target,'preprocess:batch:')).length};});assert.deepEqual(result.after,result.before);assert.ok(result.records>20);assert.equal(result.tasks.length,3);assert.ok(result.tasks.every(t=>t.status==='completed'));assert.equal(result.batches,7);});
 await check('from an individual research shelf item, process the selected English book using the text scheduler',async()=>{
   await page.getByRole('button',{name:'返回中文书架',exact:true}).click();
   await page.getByRole('link',{name:'科研阅读',exact:true}).click();
   await page.getByRole('button',{name:'AI 预处理 架间选择',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('[aria-label="选择文献"]')?.value==='research:'+window.__testPaperId);
   await page.getByLabel('预处理书架').selectOption('english');
   await page.getByLabel('预处理书籍').selectOption('english:en-4');
   await page.getByLabel('预处理范围').selectOption('current');
   await runAndWait('en-4');
   const calls=await page.evaluate(()=>__mockRequests.filter(r=>r.bookId==='en-4'));
   assert.equal(calls.length,1);
   assert.ok(calls[0].sources.some(source=>source.text.includes('fourth English book')));
   assert.equal(new URL(page.url()).pathname,'/research');
   await closeSheet();
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await page.screenshot({path:path.join(out,'verified.png')});report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}