import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {mock} from 'node:test';

const output=path.resolve('.sites-runtime/reading-web-search-tests');fs.mkdirSync(output,{recursive:true});
const source=fs.readFileSync('lib/reading-web-search.ts','utf8').replace("import {activeLocalWorkspace,localGet,localSet} from './local-data/database';","const activeLocalWorkspace=()=> 'synthetic-default';const localGet=async()=>undefined;const localSet=async()=>{};").replace("import {requestReadingWeb} from '../native-app/src/web-search-ipc';","const requestReadingWeb=async()=>{throw new Error('Actual provider forbidden in synthetic tests')};");
fs.writeFileSync(path.join(output,'service.mjs'),ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {createReadingWebSearch}=await import(pathToFileURL(path.join(output,'service.mjs')));
const checks=[],tick=()=>new Promise(resolve=>setImmediate(resolve));
function harness(){
  let now=10000;const calls=[],records=new Map();
  const deps={now:()=>now,get:async(owner,key)=>structuredClone(records.get(owner+'|'+key)),set:async(owner,key,value)=>records.set(owner+'|'+key,structuredClone(value)),request:async(body,signal)=>{calls.push({body,signal});return {query:body.kind==='search'?body.query:body.url,sources:[{id:'web-fixture',title:'Archive source',url:'https://example.org/work',snippet:'Actual archival snippet.',...(body.kind==='read'?{content:'Actual extracted page text.'}:{}),fetchedAt:now,kind:body.kind==='read'?'page':'search'}]};}};
  return {deps,calls,records,advance:ms=>now+=ms,service:createReadingWebSearch(deps)};
}
{
  const h=harness();const [a,b]=await Promise.all([h.service.search({owner:'one',query:' Hamlet  history '}),h.service.search({owner:'one',query:'Hamlet history'})]);
  assert.equal(h.calls.length,1);assert.deepEqual(a,b);assert.equal(a.status,'searched');
  assert.equal((await h.service.search({owner:'one',query:'Hamlet history'})).status,'cached');
  const restored=createReadingWebSearch(h.deps);assert.equal((await restored.search({owner:'one',query:'Hamlet history'})).status,'cached');assert.equal(h.calls.length,1);
  await restored.search({owner:'two',query:'Hamlet history'});assert.equal(h.calls.length,2);
  h.advance(86_400_001);await restored.search({owner:'one',query:'Hamlet history'});assert.equal(h.calls.length,3);
  checks.push('concurrent deduplication, normalized query, owner isolation, persisted cache and 24h expiry');
}
{
  const h=harness(),found=await h.service.search({query:'Hamlet',owner:'one'});
  const page=await h.service.read(found.sources[0],undefined,'one');assert.equal(page.sources[0].kind,'page');assert.equal(page.sources[0].content,'Actual extracted page text.');
  h.advance(86_400_001);assert.equal((await createReadingWebSearch(h.deps).read(found.sources[0],undefined,'one')).status,'cached');assert.equal(h.calls.length,2);
  h.advance(604_800_001);await h.service.read(found.sources[0],undefined,'one');assert.equal(h.calls.length,3);
  checks.push('page content is preserved separately and cached for seven days');
}
{
  const h=harness();let requests=0;h.deps.request=async()=>{requests++;throw new Error('offline');};const service=createReadingWebSearch(h.deps);
  assert.equal((await service.search({query:'Hamlet'})).status,'unavailable');assert.equal((await service.search({query:'Hamlet'})).status,'unavailable');assert.equal(requests,1);
  h.advance(60_001);await service.search({query:'Hamlet'});assert.equal(requests,2);
  assert.equal((await service.search({query:'https://127.0.0.1/private'})).status,'unavailable');assert.equal(requests,2);
  checks.push('offline negative cache expires in one minute; URL queries do not contact provider');
}
{
  const h=harness();let resolve,seen;h.deps.request=(_body,signal)=>{seen=signal;return new Promise(yes=>resolve=yes);};const service=createReadingWebSearch(h.deps),one=new AbortController(),two=new AbortController();
  const a=service.search({query:'Shared'},one.signal),b=service.search({query:'Shared'},two.signal);await tick();one.abort();await assert.rejects(a,{name:'AbortError'});assert.equal(seen.aborted,false);
  resolve({query:'Shared',sources:[]});assert.equal((await b).status,'searched');
  checks.push('cancelling one subscriber preserves another reader of the same request');
}
{
  const h=harness();let seen;h.deps.request=(_body,signal)=>{seen=signal;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));};
  const service=createReadingWebSearch(h.deps),controller=new AbortController();const promise=service.search({query:'Cancel'},controller.signal);await tick();controller.abort();await assert.rejects(promise,{name:'AbortError'});await tick();assert.equal(seen.aborted,true);assert.equal(h.records.size,0);
  const already=new AbortController();already.abort();await assert.rejects(service.search({query:'Never'},already.signal),{name:'AbortError'});
  checks.push('all cancelled subscribers cancel transport and do not poison cache');
}
{
  const h=harness();h.deps.request=async()=>({query:'untrusted provider query',sources:[{id:'a',url:'javascript:alert(1)',title:'Bad',snippet:'x',fetchedAt:1},{id:'b',url:'https://example.org/a',title:'T',snippet:'s'.repeat(3000),fetchedAt:1},{id:'c',url:'https://example.org/a',title:'Duplicate',snippet:'x',fetchedAt:1}]});
  const result=await createReadingWebSearch(h.deps).search({query:'Real query'});assert.equal(result.query,'Real query');assert.equal(result.sources.length,1);assert.equal(result.sources[0].snippet.length,1800);
  checks.push('bounded source normalization rejects executable links and duplicates');
}
{
  const h=harness(),source={id:'original',url:'https://example.org/work',title:'T',snippet:'source',fetchedAt:1,kind:'search'};
  h.deps.request=async()=>({query:source.url,sources:[{...source,url:'https://www.example.org/work/',content:'Page text',kind:'page'}]});
  const service=createReadingWebSearch(h.deps),page=await service.read(source);assert.equal(page.sources[0].url,source.url);page.sources[0].content='Mutated';assert.equal((await service.read(source)).sources[0].content,'Page text');
  const blank=harness();blank.deps.request=async()=>({query:source.url,sources:[]});const unavailable=await createReadingWebSearch(blank.deps).read(source);assert.equal(unavailable.status,'unavailable');assert.equal([...blank.records.values()][0].expiresAt,70000);
  checks.push('canonical page identity merges with original hit, immutable cache and empty fetch gets short failure TTL');
}
{
  mock.timers.enable({apis:['setTimeout']});
  try{
    const h=harness();let signalSeen,finished=false;
    h.deps.request=(_body,signal)=>{signalSeen=signal;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve({query:'slow',sources:[{id:'slow',url:'https://example.org/slow',title:'Slow public source',snippet:'Retrieved after twelve seconds',fetchedAt:1,kind:'search'}]}),12000);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});});};
    const service=createReadingWebSearch(h.deps),result=service.search({query:'Slow result'}).then(value=>{finished=true;return value;});await tick();
    mock.timers.tick(10001);await tick();assert.equal(signalSeen.aborted,false);assert.equal(finished,false,'ten seconds is a reminder, not a transport cutoff');
    mock.timers.tick(1999);const value=await result;assert.equal(value.status,'searched');assert.equal(value.sources.length,1);
    checks.push('a twelve-second request succeeds beyond the ten-second reminder');
  }finally{mock.timers.reset();}
}
{
  mock.timers.enable({apis:['setTimeout']});
  try{
    const h=harness();let seen;
    h.deps.request=(_body,signal)=>{seen=signal;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));};
    const result=createReadingWebSearch(h.deps).search({query:'Deadline'});await tick();mock.timers.tick(29999);await tick();assert.equal(seen.aborted,false);
    mock.timers.tick(1);assert.equal((await result).status,'unavailable');assert.equal(seen.aborted,true);assert.equal(seen.reason.name,'TimeoutError');
    checks.push('single-request hard ceiling cancels transport at thirty seconds');
  }finally{mock.timers.reset();}
}
{
  mock.timers.enable({apis:['setTimeout']});
  try{
    const h=harness();let seen;
    h.deps.request=(_body,signal)=>{seen=signal;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));};
    const controller=new AbortController(),result=createReadingWebSearch(h.deps).search({query:'Stop after reminder'},controller.signal);await tick();mock.timers.tick(12000);controller.abort();
    await assert.rejects(result,{name:'AbortError'});await tick();assert.equal(seen.aborted,true);assert.equal(h.records.size,0);
    checks.push('user stop after twelve seconds still aborts immediately without caching a failure');
  }finally{mock.timers.reset();}
}
console.log(JSON.stringify({passed:checks.length,checks,realNetworkRequests:0},null,2));
