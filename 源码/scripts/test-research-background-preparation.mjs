import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/research-background-preparation-tests');
fs.mkdirSync(output,{recursive:true});
const source=fs.readFileSync('lib/research-preparation-state.ts','utf8');
fs.writeFileSync(path.join(output,'state.mjs'),ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {createResearchPreparationManager:create,restoreResearchPreparation}=await import(pathToFileURL(path.join(output,'state.mjs')));
fs.writeFileSync(path.join(output,'workflow.mjs'),ts.transpileModule(fs.readFileSync('lib/research-translation-workflow.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {createResearchTranslationWorkflow}=await import(pathToFileURL(path.join(output,'workflow.mjs')));
const checks=[];
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
async function until(check){const deadline=Date.now()+2500;while(!check()){if(Date.now()>deadline)throw new Error('Synthetic task did not settle');await tick();}}
const paper=id=>({id,name:id+'.pdf',title:id,size:100,pageCount:3,page:1,createdAt:1,updatedAt:1,notes:[],highlights:[]});
const abortable=(promise,signal)=>new Promise((resolve,reject)=>{const abort=()=>reject(new DOMException('Paused','AbortError'));signal.addEventListener('abort',abort,{once:true});promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));if(signal.aborted)abort();});
function harness(execute,extras={}){
  const records=new Map(),writes=[];
  const deps={load:async(owner,id)=>structuredClone(records.get(owner+':'+id)),save:async state=>{writes.push(structuredClone(state));records.set(state.owner+':'+state.paperId,structuredClone(state));},execute,...extras};
  return {deps,records,writes,manager:create(deps)};
}

{
  const gate=deferred();let calls=0,notifications=0;
  const h=harness(async({report,signal})=>{calls++;report({recognizedPages:1,pageCount:3});await abortable(gate.promise,signal);report({recognizedPages:3,translatedBlocks:5,totalBlocks:5,visualPages:3,overviewComplete:true});});
  const unsubscribe=h.manager.subscribe('owner',undefined,()=>notifications++);
  assert.equal(h.manager.getSnapshot('owner'),undefined);
  assert.equal(calls,0,'reading task status must not start AI');
  const first=h.manager.start('owner',paper('a')),duplicate=h.manager.start('owner',paper('a'));
  assert.equal(first,duplicate,'duplicate submissions share one promise');
  await until(()=>calls===1);unsubscribe();const before=notifications;
  gate.resolve();const finished=await first;
  assert.equal(calls,1);assert.equal(finished.phase,'complete');assert.equal(finished.overviewComplete,true);
  assert.equal(notifications,before,'unsubscribing does not cancel work');
  assert.equal(h.records.get('owner:a').translatedBlocks,5);
  const copy=h.manager.getSnapshot('owner','a');copy.status='tampered';assert.equal(h.manager.getSnapshot('owner','a').status,'处理完成');
  checks.push('explicit start only, duplicate deduplication, unmounted observers, durable finish and immutable snapshots');
}

{
  const firstGate=deferred(),thirdGate=deferred();let provider='start-provider';const starts=[],captures=[];
  const h=harness(async({paper,signal,context})=>{starts.push([paper.id,context]);if(paper.id==='first')await abortable(firstGate.promise,signal);if(paper.id==='third')await abortable(thirdGate.promise,signal);},{capture:async()=>{const value=provider;captures.push(value);return value;}});
  const first=h.manager.start('owner',paper('first'));await until(()=>starts.length===1);
  const second=h.manager.start('owner',paper('second')),third=h.manager.start('owner',paper('third'));
  provider='new-provider';await until(()=>h.records.get('owner:third')?.status==='等待上一项处理');
  h.manager.pause('owner','second');assert.equal((await second).phase,'paused');
  assert.deepEqual(starts,[['first','start-provider']]);
  firstGate.resolve();await first;await until(()=>starts.length===2);
  assert.deepEqual(starts,[['first','start-provider'],['third','start-provider']]);
  thirdGate.resolve();await third;
  assert.deepEqual(captures,['start-provider','start-provider','start-provider']);
  checks.push('same-owner queue is serial; canceling a waiting PDF never skips the active one; provider snapshot captured at submission');
}

{
  const gate=deferred();const completed=new Set(),requests=[];let block=true;
  const h=harness(async({signal,report})=>{
    for(let page=1;page<=3;page++){
      if(completed.has(page))continue;
      if(page===2&&block)await abortable(gate.promise,signal);
      signal.throwIfAborted();requests.push(page);completed.add(page);report({page,recognizedPages:completed.size,translatedBlocks:completed.size,totalBlocks:3,pageCount:3});
    }
    report({visualPages:3,overviewComplete:true});
  });
  const initial=h.manager.start('owner',paper('resume'));await until(()=>h.records.get('owner:resume')?.translatedBlocks===1);
  h.manager.pause('owner','resume');const paused=await initial;assert.equal(paused.phase,'paused');assert.deepEqual(requests,[1]);
  // Model process was destroyed. Only disk state and the normal page caches survive.
  const checkpoint={...h.records.get('owner:resume'),phase:'running',running:true};h.records.set('owner:resume',checkpoint);
  const refreshed=create(h.deps);const loaded=await refreshed.load('owner','resume');
  assert.equal(loaded.phase,'paused');assert.equal(loaded.translatedBlocks,1);assert.deepEqual(requests,[1]);
  block=false;const complete=await refreshed.start('owner',paper('resume'));
  assert.equal(complete.phase,'complete');assert.deepEqual(requests,[1,2,3]);
  assert.equal(h.writes.findLast(row=>row.paperId==='resume').translatedBlocks,3);
  assert.equal(restoreResearchPreparation(checkpoint,'other-owner','resume'),undefined);
  checks.push('pause and fresh-process resume preserve page caches, never auto-resume on hydration, and isolate owners');
}

{
  let attempts=0;const completed=new Set();const requests=[];
  const h=harness(async({report})=>{attempts++;for(let page=1;page<=3;page++){if(completed.has(page))continue;if(page===2&&attempts===1)throw Error('Synthetic transport interruption');requests.push(page);completed.add(page);report({translatedBlocks:completed.size,totalBlocks:3});}report({overviewComplete:true});});
  const failed=await h.manager.start('o',paper('failed'));assert.equal(failed.phase,'failed');assert.match(failed.failure,/Synthetic transport/);assert.equal(failed.translatedBlocks,1);
  assert.equal((await h.manager.start('o',paper('failed'))).phase,'complete');assert.deepEqual(requests,[1,2,3]);
  checks.push('failed work reports a recoverable status and resumes only missing pages');
}

{
  let work=0;const h=harness(async()=>{work++;},{withLock:async()=>false});
  const result=await h.manager.start('o',paper('locked'));assert.equal(work,0);assert.equal(h.writes.length,0);assert.equal(result.phase,'paused');
  checks.push('cross-window lock rejection makes no provider calls and cannot overwrite another worker checkpoint');
}

{
  let work=0;const h=harness(async()=>{work++;},{save:async()=>{throw Error('Synthetic disk full');}});
  const result=await h.manager.start('o',paper('storage'));assert.equal(result.phase,'failed');assert.equal(work,0);assert.match(result.failure,/disk full/);
  checks.push('missing durable checkpoint stops work before spending model calls');
}

{
  const a=deferred(),b=deferred();const started=[];
  const h=harness(async({owner,signal})=>{started.push(owner);await abortable(owner==='A'?a.promise:b.promise,signal);});
  const first=h.manager.start('A',paper('same')),second=h.manager.start('B',paper('same'));
  await until(()=>started.length===2);h.manager.pause('A');assert.equal((await first).phase,'paused');
  assert.equal(h.manager.getSnapshot('B','same').running,true);b.resolve();assert.equal((await second).phase,'complete');
  checks.push('workspace pause cannot cancel another workspace with the same PDF identifier');
}

{
  const pages=[1,2,3].map(page=>({page,text:'Page '+page+'.'}));
  const state={phase:'complete',blocks:pages.map(({page,text})=>({id:'p'+page,page,text,status:'complete',translation:'旧译文'})),confirmedEmptyPages:[],blockedPages:[]};
  const translated=[],rechecked=[],prepared=[];
  const job={getSnapshot:()=>structuredClone(state),updatePages:async()=>{},pause:()=>{},markForRetranslation:ids=>{for(const block of state.blocks)if(ids.has(block.id))block.status='pending';},start:async(_page,ids)=>{for(const block of state.blocks)if(ids.has(block.id)&&block.status!=='complete'){translated.push(block.page);block.status='complete';block.translation='新译文';}},beginReparse:()=>{}};
  const workflow=createResearchTranslationWorkflow({job,pageCount:3,reparsePages:new Set([2,3]),preparePage:async(page,_signal,_progress,recheck)=>{if(recheck)rechecked.push(page);return {pages,status:'cached'};},onPrepared:(page,reparsed)=>{prepared.push([page,reparsed]);},onChange:()=>{}});
  await workflow.reparseDocument(1);
  assert.deepEqual(rechecked,[2,3]);assert.deepEqual(translated,[2,3]);assert.equal(state.blocks[0].translation,'旧译文');assert.equal(workflow.getState().finished,true);
  assert.deepEqual(prepared,[[1,false],[2,true],[3,true]]);workflow.dispose();
  checks.push('resumed reparse rechecks and retranslates only its persisted remaining pages; completed replacement stays intact');
}
{
  const loading=deferred();let calls=0;
  const h=harness(async()=>{calls++;},{load:()=>loading.promise});
  const start=h.manager.start('owner',paper('pause-loading'));h.manager.pause('owner','pause-loading');
  loading.resolve({version:1,owner:'owner',paperId:'pause-loading',phase:'paused',running:false,stage:'translation',status:'处理已暂停',failure:'',page:2,pageCount:3,recognizedPages:2,translatedBlocks:9,totalBlocks:12,visualPages:0,overviewComplete:false,updatedAt:1,reparsePendingPages:[3]});
  const result=await start;
  assert.equal(result.phase,'paused');assert.equal(calls,0);assert.equal(result.translatedBlocks,9);assert.deepEqual(result.reparsePendingPages,[3]);
  checks.push('pausing while checkpoint hydration is in flight cannot overwrite saved progress with an empty task');
}
console.log(JSON.stringify({passed:checks.length,checks},null,2));
