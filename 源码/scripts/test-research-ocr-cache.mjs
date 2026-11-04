import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {build} from 'esbuild';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const ocrModule=ts.transpileModule(fs.readFileSync('lib/research-ocr.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const bundled=(await build({entryPoints:['lib/research-ocr-cache.ts'],bundle:true,format:'esm',platform:'browser',write:false,logLevel:'silent'})).outputFiles[0].text;
const modules=new Map([['/research-ocr',ocrModule],['/research-ocr-cache',bundled]]);
const server=http.createServer((request,response)=>{
  const code=modules.get(new URL(request.url,'http://localhost').pathname);
  response.setHeader('Content-Type',code?'text/javascript':'text/html');response.end(code||'<!doctype html><title>OCR cache lifecycle checks</title>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:process.env.TRANSIGHT_BROWSER_CHANNEL||'msedge',headless:true});
const checks=[];
try{
  const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}`);
  const result=await page.evaluate(async()=>{
    const cache=await import('/research-ocr-cache'),{RESEARCH_OCR_ENGINE}=await import('/research-ocr');
    const record=(text,page=1)=>({engine:RESEARCH_OCR_ENGINE,page,region:{x:0,y:0,width:1,height:1},text,words:[{text,x:.1,y:.2,width:.3,height:.04,line:1,confidence:90}],confidence:90,createdAt:1});
    const rejection=pending=>pending.then(()=>'',error=>error.name);
    const deferNextWrite=()=>{
      const original=LockManager.prototype.request;let release,heldResolve;
      const held=new Promise(resolve=>{heldResolve=resolve;});
      LockManager.prototype.request=function(name,callback){
        if(!name.startsWith('transight:local-cache:ocr:'))return original.apply(this,arguments);
        LockManager.prototype.request=original;
        return original.call(this,name,async lock=>{
          await new Promise(resolve=>{release=resolve;heldResolve();});
          return callback(lock);
        });
      };
      return {held,release:()=>release()};
    };
    await cache.saveResearchOcrCache('A','paper',record('original'));
    await cache.saveResearchOcrCache('B','paper',record('other owner'));
    await cache.saveResearchOcrCache('A','other',record('other paper'));
    const initial=await cache.loadResearchOcrCache('A','paper');
    const draft=record('snapshot',2),saving=cache.saveResearchOcrCache('A','paper',draft);
    draft.text='changed';draft.words[0].text='changed';await saving;
    const snapshot=(await cache.loadResearchOcrCache('A','paper')).find(item=>item.page===2);

    const cancelled=new AbortController();cancelled.abort();
    const preAbort=await rejection(cache.saveResearchOcrCache('A','pre-abort',record('cancelled'),{signal:cancelled.signal}));

    const openGate=deferNextWrite(),openingAbort=new AbortController();
    const opening=rejection(cache.saveResearchOcrCache('A','open-abort',record('cancelled'),{signal:openingAbort.signal}));
    await openGate.held;openingAbort.abort();openGate.release();const duringOpen=await opening;
    const afterOpen=await cache.loadResearchOcrCache('A','open-abort');

    const deletionGate=deferNextWrite();
    const oldSave=rejection(cache.saveResearchOcrCache('A','paper',record('late result',3)));
    await deletionGate.held;const deleting=cache.deleteResearchOcrCache('A','paper');deletionGate.release();await deleting;
    const deletedSave=await oldSave,afterDelete=await cache.loadResearchOcrCache('A','paper');
    const isolated={owner:await cache.loadResearchOcrCache('B','paper'),paper:await cache.loadResearchOcrCache('A','other')};

    const originalPut=IDBObjectStore.prototype.put,writeAbort=new AbortController();let putSucceeded=false;
    IDBObjectStore.prototype.put=function(...args){const request=originalPut.apply(this,args);if(this.name==='records'&&!putSucceeded)request.addEventListener('success',()=>{putSucceeded=true;writeAbort.abort();});return request;};
    const duringWrite=await rejection(cache.saveResearchOcrCache('A','write-abort',record('rolled back'),{signal:writeAbort.signal}));
    IDBObjectStore.prototype.put=originalPut;
    const afterWrite=await cache.loadResearchOcrCache('A','write-abort');

    let deletion;
    IDBObjectStore.prototype.put=function(...args){const request=originalPut.apply(this,args);if(this.name==='records'&&!deletion)request.addEventListener('success',()=>{deletion=cache.deleteResearchOcrCache('A','active-delete');});return request;};
    const activeDelete=await rejection(cache.saveResearchOcrCache('A','active-delete',record('rolled back')));
    IDBObjectStore.prototype.put=originalPut;await deletion;
    const afterActiveDelete=await cache.loadResearchOcrCache('A','active-delete');
    await cache.saveResearchOcrCache('A','paper',record('new import'));
    const newImport=await cache.loadResearchOcrCache('A','paper');
    return {initial,snapshot,preAbort,duringOpen,afterOpen,deletedSave,afterDelete,isolated,putSucceeded,duringWrite,afterWrite,activeDelete,afterActiveDelete,newImport};
  });
  assert.equal(result.initial[0].text,'original');assert.equal(result.snapshot.text,'snapshot');assert.equal(result.snapshot.words[0].text,'snapshot');checks.push('existing three-argument save API persists isolated, immutable OCR snapshots');
  assert.equal(result.preAbort,'AbortError');checks.push('already cancelled recognition never opens or writes its cache');
  assert.equal(result.duringOpen,'AbortError');assert.deepEqual(result.afterOpen,[]);checks.push('abort while waiting for a storage write prevents it from committing');
  assert.equal(result.deletedSave,'AbortError');assert.deepEqual(result.afterDelete,[]);checks.push('deleting a paper fences an older queued save');
  assert.equal(result.isolated.owner[0].text,'other owner');assert.equal(result.isolated.paper[0].text,'other paper');checks.push('deletion fencing remains scoped to account and document');
  assert.equal(result.putSucceeded,true);assert.equal(result.duringWrite,'AbortError');assert.deepEqual(result.afterWrite,[]);checks.push('cancellation during a successful put undoes that write');
  assert.equal(result.activeDelete,'AbortError');assert.deepEqual(result.afterActiveDelete,[]);checks.push('deletion aborts an active write and leaves no resurrected OCR rows');
  assert.equal(result.newImport[0].text,'new import');checks.push('a later legitimate import can save under the same document scope');
  fs.mkdirSync('.sites-runtime/research-ocr-cache-tests',{recursive:true});fs.writeFileSync('.sites-runtime/research-ocr-cache-tests/report.json',JSON.stringify({passed:true,checks,realModelCalls:0},null,2));
  console.log('PASS '+checks.length+' real IndexedDB OCR cache lifecycle checks.');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
