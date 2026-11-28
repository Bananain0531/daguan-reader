// Actual Rust helper + synthetic official-CLI-shaped child. No real identity or model calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
const executable=process.argv[2];if(!executable)throw new Error('Pass built preview-agent executable');
const test=fs.mkdtempSync(path.join(os.tmpdir(),'reader-kimi-stdio-')),bin=path.join(test,'bin'),shim=path.join(test,'shim'),local=path.join(test,'local'),profile=path.join(test,'user'),control=path.join(test,'control.json'),log=path.join(test,'calls.ndjson');
for(const dir of [bin,shim,local,profile,path.join(shim,'node_modules/@moonshot-ai/kimi-code/dist')])fs.mkdirSync(dir,{recursive:true});
fs.copyFileSync(executable,path.join(bin,'helper.exe'));fs.writeFileSync(control,JSON.stringify({loginDelay:15}));
const sentinel=path.join(profile,'.kimi-code/auth.json');fs.mkdirSync(path.dirname(sentinel),{recursive:true});fs.writeFileSync(sentinel,'unrelated identity sentinel');
fs.writeFileSync(path.join(shim,'node_modules/@moonshot-ai/kimi-code/dist/main.mjs'),String.raw`
import fs from 'node:fs';import path from 'node:path';import {createInterface} from 'node:readline';
const home=process.env.KIMI_CODE_HOME,log=process.env.READER_KIMI_FIXTURE_LOG,control=process.env.READER_KIMI_FIXTURE_CONTROL;const state=()=>JSON.parse(fs.readFileSync(control,'utf8'));
if(!home?.endsWith(path.join('com.transight.reader.preview20261127','reader-agents','kimi')))process.exit(92);
const auth=path.join(home,'synthetic-auth');fs.appendFileSync(log,JSON.stringify({argv:process.argv.slice(2),home,cwd:process.cwd(),scrubbed:['OPENAI_API_KEY','OPENAI_BASE_URL','KIMI_CODE_BASE_URL','KIMI_CODE_OAUTH_HOST','KIMI_MODEL_NAME','KIMI_CODE_CUSTOM_HEADERS'].every(k=>!process.env[k])})+'\n');
if(process.argv[2]==='login') {process.stderr.write('Opening browser for Kimi device login: https://auth.kimi.com/device?synthetic=1\nIf the browser did not open, paste the URL above and enter code: TEST-1234\n');setTimeout(()=>{fs.writeFileSync(auth,'fixture');process.exit(0)},state().loginDelay);}
else if(process.argv[2]==='acp') {
 const agent=fs.readFileSync(path.join(process.cwd(),'.kimi-code/agents/agent.md'),'utf8');if(!agent.includes('tools: []')||!agent.includes('subagents: []'))process.exit(93);
 let model='kimi-fixture-a',thinking='default';const send=v=>process.stdout.write(JSON.stringify(v)+'\n');
 const config=()=>[{id:'model',currentValue:model,options:[{value:'kimi-fixture-a',name:'Kimi fixture A'},{value:'kimi-fixture-b',name:'Kimi fixture B'}]},{id:'thinking',currentValue:thinking,options:model==='kimi-fixture-b'?[{value:'high'}]:[{value:'off'},{value:'medium'}]}];
 createInterface({input:process.stdin}).on('line',line=>{const q=JSON.parse(line);fs.appendFileSync(log,JSON.stringify(q)+'\n');const ok=result=>send({jsonrpc:'2.0',id:q.id,result});
 if(q.method==='initialize')return ok({protocolVersion:1,authMethods:[{id:'login'}],agentCapabilities:{promptCapabilities:{image:true},auth:{logout:{}}}});
 if(q.method==='logout'){fs.rmSync(auth,{force:true});return ok({});}
 if(q.method==='session/new'){if(!fs.existsSync(auth))return send({jsonrpc:'2.0',id:q.id,error:{code:-32000,message:'auth required'}});return ok({sessionId:'fixture-session',configOptions:config()});}
 if(q.method==='session/set_config_option'){if(q.params.configId==='model')model=q.params.value;if(q.params.configId==='thinking')thinking=q.params.value;return ok({configOptions:config()});}
 if(q.method==='session/prompt'){
  const finish=()=>{send({method:'session/update',params:{sessionId:'other-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'wrong session'}}}});send({method:'session/update',params:{sessionId:'fixture-session',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'private reasoning'}}}});send({method:'session/update',params:{sessionId:'fixture-session',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify({primary:'synthetic response',model,thinking})}}}});ok({stopReason:'end_turn'});};
  if(q.params.prompt.some(p=>p.text?.includes('delay-fixture')))setTimeout(finish,4000);else finish();return;
 }
 if(q.method==='session/delete')return ok({});if(q.method)return send({jsonrpc:'2.0',id:q.id,error:{code:-32601}});
 });
}else process.exit(94);
`);
const env={...process.env,PATH:shim+path.delimiter+path.dirname(process.execPath),USERPROFILE:profile,APPDATA:path.join(test,'roaming'),LOCALAPPDATA:local,READER_KIMI_FIXTURE_LOG:log,READER_KIMI_FIXTURE_CONTROL:control,OPENAI_API_KEY:'synthetic-unrelated-key',KIMI_CODE_BASE_URL:'https://must-not-inherit.invalid'};
const child=spawn(path.join(bin,'helper.exe'),[],{env,stdio:['pipe','pipe','pipe'],windowsHide:true});const pending=new Map(),events=new Map(),checks=[];let stderr='';child.stderr.on('data',v=>stderr+=v.toString());
createInterface({input:child.stdout}).on('line',line=>{const value=JSON.parse(line);if(value.event){events.get(value.id)?.push(value.event);return;}const item=pending.get(value.id);if(item){pending.delete(value.id);clearTimeout(item.timer);item.resolve(value);}});
const call=(method,params)=>{const id=randomUUID();events.set(id,[]);const promise=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(new Error('stdio timeout '+method));},12000);pending.set(id,{resolve,reject,timer});});child.stdin.write(JSON.stringify({id,method,params})+'\n');return {id,promise};};
const rpc=async(method,params)=>(await call(method,params).promise);
const readLog=()=>fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);const pause=ms=>new Promise(r=>setTimeout(r,ms));
const body=prompt=>({connection:{id:'kimi',kind:'kimi',name:'Kimi Code',endpoint:'',model:'kimi-fixture-b',vision:true,jsonMode:false,reasoningEffort:'high'},model:'kimi-fixture-b',system:'Synthetic test only',prompt,images:[],thinking:true,stream:true});
try{
let status=await rpc('agent-status',{kind:'kimi'});assert.deepEqual(status.result,{installed:true,authenticated:false,models:[]});checks.push('Kimi status reports signed-out instead of inheriting another identity');
const login=call('agent-login',{kind:'kimi',requestId:randomUUID()});assert.equal((await login.promise).result,null);const link=events.get(login.id).find(e=>e.type==='link');assert.equal(link.url,'https://auth.kimi.com/device?synthetic=1');assert.equal(link.code,'TEST-1234');checks.push('Official CLI stderr device link and code reach the bridge login event');
status=await rpc('agent-status',{kind:'kimi',model:'kimi-fixture-b'});assert.equal(status.result.authenticated,true);assert.equal(status.result.models.length,2);assert.deepEqual(status.result.models.find(m=>m.id==='kimi-fixture-b').efforts,['high']);assert.deepEqual(status.result.models.find(m=>m.id==='kimi-fixture-a').efforts,[]);checks.push('Selected Kimi model loads its own reported thinking options');
const request=call('request',{requestId:randomUUID(),body:body('Synthetic request')});assert.equal((await request.promise).result,null);const stream=events.get(request.id).filter(e=>e.type==='chunk').map(e=>Buffer.from(e.bytes).toString()).join('');assert.ok(stream.includes('synthetic response'));assert.ok(stream.includes('kimi-fixture-b'));assert.ok(stream.includes('high'));assert.ok(stream.includes('[DONE]'));assert.ok(!stream.includes('wrong session'));assert.ok(!stream.includes('private reasoning'));checks.push('Generation forwards model and effort, streams only its own answer and finishes once');
const imageBody=body('Synthetic image request');imageBody.images=[{context:'fake image',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'}];const image=await rpc('request',{requestId:randomUUID(),body:imageBody});assert.equal(image.result,null);assert.ok(readLog().some(q=>q.method==='session/prompt'&&q.params.prompt.some(p=>p.type==='image'&&p.mimeType==='image/png')));checks.push('Kimi image prompt stays attached through the official ACP content blocks');
const slowId=randomUUID(),slow=call('request',{requestId:slowId,body:body('delay-fixture')});for(let i=0;i<30&&!events.get(slow.id).some(e=>e.type==='activity'&&e.id==='thinking');i++)await pause(30);await rpc('cancel',{requestId:slowId});assert.equal((await slow.promise).error,'cancelled');assert.ok(!events.get(slow.id).some(e=>e.type==='chunk'&&Buffer.from(e.bytes).toString().includes('[DONE]')));checks.push('Cancellation terminates a Kimi request without a successful answer');
assert.equal((await rpc('agent-logout',{kind:'kimi'})).result,null);assert.equal((await rpc('agent-status',{kind:'kimi'})).result.authenticated,false);checks.push('Logout only clears the isolated Kimi identity');
fs.writeFileSync(control,JSON.stringify({loginDelay:4000}));const waitId=randomUUID(),wait=call('agent-login',{kind:'kimi',requestId:waitId});for(let i=0;i<30&&!events.get(wait.id).some(e=>e.type==='link');i++)await pause(30);await rpc('cancel',{requestId:waitId});assert.equal((await wait.promise).error,'cancelled');assert.equal((await rpc('agent-status',{kind:'kimi'})).result.authenticated,false);checks.push('Cancelled login does not mark the account authenticated');
assert.equal(fs.readFileSync(sentinel,'utf8'),'unrelated identity sentinel');const starts=readLog().filter(q=>q.home);assert.ok(starts.length>=8);assert.ok(starts.every(q=>q.home.startsWith(local)&&q.scrubbed));assert.equal(stderr,'');checks.push('All CLI children use the preview APP_ID and scrub provider overrides without reading user credentials');
const exited=once(child,'exit');child.stdin.end();assert.equal((await exited)[0],0);console.log(JSON.stringify({passed:true,cases:checks.length,checks,syntheticRoot:test,externalModelCalls:0,realCredentialReads:0}));
}catch(error){console.error('fixture:',test);throw error;}finally{for(const q of pending.values())clearTimeout(q.timer);if(child.exitCode===null)child.kill();}
