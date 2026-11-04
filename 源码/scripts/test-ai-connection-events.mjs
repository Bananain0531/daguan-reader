import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const code=ts.transpileModule(fs.readFileSync('lib/ai-connection-events.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const url='data:text/javascript;base64,'+Buffer.from(code).toString('base64');
const original={crypto:Object.getOwnPropertyDescriptor(globalThis,'crypto'),window:Object.getOwnPropertyDescriptor(globalThis,'window'),BroadcastChannel:Object.getOwnPropertyDescriptor(globalThis,'BroadcastChannel'),random:Math.random};
const channels=new Set(),messages=[];let randomCalls=0,changesA=0,changesB=0,changesOtherOwner=0;
class MockBroadcastChannel{
 constructor(name){this.name=name;this.closed=false;channels.add(this);}
 postMessage(message){messages.push(structuredClone(message));for(const peer of channels)if(peer!==this&&!peer.closed&&peer.name===this.name)peer.onmessage?.({data:structuredClone(message)});}
 close(){this.closed=true;channels.delete(this);}
}
function set(name,value){Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});}
try{
 set('crypto',{randomUUID(){throw Error('randomUUID is forbidden during Worker module evaluation');}});
 Math.random=()=>{throw Error('Math.random is forbidden during Worker module evaluation');};
 delete globalThis.window;set('BroadcastChannel',MockBroadcastChannel);
 const a=await import(url+'#tab-a');
 assert.equal(typeof a.notifyAIConnectionRevision,'function','ES module import must succeed when both random sources throw');
 a.notifyAIConnectionRevision('owner-a','server-revision');const stopServer=a.watchAIConnectionRevision('owner-a',()=>{throw Error('SSR must not subscribe');});stopServer();
 assert.equal(channels.size,0,'SSR calls must neither generate a sender ID nor open a channel');
 const b=await import(url+'#tab-b');
 set('window',{dispatchEvent(){}});set('crypto',{randomUUID(){return 'browser-tab-'+(++randomCalls);}});Math.random=original.random;
 const stopA=a.watchAIConnectionRevision('owner-a',()=>changesA++),stopB=b.watchAIConnectionRevision('owner-a',()=>changesB++),stopOther=a.watchAIConnectionRevision('owner-b',()=>changesOtherOwner++);
 assert.equal(randomCalls,2,'Each browser tab creates one lazy ID and reuses it for every owner');
 a.notifyAIConnectionRevision('owner-a','revision-1');assert.equal(changesA,0,'A tab must ignore its own notification');assert.equal(changesB,1,'Another tab of the same owner must refresh');assert.equal(changesOtherOwner,0,'Different owners must remain isolated');
 b.notifyAIConnectionRevision('owner-a','revision-2');assert.equal(changesA,1);assert.equal(changesB,1);assert.equal(randomCalls,2,'Notifications must reuse the sender identity created by the watcher');
 assert.notEqual(messages[0].senderId,messages[1].senderId);assert.deepEqual(Object.keys(messages[0]).sort(),['kind','revision','senderId'],'Credentials and endpoints must stay off the channel');
 const foreign=new MockBroadcastChannel('transight-ai-provider:owner-a');foreign.postMessage({kind:'other',revision:'revision-3',senderId:'foreign'});foreign.postMessage({kind:'changed',revision:7,senderId:'foreign'});foreign.postMessage({kind:'changed',revision:'x'.repeat(161),senderId:'foreign'});assert.equal(changesA,1);assert.equal(changesB,1);
 stopA();foreign.postMessage({kind:'changed',revision:'revision-4',senderId:'foreign'});assert.equal(changesA,1,'Unsubscribing must stop updates');assert.equal(changesB,2);stopB();stopOther();foreign.close();assert.equal(channels.size,0);
 console.log('PASS AI connection events: no module-scope randomness, SSR no-op, lazy tab identity, own/foreign notifications, owner isolation, payload validation and unsubscribe.');
}finally{
 Math.random=original.random;for(const name of ['crypto','window','BroadcastChannel']){if(original[name])Object.defineProperty(globalThis,name,original[name]);else delete globalThis[name];}
}
