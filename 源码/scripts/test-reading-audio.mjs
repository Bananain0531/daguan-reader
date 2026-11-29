import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'.sites-runtime/reading-audio-tests');fs.mkdirSync(out,{recursive:true});
const code=ts.transpileModule(fs.readFileSync(path.join(root,'lib/reading-audio.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;fs.writeFileSync(path.join(out,'audio.mjs'),code);
const {ReadingAudioController:Controller,READING_AUDIO_SCENES,READING_AUDIO_STORAGE_KEY}=await import(pathToFileURL(path.join(out,'audio.mjs')));
const checks=[];
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
class Param{value=0;ramps=[];cancelAndHoldAtTime(){}cancelScheduledValues(){}setValueAtTime(v){this.value=v;}linearRampToValueAtTime(v,t){this.value=v;this.ramps.push([v,t]);}}
class Node{connected=false;connect(){this.connected=true;}disconnect(){this.connected=false;}}
class Source extends Node{constructor(ctx){super();this.ctx=ctx;}onended=null;started=false;stopped=false;start(){if(this.ctx.failStart)throw Error('start failed');this.started=true;this.ctx.active++;this.ctx.peak=Math.max(this.ctx.peak,this.ctx.active);}stop(at){if(at>this.ctx.currentTime)return;if(this.started&&!this.stopped){this.stopped=true;this.ctx.active--;this.onended?.();}}}
class Context{state='suspended';currentTime=0;sampleRate=8000;destination={};active=0;peak=0;sources=[];gains=[];listeners=new Set();resumeCalls=0;pending=null;failResume=false;failStart=false;closeCalls=0;
 createGain(){const n=new Node();n.gain=new Param();this.gains.push(n);return n;}
 createBuffer(channels,length){const data=new Float32Array(length);return {getChannelData:()=>data};}
 createBufferSource(){const s=new Source(this);this.sources.push(s);return s;}
 addEventListener(_,fn){this.listeners.add(fn);}removeEventListener(_,fn){this.listeners.delete(fn);}
 stateTo(s){this.state=s;for(const f of [...this.listeners])f();}
 resume(){this.resumeCalls++;if(this.failResume)return Promise.reject(Error('policy'));if(this.pending)return this.pending.promise;this.stateTo('running');return Promise.resolve();}
 close(){this.closeCalls++;this.stateTo('closed');return Promise.resolve();}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function ready(c){for(let i=0;i<100&&c.getSnapshot().starting;i++)await tick();assert.equal(c.getSnapshot().starting,false);}
function setup({saved=null,legacy=null,loader,ctx}={}){let stored=saved;const contexts=[],requests=[],timers=new Map();let tid=0;const c=new Controller({storage:{getItem:key=>key===READING_AUDIO_STORAGE_KEY?stored:legacy,setItem:(key,v)=>{assert.equal(key,READING_AUDIO_STORAGE_KEY);stored=v;}},createContext:()=>{const context=ctx??new Context();contexts.push(context);return context;},loadBuffer:async(scene,context,signal)=>{requests.push({scene,context,signal});return loader?loader(scene,context,signal):{scene,length:5760000,duration:180};},schedule:(f,delay)=>{const id=++tid;timers.set(id,{f,delay});return id;},cancel:id=>timers.delete(id)});return {c,contexts,requests,timers,get stored(){return stored;},flush(delay=Infinity){for(const [id,t]of [...timers])if(t.delay<=delay){timers.delete(id);t.f();}}};}
{
 assert.deepEqual(READING_AUDIO_SCENES.map(s=>s.value),['rain','ocean','summer','fire','birds','stream','wind','dawn','tent','meadow']);
 const x=setup({legacy:JSON.stringify({tone:'pink',volume:32,playing:true})});assert.equal(x.contexts.length,0);assert.deepEqual(x.c.getSnapshot(),{scene:'rain',volume:32,playing:false,starting:false,error:''});assert.strictEqual(x.c.getSnapshot(),x.c.getSnapshot());x.c.setScene('summer');assert.equal(x.contexts.length,0);assert.equal(x.requests.length,0);assert.deepEqual(JSON.parse(x.stored),{scene:'summer',volume:32});const fresh=setup({saved:x.stored,legacy:'{"volume":91}'});assert.equal(fresh.c.getSnapshot().scene,'summer');assert.equal(fresh.c.getSnapshot().volume,32);assert.equal(fresh.c.getSnapshot().playing,false);assert.equal(fresh.c.getServerSnapshot().scene,'rain');x.c.dispose();fresh.c.dispose();checks.push('Ten natural scenes, lazy loading, stable SSR snapshots, v1 volume migration and v2 precedence');
}
{
 const x=setup();await x.c.play();const ctx=x.contexts[0];assert.equal(ctx.active,1);assert.equal(ctx.gains.at(-1).gain.ramps.at(-1)[1],.8);await x.c.play();assert.equal(x.requests.length,1);
 for(let i=0;i<32;i++){x.c.setScene(['ocean','summer','fire','rain'][i%4]);await ready(x.c);assert.equal(ctx.active,2);x.flush(900);assert.equal(ctx.active,1);}
 assert(ctx.peak<=2);assert.equal(x.c.getSnapshot().scene,'rain');x.c.pause();await x.c.play();x.flush(900);assert.equal(ctx.closeCalls,0);assert.equal(ctx.active,1);x.c.pause();x.flush(900);assert.equal(ctx.closeCalls,1);assert.equal(ctx.active,0);await x.c.play();assert.equal(x.contexts.length,2);x.c.dispose();assert(x.contexts.every(c=>c.active===0&&c.closeCalls===1&&c.gains.every(n=>!n.connected)));checks.push('Repeated scene crossfades, one active source after fade, bounded voices, canceled idle close and hardware release');
}
{
 const loads=[];const x=setup({loader:scene=>{const d=deferred();loads.push({scene,...d});return d.promise;}});const first=x.c.play();await tick();x.c.setScene('ocean');await tick();x.c.setScene('summer');await tick();assert.equal(loads.length,3);loads[2].resolve({scene:'summer'});await ready(x.c);loads[0].resolve({scene:'rain'});loads[1].resolve({scene:'ocean'});await first;await tick();const ctx=x.contexts[0];assert.equal(ctx.active,1);assert.equal(ctx.sources.at(-1).buffer.scene,'summer');assert(x.requests.slice(0,2).every(r=>r.signal.aborted));x.c.setScene('rain');await tick();assert.equal(loads.length,4,'stale rain decoding was not cached');x.c.pause();await tick();loads[3].resolve({scene:'rain'});await tick();x.flush(900);assert.equal(ctx.active,0);assert.equal(x.c.getSnapshot().playing,false);x.c.dispose();checks.push('Out-of-order fetch/decode results cannot play, update state or enter the decoded cache');
}
{
 const wait=deferred(),ctx=new Context();ctx.pending=wait;const loading=deferred();const x=setup({ctx,loader:()=>loading.promise});const first=x.c.play();await tick();x.c.pause();await first;assert.equal(x.c.getSnapshot().starting,false);assert.equal(ctx.active,0);x.flush(900);assert.equal(ctx.closeCalls,1);loading.resolve({scene:'rain'});wait.resolve();await tick();assert.equal(ctx.active,0);x.c.dispose();checks.push('Pause settles loading immediately even when resume and decoder ignore cancellation');
}
{
 let fail=false;const x=setup({loader:async scene=>{if(fail)throw Error('missing file');return {scene};}});await x.c.play();fail=true;x.c.setScene('fire');await ready(x.c);assert.equal(x.c.getSnapshot().scene,'rain');assert.equal(x.c.getSnapshot().playing,true);assert(x.c.getSnapshot().error);assert.equal(x.contexts[0].active,1);fail=false;x.c.setScene('fire');await ready(x.c);assert.equal(x.c.getSnapshot().scene,'fire');assert.equal(x.c.getSnapshot().error,'');x.c.dispose();checks.push('Switch failure keeps the old sound, restores its scene label, and supports retry');
}
{
 const x=setup({loader:()=>new Promise(()=>{})});const pending=x.c.play();await tick();x.flush(15000);await pending;assert.equal(x.c.getSnapshot().starting,false);assert.equal(x.c.getSnapshot().playing,false);assert(x.c.getSnapshot().error);assert.equal(x.contexts[0].closeCalls,1);x.c.dispose();checks.push('A timed-out or unresponsive audio load leaves a retryable state and closes its context');
}
{
 const x=setup();await x.c.play();const ctx=x.contexts[0];ctx.stateTo('suspended');await tick();assert.equal(ctx.active,0);assert.equal(x.c.getSnapshot().playing,false);ctx.stateTo('running');assert.equal(ctx.active,0);await x.c.play();assert.equal(ctx.active,1);x.c.dispose();const wait=deferred();const y=setup({loader:()=>wait.promise});const p=y.c.play();await tick();y.contexts[0].stateTo('suspended');await p;wait.resolve({scene:'rain'});await tick();assert.equal(y.contexts[0].active,0);assert.equal(y.c.getSnapshot().starting,false);y.c.dispose();checks.push('System interruption during playback or loading never auto-resumes');
}
{
 const ctx=new Context();ctx.failResume=true;const x=setup({ctx});await x.c.play();assert(x.c.getSnapshot().error);assert.equal(ctx.active,0);x.c.dispose();const broken=new Context();broken.failStart=true;const y=setup({ctx:broken});await y.c.play();assert.equal(broken.active,0);assert(broken.sources.every(s=>!s.connected));assert(y.c.getSnapshot().error);y.c.dispose();checks.push('Resume denial and source failure report errors without leaving connected sources');
}
{
 for(const saved of ['bad','null','[]','{"scene":"bad","volume":"loud"}']){const x=setup({saved});assert.equal(x.c.getSnapshot().scene,'rain');assert.equal(x.c.getSnapshot().volume,25);x.c.dispose();}
 const c=new Controller({storage:{getItem(){throw Error('blocked');},setItem(){throw Error('quota');}},createContext:()=>new Context(),loadBuffer:async scene=>({scene})});c.setVolume(400);assert.equal(c.getSnapshot().volume,100);c.setVolume(-1);assert.equal(c.getSnapshot().volume,0);c.setVolume(NaN);assert.equal(c.getSnapshot().volume,0);await c.play();assert(c.getSnapshot().playing);c.dispose();checks.push('Invalid preferences, failed storage and level clamping do not prevent playback');
}
{
 const x=setup();await x.c.play();x.c.setScene('ocean');await ready(x.c);const ctx=x.contexts[0];const retiring=ctx.sources[0];
 x.c.setScene('summer');await tick();x.c.setScene('wind');await tick();assert.equal(ctx.active,2);assert.equal(retiring.stopped,false);assert.equal(x.c.getSnapshot().starting,true);
 x.flush(900);await ready(x.c);assert.equal(x.c.getSnapshot().scene,'wind');assert.equal(ctx.active,2);assert.equal(ctx.sources.length,3);assert.equal(ctx.sources.at(-1).buffer.scene,'wind');
 x.flush(900);assert.equal(ctx.active,1);x.c.setScene('birds');await ready(x.c);x.c.setScene('stream');await tick();x.c.pause();await tick();assert.equal(x.c.getSnapshot().starting,false);x.flush(900);assert.equal(ctx.active,0);x.c.dispose();
 checks.push('Rapid changes keep the old fade intact, coalesce to the latest scene, and cancel queued playback on pause');
}
{
 const originalFetch=globalThis.fetch,ctx=new Context(),decodes=[];let decoding=0,maximum=0;
 globalThis.fetch=async url=>({ok:true,arrayBuffer:async()=>new Uint8Array([String(url).includes('meadow')?10:1]).buffer});
 ctx.decodeAudioData=async bytes=>{decoding++;maximum=Math.max(maximum,decoding);const d=deferred();decodes.push({...d,id:new Uint8Array(bytes)[0]});try{return await d.promise;}finally{decoding--;}};
 const c=new Controller({storage:null,createContext:()=>ctx});
 try{
  const first=c.play();await tick();assert.equal(decodes.length,1);
  c.setScene('fire');await tick();c.setScene('dawn');await tick();c.setScene('meadow');await tick();assert.equal(decodes.length,1);
  decodes[0].resolve({length:5760000,duration:180,scene:'rain'});await first;await tick();assert.equal(decodes.length,2);assert.equal(decodes[1].id,10);
  decodes[1].resolve({length:5760000,duration:180,scene:'meadow'});await ready(c);assert.equal(maximum,1);assert.equal(c.getSnapshot().scene,'meadow');assert.equal(ctx.active,1);assert.equal(ctx.sources.at(-1).buffer.scene,'meadow');
 }finally{c.dispose();globalThis.fetch=originalFetch;}
 checks.push('Long recording decodes run serially; canceled queued scenes never decode or start');
}
{
 const originalFetch=globalThis.fetch,contexts=[],timers=new Map();let tid=0;
 globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(1)});
 const c=new Controller({storage:null,createContext:()=>{const ctx=new Context();ctx.decodeAudioData=contexts.length?async()=>({length:5760000,duration:180}):()=>new Promise(()=>{});contexts.push(ctx);return ctx;},schedule:(f,delay)=>{const id=++tid;timers.set(id,{f,delay});return id;},cancel:id=>timers.delete(id)});
 try{const first=c.play();await tick();c.pause();await first;for(const [id,t]of [...timers])if(t.delay<1000){timers.delete(id);t.f();}assert.equal(contexts[0].state,'closed');await c.play();assert.equal(contexts.length,2);assert.equal(contexts[1].active,1);}finally{c.dispose();globalThis.fetch=originalFetch;}
 checks.push('An unresponsive decoder from a closed context cannot block a fresh playback context');
}
console.log('PASS '+checks.length+' natural ambience groups\n'+checks.join('\n'));
