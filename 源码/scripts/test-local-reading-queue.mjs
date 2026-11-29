import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

// Exercise the actual worker entry points with isolated task implementations.
// No account data, network connection, database or provider key is involved.
const output=path.resolve('.sites-runtime/local-reading-queue-tests');
fs.mkdirSync(output,{recursive:true});
const dependencies=new Map([
  ['vinext/server/fetch-handler','./http-fixture.mjs'],
  ['../lib/connector-context','./connector-fixture.mjs'],
  ['../lib/proxy-request.mjs','./proxy-fixture.mjs'],
  ['../lib/reading-jobs','./reading-jobs-fixture.mjs'],
  ['../lib/book-preparation','./book-preparation-fixture.mjs'],
  ['./reading-queue','./reading-queue.mjs'],
]);
for(const name of ['reading-queue','sites-worker','reading-background-worker']){
  const source=fs.readFileSync(`build/${name}.ts`,'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${dependencies.get(id)||id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
fs.writeFileSync(path.join(output,'fixture-state.mjs'),`export const state={calls:[],process:async()=>{},recover:async()=>{}};
export async function process(kind,id){state.calls.push({action:'process',kind,id});await state.process(kind,id);}
export async function recover(kind){state.calls.push({action:'recover',kind});await state.recover(kind);}
`);
fs.writeFileSync(path.join(output,'reading-jobs-fixture.mjs'),`import {process,recover} from './fixture-state.mjs';
export const processReadingJob=id=>process('reading',id);
export const recoverReadingJobs=()=>recover('reading');
`);
fs.writeFileSync(path.join(output,'book-preparation-fixture.mjs'),`import {process,recover} from './fixture-state.mjs';
export const processBookPreparation=id=>process('index',id);
export const recoverBookPreparations=()=>recover('index');
`);
fs.writeFileSync(path.join(output,'http-fixture.mjs'),`export default {async fetch(){return new Response('HTTP fixture');}};`);
fs.writeFileSync(path.join(output,'connector-fixture.mjs'),`export const runWithConnectorBinding=(_binding,work)=>work();`);
fs.writeFileSync(path.join(output,'proxy-fixture.mjs'),`export const restoreProxyRequest=request=>request;`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs')));
const {state}=await load('fixture-state'),{readingQueueHandlers}=await load('reading-queue');
const workers=[['local application',(await load('sites-worker')).default],['background worker',(await load('reading-background-worker')).default]];
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
const message=body=>({body,acks:0,retries:[],ack(){this.acks++;},retry(options){this.retries.push(options);}});
const ids=Array.from({length:8},()=>crypto.randomUUID());
for(const [label,worker] of workers){
  assert.equal(worker.queue,readingQueueHandlers.queue,`${label} must use the shared dispatch implementation`);
  assert.equal(worker.scheduled,readingQueueHandlers.scheduled,`${label} must use the shared recovery implementation`);
  state.calls=[];
  const failed=new Set([`index:${ids[4]}`,`reading:${ids[5]}`]);
  state.process=async(kind,id)=>{if(failed.has(`${kind}:${id}`))throw new Error('Fixture processing interruption');};
  const messages=[
    message({indexJobId:ids[0]}),message({jobId:ids[1]}),
    message({indexJobId:ids[2],jobId:ids[3]}),
    message({indexJobId:'not-a-job-id',jobId:ids[3]}),
    message({indexJobId:ids[4]}),message({jobId:ids[5]}),
    message(undefined),message(null),message({indexJobId:42,jobId:'not-a-job-id'}),
    message({indexJobId:ids[6]}),message({jobId:ids[7]}),
  ];
  await worker.queue({messages});
  assert.deepEqual(state.calls.map(({kind,id})=>[kind,id]),[
    ['index',ids[0]],['reading',ids[1]],['index',ids[2]],['reading',ids[3]],
    ['index',ids[4]],['reading',ids[5]],['index',ids[6]],['reading',ids[7]],
  ],`${label} sends index jobs and reading jobs to their own processors, prioritizes a valid index ID, and continues after individual failures`);
  for(const [index,item] of messages.entries()){
    if(index===4||index===5){assert.equal(item.acks,0);assert.deepEqual(item.retries,[{delaySeconds:30}],`${label} retries only the failed message`);}
    else{assert.equal(item.acks,1,`${label} acknowledges successes and unusable messages once`);assert.deepEqual(item.retries,[]);}
  }

  // A job must finish before its message is acknowledged; the same contract
  // matters locally where an index build can span several asynchronous writes.
  for(const kind of ['index','reading']){
    const entered=deferred(),gate=deferred(),item=message(kind==='index'?{indexJobId:ids[0]}:{jobId:ids[1]});
    state.process=async()=>{entered.resolve();await gate.promise;};
    const running=worker.queue({messages:[item]});
    await entered.promise;assert.equal(item.acks,0,`${label} cannot acknowledge an unfinished ${kind} job`);assert.deepEqual(item.retries,[]);
    gate.resolve();await running;assert.equal(item.acks,1);assert.deepEqual(item.retries,[]);
  }

  state.calls=[];const indexRecovery=deferred(),readingRecovery=deferred(),pending=[];
  state.recover=kind=>kind==='index'?indexRecovery.promise:readingRecovery.promise;
  const ctx={waitUntil(work){pending.push(work);work.catch(()=>{});}};
  await worker.scheduled({}, {},ctx);
  assert.deepEqual(state.calls.map(({action,kind})=>[action,kind]),[['recover','index'],['recover','reading']],`${label} recovers both interrupted indexing and interrupted reading tasks`);
  assert.equal(pending.length,1,`${label} registers both recoveries with the execution context`);
  let completed=false;pending[0].then(()=>completed=true);
  indexRecovery.resolve();await Promise.resolve();await Promise.resolve();assert.equal(completed,false,'The recovery lifetime still includes the pending reading recovery');
  readingRecovery.resolve();await pending[0];assert.equal(completed,true);

  state.calls=[];const recoveryError=new Error('Fixture index recovery failure'),failedRecovery=[];
  state.recover=async kind=>{if(kind==='index')throw recoveryError;};
  await worker.scheduled({}, {},{waitUntil(work){failedRecovery.push(work);work.catch(()=>{});}});
  assert.deepEqual(state.calls.map(({kind})=>kind),['index','reading'],'A failed recovery must still start the other task recovery');
  await assert.rejects(failedRecovery[0],error=>error===recoveryError,'Recovery failures remain observable by the worker runtime');
}
assert.equal(typeof workers[0][1].fetch,'function','Local HTTP request handling remains attached alongside the shared queue handlers');
console.log(JSON.stringify({passed:true,workers:workers.map(([label])=>label),checks:'index/reading dispatch, valid-ID routing and invalid-message acknowledgement, per-message failure isolation, 30-second retry, acknowledgement after completion, shared local/background handlers, scheduled recovery of both task types, waitUntil lifetime and recovery errors'}));
