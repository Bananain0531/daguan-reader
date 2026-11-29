import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'playwright');
const compiled=(await build({entryPoints:['lib/research-document-cache.ts'],bundle:true,format:'esm',platform:'browser',write:false,logLevel:'silent'})).outputFiles[0].text;
const server=http.createServer((request,response)=>{
  if(new URL(request.url,'http://localhost').pathname==='/cache.mjs'){response.setHeader('Content-Type','text/javascript');response.end(compiled);}
  else response.end('<!doctype html><meta charset="utf-8"><title>Research document cache tests</title>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL||'msedge',headless:true});
const docA='pdf-'+'a'.repeat(64),docB='pdf-'+'b'.repeat(64),versionA='a'.repeat(64),versionB='b'.repeat(64);
try{
  const context=await browser.newContext(),page=await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const saved=await page.evaluate(async({docA,docB,versionA,versionB})=>{
    const cache=await import('/cache.mjs');
    const record=(page,summary)=>({page,summary,hasVisuals:page%2===0});
    await cache.saveResearchDocumentCache('A',docA,versionA,[record(2,'图2：数值与图例'),record(1,'第一页研究背景')]);
    await cache.saveResearchDocumentCache('A',docA,versionA,[record(3,'第三页方法'),record(2,'图2：补充校正后的视觉证据')]);
    await cache.saveResearchDocumentCache('A',docA,versionB,[record(1,'另一个模型的阅读结果')]);
    await cache.saveResearchDocumentCache('B',docA,versionA,[record(1,'另一账号的阅读结果')]);
    await cache.saveResearchDocumentCache('A',docB,versionA,[record(1,'另一文件的阅读结果')]);
    const draft=[record(4,'不可被调用方修改的批次')],pending=cache.saveResearchDocumentCache('A',docA,versionA,draft);
    draft[0].summary='意外修改';draft.push(record(5,'意外新增'));await pending;
    return {current:await cache.loadResearchDocumentCache('A',docA,versionA),model:await cache.loadResearchDocumentCache('A',docA,versionB),owner:await cache.loadResearchDocumentCache('B',docA,versionA),document:await cache.loadResearchDocumentCache('A',docB,versionA)};
  },{docA,docB,versionA,versionB});
  assert.deepEqual(saved.current.map(row=>row.page),[1,2,3,4]);
  assert.equal(saved.current[1].summary,'图2：补充校正后的视觉证据');
  assert.equal(saved.current[3].summary,'不可被调用方修改的批次');
  assert.equal(saved.model[0].summary,'另一个模型的阅读结果');
  assert.equal(saved.owner[0].summary,'另一账号的阅读结果');
  assert.equal(saved.document[0].summary,'另一文件的阅读结果');
  await page.reload();
  assert.deepEqual(await page.evaluate(async({docA,versionA})=>(await import('/cache.mjs')).loadResearchDocumentCache('A',docA,versionA),{docA,versionA}),saved.current);

  const corrupted=await page.evaluate(async({docA,versionA})=>{
    const cache=await import('/cache.mjs');
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('transight-research-document',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const variant=JSON.stringify(['A',docA,versionA,1]),scope=JSON.stringify(['A',docA]);
    const make=(page,patch={})=>({id:JSON.stringify(['A',docA,versionA,1,page]),scope,variant,schema:1,ownerId:'A',paperId:docA,cacheKey:versionA,page,summary:'合法证据',hasVisuals:true,...patch});
    await new Promise((resolve,reject)=>{const tx=db.transaction('visual-pages','readwrite'),store=tx.objectStore('visual-pages');for(const record of [make(2,{summary:'较旧的同页证据'}),make(5,{summary:''}),make(6,{hasVisuals:'yes'}),make(7,{schema:2}),make(8,{ownerId:'B'}),make(9,{paperId:'bad'}),make(10,{cacheKey:'wrong'}),make(11,{id:'incorrect-key'}),make(501),make(12,{summary:'x'.repeat(4001)})])store.put(record);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
    const loaded=await cache.loadResearchDocumentCache('A',docA,versionA);
    const count=await new Promise(resolve=>{const request=db.transaction('visual-pages').objectStore('visual-pages').index('variant').count(variant);request.onsuccess=()=>resolve(request.result);});
    db.close();return {loaded,count};
  },{docA,versionA});
  assert.deepEqual(corrupted.loaded,saved.current,'Malformed/future/other-owner rows cannot become evidence');
  assert.equal(corrupted.count,10,'Loading ignores malformed records without deleting the old cache');

  const failures=await page.evaluate(async({docA,versionA})=>{
    const cache=await import('/cache.mjs'),reject=async(fn)=>{try{await fn();return '';}catch(e){return e.message;}};
    const normal={page:1,summary:'证据',hasVisuals:true};
    const badCalls=[
      ()=>cache.loadResearchDocumentCache('',docA,versionA),
      ()=>cache.saveResearchDocumentCache('A','not-a-hash',versionA,[normal]),
      ()=>cache.deleteResearchDocumentCache('A','bad'),
      ...['',undefined,null,'x'.repeat(301)].map(key=>()=>cache.loadResearchDocumentCache('A',docA,key)),
      ...[null,{},[normal,normal],[{...normal,page:0}],[{...normal,page:501}],[{...normal,page:1.5}],[{...normal,summary:' '}],[{...normal,summary:'x'.repeat(4001)}],[{...normal,hasVisuals:1}]].map(rows=>()=>cache.saveResearchDocumentCache('A',docA,versionA,rows)),
    ];
    const invalid=[];for(const fn of badCalls)invalid.push(await reject(fn));
    const original=IDBObjectStore.prototype.put;let requestSucceeded=false;
    IDBObjectStore.prototype.put=function(...args){const request=original.apply(this,args);if(this.name==='records')request.addEventListener('success',()=>{requestSucceeded=true;this.transaction.abort();});return request;};
    const aborted=await reject(()=>cache.saveResearchDocumentCache('abort-owner',docA,versionA,[normal]));
    IDBObjectStore.prototype.put=original;
    const rolledBack=await cache.loadResearchDocumentCache('abort-owner',docA,versionA);
    IDBObjectStore.prototype.put=function(){throw new DOMException('full','QuotaExceededError');};
    const quota=await reject(()=>cache.saveResearchDocumentCache('quota-owner',docA,versionA,[normal]));
    IDBObjectStore.prototype.put=original;
    return {invalid,requestSucceeded,aborted,rolledBack,quota,after:await cache.loadResearchDocumentCache('A',docA,versionA)};
  },{docA,versionA});
  assert.ok(failures.invalid.every(Boolean));assert.equal(failures.requestSucceeded,true);assert.ok(failures.aborted);assert.deepEqual(failures.rolledBack,[]);assert.match(failures.quota,/存储空间不足/);assert.deepEqual(failures.after,saved.current);

  const timeout=await page.evaluate(async({docA,versionA})=>{
    const cache=await import('/cache.mjs'),nativeTimeout=window.setTimeout.bind(window),nativeIndexedDB=window.indexedDB,nativeTransaction=IDBDatabase.prototype.transaction;
    const reject=async(fn)=>{try{await fn();return '';}catch(e){return e.message;}};
    window.setTimeout=(fn,delay,...args)=>nativeTimeout(fn,delay>=5000?30:delay,...args);
    Object.defineProperty(window,'indexedDB',{configurable:true,value:{open:()=>({})}});
    const open=await reject(()=>cache.loadResearchDocumentCache('A',docA,versionA));
    Object.defineProperty(window,'indexedDB',{configurable:true,value:nativeIndexedDB});
    let aborted=false;
    IDBDatabase.prototype.transaction=function(...args){if(this.name!=='transight-research-document')return nativeTransaction.apply(this,args);return {abort(){aborted=true;},objectStore(){return {index(){return {getAll(){return {};}};}};}};};
    const transaction=await reject(()=>cache.loadResearchDocumentCache('A',docA,versionA));
    IDBDatabase.prototype.transaction=nativeTransaction;window.setTimeout=nativeTimeout;
    return {open,transaction,aborted};
  },{docA,versionA});
  assert.match(timeout.open,/超时/);assert.match(timeout.transaction,/超时/);assert.equal(timeout.aborted,true);

  const removed=await page.evaluate(async({docA,docB,versionA,versionB})=>{
    const cache=await import('/cache.mjs');await cache.deleteResearchDocumentCache('A',docA);
    return {first:await cache.loadResearchDocumentCache('A',docA,versionA),otherModel:await cache.loadResearchDocumentCache('A',docA,versionB),owner:await cache.loadResearchDocumentCache('B',docA,versionA),document:await cache.loadResearchDocumentCache('A',docB,versionA)};
  },{docA,docB,versionA,versionB});
  assert.deepEqual(removed.first,[]);assert.deepEqual(removed.otherModel,[]);assert.deepEqual(removed.owner,saved.owner);assert.deepEqual(removed.document,saved.document);
  console.log('PASS: real IndexedDB account/document/model isolation, resumable per-batch persistence, reload, caller snapshot, malformed-record filtering, commit-only success, rollback, quota errors, open/transaction timeouts and all-model scoped deletion.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
