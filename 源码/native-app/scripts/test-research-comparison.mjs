// Actual translation job/workflow/cache and controls. The fold state probe intentionally
// has no reader-layout dependency; the dual-PDF UI is covered by production App tests.
// Synthetic provider only; no paid requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {build,mergeConfig} from 'vite';
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..'),out=path.join(app,'test-results/research-comparison');
fs.mkdirSync(out,{recursive:true});
const source=name=>JSON.stringify(path.join(reader,name).replaceAll('\\','/'));
const fixtureId='virtual:research-comparison.tsx';
const fixture=`
import React,{useCallback,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import Panel from ${source('components/research-translation-panel.tsx')};
import {buildResearchTranslationBlocks} from ${source('lib/research-translation-blocks.ts')};import * as cache from ${source('lib/research-translation-cache.ts')};import {useBrowserLibrary} from ${source('lib/local-data/disk-library.ts')};
import ${source('app/globals.css')};import ${source('native-app/src/native.css')};import ${source('native-app/src/reader-skin.css')};
const owner='comparison-'+crypto.randomUUID(),paperA='pdf-'+'a'.repeat(64),paperB='pdf-'+'b'.repeat(64),identity={model:'synthetic',providerRevision:'synthetic-v1',cacheKey:'research-translation-v1:'+'c'.repeat(64)};
const pages=[{page:1,text:'The first page explains the method and its limited evidence. A reader should compare every statement with the original passage.'},{page:2,text:'The second page discusses the resulting measurements. It describes the remaining limitations and the next research question.'}];
window.__comparison={owner,paperA,paperB,pages,identity,cache,calls:[],aborts:0,pending:[],offline:false,snapshot:null,prepares:0,preparedPages:[],verifiedPages:[],holdVerification:false,abortedChecks:0};
const initial={phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''};
function Fixture(){
 const [paper,setPaper]=useState(paperA),[page,setPage]=useState(1),[originalPage,setOriginalPage]=useState(1),[collapsed,setCollapsed]=useState(false),[expanded,setExpanded]=useState(true),[snapshot,setSnapshot]=useState(initial),[mode,setMode]=useState('comparison'),[epoch,setEpoch]=useState(0),[busy,setBusy]=useState(false),actions=useRef(null);
 const ready=useCallback(value=>{actions.current=value;},[]),updated=useCallback(value=>{setSnapshot(value);window.__comparison.snapshot=value;},[]);
 const prepare=useCallback(async(number,signal,_progress,recheck)=>{
   const state=window.__comparison;signal.throwIfAborted();state.prepares++;state.preparedPages.push(number);
   if(recheck){
     state.verifiedPages.push(number);
     if(state.holdVerification)await new Promise((_,reject)=>signal.addEventListener('abort',()=>{state.abortedChecks++;reject(signal.reason);},{once:true}));
   }
   return {pages,status:'native',figureTexts:[]};
 },[]);
 return <><nav><button aria-expanded={expanded} onClick={()=>setExpanded(open=>!open)}>翻译</button><button onClick={()=>setOriginalPage(value=>value===1?2:1)}>切换英文原文页</button><button onClick={()=>setPage(value=>value===1?2:1)}>切换中文译本页</button><button onClick={()=>{setPaper(value=>value===paperA?paperB:paperA);setSnapshot(initial);}}>切换文献</button><button onClick={()=>setEpoch(value=>value+1)}>重新读取</button><button onClick={()=>void actions.current?.retranslatePassage(snapshot.blocks.find(block=>block.page===page)?.id)}>重译当前段</button><button onClick={()=>setCollapsed(value=>!value)}>{collapsed?'展开中文译本':'收起中文译本'}</button></nav><section style={{position:"relative",minHeight:120}}><Panel key={epoch} owner={owner} paperId={paper} title="合成科研论文" pages={pages} pageCount={2} currentPage={page} active={true} mode={mode} onModeChange={setMode} onSnapshot={updated} onBusyChange={setBusy} onActionsReady={ready} onPreparePage={prepare} expanded={expanded} onClose={()=>setExpanded(false)}/></section><output aria-label="当前页翻译状态" data-page={page} data-paper={paper} data-busy={busy} data-original-page={originalPage}><div data-snapshot-body hidden={collapsed}>{snapshot.blocks.filter(block=>block.page===page).map(block=><div key={block.id}>{block.translation?<p data-snapshot-translation>{block.translation}</p>:<p>此段尚未翻译。</p>}<p data-snapshot-source>{block.text}</p></div>)}</div></output></>;
}
async function seed(){useBrowserLibrary(owner);const partitioned=await buildResearchTranslationBlocks(pages,2);window.__comparison.blocks=partitioned.blocks;await cache.saveResearchTranslationIdentity(owner,paperA,identity);await cache.saveResearchTranslationCache(owner,paperA,identity.cacheKey,partitioned.blocks.filter(block=>block.page===1).map(block=>({...block,translation:'第一页面译文：这段方法说明要求结合原文核对证据及其限制。',continuityVersion:2})));createRoot(document.getElementById('root')).render(<Fixture/>);}
seed();
`;
const provider=`
export async function assistResearchFetch(url,init={}){
 const state=window.__comparison,method=init.method||'GET';init.signal?.throwIfAborted();state.calls.push({method,body:init.body?JSON.parse(init.body):null});
 if(method==='GET'){if(state.offline)throw Error('Synthetic offline');return Response.json(state.identity);}
 return new Promise((resolve,reject)=>{const abort=()=>{state.aborts++;reject(new DOMException('Cancelled synthetic request','AbortError'));};init.signal?.addEventListener('abort',abort,{once:true});state.pending.push(()=>{init.signal?.removeEventListener('abort',abort);if(init.signal?.aborted)return;const body=JSON.parse(init.body);resolve(Response.json({...state.identity,translations:body.blocks.map(block=>({id:block.id,translation:'第二页面译文：测量结果仍有局限，读者需要结合对应原文核对研究结论。'}))}));});});
}
`;
const config=(await import(pathToFileURL(path.join(app,'vite.config.ts')))).default;
await build(mergeConfig(config,{configFile:false,root:app,publicDir:false,logLevel:'error',plugins:[{name:'research-comparison-synthetic-provider',enforce:'pre',resolveId(id,importer){if(id===fixtureId)return'\0'+fixtureId;if(importer?.replaceAll('\\','/').endsWith('/research-translation-client.ts')&&id==='./local-assist/research-client')return'\0comparison-provider';},load(id){if(id==='\0'+fixtureId)return fixture;if(id==='\0comparison-provider')return provider;}}],build:{outDir:out,emptyOutDir:false,minify:false,sourcemap:false,rollupOptions:{input:fixtureId,output:{format:'iife',inlineDynamicImports:true,entryFileNames:'fixture.js'}}}}));
const assets=path.join(out,'assets'),css=(fs.existsSync(assets)?fs.readdirSync(assets):[]).filter(name=>name.endsWith('.css')).map(name=>`<link rel="stylesheet" href="/assets/${name}">`).join('');
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/,''),file=path.resolve(out,name);if(name&&file.startsWith(out+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('content-type',name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'application/octet-stream');res.end(fs.readFileSync(file));}else{res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><html class="transight-native"><head><meta charset="utf-8">'+css+'</head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
let browser,page;const checks=[],errors=[],external=[];
function report(status,error){fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status,checks,errors,external,error,scope:'Actual translation controls/job/workflow/cache with a layout-independent fold/current-page state probe; held synthetic provider responses, no real requests. Dual-PDF rendering is tested separately in the production App.'},null,2));}
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);report('RUNNING');}
const calls=()=>page.evaluate(()=>__comparison.calls.filter(call=>call.method==='POST').length);
const controls=()=>page.getByRole('region',{name:'翻译控制',exact:true});
const scope=()=>controls().getByRole('combobox',{name:'翻译范围',exact:true});
async function openControls(){
  if(!await controls().isVisible())await page.getByRole('button',{name:'翻译',exact:true}).click();
  await controls().waitFor();
}
async function closeControls(){
  await controls().getByRole('button',{name:'收起翻译控制',exact:true}).click();
  await controls().waitFor({state:'hidden'});
}
try{
 browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1366,height:900}});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const origin='http://127.0.0.1:'+server.address().port;await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}return route.continue();});await page.goto(origin);
 await check('original pane navigation does not change the translated page or reload the shared job',async()=>{
  await page.locator('[data-snapshot-translation]').filter({hasText:'第一页面译文'}).waitFor();const count=await page.evaluate(()=>__comparison.calls.length);
  await page.getByRole('button',{name:'切换英文原文页',exact:true}).click();assert.equal(await page.getByLabel('当前页翻译状态',{exact:true}).getAttribute('data-original-page'),'2');assert.equal(await page.getByLabel('当前页翻译状态',{exact:true}).getAttribute('data-page'),'1');await openControls();
  assert.equal(await scope().innerText(),'本页 · 1');
  for(const name of ['翻译任务','补充识别','导出中英对照译文'])assert.equal(await page.getByRole('button',{name:new RegExp(name)}).count(),0);
  await closeControls();assert.equal(await calls(),0);assert.equal(await page.evaluate(()=>__comparison.calls.length),count);await page.getByRole('button',{name:'切换英文原文页',exact:true}).click();
 });
 await check('a running page check retains its target while navigating and stops from the same translation button',async()=>{
  await openControls();await page.evaluate(()=>{__comparison.holdVerification=true;});
  await controls().getByRole('button',{name:'重新校验图表',exact:true}).click();
  await page.waitForFunction(()=>__comparison.verifiedPages.length===1);
  await page.getByRole('button',{name:'切换中文译本页',exact:true}).click();
  assert.equal(await scope().innerText(),'本页 · 1');assert.ok(await scope().isDisabled());
  await controls().getByRole('button',{name:'暂停翻译',exact:true}).click();
  await page.waitForFunction(()=>__comparison.abortedChecks===1);
  assert.equal(await scope().innerText(),'本页 · 2');assert.deepEqual(await page.evaluate(()=>__comparison.verifiedPages),[1]);
  await controls().getByRole('button',{name:'继续翻译',exact:true}).waitFor();
  await page.evaluate(()=>{__comparison.holdVerification=false;});
  await page.getByRole('button',{name:'切换中文译本页',exact:true}).click();assert.equal(await calls(),0);
 });
 await check('cached current-page translation and source survive folding and page turns without AI or job reload',async()=>{
  await page.locator('[data-snapshot-translation]').filter({hasText:'第一页面译文'}).waitFor();assert.equal(await page.locator('[data-snapshot-source]').innerText(),'The first page explains the method and its limited evidence. A reader should compare every statement with the original passage.');const count=await page.evaluate(()=>__comparison.calls.length);
  await page.getByRole('button',{name:'收起中文译本',exact:true}).click();assert.equal(await page.locator('[data-snapshot-body]').isVisible(),false);await page.getByRole('button',{name:'切换中文译本页',exact:true}).click();await page.getByRole('button',{name:'展开中文译本',exact:true}).click();assert.equal(await page.getByLabel('当前页翻译状态',{exact:true}).getAttribute('data-page'),'2');await page.getByText('此段尚未翻译。',{exact:false}).waitFor();assert.equal(await calls(),0);assert.equal(await page.evaluate(()=>__comparison.calls.length),count);
 });
 await check('explicit translation continues while folded and stores its result without restarting or cancelling',async()=>{
  await page.getByRole('button',{name:'继续翻译',exact:true}).click();await page.waitForFunction(()=>__comparison.pending.length===1);assert.equal(await page.getByLabel('当前页翻译状态',{exact:true}).getAttribute('data-original-page'),'1');assert.equal(await page.evaluate(()=>__comparison.preparedPages.at(-1)),2);assert.equal(await page.evaluate(()=>__comparison.calls.find(call=>call.method==='POST').body.blocks[0].page),2);const before=await page.evaluate(()=>({calls:__comparison.calls.length,aborts:__comparison.aborts}));await page.getByRole('button',{name:'收起中文译本',exact:true}).click();assert.equal(await page.locator('[data-busy]').getAttribute('data-busy'),'true');await page.waitForTimeout(120);assert.deepEqual(await page.evaluate(()=>({calls:__comparison.calls.length,aborts:__comparison.aborts})),before);
  await page.evaluate(()=>__comparison.pending.shift()());await page.waitForFunction(()=>__comparison.snapshot.phase==='complete');await page.getByRole('button',{name:'展开中文译本',exact:true}).click();await page.locator('[data-snapshot-translation]').filter({hasText:'第二页面译文'}).waitFor();assert.equal(await calls(),1);assert.equal(await page.evaluate(async()=>{const s=__comparison;return (await s.cache.loadResearchTranslationCache(s.owner,s.paperA,s.identity.cacheKey)).length;}),2);
 });
 await check('offline reopening recovers both cached pages and folding does not retry the provider',async()=>{
  const count=await calls();await page.evaluate(()=>{__comparison.offline=true;});await page.getByRole('button',{name:'重新读取',exact:true}).click();await page.waitForFunction(()=>__comparison.snapshot.readOnly===true);await page.locator('[data-snapshot-translation]').filter({hasText:'第二页面译文'}).waitFor();const reads=await page.evaluate(()=>__comparison.calls.length);await page.getByRole('button',{name:'收起中文译本',exact:true}).click();await page.getByRole('button',{name:'展开中文译本',exact:true}).click();assert.equal(await page.evaluate(()=>__comparison.calls.length),reads);assert.equal(await calls(),count);await page.evaluate(()=>{__comparison.offline=false;});await page.getByRole('button',{name:'重新读取',exact:true}).click();await page.waitForFunction(()=>__comparison.snapshot.phase==='complete'&&!__comparison.snapshot.readOnly);
 });
 await check('reopened completed translations retain separate continuation and figure verification controls without duplicate translation',async()=>{
  const count=await calls();
  const verify=page.getByRole('button',{name:'重新校验图表',exact:true});
  const resume=page.getByRole('button',{name:'继续翻译',exact:true});
  assert(await resume.isEnabled());assert(await verify.isEnabled());
  await scope().click();await page.getByRole('option',{name:'全文',exact:true}).click();
  const checked=await page.evaluate(()=>__comparison.verifiedPages.length);
  await verify.click();await page.getByText('未找到可译的英文图表文字',{exact:true}).waitFor();
  assert.deepEqual((await page.evaluate(()=>__comparison.verifiedPages)).slice(checked).sort(),[1,2]);
  await verify.click();await page.waitForFunction(before=>__comparison.verifiedPages.length===before+4,checked);
  assert.deepEqual((await page.evaluate(()=>__comparison.verifiedPages)).slice(-2).sort(),[1,2]);
  await resume.click();await page.waitForFunction(()=>document.querySelector('[data-busy]')?.dataset.busy==='false');
  assert.equal(await controls().getByRole('progressbar').getAttribute('value'),'2');
  assert.equal(await calls(),count);assert(await verify.isEnabled());assert(await resume.isEnabled());
 });
 await check('changing paper aborts an in-flight retry and cannot write the previous paper response to the new cache',async()=>{
  await page.getByRole('button',{name:'重译当前段',exact:true}).click();await page.waitForFunction(()=>__comparison.pending.length===1);await page.getByRole('button',{name:'切换文献',exact:true}).click();await page.waitForFunction(()=>__comparison.aborts===1&&__comparison.snapshot.phase==='idle');await page.evaluate(()=>__comparison.pending.shift()());assert.equal(await page.locator('[data-snapshot-translation]').count(),0);assert.equal(await page.evaluate(async()=>{const s=__comparison;return (await s.cache.loadResearchTranslationCache(s.owner,s.paperB,s.identity.cacheKey)).length;}),0);await page.getByRole('button',{name:'切换文献',exact:true}).click();await page.waitForFunction(()=>__comparison.snapshot.phase==='complete');await page.locator('[data-snapshot-translation]').filter({hasText:'第二页面译文'}).waitFor();
 });
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);report('PASS');
}catch(error){await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});report('FAIL',String(error.stack||error));throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
