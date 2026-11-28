// Actual chat and Reader components, isolated browser storage, no AI or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),root=path.resolve(app,'../..');
const out=path.join(root,'.impeccable/review/analysis-reading-boundary-20261128');fs.mkdirSync(out,{recursive:true});
const checks=[],errors=[],external=[];
const main=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import AnalysisEvidence from '@reader/components/analysis-evidence';import Reader from '@reader/components/reader';import ReadingPreferencesProvider from '@reader/components/reading-preferences-provider';import PlotConversation from '@reader/components/plot-conversation';
import {defaultAnalysisSettings} from '@reader/lib/analysis-types';import {normalizeAnalysisReadingRequest,prepareAnalysisMaterial} from '@reader/lib/analysis-material';
import {useBrowserLibrary} from '@reader/lib/local-data/disk-library';import {localSet} from '@reader/lib/local-data/database';import {saveLocalBook} from '@reader/lib/local-data/library';import {setWorkspaceSession} from '@reader/lib/reading-workspace-session';
import '@reader/app/globals.css';import './native.css';import './reader-skin.css';
const params=new URLSearchParams(location.search),scenario=params.get('case')||'bad-chapter',owner='synthetic-analysis-boundary-'+scenario;await useBrowserLibrary(owner);
window.jobs=[];window.readerFrames=[];window.readerCallbacks={};
const book={id:'boundary-fixture',title:'River letters',author:'Synthetic',format:'TXT',chapters:[{id:'first',title:'Chapter One',kind:'content',paragraphs:['Mara waits beside the river.','She opens an old letter.','']},{id:'last',title:'Chapter Two',kind:'content',paragraphs:['FUTURE_SENTINEL: the hidden answer.']}]};
const defaults={'bad-chapter':{chapter:6,paragraph:99,offset:1000},'bad-paragraph':{chapter:0,paragraph:99,offset:1000},'over-offset':{chapter:0,paragraph:1,offset:1000},'blank-paragraph':{chapter:0,paragraph:2,offset:0}};
const current={chapter:0,paragraph:1,offset:23},revision='boundary-revision';
if(scenario.startsWith('retry')){const point=scenario==='retry-stale'?defaults['bad-chapter']:{chapter:0,paragraph:0,offset:7};setWorkspaceSession(owner,'english','plot:'+book.id,revision,{turns:[{id:1,question:'retry original question',quote:'',anchor:null,readingBoundary:point,spoilerFree:false,status:'error',result:null,preview:null,error:'Synthetic offline'}],draft:'',source:null});}
window.runBoundaryFixture=async(source,input)=>{const normalized=normalizeAnalysisReadingRequest(source,input);const material=prepareAnalysisMaterial(source,normalized);window.jobs.push({input,normalized,material});return {task:'question',mode:'deepseek',title:'合成结果',primary:'已核对当前书的有效阅读边界。',modules:[],range:'合成正文',source:'',evidence:[]};};
function Chat(){const [boundary,setBoundary]=useState(scenario==='await-page'?undefined:defaults[scenario]||current);window.setBoundary=setBoundary;const quoted=scenario==='invalid-anchor',anchor=quoted?{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:99,offset:4}}:null;return <aside className="reader-assistant" style={{position:'relative',inset:'auto',width:560,height:760,margin:'32px auto'}}><PlotConversation ownerId={owner} active book={book} revision={revision} readOnlyPreview={false} sentence={quoted?'Mara':''} anchor={anchor} quoteRequest={quoted?1:undefined} boundary={boundary} settings={{...defaultAnalysisSettings,spoilerFree:scenario!=='bad-paragraph'&&!scenario.startsWith('retry')}} mode="deepseek" model="fixture-model" ready settingsBusy={false} onClearSelection={()=>{}} onToggleSpoilers={()=>{}} onLocate={()=>{}}/></aside>;}
if(scenario==='slices'){createRoot(document.getElementById('root')).render(<AnalysisEvidence book={book} anchor={null} result={{task:'question',mode:'deepseek',primary:'合成回答',title:'分片依据',source:'',range:'原文',modules:[],evidence:[{id:'c1p1',chapter:0,paragraph:0,text:'Legacy paragraph',used:true},{id:'c1p1s24000e24033',chapter:0,paragraph:0,start:24000,end:24033,text:'Original ending',used:true}]}} onLocate={point=>window.located=point}/>);}else if(scenario==='reader'){
 localStorage.setItem('transight.desktop.book-reading-mode',params.get('layout')||'paged');
 const long={...book,id:'long-boundary-book',title:'Boundary Long Book',chapters:Array.from({length:3},(_,c)=>({id:'chapter-'+c,title:'Chapter '+(c+1),kind:'content',paragraphs:Array.from({length:24},(_,p)=>'Paragraph '+c+'/'+p+'. Mara reads a letter by the river. '.repeat(8))}))};
 const short={...book,id:'short-boundary-book',title:'Boundary Short Book',chapters:[book.chapters[0]]};
 for(const [source,point] of [[long,{chapter:2,paragraph:19,offset:12}],[short,{chapter:0,paragraph:99,offset:1000}]]){const saved=await saveLocalBook(owner,source);await localSet(owner,'english:entry:'+source.id,{...saved.entry,...point,page:1,pageCount:1});}
 createRoot(document.getElementById('root')).render(<ReadingPreferencesProvider><Reader/></ReadingPreferencesProvider>);
}else createRoot(document.getElementById('root')).render(<Chat/>);`;
const plugin={name:'boundary-ui-fixture',enforce:'pre',transform(code,id){const file=id.replaceAll('\\','/').split('?')[0];
 if(file.endsWith('/src/main.tsx'))return main;
 if(file.endsWith('/components/reader.tsx'))return code.replace('const annotations=useEnglishAnnotations',`window.readerFrames.push({bookId:book.id,range:visibleRange});window.readerCallbacks[book.id]=onPagePosition;const annotations=useEnglishAnnotations`);
 if(file.endsWith('/lib/local-assist/reading.ts'))return `export const localReadingFetch=async(book,input)=>Response.json({result:await window.runBoundaryFixture(book,input)});export const runLocalSummary=()=>{throw Error('Not used');};`;
 if(file.endsWith('/components/reasoning-select.tsx'))return `import React from 'react';export const ReasoningSelect=()=> <button type="button">合成模型</button>;`;
}};
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),cacheDir:path.join(out,'vite-cache'),plugins:[plugin],server:{host:'127.0.0.1',port:0,hmr:false}});
let browser,page;const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
 await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});
 page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
 for(const scenario of ['bad-chapter','bad-paragraph','over-offset','blank-paragraph','retry-stale','retry-earlier','invalid-anchor','await-page']){
  await page.goto(origin+'/?case='+scenario);const input=page.locator('#plot-question');await input.waitFor();await page.waitForFunction(()=>!document.querySelector('#plot-question').disabled);
  if(scenario.startsWith('retry'))await page.getByRole('button',{name:'重试回答',exact:true}).click();else{
   await input.fill('这本书讲什么？');const send=page.getByRole('button',{name:'发送问题',exact:true});
   if(scenario==='await-page'){assert.equal(await send.isEnabled(),false);assert.equal(await page.evaluate(()=>window.jobs.length),0);await page.evaluate(()=>window.setBoundary({chapter:0,paragraph:0,offset:12}));}
   if(scenario==='invalid-anchor')await page.getByLabel('本次提问引用',{exact:true}).waitFor();
   await send.click();
  }
  if(scenario==='invalid-anchor'){await page.getByRole('alert').filter({hasText:'选中文字的位置无效'}).waitFor();assert.equal(await page.evaluate(()=>window.jobs.length),0);checks.push('Invalid quoted anchor is rejected without changing it or making a model request');continue;}
  await page.getByText('已核对当前书的有效阅读边界。',{exact:true}).waitFor();const job=await page.evaluate(()=>window.jobs.at(-1));
  const expected=scenario==='over-offset'?{chapter:0,paragraph:1,offset:'She opens an old letter.'.length}:scenario==='blank-paragraph'?{chapter:0,paragraph:2,offset:0}:scenario==='retry-earlier'?{chapter:0,paragraph:0,offset:7}:scenario==='await-page'?{chapter:0,paragraph:0,offset:12}:{chapter:0,paragraph:0,offset:0};
  assert.deepEqual(job.input.readingBoundary,expected,scenario+' UI sends a canonical safe boundary');assert.deepEqual(job.normalized.readingBoundary,expected);
  assert.equal(job.material.scope,scenario==='bad-paragraph'||scenario.startsWith('retry')?'book':'read');checks.push(scenario+': actual composer sends safe progress while respecting spoiler setting');
 }
 await page.goto(origin+'/?case=slices');await page.getByRole('button',{name:'查看原文依据',exact:true}).click();await page.getByRole('button',{name:'在阅读区定位',exact:true}).nth(1).click();assert.equal(await page.evaluate(()=>window.located.offset),24000);await page.getByRole('button',{name:'在阅读区定位',exact:true}).first().click();assert.equal(await page.evaluate(()=>window.located.offset),0);checks.push('Actual evidence UI locates disjoint source at its exact offset and preserves legacy paragraph navigation');
 for(const layout of ['scroll','paged']){
  await page.goto(origin+'/?case=reader&layout='+layout);
  const open=title=>page.getByRole('button',{name:'继续阅读 '+title,exact:true}).or(page.getByRole('button',{name:'阅读 '+title,exact:true})).first().click();
  await open('Boundary Long Book');await page.waitForFunction(()=>window.readerFrames.some(frame=>frame.bookId==='long-boundary-book'&&frame.range?.end.chapter===2));
  await page.getByRole('button',{name:'返回书架',exact:true}).click();await open('Boundary Short Book');await page.waitForFunction(()=>window.readerFrames.some(frame=>frame.bookId==='short-boundary-book'&&frame.range));
  const frames=await page.evaluate(()=>window.readerFrames.filter(frame=>frame.bookId==='short-boundary-book'));
  assert.equal(frames[0].range,null,'No previous-book boundary leaks into the first new-book render');
  for(const frame of frames)if(frame.range){assert.equal(frame.range.start.chapter,0);assert(frame.range.start.paragraph<=2);assert.equal(frame.range.end.chapter,0);assert(frame.range.end.paragraph<=2);}
  const before=await page.evaluate(()=>window.readerFrames.at(-1));
  await page.evaluate(()=>window.readerCallbacks['long-boundary-book']({chapter:2,paragraph:19,offset:12},{chapter:2,paragraph:20,offset:50},{page:2,pageCount:3},{chapter:2,paragraph:19,offset:12}));await pause(100);
  const after=await page.evaluate(()=>window.readerFrames.at(-1));assert.deepEqual(after,before,'A late old-book position callback cannot move the new book');
  await page.screenshot({path:path.join(out,layout+'-restored-short-book.png'),animations:'disabled'});checks.push(layout+': real Reader repairs old progress, isolates book-switch boundaries and ignores delayed prior-book reports');
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,errors,external,realAIRequests:0},null,2));console.log('PASS '+checks.length+' reading-boundary UI checks');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',checks,errors,external,error:String(error.stack||error)},null,2));throw error;}finally{await browser?.close();await server.close();}
