// Runs the actual completion lifecycle with synthetic IPC and in-memory ledger.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const compile=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const url=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const activityUrl=url(compile(await readFile(new URL('../../lib/local-assist/provider-activity.ts',import.meta.url),'utf8')));
const source=(await readFile(new URL('../../lib/local-assist/provider.ts',import.meta.url),'utf8')).replace(/^import[\s\S]*?;\r?\n/gm,'');
const prelude=`
import {createActivityReceiver} from ${JSON.stringify(activityUrl)};
const state={active:[],cancelled:[]}; export {state as fixture};
class AnalysisError extends Error {} class MissingAIKeyError extends Error {}
const usesPrivateDiskLibrary=()=>false,isAgentConnection=()=>true,providerAgentStatus=async()=>({authenticated:true}),providerKeyStatus=async()=>true;
const beginLedgerAttempt=async()=>{},settleLedgerAttempt=async()=>{},normalizeUsage=()=>null,modelSchema={safeParse:()=>({success:true})};
const startProviderRequest=async(id,body,receive)=>{state.active.push({id,body,receive});receive({type:'started'});receive({type:'headers',status:200,contentType:'text/event-stream',requestId:id});};
const cancelProviderRequest=async id=>{state.cancelled.push(id)};
`;
const {nativeCompletion,fixture}=await import(url(prelude+compile(source)));
const request={connection:{kind:'codex'},model:'synthetic',system:'Fixture',prompt:'Fixture',images:[],thinking:true,stream:true};
const options=onActivity=>({workspace:'fixture',settings:{},task:'fixture',logicalTaskId:'fixture',connection:request.connection,onActivity});
const event=text=>({type:'activity',kind:'summary',id:'summary:item:0',text,operation:'append'});
const finish=receive=>{receive({type:'chunk',bytes:[...Buffer.from('data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n')]});receive(event('late after DONE'));receive({type:'finished',error:null});};
const first=[];const response=await nativeCompletion(request,undefined,options(value=>first.push(value)));
const active=fixture.active.at(-1);active.receive(event('Public summary.'));finish(active.receive);
assert.match(await response.text(),/answer/);assert.deepEqual(first.map(x=>x.text),['Public summary.']);
const aborted=[],controller=new AbortController();const cancelled=await nativeCompletion(request,controller.signal,options(value=>aborted.push(value)));
const current=fixture.active.at(-1);current.receive(event('Before stop.'));controller.abort();current.receive(event('after stop'));current.receive({type:'finished',error:'cancelled'});
await assert.rejects(cancelled.text());assert.deepEqual(aborted.map(x=>x.text),['Before stop.']);assert.ok(fixture.cancelled.includes(current.id));
const released=[];const releaseResponse=await nativeCompletion(request,undefined,options(value=>released.push(value)));
const releaseJob=fixture.active.at(-1);await releaseResponse.body.cancel();releaseJob.receive(event('after reader release'));releaseJob.receive({type:'finished',error:'cancelled'});assert.deepEqual(released,[]);
const left=[],right=[];const leftResponse=await nativeCompletion(request,undefined,options(value=>left.push(value)));const leftJob=fixture.active.at(-1);
const rightResponse=await nativeCompletion(request,undefined,options(value=>right.push(value)));const rightJob=fixture.active.at(-1);
assert.notEqual(leftJob.id,rightJob.id);leftJob.receive(event('left'));rightJob.receive(event('right'));finish(leftJob.receive);finish(rightJob.receive);
await Promise.all([leftResponse.text(),rightResponse.text()]);assert.deepEqual(left.map(x=>x.text),['left']);assert.deepEqual(right.map(x=>x.text),['right']);
console.log(JSON.stringify({passed:true,cases:4,modelCalls:0,credentialReads:0}));
