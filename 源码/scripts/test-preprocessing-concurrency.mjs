import assert from 'node:assert/strict';
import {build} from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const output=await build({entryPoints:['lib/local-assist/preprocessing.ts'],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'synthetic-local-runtime',setup(b){
  b.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'fake'}));
  b.onResolve({filter:/\/connection$/},()=>({path:'connection',namespace:'fake'}));
  b.onResolve({filter:/\/transport$/},()=>({path:'transport',namespace:'fake'}));
  b.onResolve({filter:/preprocessing-worker\?worker$/},()=>({path:'worker',namespace:'fake'}));
  b.onLoad({filter:/.*/,namespace:'fake'},({path:p})=>({contents:p==='worker'?'export default class Worker {}':p==='connection'?'export const localConnectionInfo=(owner,signal,scope,snapshot)=>globalThis.fixture.connection(scope,snapshot);export const captureAssistModelSnapshot=async(workspace,scope)=>({workspace,scope,connection:{...globalThis.fixture.model}});':p==='transport'?'export const assistFetch=(body,options,owner,onActivity,modelOptions)=>globalThis.fixture.request(body,options,owner,modelOptions);':`
    const id=(owner,key)=>owner+'\\n'+key;let queue=Promise.resolve();
    const copy=value=>value===undefined?undefined:structuredClone(value);
    export const localGet=async(owner,key)=>copy(globalThis.fixture.store.get(id(owner,key)));
    export const localMutate=(owner,key,fn)=>{const run=queue.then(()=>{globalThis.fixture.beforeWrite?.(owner,key);const value=fn(copy(globalThis.fixture.store.get(id(owner,key))));if(value===undefined)globalThis.fixture.store.delete(id(owner,key));else globalThis.fixture.store.set(id(owner,key),copy(value));return copy(value);});queue=run.catch(()=>{});return run;};
    export const localSet=(owner,key,value)=>localMutate(owner,key,()=>value);
    export const localList=async(owner,prefix)=>[...globalThis.fixture.store].filter(([key])=>key.startsWith(id(owner,prefix))).map(([key,value])=>({key:key.slice(owner.length+1),value:copy(value)}));
    export const localSetGuarded=(owner,key,value,guard,allow)=>{const run=queue.then(()=>{if(!allow(copy(globalThis.fixture.store.get(id(owner,guard)))))return false;globalThis.fixture.store.set(id(owner,key),copy(value));return true;});queue=run.catch(()=>{});return run;};
  `}));
}}]});
globalThis.window=new EventTarget();
let balanceInvalidations = 0;
window.addEventListener('transight-ai-preparation-settled', () => {balanceInvalidations++;});
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}});
globalThis.fetch=()=>{throw Error('Real network forbidden');};
const store=new Map(),calls=[],cases=[];
let handler,connectionHook,active=0,maxActive=0;
globalThis.fixture={store,model:{model:'initial-model',reasoningEffort:'medium'},connection:async()=>{await connectionHook?.();return {configured:true,source:'deepseek-direct',model:'deepseek-flash',revision:'fixture'};},request:async(body,options,owner,modelOptions)=>{
  const call={body,owner,modelOptions,start:performance.now(),aborted:false};calls.push(call);active++;maxActive=Math.max(maxActive,active);
  try{return await handler(body,options.signal,call);}finally{active--;call.end=performance.now();}
}};
const realTimeout=globalThis.setTimeout,deadlineDurations=[];
globalThis.setTimeout=(callback,milliseconds,...args)=>{
  if(milliseconds===350_000){deadlineDurations.push(milliseconds);milliseconds=fixture.deadlineMs??milliseconds;}
  return realTimeout(callback,milliseconds,...args);
};
const app=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
const book=(id,n=6)=>({id,title:id,author:'Fixture',format:'TXT',chapters:Array.from({length:n},(_,i)=>({id:String(i),title:'Chapter '+i,paragraphs:['Mara waits for a signal in chapter '+i+'.']}))});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function response(body){const source=body.sources[0];return Response.json({scenes:[{summary:'Mara waits for a signal.',entities:['Mara'],locations:[],events:['waits'],keywords:['signal'],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:source.text}],status:'explicit'}],usage:{prompt_tokens:100,completion_tokens:50}});}
function delayed(ms){return async(body,signal,call)=>{await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,ms);signal.addEventListener('abort',()=>{clearTimeout(timer);call.aborted=true;reject(new DOMException('Cancelled','AbortError'));},{once:true});});return response(body);};}
async function until(fn,label,limit=7000){const end=Date.now()+limit;while(Date.now()<end){const value=await fn();if(value)return value;await delay(5);}throw Error('Timeout '+label);}
async function settled(owner,b){return until(async()=>{const value=await app.getPreprocessTask(owner,b.id);return value&&value.status!=='running'&&!value.inFlight?value:undefined;},'settle '+owner);}
const count=owner=>calls.filter(c=>c.owner===owner).length;
function pass(name,details={}){cases.push({name,passed:true,...details});console.log('PASS',name,JSON.stringify(details));}
function clean(t){assert.equal(t.reserved,0);assert(!t.inFlight);assert.deepEqual(t.requests,{});}

handler=delayed(80);const speedBook=book('speed');await app.prepareBookPreprocessing(speedBook);const serialStart=performance.now();
for(let i=0;i<6;i++)await delay(80);
const serialMs=performance.now()-serialStart,start=performance.now();await app.startPreprocessing('speed',speedBook);const speedDone=await settled('speed',speedBook),parallelMs=performance.now()-start;
assert.equal(maxActive,2);assert.equal(speedDone.status,'completed');assert.equal(count('speed'),6);assert.equal(speedDone.input,600);assert.equal(speedDone.output,300);clean(speedDone);assert(serialMs/parallelMs>1.5);assert.equal(speedDone.timings.requests,6);
pass('two concurrent batches and measured speed',{serialMs,parallelMs,speedup:serialMs/parallelMs,maxActive});
await until(() => balanceInvalidations === 1, 'one balance refresh for six batches');
await delay(20);await app.startPreprocessing('speed',speedBook);await settled('speed',speedBook);assert.equal(count('speed'),6);pass('completed cache sends no new requests');
assert.equal(balanceInvalidations, 1, 'cached preprocessing must not refresh the account');

handler=delayed(20);const scoped=book('scoped',3);await app.startPreprocessing('scope',scoped,[1]);assert.equal((await settled('scope',scoped)).completed,1);
await until(async()=>Boolean((await app.getPreprocessTask('scope',scoped.id))?.timings?.completedAt),'first run timing checkpoint');
const beforeResume=(await app.getPreprocessTask('scope',scoped.id)).timings;
await delay(120);await app.startPreprocessing('scope',scoped);assert.equal((await settled('scope',scoped)).completed,3);assert.equal(count('scope'),3);
await until(async()=>Boolean((await app.getPreprocessTask('scope',scoped.id))?.timings?.completedAt),'resumed timing checkpoint');
const afterResume=(await app.getPreprocessTask('scope',scoped.id)).timings;
assert.equal(afterResume.requests,3);assert(afterResume.requestMs>beforeResume.requestMs);assert(afterResume.activeWallMs>beforeResume.activeWallMs);assert(afterResume.activeWallMs-beforeResume.activeWallMs<110,'paused time is excluded from active wall time');
pass('overlapping scopes reuse completed batch and preserve cumulative active timings',{activeWallMs:afterResume.activeWallMs});

handler=delayed(40);const pinned=book('model-pinned',6);store.set('model-pinned\nchinese:state:'+pinned.id,{position:{chapter:0}});await app.startPreprocessing('model-pinned',pinned);await until(()=>count('model-pinned')===2,'first pinned batches');fixture.model={model:'edited-during-job',reasoningEffort:'high'};assert.equal((await settled('model-pinned',pinned)).status,'completed');for(const call of calls.filter(c=>c.owner==='model-pinned')){assert.equal(call.body.shelf,'chinese');assert.equal(call.modelOptions.scope,'chinese-preprocess');assert.equal(call.modelOptions.snapshot.connection.model,'initial-model');assert.equal(call.modelOptions.snapshot.connection.reasoningEffort,'medium');}pass('all background batches pin their shelf model and reasoning snapshot for the complete run');

handler=delayed(40);const budgetBook=book('budget',3),prep=await app.prepareBookPreprocessing(budgetBook),reservation=app.preprocessBatchReservation(prep.batches[0]);store.set('budget\npreprocess:task:'+budgetBook.id,{bookId:budgetBook.id,revision:prep.revision,spec:'scenes-v1',input:99,output:1,budget:1,status:'budget-paused',error:'本次预算不足',updatedAt:Date.now()});assert.equal((await app.getPreprocessTask('budget',budgetBook.id)).status,'paused');await app.startPreprocessing('budget',budgetBook);const budgetDone=await settled('budget',budgetBook);assert.equal(budgetDone.status,'completed');assert.equal(count('budget'),3);assert.equal(budgetDone.input,399);assert.equal((await app.remainingPreprocessEstimate('budget',prep)).total,0);clean(budgetDone);pass('resumes legacy budget pause without a ceiling and quotes zero for cached work');

handler=delayed(150);const paused=book('paused');await app.startPreprocessing('pause',paused);await until(()=>count('pause')===2,'two pause calls');await app.pausePreprocessing('pause',paused.id);const pausedTask=await settled('pause',paused);assert.equal(pausedTask.status,'paused');assert.equal(count('pause'),2);assert.equal(pausedTask.completed,2);clean(pausedTask);pass('pause drains useful results without dispatching more');

handler=delayed(3000);const cancelled=book('cancel');await app.startPreprocessing('cancel',cancelled);await until(()=>count('cancel')===2,'two cancel calls');await app.cancelPreprocessing('cancel',cancelled.id);const cancelledTask=await settled('cancel',cancelled);assert.equal(cancelledTask.status,'cancelled');assert.equal(calls.filter(c=>c.owner==='cancel'&&c.aborted).length,2);assert(cancelledTask.needsAcknowledgement);assert(cancelledTask.unconfirmed>=reservation*2);clean(cancelledTask);await delay(10);await assert.rejects(app.startPreprocessing('cancel',cancelled),/确认/);assert.equal(count('cancel'),2);pass('cancel aborts all attempts and preserves unknown cost');

fixture.deadlineMs=35;handler=delayed(3000);const expired=book('deadline-expired');
await app.startPreprocessing('deadline-expired',expired);const expiredTask=await settled('deadline-expired',expired);delete fixture.deadlineMs;
assert.equal(expiredTask.status,'uncertain');assert(expiredTask.needsAcknowledgement);assert.equal(count('deadline-expired'),2);assert.equal(calls.filter(c=>c.owner==='deadline-expired'&&c.aborted).length,2);assert.ok(deadlineDurations.length);
assert.equal(expiredTask.lastFailure.code,'outer-timeout');assert.equal(expiredTask.lastFailure.providerOutcome,'unknown');assert(expiredTask.lastFailure.elapsedMs>=30);assert(!JSON.stringify(expiredTask.lastFailure).includes('Cancelled'));
await delay(10);await assert.rejects(app.startPreprocessing('deadline-expired',expired),/确认/);assert.equal(count('deadline-expired'),2);
pass('350 second outer fallback aborts pending work and requires confirmation instead of paid auto-retry');

handler=async()=>{throw Object.assign(new Error('PRIVATE_PROVIDER_MESSAGE_MUST_NOT_APPEAR'),{code:'timeout',status:504});};const nativeTimeout=book('native-timeout');
await app.startPreprocessing('native-timeout',nativeTimeout);const nativeTimeoutTask=await settled('native-timeout',nativeTimeout);
assert.equal(nativeTimeoutTask.lastFailure.code,'timeout');assert.equal(nativeTimeoutTask.lastFailure.status,504);assert.equal(nativeTimeoutTask.lastFailure.providerOutcome,'unknown');assert(!JSON.stringify(nativeTimeoutTask.lastFailure).includes('PRIVATE_PROVIDER'));assert(nativeTimeoutTask.needsAcknowledgement);
pass('native typed failures retain safe code and timing without the raw provider message');

handler=delayed(3000);const switched=book('switch');await app.startPreprocessing('old-library',switched);await until(()=>count('old-library')===2,'two switch calls');const switchStart=performance.now();await app.preparePreprocessingLibrarySwitch('old-library');const switchedTask=await app.getPreprocessTask('old-library',switched.id);assert(!switchedTask.inFlight);assert.equal(count('old-library'),2);assert.equal(switchedTask.status,'uncertain');assert.equal(calls.filter(c=>c.owner==='old-library'&&c.aborted).length,2);assert(performance.now()-switchStart<2500);assert(switchedTask.needsAcknowledgement);pass('switch bounded drain and cancellation',{switchMs:performance.now()-switchStart});

let releaseConnection;connectionHook=()=>new Promise(resolve=>releaseConnection=resolve);const preparing=book('preparing');const starting=app.startPreprocessing('preparing',preparing);await until(()=>releaseConnection,'waiting prepare');await app.preparePreprocessingLibrarySwitch('preparing');connectionHook=undefined;releaseConnection();await assert.rejects(starting,/已切换/);assert.equal(count('preparing'),0);pass('switch invalidates still preparing launch');

handler=delayed(30);window.dispatchEvent(new Event('transight-assist-start'));const foreground=book('foreground',3);await app.startPreprocessing('foreground',foreground);await delay(100);assert.equal(count('foreground'),0);window.dispatchEvent(new Event('transight-assist-end'));assert.equal((await settled('foreground',foreground)).completed,3);pass('interactive requests block new background dispatch');

let limited=false,afterLimitActive=0,peakAfterLimit=0;handler=async(body,signal,call)=>{if(!limited){limited=true;return Response.json({error:'Fixture limited',providerStatus:429,retryAfterMs:60},{status:429});}await delay(20);if(call.start>calls.find(c=>c.owner==='limited').end){afterLimitActive++;peakAfterLimit=Math.max(peakAfterLimit,afterLimitActive);}try{await delay(40);return response(body);}finally{afterLimitActive=Math.max(0,afterLimitActive-1);}};
const limitBook=book('limited',5);await app.startPreprocessing('limited',limitBook);const limitDone=await settled('limited',limitBook);assert.equal(limitDone.status,'completed');assert.equal(count('limited'),6);clean(limitDone);assert.equal(limitDone.input,500);const limitedCalls=calls.filter(c=>c.owner==='limited');for(let i=3;i<limitedCalls.length;i++)assert(limitedCalls[i].start>=limitedCalls[i-1].end-1,'rate-limited later dispatch stays serial');pass('rate limit retry keeps accounting exact and lowers concurrency');

handler=async(body,signal)=>{if(body.sources[0].anchor.chapter===0){await delay(20);throw Error('Fixture unknown transport outcome');}await delay(100);return response(body);};
const mixedUnknown=book('mixed-unknown',5);await app.startPreprocessing('mixed-unknown',mixedUnknown);const unknownDone=await settled('mixed-unknown',mixedUnknown);assert.equal(unknownDone.status,'uncertain');assert.equal(unknownDone.completed,1);assert.equal(unknownDone.input,100);assert.equal(count('mixed-unknown'),2);clean(unknownDone);assert(unknownDone.needsAcknowledgement);pass('late successful sibling persists after another attempt becomes unknown');

handler=async(body,signal)=>{if(body.sources[0].anchor.chapter===0){await delay(20);return Response.json({error:'Fixture rejected',providerStatus:401},{status:401});}await delay(100);return response(body);};
const mixedRejected=book('mixed-rejected',5);await app.startPreprocessing('mixed-rejected',mixedRejected);const rejectedDone=await settled('mixed-rejected',mixedRejected);assert.equal(rejectedDone.status,'paused');assert.equal(rejectedDone.completed,1);assert.equal(rejectedDone.input,100);assert.equal(count('mixed-rejected'),2);clean(rejectedDone);pass('late successful sibling persists after authentication pause');

// A local write failure must reject switch completion rather than permit activation.
handler=delayed(3000);const failedSave=book('save-failure');await app.startPreprocessing('failed-save',failedSave);await until(()=>count('failed-save')===2,'write fail calls');fixture.beforeWrite=(owner,key)=>{if(owner==='failed-save'&&key.startsWith('preprocess:task:'))throw Error('Fixture disk full');};await assert.rejects(app.preparePreprocessingLibrarySwitch('failed-save'),/disk full/);fixture.beforeWrite=undefined;await app.cancelPreprocessing('failed-save',failedSave.id);await settled('failed-save',failedSave);pass('failed pause persistence rejects switch');

const uniqueBook=id=>{const result=book(id,3);for(const chapter of result.chapters)chapter.paragraphs[0]+=' Source '+id+'.';return result;};
handler=delayed(50);const importedBooks=['import-one','import-two','import-three'].map(uniqueBook);
const importSnapshot={workspace:'imports',scope:'english-preprocess',connection:{model:'selected-before-picker',reasoningEffort:'low'}};
for(const imported of importedBooks)await app.enqueueImportedPreprocessing('imports',imported,'english',importSnapshot);
assert.ok((await app.getPreprocessTask('imports','import-three')).queueId);
await until(async()=> (await app.getPreprocessTask('imports','import-three'))?.status==='completed','all imported books',10000);
const importedCalls=calls.filter(c=>c.owner==='imports');assert.equal(importedCalls.length,9);
for(let i=1;i<importedBooks.length;i++){const previous=importedCalls.filter(c=>c.body.bookId===importedBooks[i-1].id),next=importedCalls.filter(c=>c.body.bookId===importedBooks[i].id);assert.ok(Math.min(...next.map(c=>c.start))>=Math.max(...previous.map(c=>c.end)));}
assert.ok(importedCalls.every(c=>c.modelOptions.snapshot.connection.model==='selected-before-picker'));
pass('processed multi-book imports persist pending tasks and execute serially with the selected snapshot');

handler=delayed(80);const pausedImport=['queue-first','queue-cancelled','queue-last'].map(uniqueBook);
for(const imported of pausedImport)await app.enqueueImportedPreprocessing('queue-cancel',imported,'chinese',{...importSnapshot,workspace:'queue-cancel',scope:'chinese-preprocess'});
await app.cancelPreprocessing('queue-cancel','queue-cancelled');
await until(async()=> (await app.getPreprocessTask('queue-cancel','queue-last'))?.status==='completed','remaining queue');
assert.equal(calls.filter(c=>c.owner==='queue-cancel'&&c.body.bookId==='queue-cancelled').length,0);
assert.equal((await app.getPreprocessTask('queue-cancel','queue-cancelled')).status,'cancelled');
pass('cancelling a queued import skips it while retaining subsequent books');
store.set('old-queue\npreprocess:task:recover',{bookId:'recover',shelf:'english',title:'saved',status:'paused',queueId:'expired-memory-job',updatedAt:Date.now()});
assert.equal((await app.getPreprocessTask('old-queue','recover')).queueId,undefined);assert.equal(count('old-queue'),0);
pass('reopened libraries retain queued books as resumable tasks without unsolicited model calls');
store.set('other-tab\npreprocess:task:pending',{bookId:'pending',status:'paused',queueId:'live-other-tab',queueUntil:Date.now()+60000});
assert.equal((await app.getPreprocessTask('other-tab','pending')).queueId,'live-other-tab');
pass('reading queue status from a second tab does not cancel a live imported-book queue');
const uncertainBook=uniqueBook('uncertain-import'),uncertainPrepared=await app.prepareBookPreprocessing(uncertainBook);
const uncertainRecord={bookId:uncertainBook.id,shelf:'english',title:'Saved uncertain book',revision:uncertainPrepared.revision,spec:'scenes-v1',status:'uncertain',input:123,output:45,reserved:67,unconfirmed:89,needsAcknowledgement:true,inFlight:'unknown-request',updatedAt:Date.now()};
store.set('uncertain-import\npreprocess:task:'+uncertainBook.id,structuredClone(uncertainRecord));
await assert.rejects(app.enqueueImportedPreprocessing('uncertain-import',uncertainBook,'english',{...importSnapshot,workspace:'uncertain-import'}),/确认/);
assert.deepEqual(store.get('uncertain-import\npreprocess:task:'+uncertainBook.id),uncertainRecord);assert.equal(count('uncertain-import'),0);
pass('import cannot clear uncertain billing or automatically resend an unconfirmed old task');
handler=delayed(40);const manualBook=uniqueBook('manual-ahead'),waitingBook=uniqueBook('queued-behind-manual'),queueSnapshot={...importSnapshot,workspace:'manual-queue'};
await app.startPreprocessing('manual-queue',manualBook);await app.enqueueImportedPreprocessing('manual-queue',waitingBook,'english',queueSnapshot);
await until(async()=> (await app.getPreprocessTask('manual-queue',waitingBook.id))?.status==='completed','existing owner lease');
const manualCalls=calls.filter(c=>c.owner==='manual-queue'&&c.body.bookId===manualBook.id),waitingCalls=calls.filter(c=>c.owner==='manual-queue'&&c.body.bookId===waitingBook.id);
assert.ok(Math.min(...waitingCalls.map(c=>c.start))>=Math.max(...manualCalls.map(c=>c.end)));
pass('imported tasks wait for an existing manual owner lease instead of disappearing');
handler=delayed(30);const duplicate=uniqueBook('duplicate-queue'),duplicateSnapshot={...importSnapshot,workspace:'duplicate-queue'};
await Promise.all([app.enqueueImportedPreprocessing('duplicate-queue',duplicate,'english',duplicateSnapshot),app.enqueueImportedPreprocessing('duplicate-queue',duplicate,'english',duplicateSnapshot)]);
await until(async()=> (await app.getPreprocessTask('duplicate-queue',duplicate.id))?.status==='completed','duplicate queue');assert.equal(count('duplicate-queue'),3);
pass('simultaneous enqueue attempts cannot overwrite a running task or duplicate model calls');

handler=delayed(40);const autoBook=uniqueBook('auto-resume-book');store.set('auto-resume\nenglish:book:'+autoBook.id,autoBook);
await app.startPreprocessing('auto-resume',autoBook);await until(()=>count('auto-resume')===2,'two auto-resume calls');
await app.pausePreprocessing('auto-resume',autoBook.id,'offline');const offlinePaused=await settled('auto-resume',autoBook);
assert.equal(offlinePaused.status,'paused');assert.equal(offlinePaused.autoResume,true);assert.equal(offlinePaused.pauseReason,'offline');
const resumedCount=await app.resumeInterruptedPreprocessing('auto-resume');assert.equal(resumedCount,1);
assert.equal((await settled('auto-resume',autoBook)).status,'completed');assert.equal(count('auto-resume'),3);
await app.pausePreprocessing('auto-resume',autoBook.id,'user');
assert.equal(await app.resumeInterruptedPreprocessing('auto-resume'),0,'explicit user pause must not auto-resume');
pass('offline/app-exit interrupted preprocessing automatically resumes on reconnect/reopen while user pause stays paused');

assert.equal(active,0);globalThis.setTimeout=realTimeout;const report={passed:true,realModelCalls:0,cases,requests:calls.length};const out=path.resolve('.sites-runtime/preprocessing-concurrency');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log('PASS all',cases.length,'synthetic preprocessing scenarios');
