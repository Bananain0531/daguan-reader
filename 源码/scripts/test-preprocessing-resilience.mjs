import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin=process.env.TRANSIGHT_TEST_ORIGIN||'http://127.0.0.1:5173';
const output=path.resolve('tmp/preprocessing-resilience');
fs.mkdirSync(output,{recursive:true});
const report={passed:false,realModelCalls:0,cases:[],requests:[],blockedExternalRequests:0,unexpectedModelRequests:[]};
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext();
let scenario='setup',respond,beforeConnection;
const releases=[];

// Only the scheduler's waiting time is accelerated. Network, IndexedDB, workers,
// Web Locks and response ordering still run through the real browser APIs.
// Request deadlines, including 90,000ms, are deliberately never accelerated.
await context.addInitScript(()=>{
  const nativeTimeout=window.setTimeout.bind(window);
  window.setTimeout=(fn,delay,...args)=>nativeTimeout(fn,Number(delay)>=250&&Number(delay)<=30000?1:delay,...args);
  window.__preprocessingWorkerStarts=0;
  const NativeWorker=window.Worker;
  window.Worker=class extends NativeWorker{constructor(...args){super(...args);window.__preprocessingWorkerStarts++;}};
});

function validScene(source,label='Fixture signal'){
  return {summary:label,entities:['Mara'],locations:['store'],events:['waits'],keywords:['signal'],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:source.text.slice(0,60)}],status:'explicit'};
}
function success(body){return {json:{scenes:[validScene(body.sources[0])],usage:{prompt_tokens:100,completion_tokens:50}}};}
function invalid(body){const row=validScene(body.sources[0]);row.quotes[0].quote='This quotation does not occur in the fixture.';return {json:{scenes:[row],usage:{prompt_tokens:100,completion_tokens:50}}};}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);releases.push(resolve);return {promise,resolve};}

await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(/^https?:/.test(url.protocol)&&url.origin!==origin){report.blockedExternalRequests++;return route.abort('blockedbyclient');}
  if(url.pathname==='/api/assist/v2/connection'){if(beforeConnection)await beforeConnection(request);return route.fulfill({contentType:'application/json',body:JSON.stringify({connection:{source:'platform',configured:true,hasKey:true,model:'deepseek-flash',revision:'mock-platform',platformConfigured:true}})});}
  if(url.pathname==='/api/assist/v2'){
    const body=request.postDataJSON();
    if(body.task!=='preprocess'||!respond){report.unexpectedModelRequests.push({scenario,task:body.task});return route.abort('blockedbyclient');}
    const entry={scenario,chapter:body.sources[0]?.anchor.chapter,sourceIds:body.sources.map(source=>source.id)};
    report.requests.push(entry);
    const response=await respond(body,entry);
    entry.status=response.abort?'network-abort':response.status||200;
    if(response.json?.usage){entry.input=response.json.usage.prompt_tokens;entry.output=response.json.usage.completion_tokens;}
    if(response.abort)return route.abort('failed');
    return route.fulfill({status:response.status||200,contentType:'application/json',headers:response.headers,body:response.raw??JSON.stringify(response.json)});
  }
  // Every API request is mocked. No test path can fall through to a model or an
  // authenticated application route, even if application startup adds requests.
  if(url.pathname.startsWith('/api/')){
    if(/assist|generate|completion|chat/.test(url.pathname))report.unexpectedModelRequests.push({scenario,path:url.pathname});
    return route.fulfill({contentType:'application/json',body:'{}'});
  }
  return route.continue();
});
const page=await context.newPage();
const pages=[page];
const fixture=(id,count=1)=>({id,title:id,author:'test',format:'TXT',chapters:Array.from({length:count},(_,c)=>({id:String(c+1),title:`Chapter ${c+1}`,paragraphs:[`${id}: Mara waited at the store in chapter ${c+1}. She looked for a signal. `]}))});
const requestsFor=name=>report.requests.filter(row=>row.scenario===name);
const task=(target,owner,bookId)=>target.evaluate(async({owner,bookId})=>{const p=await import('/lib/local-assist/preprocessing.ts');return p.getPreprocessTask(owner,bookId);},{owner,bookId});
async function start(target,owner,book,budget=1000000,acknowledgeUncertain=false){
  return target.evaluate(async({owner,book,budget,acknowledgeUncertain})=>{const p=await import('/lib/local-assist/preprocessing.ts');await p.startPreprocessing(owner,book,budget,undefined,acknowledgeUncertain);},{owner,book,budget,acknowledgeUncertain});
}
async function waitUntil(check,label,timeout=30000){
  const deadline=Date.now()+timeout;let value;
  while(Date.now()<deadline){value=await check();if(value)return value;await new Promise(resolve=>setTimeout(resolve,25));}
  throw new Error(`Timed out waiting for ${label}; last value=${JSON.stringify(value)}`);
}
async function waitStatus(target,owner,bookId,status,timeout=30000){
  const value=await waitUntil(async()=>{const value=await task(target,owner,bookId);return value?.status===status?value:undefined;},`${bookId} -> ${status}`,timeout);
  // Let the scheduler's lease-release transaction settle after terminal writes.
  await new Promise(resolve=>setTimeout(resolve,25));return value;
}
async function rows(target,owner){return target.evaluate(async owner=>{const db=await import('/lib/local-data/database.ts');return db.localList(owner,'preprocess:batch:');},owner);}
function checkNoReservation(value){assert.equal(value.reserved,0,'known outcomes release the reservation exactly once');assert(!value.inFlight,'known outcomes clear in-flight state');}
function pass(name,details={}){report.cases.push({name,passed:true,...details});console.log(`PASS ${name}: ${JSON.stringify(details)}`);}

try{
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  await page.evaluate(async()=>{const db=await import('/lib/local-data/database.ts');db.setActiveLocalWorkspace('qa-preprocessing-resilience');});

  scenario='long-book-worker';
  const long=fixture('qa-long-book');long.chapters[0].paragraphs=['甲乙丙丁戊己庚辛壬癸'.repeat(60000)];
  const prepared=await page.evaluate(async book=>{
    const p=await import('/lib/local-assist/preprocessing.ts');let ticks=0,maxGap=0,last=performance.now();
    const timer=setInterval(()=>{const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;ticks++;},5);
    const before=window.__preprocessingWorkerStarts,first=await p.prepareBookPreprocessing(book),second=await p.prepareBookPreprocessing(book);clearInterval(timer);
    const sources=first.batches.flatMap(batch=>batch.sources);
    return {batches:first.batches.length,chars:sources.reduce((n,source)=>n+source.text.length,0),samePromiseResult:first===second,workerStarts:window.__preprocessingWorkerStarts-before,ticks,maxGap,coverage:sources.map(source=>source.text).join('')===book.chapters[0].paragraphs[0],contiguous:sources.every((source,i)=>source.anchor.start===(i?sources[i-1].anchor.end:0))};
  },long);
  assert(prepared.batches>=100,'a single 600,000-character CJK paragraph must form 100+ bounded batches');
  assert.equal(prepared.chars,600000);assert(prepared.coverage&&prepared.contiguous);assert(prepared.samePromiseResult);assert.equal(prepared.workerStarts,1);assert(prepared.ticks>0,'worker preparation must yield to browser events');assert(prepared.maxGap<2000,'preparation must keep the main thread responsive');
  respond=async body=>success(body);
  await start(page,'qa-long-owner',long,1000);
  const paused=await waitStatus(page,'qa-long-owner',long.id,'budget-paused');assert.equal(requestsFor(scenario).length,0);checkNoReservation(paused);
  await Promise.all([start(page,'qa-long-owner',long),start(page,'qa-long-owner',long)]);
  const longDone=await waitStatus(page,'qa-long-owner',long.id,'completed',60000);
  assert.equal(longDone.completed,prepared.batches);assert.equal(requestsFor(scenario).length,prepared.batches);assert.equal(longDone.input,prepared.batches*100);assert.equal(longDone.output,prepared.batches*50);checkNoReservation(longDone);
  await start(page,'qa-long-owner',long);await new Promise(resolve=>setTimeout(resolve,100));assert.equal(requestsFor(scenario).length,prepared.batches,'a completed long book must reuse every cached batch');
  pass(scenario,{...prepared,calls:requestsFor(scenario).length});

  scenario='42-batch-recovery';
  const recovery=fixture('qa-42-batches',42),attempts=new Map();let repaired=false;
  recovery.chapters[25].paragraphs.push('A second source describes a missing signal in the same chapter.');
  respond=async body=>{
    const chapter=body.sources[0].anchor.chapter,attempt=(attempts.get(chapter)||0)+1;attempts.set(chapter,attempt);
    if(!repaired&&chapter===20&&attempt===1)return {status:429,headers:{'Retry-After':'0.001'},json:{error:'Mock short rate limit',retryAfterMs:1}};
    if(!repaired&&chapter===10){
      if(attempt===2)return {status:502,json:{error:'Mock invalid model output',errorCode:'preprocess_output_invalid',providerOutcome:'completed',usage:{prompt_tokens:100,completion_tokens:50},preprocessRecovery:{issues:[{sceneIndex:0,code:'quote-mismatch',message:'Mock quote mismatch',sourceIds:[body.sources[0].id]}],inputCount:1,recoveredQuotes:0,truncated:false}}};
      return invalid(body);
    }
    if(!repaired&&chapter===25){
      const good=validScene(body.sources[0],'Retained mixed signal'),bad=invalid({sources:[body.sources.at(-1)]}).json.scenes[0];
      if(attempt>1)return {json:{scenes:[good],usage:{prompt_tokens:100,completion_tokens:50},preprocessRecovery:{issues:[{sceneIndex:1,code:'quote-mismatch',message:'Mock quote mismatch',sourceIds:[body.sources.at(-1).id]}],inputCount:2,recoveredQuotes:0,truncated:false}}};
      return {json:{scenes:[good,bad],usage:{prompt_tokens:100,completion_tokens:50}}};
    }
    return success(body);
  };
  await start(page,'qa-42-owner',recovery);
  const partial=await waitStatus(page,'qa-42-owner',recovery.id,'failed',60000);
  assert.equal(partial.total,42);assert.equal(partial.completed,40,'invalid batches must never be counted as complete');assert.equal(partial.processed,42,'a bad batch at 11/42 must not prevent later batches');
  assert.equal(partial.failedBatches,1);assert.equal(partial.partialBatches,1);assert.equal(attempts.get(10),3,'persistent invalid output has a finite retry limit');assert.equal(attempts.get(25),3);assert.equal(attempts.get(20),2,'a short rate limit is retried');assert.equal(attempts.get(41),1,'the last batch must still be processed');
  const mixedCalls=requestsFor(scenario).filter(row=>row.chapter===25);assert.equal(mixedCalls[0].sourceIds.length,2);assert(mixedCalls.slice(1).every(row=>row.sourceIds.length===1&&row.sourceIds[0]==='c25p1o0'),'repair requests must contain only the source that failed validation');
  const partialRows=await rows(page,'qa-42-owner');assert(partialRows.flatMap(row=>row.value.scenes||[]).some(scene=>scene.summary==='Retained mixed signal'),'valid scenes must survive invalid siblings');
  const known=requestsFor(scenario).filter(row=>row.input!==undefined);assert.equal(partial.input,known.length*100,'rejected model output still consumes recorded input');assert.equal(partial.output,known.length*50);checkNoReservation(partial);
  const beforeResume=requestsFor(scenario).length;repaired=true;
  await start(page,'qa-42-owner',recovery);
  const complete=await waitStatus(page,'qa-42-owner',recovery.id,'completed');assert.equal(complete.completed,42);assert.equal(requestsFor(scenario).length,beforeResume+2,'resume requests only the two incomplete batches');assert.equal(attempts.get(0),1);assert.equal(attempts.get(41),1);checkNoReservation(complete);
  await start(page,'qa-42-owner',recovery);await new Promise(resolve=>setTimeout(resolve,100));assert.equal(requestsFor(scenario).length,beforeResume+2);
  pass(scenario,{firstPassCalls:beforeResume,resumeCalls:2,completed:complete.completed,input:complete.input,output:complete.output});

  scenario='legacy-cache-resume';
  const legacyBook=fixture('qa-legacy-42',42),legacyOwner='qa-legacy-owner';respond=async body=>success(body);
  const legacy=await page.evaluate(async({owner,book})=>{
    const p=await import('/lib/local-assist/preprocessing.ts'),core=await import('/lib/local-assist/preprocessing-core.ts'),db=await import('/lib/local-data/database.ts'),prepared=await p.prepareBookPreprocessing(book),connection=await p.preprocessConnectionIdentity();
    for(const [index,batch]of prepared.batches.slice(0,11).entries()){
      const source=batch.sources[0],scenes=core.validateSceneRecords({scenes:[{summary:`Legacy preserved scene ${index+1}`,entities:['Mara'],locations:['store'],events:['waits'],keywords:['legacy'],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:source.text.slice(0,60)}],status:'explicit'}]},batch,prepared.revision);
      // This is the original schema: no status, pendingSourceIds, issues or
      // attempts. Prior usage belongs to the old task and must not be charged
      // again when the new scheduler discovers these successful batch rows.
      await db.localSet(owner,`preprocess:batch:${prepared.revision}:${core.PREPROCESS_VERSION}:${batch.id}`,{revision:prepared.revision,scenes,input:Math.floor(30675/11)+(index<30675%11?1:0),output:Math.floor(15472/11)+(index<15472%11?1:0),completedAt:1700000000000+index});
    }
    await db.localSet(owner,'preprocess:task:'+book.id,{bookId:book.id,title:book.title,revision:prepared.revision,spec:core.PREPROCESS_VERSION,status:'failed',completed:11,total:prepared.batches.length,input:30675,output:15472,budget:1000000,reserved:0,connection:connection.identity,updatedAt:Date.now(),error:'场景引文与原文不一致。'});
    return {batches:prepared.batches.length,rows:await db.localList(owner,'preprocess:batch:')};
  },{owner:legacyOwner,book:legacyBook});
  assert.equal(legacy.batches,42);assert.equal(legacy.rows.length,11);assert(legacy.rows.every(row=>!('status'in row.value)&&!('pendingSourceIds'in row.value)&&!('issues'in row.value)&&!('attempts'in row.value)));
  await start(page,legacyOwner,legacyBook);const legacyDone=await waitStatus(page,legacyOwner,legacyBook.id,'completed');
  assert.equal(legacyDone.completed,42);assert.equal(requestsFor(scenario).length,31,'legacy successful batches must never be sent again');assert(requestsFor(scenario).every(row=>row.chapter>=11),'only the remaining chapters are dispatched');assert.equal(legacyDone.input,30675+31*100);assert.equal(legacyDone.output,15472+31*50);assert.equal(legacyDone.unconfirmed||0,0);checkNoReservation(legacyDone);
  const legacyKeys=new Set(legacy.rows.map(row=>row.key)),afterLegacy=await rows(page,legacyOwner);assert.equal(afterLegacy.length,42);assert.deepEqual(afterLegacy.filter(row=>legacyKeys.has(row.key)),legacy.rows,'all eleven original scene rows remain unchanged');
  pass(scenario,{reusedBatches:11,calls:31,input:legacyDone.input,output:legacyDone.output});
  scenario='invalid-attempt-budget';
  const budgetBook=fixture('qa-retry-budget');
  const retryBudget=await page.evaluate(async book=>{const p=await import('/lib/local-assist/preprocessing.ts'),prepared=await p.prepareBookPreprocessing(book);return p.preprocessBatchReservation(prepared.batches[0])+149;},budgetBook);
  let budgetFixed=false;respond=async body=>budgetFixed?success(body):invalid(body);
  await start(page,'qa-budget-owner',budgetBook,retryBudget);
  const budgetPaused=await waitStatus(page,'qa-budget-owner',budgetBook.id,'budget-paused');assert.equal(requestsFor(scenario).length,1,'invalid response cost must prevent a retry that exceeds the budget');assert.equal(budgetPaused.input,100);assert.equal(budgetPaused.output,50);checkNoReservation(budgetPaused);
  budgetFixed=true;await start(page,'qa-budget-owner',budgetBook);const budgetDone=await waitStatus(page,'qa-budget-owner',budgetBook.id,'completed');assert.equal(requestsFor(scenario).length,2);assert.equal(budgetDone.input,200);assert.equal(budgetDone.output,100);checkNoReservation(budgetDone);
  pass(scenario,{calls:2,budget:retryBudget});

  for(const action of ['pause','cancel','pagehide','offline']){
    scenario=`${action}-in-flight`;const book=fixture(`qa-${action}-in-flight`,2),owner=`qa-${action}-owner`,gate=deferred();let held=true;
    respond=async body=>{if(held){held=false;await gate.promise;}return success(body);};
    await start(page,owner,book);await waitUntil(()=>requestsFor(scenario).length===1,`${action} first request`);
    await page.evaluate(async({owner,bookId,action})=>{
      if(action==='pagehide'){window.dispatchEvent(new PageTransitionEvent('pagehide'));return;}
      if(action==='offline'){Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});window.dispatchEvent(new Event('offline'));return;}
      const p=await import('/lib/local-assist/preprocessing.ts');await p[action==='pause'?'pausePreprocessing':'cancelPreprocessing'](owner,bookId);
    },{owner,bookId:book.id,action});
    const expected=action==='cancel'?'cancelled':'paused',preserved=action==='cancel'?0:1;await waitStatus(page,owner,book.id,expected);gate.resolve();
    const stopped=await waitUntil(async()=>{const value=await task(page,owner,book.id);return value?.status===expected&&value.reserved===0&&!value.inFlight&&value.completed===preserved?value:undefined;},`${action} settles known response`);
    assert.equal(stopped.completed,preserved,'pause saves the started batch; cancellation does not publish it');assert.equal(stopped.input,100);assert.equal(stopped.output,50);assert.equal(requestsFor(scenario).length,1,'a stopped task must not dispatch the next batch');assert.equal((await rows(page,owner)).flatMap(row=>row.value.scenes||[]).length,preserved,'pause preserves the valid result; cancellation keeps it unpublished');checkNoReservation(stopped);
    if(action==='offline')await page.evaluate(()=>Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true}));
    if(action!=='cancel'){await start(page,owner,book);const resumed=await waitStatus(page,owner,book.id,'completed');assert.equal(resumed.completed,2);assert.equal(requestsFor(scenario).length,2,'resume reuses the valid batch returned while paused');checkNoReservation(resumed);}
    pass(scenario,{calls:requestsFor(scenario).length,status:expected});
  }

  scenario='cancel-after-state-read';
  const cancelRace=fixture('qa-cancel-state-read'),cancelRaceOwner='qa-cancel-state-owner',cancelRaceGate=deferred();respond=async body=>{await cancelRaceGate.promise;return success(body);};
  await start(page,cancelRaceOwner,cancelRace);await waitUntil(()=>requestsFor(scenario).length===1,'cancellation commit-boundary request');
  await page.evaluate(async({owner,bookId})=>{
    const p=await import('/lib/local-assist/preprocessing.ts'),target=owner+'\0preprocess:task:'+bookId,originalGet=IDBObjectStore.prototype.get;let armed=false;
    // Schedule cancellation after the optimistic state read has been issued,
    // before the later publication transaction. Real IndexedDB serialization
    // determines which operation wins; a conditional publication must recheck.
    const changed=event=>{if(event.detail?.workspace===owner&&event.detail.key==='preprocess:task:'+bookId){armed=true;window.removeEventListener('transight-local-data-changed',changed);}};
    window.addEventListener('transight-local-data-changed',changed);window.__cancelStateReadHookFired=false;
    IDBObjectStore.prototype.get=function(key){const result=originalGet.call(this,key);if(armed&&key===target&&this.transaction.mode==='readonly'){armed=false;IDBObjectStore.prototype.get=originalGet;window.__cancelStateReadHookFired=true;window.__cancelStateReadPromise=p.cancelPreprocessing(owner,bookId);}return result;};
  },{owner:cancelRaceOwner,bookId:cancelRace.id});
  cancelRaceGate.resolve();await page.waitForFunction(()=>window.__cancelStateReadHookFired);await page.evaluate(()=>window.__cancelStateReadPromise);
  await waitUntil(()=>page.evaluate(async owner=>{const db=await import('/lib/local-data/database.ts');return !(await db.localGet(owner,'preprocess:lease:global'));},cancelRaceOwner),'cancelled run lease release');
  const cancelledAtCommit=await waitStatus(page,cancelRaceOwner,cancelRace.id,'cancelled');assert.equal(cancelledAtCommit.completed,0,'cancellation queued before publication must prevent completed progress');assert.equal((await rows(page,cancelRaceOwner)).flatMap(row=>row.value.scenes||[]).length,0,'a stale optimistic state read cannot publish a cancelled batch');assert.equal(cancelledAtCommit.input,100);assert.equal(cancelledAtCommit.output,50);checkNoReservation(cancelledAtCommit);
  pass(scenario,{calls:1,completed:0});
  for(const action of ['pause','cancel']){
    scenario=`${action}-during-connection`;const owner=`qa-${action}-connection-owner`,book=fixture(`qa-${action}-connection`),gate=deferred();let connectionHeld=false;
    respond=async body=>success(body);
    await page.evaluate(async({owner,bookId})=>{
      const db=await import('/lib/local-data/database.ts');db.setActiveLocalWorkspace(owner);
      const nativeNow=Date.now;window.__connectionStopCreated=false;
      // Expire the 60-second connection cache only after task launch. No model
      // deadline exists yet, and native request timeout timers are unchanged.
      const created=event=>{if(event.detail?.workspace===owner&&event.detail.key==='preprocess:task:'+bookId&&!window.__connectionStopCreated){window.__connectionStopCreated=true;Date.now=()=>nativeNow()+61000;window.removeEventListener('transight-local-data-changed',created);}};
      window.addEventListener('transight-local-data-changed',created);window.__restoreConnectionClock=()=>{Date.now=nativeNow;window.removeEventListener('transight-local-data-changed',created);};
    },{owner,bookId:book.id});
    beforeConnection=async()=>{if(!connectionHeld&&await page.evaluate(()=>window.__connectionStopCreated)){connectionHeld=true;await gate.promise;}};
    await start(page,owner,book);await waitUntil(()=>connectionHeld,`${action} pending connection identity`);
    await page.evaluate(async({owner,bookId,action})=>{const p=await import('/lib/local-assist/preprocessing.ts');await p[action==='pause'?'pausePreprocessing':'cancelPreprocessing'](owner,bookId);},{owner,bookId:book.id,action});
    const expected=action==='cancel'?'cancelled':'paused';await waitStatus(page,owner,book.id,expected);gate.resolve();
    await waitUntil(()=>page.evaluate(async owner=>{const db=await import('/lib/local-data/database.ts');return !(await db.localGet(owner,'preprocess:lease:global'));},owner),`${action} connection wait releases run`);
    const stopped=await task(page,owner,book.id);assert.equal(stopped.status,expected);assert.equal(stopped.completed,0);assert.equal(stopped.input,0);assert.equal(stopped.output,0);assert.equal(requestsFor(scenario).length,0,'a stop during connection lookup must prevent dispatch');checkNoReservation(stopped);
    beforeConnection=undefined;await page.evaluate(()=>window.__restoreConnectionClock());pass(scenario,{calls:0,status:expected});
  }
  scenario='uncertain-network';
  const uncertain=fixture('qa-uncertain'),uncertainOwner='qa-uncertain-owner';let abortOnce=true;
  respond=async body=>{if(abortOnce){abortOnce=false;return {abort:true};}return success(body);};
  await start(page,uncertainOwner,uncertain);const unknown=await waitStatus(page,uncertainOwner,uncertain.id,'uncertain');assert(unknown.needsAcknowledgement,'unknown outcomes require acknowledgment independently of task status');assert(unknown.unconfirmed>0,'unknown outcomes remain reserved separately in the budget');checkNoReservation(unknown);assert.equal(requestsFor(scenario).length,1);
  await assert.rejects(()=>start(page,uncertainOwner,uncertain));assert.equal(requestsFor(scenario).length,1,'an unknown billing outcome cannot auto-retry');
  await start(page,uncertainOwner,uncertain,1000000,true);const acknowledged=await waitStatus(page,uncertainOwner,uncertain.id,'completed');assert.equal(requestsFor(scenario).length,2);assert(!acknowledged.needsAcknowledgement);assert.equal(acknowledged.unconfirmed,unknown.unconfirmed,'acknowledging a retry must not erase the unknown prior cost');checkNoReservation(acknowledged);
  pass(scenario,{calls:2,status:acknowledged.status});

  scenario='cancelled-unknown-needs-ack';
  const cancelledUnknown=fixture('qa-cancelled-unknown',2),cancelledUnknownOwner='qa-cancelled-unknown-owner',cancelledUnknownGate=deferred();let cancelledUnknownFirst=true;
  respond=async body=>{if(cancelledUnknownFirst){cancelledUnknownFirst=false;await cancelledUnknownGate.promise;return {abort:true};}return success(body);};
  await start(page,cancelledUnknownOwner,cancelledUnknown);await waitUntil(()=>requestsFor(scenario).length===1,'cancelled unknown first request');
  await page.evaluate(async({owner,bookId})=>{const p=await import('/lib/local-assist/preprocessing.ts');await p.cancelPreprocessing(owner,bookId);},{owner:cancelledUnknownOwner,bookId:cancelledUnknown.id});
  await waitStatus(page,cancelledUnknownOwner,cancelledUnknown.id,'cancelled');cancelledUnknownGate.resolve();
  const cancelledUnknownTask=await waitUntil(async()=>{const value=await task(page,cancelledUnknownOwner,cancelledUnknown.id);return value?.status==='cancelled'&&value.needsAcknowledgement&&value.unconfirmed>0&&value.reserved===0&&!value.inFlight?value:undefined;},'cancelled unknown cost acknowledgment guard');
  assert.equal(cancelledUnknownTask.completed,0);assert.equal(requestsFor(scenario).length,1,'cancelling an unknown request cannot trigger an automatic retry');
  await assert.rejects(()=>start(page,cancelledUnknownOwner,cancelledUnknown));assert.equal(requestsFor(scenario).length,1,'cancelled unknown outcomes still require explicit acknowledgment before retry');
  const stillUnconfirmed=await task(page,cancelledUnknownOwner,cancelledUnknown.id);assert(stillUnconfirmed.needsAcknowledgement);assert.equal(stillUnconfirmed.unconfirmed,cancelledUnknownTask.unconfirmed);
  await start(page,cancelledUnknownOwner,cancelledUnknown,1000000,true);const cancelledUnknownDone=await waitStatus(page,cancelledUnknownOwner,cancelledUnknown.id,'completed');
  assert.equal(cancelledUnknownDone.completed,2);assert.equal(requestsFor(scenario).length,3,'acknowledgment retries only the two unfinished batches');assert(!cancelledUnknownDone.needsAcknowledgement,'explicit acknowledgment clears the retry guard');assert.equal(cancelledUnknownDone.unconfirmed,cancelledUnknownTask.unconfirmed,'acknowledgment cannot erase potentially billed prior usage');assert.equal(cancelledUnknownDone.input,200);assert.equal(cancelledUnknownDone.output,100);checkNoReservation(cancelledUnknownDone);
  pass(scenario,{calls:3,completed:2,unconfirmed:cancelledUnknownDone.unconfirmed});
  scenario='orphaned-lease-recovery';
  const orphan=fixture('qa-orphaned-lease',2),orphanOwner='qa-orphaned-owner';respond=async body=>success(body);
  await start(page,orphanOwner,orphan,1000);await waitStatus(page,orphanOwner,orphan.id,'budget-paused');
  await page.evaluate(async({owner,bookId})=>{
    const db=await import('/lib/local-data/database.ts');
    await db.localMutate(owner,'preprocess:task:'+bookId,current=>({...current,status:'paused',updatedAt:Date.now()}));
    await db.localSet(owner,'preprocess:lease:global',{id:'orphaned-closed-tab',bookId,expires:Date.now()+180000});
  },{owner:orphanOwner,bookId:orphan.id});
  await start(page,orphanOwner,orphan);const reclaimed=await waitStatus(page,orphanOwner,orphan.id,'completed');assert.equal(reclaimed.completed,2);assert.equal(requestsFor(scenario).length,2,'a granted Web Lock can reclaim a lease left by a closed tab');checkNoReservation(reclaimed);
  pass(scenario,{calls:2});
  scenario='same-tab-fresh-lock';
  const fresh=fixture('qa-fresh-shared',2),freshOwner='qa-fresh-owner';respond=async body=>success(body);
  await Promise.all([start(page,freshOwner,fresh),start(page,freshOwner,fresh)]);
  const freshDone=await waitStatus(page,freshOwner,fresh.id,'completed');assert.equal(freshDone.completed,2);assert.equal(requestsFor(scenario).length,2,'concurrent first starts share one fresh task');checkNoReservation(freshDone);
  pass(scenario,{calls:2});
  scenario='cross-tab-lock';
  const other=await context.newPage();pages.push(other);await other.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  const shared=fixture('qa-shared-lock',3),sharedOwner='qa-shared-owner',crossGate=deferred();let firstShared=true;
  respond=async body=>{if(firstShared){firstShared=false;await crossGate.promise;}return success(body);};
  await Promise.all([start(page,sharedOwner,shared),start(other,sharedOwner,shared)]);await waitUntil(()=>requestsFor(scenario).length===1,'one cross-tab request');
  await Promise.all([start(page,sharedOwner,shared),start(other,sharedOwner,shared)]);assert.equal(requestsFor(scenario).length,1,'concurrent starts across tabs must share one in-flight batch');
  const secondBook=fixture('qa-shared-second-book',2);await start(other,sharedOwner,secondBook);const waitingBook=await waitStatus(other,sharedOwner,secondBook.id,'paused');assert.equal(waitingBook.completed,0);assert.equal(requestsFor(scenario).length,1,'one owner cannot start a second book while its first book is in flight');
  crossGate.resolve();const sharedDone=await waitStatus(page,sharedOwner,shared.id,'completed');assert.equal(sharedDone.completed,3);assert.equal(requestsFor(scenario).length,3,'each book batch runs once across tabs');assert.equal(sharedDone.input,300);assert.equal(sharedDone.output,150);checkNoReservation(sharedDone);
  await start(other,sharedOwner,secondBook);const secondDone=await waitStatus(other,sharedOwner,secondBook.id,'completed');assert.equal(secondDone.completed,2);assert.equal(requestsFor(scenario).length,5);checkNoReservation(secondDone);
  pass(scenario,{tabs:2,books:2,calls:5});

  assert.deepEqual(report.unexpectedModelRequests,[],'all model-capable requests must be explicitly mocked');
  report.passed=true;
  console.log(`PASS preprocessing resilience: ${report.cases.length} browser scenarios, ${report.requests.length} mocked requests, zero real model calls.`);
}catch(error){report.error=error?.stack||String(error);throw error;}
finally{for(const release of releases)release();fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
















