import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {build} from 'esbuild';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'playwright');
const directory=path.resolve('.sites-runtime/dictionary-storage-tests');
fs.mkdirSync(directory,{recursive:true});
await build({entryPoints:['lib/dictionary-storage.ts'],outfile:path.join(directory,'dictionary-storage.mjs'),bundle:true,format:'esm',platform:'browser',logLevel:'silent'});
for(const [source,name] of [['lib/dictionary-import.ts','dictionary-import'],['components/use-persisted-dictionary.ts','use-persisted-dictionary']]){
  const sourceText=fs.readFileSync(source,'utf8');
  const code=ts.transpileModule(sourceText,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id==='react'?'./react-fixture.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id}'`);
  fs.writeFileSync(path.join(directory,name+'.mjs'),code);
}
fs.writeFileSync(path.join(directory,'react-fixture.mjs'),`
let host;
export function useState(initial){const h=host,i=h.cursor++;let slot=h.slots[i];if(!slot){slot=h.slots[i]={kind:'state',value:typeof initial==='function'?initial():initial};slot.set=value=>{if(!h.mounted)return;const next=typeof value==='function'?value(slot.value):value;if(!Object.is(next,slot.value)){slot.value=next;h.schedule();}};}return [slot.value,slot.set];}
export function useRef(value){const h=host,i=h.cursor++;return h.slots[i]??(h.slots[i]={kind:'ref',current:value});}
export function useEffect(effect,deps){const h=host,i=h.cursor++;let slot=h.slots[i];if(!slot)slot=h.slots[i]={kind:'effect'};if(!slot.deps||deps.some((value,i)=>!Object.is(value,slot.deps[i]))){slot.deps=deps;h.effects.push(()=>{slot.cleanup?.();slot.cleanup=effect();});}}
export function createHookRenderer(fn,args){const h={fn,args,slots:[],cursor:0,effects:[],mounted:true,queued:false,value:null,renders:0,
 schedule(){if(this.queued||!this.mounted)return;this.queued=true;queueMicrotask(()=>{this.queued=false;if(this.mounted)this.render();});},
 render(){if(++this.renders>300)throw Error('Hook render loop');this.cursor=0;this.effects=[];const old=host;host=this;try{this.value=this.fn(...this.args);}finally{host=old;}for(const effect of this.effects)effect();},
 setProps(...args){this.args=args;this.render();},
 unmount(){this.mounted=false;for(const slot of this.slots)if(slot.kind==='effect')slot.cleanup?.();}
};h.render();return h;}
`);
const server=http.createServer((request,response)=>{
  const url=new URL(request.url,'http://localhost');
  if(url.pathname==='/'){response.end('<!doctype html><title>Dictionary persistence test</title>');return;}
  const filename=url.pathname.startsWith('/vendor/')||url.pathname.startsWith('/samples/')?path.resolve('public','.'+url.pathname):path.join(directory,path.basename(url.pathname));
  if(!fs.existsSync(filename)||!fs.statSync(filename).isFile()){response.statusCode=404;response.end();return;}
  if(/\.(mjs|js)$/.test(filename))response.setHeader('Content-Type','text/javascript');
  response.end(fs.readFileSync(filename));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage();
  const origin=`http://127.0.0.1:${server.address().port}`;
  await page.goto(origin);
  const first=await page.evaluate(async()=>{
    const storage=await import('/dictionary-storage.mjs');
    for(const ext of ['mdx','csv','json']){
      const bytes=await (await fetch(`/samples/sample-dictionary.${ext}`)).blob();
      await storage.saveDictionary('A-'+ext,new File([bytes],`sample-dictionary.${ext}`,{lastModified:12345}));
    }
    return await storage.readSavedDictionary('B')===null&&await storage.readSavedDictionary('')===null;
  });
  assert.equal(first,true);
  await page.reload();
  const restored=await page.evaluate(async()=>{
    const storage=await import('/dictionary-storage.mjs'),{loadDictionary}=await import('/dictionary-import.mjs');
    const results=[];
    for(const ext of ['mdx','csv','json']){
      const file=await storage.readSavedDictionary('A-'+ext),dictionary=await loadDictionary(file);
      results.push({ext,lastModified:file.lastModified,name:file.name,meaning:(await dictionary.lookup('bank'))?.meaning});
    }
    return results;
  });
  for(const row of restored){assert.equal(row.lastModified,12345);assert.equal(row.name,`sample-dictionary.${row.ext}`);assert.match(row.meaning,/河岸|银行/);}
  const ordering=await page.evaluate(async()=>{
    const storage=await import('/dictionary-storage.mjs');
    await Promise.all([storage.saveDictionary('race',new File(['{}'],'old.json')),storage.removeSavedDictionary('race'),storage.saveDictionary('race',new File(['{}'],'new.json'))]);
    const latest=(await storage.readSavedDictionary('race')).name;
    await Promise.all([storage.saveDictionary('race',new File(['{}'],'pending.json')),storage.removeSavedDictionary('race')]);
    return {latest,cleared:await storage.readSavedDictionary('race')===null,isolated:!!await storage.readSavedDictionary('A-mdx')};
  });
  assert.deepEqual(ordering,{latest:'new.json',cleared:true,isolated:true});
  const invalid=await page.evaluate(async()=>{
    const storage=await import('/dictionary-storage.mjs');
    const open=()=>new Promise(resolve=>{const r=indexedDB.open('transight-dictionaries',1);r.onsuccess=()=>resolve(r.result);});
    const db=await open();await new Promise(resolve=>{const tx=db.transaction('dictionaries','readwrite');tx.objectStore('dictionaries').put({owner:'future',schema:99,name:'future.mdx',blob:new Blob(['data'])});tx.oncomplete=resolve;});db.close();
    let rejected=false;try{await storage.readSavedDictionary('future');}catch{rejected=true;}
    const check=await open();const stillThere=await new Promise(resolve=>{const tx=check.transaction('dictionaries'),r=tx.objectStore('dictionaries').get('future');r.onsuccess=()=>resolve(r.result?.schema===99);});check.close();
    return {rejected,stillThere,existing:!!await storage.readSavedDictionary('A-json')};
  });
  assert.deepEqual(invalid,{rejected:true,stillThere:true,existing:true});
  const races=await page.evaluate(async()=>{
    const {usePersistedDictionary}=await import('/use-persisted-dictionary.mjs'),{createHookRenderer}=await import('/react-fixture.mjs');
    const check=(condition,message)=>{if(!condition)throw Error(message);};
    const flush=async()=>{for(let n=0;n<20;n++)await Promise.resolve();};
    const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
    const file=name=>new File(['{}'],name+'.json'),dict=name=>({name,lookup:async()=>({meaning:name})});
    // A delayed restore can neither overwrite a user import nor delete stored files.
    const readGate=deferred(),saved=[],removed=[],dependencies={read:()=>readGate.promise,load:async f=>dict(f.name),save:async(owner,f)=>saved.push([owner,f.name]),remove:async owner=>removed.push(owner)};
    const first=createHookRenderer(usePersistedDictionary,['A',dependencies]);
    check(first.value.phase==='restoring','Restore must be visible');
    await first.value.importFile(file('new'));await flush();readGate.resolve(file('old'));await flush();
    check(first.value.dictionary.name==='new.json','Delayed restore replaced imported dictionary');check(saved.length===1&&removed.length===0,'Hydration mutated storage');
    first.unmount();
    // Account change hides the old account before any effect or read completes.
    const a=deferred(),b=deferred(),accountDeps={...dependencies,read:owner=>owner==='A'?a.promise:b.promise};
    const account=createHookRenderer(usePersistedDictionary,['A',accountDeps]);a.resolve(file('account-A'));await flush();
    account.setProps('B',accountDeps);check(account.value.dictionary===null&&account.value.busy,'Account A was shown to account B');
    b.resolve(file('account-B'));await flush();check(account.value.dictionary.name==='account-B.json','Account B did not restore');account.unmount();
    // Import that finishes after choosing built-in must not be persisted.
    const parseGate=deferred(),writes=[],deletions=[],cancelDeps={read:async()=>null,load:()=>parseGate.promise,save:async(...args)=>writes.push(args),remove:async owner=>deletions.push(owner)};
    const cancel=createHookRenderer(usePersistedDictionary,['A',cancelDeps]);await flush();
    const importing=cancel.value.importFile(file('late'));await flush();await cancel.value.useBuiltIn();await flush();parseGate.resolve(dict('late'));await importing;await flush();
    check(cancel.value.dictionary===null&&!cancel.value.busy&&writes.length===0&&deletions.length===1,'Built-in choice lost to delayed import');cancel.unmount();
    // Latest import wins even when files finish parsing in reverse order.
    const old=deferred(),latest=deferred(),raceWrites=[],raceDeps={read:async()=>null,load:f=>f.name==='old.json'?old.promise:latest.promise,save:async(owner,f)=>raceWrites.push(f.name),remove:async()=>{}};
    const race=createHookRenderer(usePersistedDictionary,['A',raceDeps]);await flush();const oldImport=race.value.importFile(file('old'));await flush();const latestImport=race.value.importFile(file('latest'));latest.resolve(dict('latest'));await latestImport;await flush();old.resolve(dict('old'));await oldImport;await flush();
    check(race.value.dictionary.name==='latest'&&raceWrites.join(',')==='latest.json','Stale import persisted');race.unmount();
    // Quota failures retain a usable session dictionary and explain persistence loss.
    const quotaDeps={read:async()=>null,load:async()=>dict('usable'),save:async()=>{throw new DOMException('full','QuotaExceededError');},remove:async()=>{throw Error('storage unavailable');}};
    const quota=createHookRenderer(usePersistedDictionary,['A',quotaDeps]);await flush();await quota.value.importFile(file('quota'));await flush();
    check(quota.value.dictionary.name==='usable'&&!quota.value.saved&&quota.value.error.includes('存储空间不足'),'Quota error lost usable dictionary or was hidden');
    await quota.value.useBuiltIn();await flush();check(quota.value.dictionary.name==='usable'&&quota.value.error.includes('未能切换'),'Failed delete incorrectly claimed built-in selection');quota.unmount();
    // A failed read/parse must preserve the file and allow a user-initiated retry.
    let reads=0,deletes=0;const retryDeps={read:async()=>{reads++;if(reads===1)throw Error('temporary');return file('recovered');},load:async f=>dict(f.name),save:async()=>{},remove:async()=>{deletes++;}};
    const retry=createHookRenderer(usePersistedDictionary,['A',retryDeps]);await flush();check(retry.value.error.includes('原文件仍保留')&&deletes===0,'Restore error deleted storage');retry.value.retry();await flush();check(retry.value.dictionary.name==='recovered.json'&&retry.value.error==='','Retry failed');retry.unmount();
    // An old account import cannot save after that account has been left.
    const abandoned=deferred(),leaked=[];const leaveDeps={read:async()=>null,load:()=>abandoned.promise,save:async(...args)=>leaked.push(args),remove:async()=>{}};
    const leave=createHookRenderer(usePersistedDictionary,['A',leaveDeps]);await flush();const abandonedImport=leave.value.importFile(file('private'));leave.setProps('B',leaveDeps);await flush();abandoned.resolve(dict('private'));await abandonedImport;await flush();check(leave.value.dictionary===null&&leaked.length===0,'Old account import escaped isolation');leave.unmount();
    const closedGate=deferred(),closed=createHookRenderer(usePersistedDictionary,['A',{...dependencies,read:()=>closedGate.promise}]);closed.unmount();const renders=closed.renders;closedGate.resolve(file('closed'));await flush();check(closed.renders===renders,'Unmounted hook updated');
    return true;
  });
  assert.equal(races,true);
  const realHook=await page.evaluate(async()=>{
    const {usePersistedDictionary}=await import('/use-persisted-dictionary.mjs'),{createHookRenderer}=await import('/react-fixture.mjs'),storage=await import('/dictionary-storage.mjs');
    const hook=createHookRenderer(usePersistedDictionary,['A-mdx']);
    for(let n=0;n<300&&hook.value.busy;n++)await new Promise(resolve=>setTimeout(resolve,10));
    const meaning=(await hook.value.dictionary?.lookup('bank'))?.meaning,saved=hook.value.saved;
    await hook.value.useBuiltIn();await new Promise(resolve=>setTimeout(resolve,10));const cleared=hook.value.dictionary===null&&await storage.readSavedDictionary('A-mdx')===null;hook.unmount();
    return {meaning,saved,cleared};
  });
  assert.match(realHook.meaning,/河岸|银行/);assert.equal(realHook.saved,true);assert.equal(realHook.cleared,true);
  await page.reload();
  assert.equal(await page.evaluate(async()=>await (await import('/dictionary-storage.mjs')).readSavedDictionary('A-mdx')===null),true);
  console.log(JSON.stringify({passed:true,checks:'real IndexedDB MDX/CSV/JSON refresh restoration, original metadata, account isolation, commit ordering, explicit durable clear, forward-schema preservation, restore/import/account/unmount races, quota recovery, retry, real hook MDX lookup'}));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
