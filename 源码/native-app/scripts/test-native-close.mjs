// Renderer close/save protocol only. No OS window, user data or real IPC is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const here=path.resolve(import.meta.dirname,'..');
const output=path.join(here,'.native-test','close');
fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const result=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace("from '@tauri-apps/api/core'","from './close-ipc.mjs'")
    .replace("from '@reader/lib/reader-save-lifecycle'","from './reader-save-lifecycle.mjs'");
  fs.writeFileSync(path.join(output,name+'.mjs'),result);
}
compile(path.resolve(here,'../reader-source/lib/reader-save-lifecycle.ts'),'reader-save-lifecycle');
compile(path.join(here,'src/close-guard.ts'),'close-guard');
fs.writeFileSync(path.join(output,'close-ipc.mjs'),'export const invoke=(command,args)=>globalThis.__CLOSE_INVOKE__(command,args);');
const lifecycle=await import(pathToFileURL(path.join(output,'reader-save-lifecycle.mjs')));
const {createNativeCloseGuard,installNativeCloseGuard,NATIVE_CLOSE_REQUESTED}=await import(pathToFileURL(path.join(output,'close-guard.mjs')));
const {registerReaderSaveBarrier,flushReaderSaveBarriers,createReaderSaveBarrier}=lifecycle;
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
async function until(predicate){for(let i=0;i<1000;i++){if(predicate())return;await new Promise(resolve=>setImmediate(resolve));}throw new Error('Protocol did not reach expected state');}
class Target extends EventTarget{
  listeners=new Set();
  addEventListener(type,listener,...rest){if(type===NATIVE_CLOSE_REQUESTED)this.listeners.add(listener);return super.addEventListener(type,listener,...rest);}
  removeEventListener(type,listener,...rest){if(type===NATIVE_CLOSE_REQUESTED)this.listeners.delete(listener);return super.removeEventListener(type,listener,...rest);}
  close(requestId){this.dispatchEvent(new CustomEvent(NATIVE_CLOSE_REQUESTED,{detail:{requestId}}));}
}
function port(target=new Target()){
  const calls=[],errors=[],saving=[];
  return{target,calls,errors,saving,flush:flushReaderSaveBarriers,reportError:message=>errors.push(message),setSaving:value=>saving.push(value),invoke:async(command,args)=>{calls.push({command,args});if(command==='native_close_ready')assert.equal(target.listeners.size,1,'listener must exist before native ready');return true;}};
}
const finishes=io=>io.calls.filter(call=>call.command==='native_close_finish').map(call=>call.args);

// Home has nothing pending; a busy reader still controls its own barriers.
assert.equal(await flushReaderSaveBarriers(),true);
{
  const order=[],before=deferred(),preferences=deferred(),sessions=deferred();
  let snapshot={owner:'owner-A',disabled:false,beforeNavigate:async()=>{order.push('before');await before.promise;return true;}};
  const unregister=registerReaderSaveBarrier(createReaderSaveBarrier(()=>snapshot,{preferences:async owner=>{order.push('preferences:'+owner);await preferences.promise;},sessions:async owner=>{order.push('sessions:'+owner);await sessions.promise;}}));
  const io=port(),guard=createNativeCloseGuard(io);await guard.ready;
  for(const invalid of [undefined,null,0,-1,1.5,NaN,Infinity,'12',Number.MAX_SAFE_INTEGER+1,{}])io.target.close(invalid);
  assert.equal(finishes(io).length,0);assert.deepEqual(order,[]);
  io.target.close(11);io.target.close(11);await until(()=>order.length===1);assert.equal(finishes(io).length,0);
  before.resolve();await until(()=>order.length===2);assert.equal(finishes(io).length,0);
  preferences.resolve();await until(()=>order.length===3);assert.equal(finishes(io).length,0);
  sessions.resolve();await guard.whenIdle();assert.deepEqual(order,['before','preferences:owner-A','sessions:owner-A']);assert.deepEqual(finishes(io),[{requestId:11,saved:true}]);assert.deepEqual(io.saving,[true,false]);
  io.target.close(11);await guard.whenIdle();assert.equal(finishes(io).length,1,'duplicate native ID must not save or ACK twice');
  guard.dispose();unregister();assert.equal(io.target.listeners.size,0);
}

{
  let snapshot={owner:'owner-A',disabled:true,beforeNavigate:async()=>{throw new Error('busy must not navigate');}};
  let preferences=0,sessions=0,failPreferences=false,failSessions=false;
  const unregister=registerReaderSaveBarrier(createReaderSaveBarrier(()=>snapshot,{preferences:async()=>{preferences++;if(failPreferences)throw new Error('preferences commit failed');},sessions:async()=>{sessions++;if(failSessions)throw new Error('session commit failed');}}));
  const io=port(),guard=createNativeCloseGuard(io);await guard.ready;
  io.target.close(21);await guard.whenIdle();assert.equal(finishes(io).at(-1).saved,false);assert.equal(preferences,0);assert.equal(sessions,0);assert.match(io.errors.at(-1),/正在导入/);assert.equal(io.saving.at(-1),false);
  snapshot={owner:'owner-B',disabled:false,beforeNavigate:async()=>false};io.target.close(22);await guard.whenIdle();assert.equal(finishes(io).at(-1).saved,false);assert.equal(preferences,0);
  snapshot={owner:'owner-B',disabled:false,beforeNavigate:async()=>true};failPreferences=true;io.target.close(23);await guard.whenIdle();assert.equal(finishes(io).at(-1).saved,false);assert.equal(sessions,0);assert.match(io.errors.at(-1),/preferences commit failed/);
  failPreferences=false;failSessions=true;io.target.close(24);await guard.whenIdle();assert.equal(finishes(io).at(-1).saved,false);assert.match(io.errors.at(-1),/session commit failed/);
  failSessions=false;snapshot={owner:'owner-B',disabled:false,beforeNavigate:async()=>{snapshot={...snapshot,owner:'owner-C'};return true;}};io.target.close(25);await guard.whenIdle();assert.equal(finishes(io).at(-1).saved,false);assert.match(io.errors.at(-1),/资料空间已切换/);
  snapshot={owner:'owner-C',disabled:false,beforeNavigate:async()=>true};io.target.close(26);await guard.whenIdle();assert.equal(finishes(io).at(-1).saved,true);assert.equal(io.saving.at(-1),false);guard.dispose();unregister();
}

{
  const gate=deferred();let calls=0;
  const unregister=registerReaderSaveBarrier(async()=>{calls++;await gate.promise;return true;});
  const first=flushReaderSaveBarriers(),second=flushReaderSaveBarriers();assert.equal(first,second,'concurrent flushes share one completion barrier');await until(()=>calls===1);
  const removeNew=registerReaderSaveBarrier(()=>true);gate.resolve();assert.equal(await first,false,'newly mounted reader invalidates old save snapshot');assert.equal(await flushReaderSaveBarriers(),true);unregister();removeNew();
  let identicalCalls=0;const same=()=>{identicalCalls++;return true;};const a=registerReaderSaveBarrier(same),b=registerReaderSaveBarrier(same);a();a();assert.equal(await flushReaderSaveBarriers(),true);assert.equal(identicalCalls,1,'unregistering one owner cannot remove another registration');b();
}

{
  const io=port();io.invoke=async(command,args)=>{io.calls.push({command,args});if(command==='native_close_finish')throw new Error('IPC acknowledgement lost');return true;};
  const guard=createNativeCloseGuard(io);await guard.ready;io.target.close(31);await guard.whenIdle();assert.deepEqual(finishes(io),[{requestId:31,saved:true}]);assert.match(io.errors.at(-1),/保存确认未能送达/);assert.deepEqual(io.saving,[true,false]);assert(!io.calls.some(call=>/force|destroy|window.*close/.test(call.command)));guard.dispose();
  const missing=port();missing.invoke=async()=>{throw new Error('not ready');};const failed=createNativeCloseGuard(missing);await failed.ready;assert.match(missing.errors.at(-1),/尚未准备完成/);failed.dispose();
}

{
  const io=port(),gate=deferred();let started=0;
  io.flush=async()=>{started++;if(started===1)await gate.promise;return true;};const guard=createNativeCloseGuard(io);await guard.ready;
  io.target.close(35);io.target.close(36);io.target.close(36);assert.equal(started,1);assert.equal(finishes(io).length,0);gate.resolve();await guard.whenIdle();assert.equal(started,2);assert.deepEqual(finishes(io),[{requestId:35,saved:true},{requestId:36,saved:true}]);guard.dispose();
}

// Verify the real default wiring restores readonly state and creates a visible
// page alert on save failure. Browser preview must not install native handlers.
{
  const window=new Target();let notice;const root={inert:false};
  globalThis.window=window;
  globalThis.document={documentElement:{dataset:{}},getElementById:id=>id==='root'?root:null,querySelector:()=>notice||null,createElement:()=>({dataset:{},style:{},setAttribute(name,value){this[name]=value;},remove(){notice=undefined;}}),body:{append(element){notice=element;}}};
  installNativeCloseGuard();assert.equal(window.listeners.size,0);
  window.__TAURI_INTERNALS__={};const gate=deferred(),calls=[];
  globalThis.__CLOSE_INVOKE__=async(command,args)=>{calls.push({command,args});return true;};
  const unregister=registerReaderSaveBarrier(async()=>{await gate.promise;throw new Error('synthetic disk unavailable');});
  installNativeCloseGuard();installNativeCloseGuard();assert.equal(window.listeners.size,1);await until(()=>calls.some(call=>call.command==='native_close_ready'));
  window.close(41);assert.equal(root.inert,true);assert.equal(document.documentElement.dataset.nativeClosing,'true');gate.resolve();await until(()=>calls.some(call=>call.command==='native_close_finish'));
  await until(()=>root.inert===false);assert.equal(calls.at(-1).args.saved,false);assert.equal(notice.role,'alert');assert.match(notice.textContent,/synthetic disk unavailable/);assert.equal(document.documentElement.dataset.nativeClosing,undefined);unregister();
  globalThis.__CLOSE_INVOKE__=async(command,args)=>{calls.push({command,args});if(command==='native_close_finish')throw new Error('synthetic acknowledgement lost');return true;};window.close(42);assert.equal(root.inert,true);await until(()=>calls.some(call=>call.command==='native_close_finish'&&call.args?.requestId===42));await until(()=>root.inert===false);assert.match(notice.textContent,/保存确认未能送达/);assert.equal(document.documentElement.dataset.nativeClosing,undefined);
}
console.log('PASS native close/save protocol: listener-before-ready, committed barriers before ACK, busy/declined/failure keep-window, current owner, duplicate/coalesced requests, snapshot changes, IPC failure without force-close, readonly restoration and visible alert.');
