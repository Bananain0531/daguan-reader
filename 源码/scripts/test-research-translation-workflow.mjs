import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {build} from 'esbuild';

const output=path.resolve('.sites-runtime/research-translation-workflow-tests');
fs.mkdirSync(output,{recursive:true});
const code=ts.transpileModule(fs.readFileSync('lib/research-translation-workflow.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
fs.writeFileSync(path.join(output,'workflow.mjs'),code);
const {createResearchTranslationWorkflow:create}=await import(pathToFileURL(path.join(output,'workflow.mjs')));
await build({entryPoints:[path.resolve('lib/research-translation-client.ts')],outfile:path.join(output,'client.mjs'),bundle:true,platform:'node',format:'esm',logLevel:'silent',tsconfig:path.resolve('tsconfig.json')});
const {createResearchTranslationJob:createJob}=await import(pathToFileURL(path.join(output,'client.mjs')));
const checks=[];
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};};
async function eventually(check,message){const deadline=Date.now()+2000;while(!check()){if(Date.now()>deadline)throw Error(message);await tick();}}
async function within(promise,message){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),2500);})]);}finally{clearTimeout(timer);}}
function abortable(promise,signal){return new Promise((resolve,reject)=>{const cancel=()=>reject(new DOMException('Canceled','AbortError'));signal.addEventListener('abort',cancel,{once:true});promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));if(signal.aborted)cancel();});}
function blocks(pages){return pages.flatMap(({page,text})=>text.split('\n\n').filter(text=>text.trim()).map((text,index)=>{const hash=createHash('sha256').update(text).digest('hex');return {id:`p${page}-b${index}-${hash.slice(0,16)}`,page,index,text,sourceHash:hash,status:'pending'};}));}
function mockJob(pages,{complete=false,translate=async()=>{},update=async()=>{}}={}){
  let generation=0,controller=null;
  const requests=[],updates=[];
  const snapshot={phase:complete?'complete':'idle',blocks:blocks(pages).map(block=>({...block,status:complete?'complete':'pending',...(complete?{translation:'cached '+block.text}:{})})),completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'test',providerRevision:'test'};
  const sync=()=>{snapshot.total=snapshot.blocks.length;snapshot.completed=snapshot.blocks.filter(block=>block.status==='complete').length;};
  sync();
  const job={
    requests,updates,snapshot,getSnapshot:()=>{sync();return structuredClone(snapshot);},
    async updatePages(next,options){const token=generation;updates.push({pages:structuredClone(next),options});await update(next,job);if(token!==generation)return {interrupted:false};const old=new Map(snapshot.blocks.map(block=>[block.id,block]));snapshot.blocks=blocks(next).map(block=>old.get(block.id)||block);if(snapshot.phase==='complete'&&snapshot.blocks.some(block=>block.status!=='complete'))snapshot.phase='idle';sync();return {interrupted:false};},
    async start(_priority,allowed){const token=++generation,abort=new AbortController();controller=abort;for(;;){const block=snapshot.blocks.find(block=>allowed.has(block.id)&&block.status!=='complete');if(!block){snapshot.phase=snapshot.blocks.every(block=>block.status==='complete')?'complete':'paused';return;}snapshot.phase='translating';block.status='translating';requests.push({id:block.id,page:block.page,text:block.text});try{await abortable(translate(block,job,abort.signal),abort.signal);}catch(error){if(token===generation){snapshot.phase='error';snapshot.error=error.message;block.status='pending';}return;}if(token!==generation)return;if(snapshot.phase==='error'){block.status='pending';return;}block.status='complete';block.translation='translated '+block.text;sync();}},
    pause(){generation++;controller?.abort();controller=null;for(const block of snapshot.blocks)if(block.status==='translating')block.status='pending';snapshot.phase=snapshot.blocks.every(block=>block.status==='complete')?'complete':'paused';},
    notifyPreparedBlocks(){}
  };
  return job;
}
const native=[{page:1,text:'Native page one.'},{page:2,text:'Native page two.'},{page:3,text:'Native page three.'}];
const prepared=(pages,status='native',warning)=>({pages,status,...(warning?{warning}:{})});

// A first page becomes readable while later OCR and the first model request
// are still in flight. No unprepared native page is prematurely submitted.
{
  const second=deferred(),network=deferred(),order=[],states=[];
  const source=native.slice(0,2).map(page=>({...page}));
  const job=mockJob(source,{translate:async block=>{if(block.page===1)await network.promise;}});
  const workflow=create({job,pageCount:2,onChange:state=>states.push(state),preparePage:async(page,signal)=>{order.push(page);if(page===2)await abortable(second.promise,signal);source[page-1].text+='\n\nImage label '+page;return prepared(source.map(row=>({...row})),'recognized');}});
  assert.equal(job.requests.length,0);assert.equal(order.length,0);
  const run=workflow.start(1);
  await eventually(()=>order.includes(2)&&job.requests.length===1,'OCR and model translation did not overlap');
  assert.equal(job.requests[0].page,1);assert.equal(workflow.getState().running,true);
  assert.equal(workflow.getState().finished,false);assert.equal(job.requests.some(request=>request.page===2),false);
  second.resolve();await eventually(()=>workflow.getState().checked===2,'Later OCR did not join the active task');
  network.resolve();await within(run,'Overlapping workflow never completed');
  assert.equal(job.requests.length,4);assert.equal(new Set(job.requests.map(request=>request.id)).size,4);
  assert.equal(workflow.getState().finished,true);assert.equal(states.some(state=>state.running&&state.checked===1),true);
  assert.equal(job.updates.every(update=>update.options.incremental),true);workflow.dispose();
  checks.push('one explicit start overlaps preparation with translation, admits only prepared pages, and submits each native/image block once');
}

// Existing completed native caches must not turn image work into a second
// user action, or repeat the cached native model requests.
{
  const source=native.slice(0,2).map(row=>({...row})),order=[],job=mockJob(source,{complete:true});
  const workflow=create({job,pageCount:2,onChange:()=>{},preparePage:async page=>{order.push(page);source[page-1].text+='\n\nDiagram text '+page;return prepared(source.map(row=>({...row})),'recognized');}});
  await within(workflow.start(2),'Cached native task failed to include images');
  assert.deepEqual(order,[2,1]);assert.equal(job.requests.length,2);assert.ok(job.requests.every(request=>request.text.startsWith('Diagram')));assert.equal(workflow.getState().finished,true);
  const before=job.requests.length;await workflow.start();assert.equal(job.requests.length,before);assert.deepEqual(order,[2,1]);workflow.dispose();
  checks.push('completed native caches still prepare every image page from one click and resume without retranslating accepted text');
}

{
  const source=native.map(row=>({...row})),second=deferred(),order=[],job=mockJob(source);
  let hold=true,aborted=false;
  const workflow=create({job,pageCount:3,onChange:()=>{},preparePage:async(page,signal)=>{order.push(page);if(page===2&&hold){signal.addEventListener('abort',()=>{aborted=true;},{once:true});await abortable(second.promise,signal);}return prepared(source);}});
  const first=workflow.start();await eventually(()=>order.includes(2)&&job.snapshot.blocks[0].status==='complete','Page one did not commit before pause');
  workflow.pause();await within(first,'Pause did not settle');assert.equal(aborted,true);assert.equal(workflow.getState().running,false);assert.equal(job.requests.length,1);
  second.resolve();await tick();assert.equal(job.updates.length,1);assert.equal(workflow.getState().checked,1);
  hold=false;await within(workflow.start(3),'Paused workflow did not resume');
  assert.deepEqual(order,[1,2,3,2]);assert.equal(job.requests.length,3);assert.equal(workflow.getState().finished,true);workflow.dispose();
  checks.push('pause aborts local OCR and resumes only unchecked pages with the latest reader page first, retaining translated pages');
}

{
  const held=deferred(),source=native.slice(0,1),job=mockJob(source),states=[];
  const workflow=create({job,pageCount:1,onChange:state=>states.push(state),preparePage:async()=>{await held.promise;return prepared(source);}});
  const run=workflow.start();workflow.dispose();const count=states.length;held.resolve();await within(run,'Disposed workflow did not settle');
  assert.equal(job.updates.length,0);assert.equal(job.requests.length,0);assert.equal(states.length,count);await workflow.start();assert.equal(states.length,count);
  checks.push('disposed workflows reject late OCR results and never emit UI state, update source, or start model requests');
}

{
  const source=native.slice(0,2).map(row=>({...row})),order=[],job=mockJob(source);let fail=true;
  const workflow=create({job,pageCount:2,onChange:()=>{},preparePage:async page=>{order.push(page);if(page===1&&fail)throw Error('Image recognition unavailable');if(page===1)source[0].text+='\n\nRecovered figure label';return prepared(source.map(row=>({...row})));}});
  await within(workflow.start(),'OCR failure did not allow native translation');
  assert.equal(job.requests.length,2);assert.equal(workflow.getState().finished,false);assert.deepEqual(workflow.getState().failures,[{page:1,message:'Image recognition unavailable'}]);assert.equal(workflow.getState().checked,1);
  fail=false;await within(workflow.start(),'OCR retry failed');assert.deepEqual(order,[1,2,1]);assert.equal(job.requests.length,3);assert.equal(job.requests.at(-1).text,'Recovered figure label');assert.equal(workflow.getState().finished,true);workflow.dispose();
  checks.push('OCR failure preserves native translation, exposes incomplete image coverage, and retries only the failed page on explicit continue');
}

{
  const source=[{page:1,text:''}],job=mockJob(source),order=[];
  const workflow=create({job,pageCount:1,onChange:()=>{},preparePage:async page=>{order.push(page);return prepared(source,'no-text','No legible text');}});
  await within(workflow.start(),'Blank-page warning did not settle');assert.equal(workflow.getState().finished,false);assert.equal(workflow.getState().checked,0);assert.equal(job.requests.length,0);
  job.snapshot.confirmedEmptyPages=[1];await within(workflow.start(),'Confirmed blank page remained blocked');assert.equal(workflow.getState().finished,true);assert.equal(workflow.getState().failures.length,0);assert.deepEqual(order,[1,1]);workflow.dispose();
  checks.push('empty OCR never claims a full translation until the reader explicitly confirms a genuinely empty page');
}

{
  const held=deferred(),order=[],source=native.map(row=>({...row}));let aborted=false;
  const job=mockJob(source,{translate:async(_block,current)=>{await tick();current.snapshot.failureKind='fatal';throw Error('Provider quota reached');}});
  const workflow=create({job,pageCount:3,onChange:()=>{},preparePage:async(page,signal)=>{order.push(page);if(page===2){signal.addEventListener('abort',()=>{aborted=true;},{once:true});await abortable(held.promise,signal);}return prepared(source);}});
  await within(workflow.start(),'Model failure did not stop automatic work');held.resolve();await tick();
  assert.equal(aborted,true);assert.deepEqual(order,[1,2]);assert.equal(job.requests.length,1);assert.equal(job.snapshot.phase,'error');assert.equal(workflow.getState().running,false);assert.equal(workflow.getState().finished,false);assert.equal(job.updates.length,1);workflow.dispose();
  checks.push('provider failures abort remaining OCR and halt automatic model retries while preserving the error state');
}


// Exhausted paragraphs are left for the next explicit start; their error must
// not cancel later OCR or immediately re-enter the same bounded model attempt.
{
  const held=deferred(),source=native.map(row=>({...row})),order=[];
  let fail=true,aborted=false;
  const job=mockJob(source,{translate:async block=>{if(block.page===1&&fail)throw Error('Paragraph repair exhausted');}});
  const originalStart=job.start;
  job.start=async(...args)=>{await originalStart(...args);if(job.snapshot.phase==='error'){job.snapshot.failureKind='blocks';for(const block of job.snapshot.blocks)if(block.page===1&&block.status!=='complete')block.status='error';}};
  const workflow=create({job,pageCount:3,onChange:()=>{},preparePage:async(page,signal)=>{order.push(page);if(page===2){signal.addEventListener('abort',()=>{aborted=true;},{once:true});await abortable(held.promise,signal);}return prepared(source.map(row=>({...row})));}});
  const run=workflow.start();
  await eventually(()=>job.snapshot.failureKind==='blocks'&&order.includes(2),'The first exhausted paragraph did not overlap later OCR');
  await tick();assert.equal(aborted,false);assert.equal(workflow.getState().running,true);assert.equal(job.requests.length,1);
  held.resolve();await within(run,'An exhausted paragraph stalled remaining prepared pages');
  assert.deepEqual(order,[1,2,3]);assert.equal(aborted,false);assert.equal(job.requests.length,3);
  assert.equal(job.requests.filter(request=>request.page===1).length,1,'Exhausted paragraphs must not automatically re-enter the workflow');
  assert.equal(job.snapshot.blocks.filter(block=>block.status==='complete').length,2);assert.equal(job.snapshot.blocks[0].status,'error');
  assert.equal(workflow.getState().checked,3);assert.equal(workflow.getState().running,false);assert.equal(workflow.getState().finished,false);
  fail=false;await within(workflow.start(),'An explicit continue failed to retry an exhausted paragraph');
  assert.equal(job.requests.length,4);assert.equal(job.requests.at(-1).page,1);assert.deepEqual(order,[1,2,3]);assert.equal(workflow.getState().finished,true);
  workflow.dispose();checks.push('exhausted paragraphs do not cancel later OCR or loop automatically; explicit continue retries only their retained unfinished source');
}

{
  const held=deferred(),source=native.slice(0,2),job=mockJob(source),order=[];
  let disposed=false,calls=0,aborted=false;
  job.isDisposed=()=>disposed;
  job.start=async()=>{calls++;disposed=true;};
  const workflow=create({job,pageCount:2,onChange:()=>{},preparePage:async(page,signal)=>{order.push(page);if(page===2){signal.addEventListener('abort',()=>{aborted=true;},{once:true});await abortable(held.promise,signal);}return prepared(source);}});
  await within(workflow.start(),'A disposed translation job caused a no-progress consumer loop');
  assert.equal(calls,1);assert.equal(aborted,true);assert.deepEqual(order,[1,2]);assert.equal(workflow.getState().running,false);assert.equal(workflow.getState().finished,false);
  held.resolve();await tick();assert.equal(job.updates.length,1);await workflow.start();assert.equal(calls,1);assert.deepEqual(order,[1,2]);
  workflow.dispose();checks.push('a job disposed during start stops the consumer, aborts remaining OCR and cannot be restarted into a no-progress loop');
}

{
  const first=deferred(),source=native.map(row=>({...row})),order=[],job=mockJob(source);
  const workflow=create({job,pageCount:3,onChange:()=>{},preparePage:async(page,signal)=>{order.push(page);if(page===1)await abortable(first.promise,signal);return prepared(source);}});
  const run=workflow.start();const duplicate=workflow.start();await duplicate;assert.deepEqual(order,[1]);workflow.prioritizePage(3);first.resolve();await within(run,'Priority change stalled the workflow');assert.deepEqual(order,[1,3,2]);workflow.dispose();
  checks.push('repeated start clicks do not duplicate work and navigation updates only the remaining preparation priority');
}

{
  const source=native.map(row=>({...row})),requests=[],states=[],order=[];
  const identity={model:'workflow-test',providerRevision:'r1',cacheKey:'research-translation-v1:'+'a'.repeat(64)};
  const job=createJob({owner:'workflow-test',paperId:'pdf-'+'b'.repeat(64),title:'Workflow client integration',pages:source,pageCount:3,minimumIntervalMs:3,onChange:state=>states.push(state.phase),fetcher:async(_url,init={})=>{if((init.method||'GET')==='GET')return Response.json(identity);const request=JSON.parse(init.body);requests.push(request);await new Promise(resolve=>setTimeout(resolve,5));return Response.json({...identity,translations:request.blocks.map(block=>({id:block.id,translation:'全文翻译 '+block.text}))});}});
  await job.load();
  const workflow=create({job,pageCount:3,onChange:()=>{},preparePage:async page=>{order.push(page);await new Promise(resolve=>setTimeout(resolve,10));source[page-1].text=Array.from({length:page===3?3:8},(_,index)=>`Page ${page} text and image region ${index} retains data.`).join('\n\n');return prepared(source.map(row=>({...row})),page===3?'native':'recognized');}});
  await within(workflow.start(),'Real client and OCR coordinator stalled');
  assert.equal(job.getSnapshot().total,19);assert.equal(job.getSnapshot().completed,19);assert.equal(job.getSnapshot().phase,'complete');assert.equal(workflow.getState().finished,true);
  const sent=requests.flatMap(request=>request.blocks);assert.equal(sent.length,19);assert.equal(new Set(sent.map(block=>block.id)).size,19);assert.deepEqual(order,[1,2,3]);assert.equal(states.includes('translating'),true);
  workflow.dispose();job.dispose();checks.push('real concurrent client consumes all 19 incrementally prepared native/image blocks across three pages without a scheduler stall or duplicate request');
}

{
  const source=Array.from({length:5},(_,index)=>({page:index+1,text:''})),requests=[],order=[],fifth=deferred();
  const identity={model:'scan-context-test',providerRevision:'r1',cacheKey:'research-translation-v1:'+'c'.repeat(64)};
  const job=createJob({owner:'scan-context-test',paperId:'pdf-'+'d'.repeat(64),title:'Scanned continuation',pages:source,pageCount:5,minimumIntervalMs:0,onChange:()=>{},fetcher:async(_url,init={})=>{if((init.method||'GET')==='GET')return Response.json(identity);const request=JSON.parse(init.body);requests.push(request);return Response.json({...identity,translations:request.blocks.map(block=>({id:block.id,translation:'连贯译文 '+block.text}))});}});
  await job.load();
  const texts=['This first scanned page contains an independent result.','The target stimulation was applied to the experimental subjects with 80%','probability, and the comparison group received a different stimulus.','The fourth page reports an independent conclusion.','This final page summarizes all observations.'];
  const workflow=create({job,pageCount:5,onChange:()=>{},preparePage:async(page,signal)=>{order.push(page);if(page===5)await abortable(fifth.promise,signal);source[page-1].text=texts[page-1];return prepared(source.map(row=>({...row})),'recognized');}});
  const run=workflow.start(3);
  await eventually(()=>requests.flatMap(request=>request.blocks).some(block=>block.page===3),'Prioritized scanned page was blocked by distant OCR');
  assert.deepEqual(order.slice(0,3),[3,2,4]);
  const target=requests.flatMap(request=>request.blocks).find(block=>block.page===3);
  assert.equal(target.continuation.previous[0].page,2);assert.ok(target.continuation.previous[0].text.endsWith('80%'));
  assert.equal(source[4].text,'');assert.equal(workflow.getState().finished,false);
  fifth.resolve();await within(run,'Scanned neighbor lookahead deadlocked');assert.equal(workflow.getState().finished,true);
  assert.equal(new Set(requests.flatMap(request=>request.blocks).map(block=>block.id)).size,5);
  workflow.dispose();job.dispose();checks.push('prioritized scanned continuations wait for immediate preceding/next OCR context but translate before distant pages are prepared');
}

{
  const source=[{page:1,text:''},{page:2,text:''}],job=mockJob(source),requests=job.requests;
  const workflow=create({job,pageCount:2,onChange:()=>{},preparePage:async page=>{if(page===2)throw Error('Unreadable neighboring scan');source[0].text='A scanned paragraph that continues with';return prepared(source.map(row=>({...row})),'recognized');}});
  await within(workflow.start(),'Failed scanned neighbor permanently blocked readable text');
  assert.equal(requests.length,1);assert.equal(workflow.getState().finished,false);assert.equal(workflow.getState().failures[0].page,2);workflow.dispose();
  checks.push('a failed neighboring OCR attempt releases readable text without hiding the missing-context warning or claiming full completion');
}

const report={passed:true,checks,realModelCalls:0,realOcrCalls:0,errors:[]};
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
console.log('PASS '+checks.length+' translation workflow checks.');
