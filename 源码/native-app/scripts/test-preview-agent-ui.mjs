// Synthetic browser integration: real UI + IPC + loopback middleware, fake stdio
// provider only. No user profile, credentials, external network or model calls.
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';
import {PassThrough, Writable} from 'node:stream';
import {createServer} from 'vite';
import {previewAgentBridge} from './preview-agent-bridge.mjs';

const root=path.resolve(import.meta.dirname,'..');
const captures=path.resolve(root,'../../.impeccable/review/chatgpt-preview-20261127');
await mkdir(captures,{recursive:true});
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
const checks=[],calls=[],errors=[];
let authenticated=false,pendingLogin=null,pendingRequest=null,worker=null;
let requestMode='success';
const model={id:'gpt-synthetic-test',name:'GPT · 合成测试模型',vision:true,efforts:['low','medium','high']};

function fakeProcess(){
  const process=new EventEmitter();process.stdout=new PassThrough();process.killed=false;
  process.send=message=>process.stdout.write(JSON.stringify(message)+'\n');
  process.finish=(id,error=null)=>{process.send({id,event:{type:'finished',error}});process.send(error?{id,error}:{id,result:null});};
  let buffer='';
  process.stdin=new Writable({write(chunk,_encoding,done){
    buffer+=chunk.toString();let at;
    while((at=buffer.indexOf('\n'))>=0){const call=JSON.parse(buffer.slice(0,at));buffer=buffer.slice(at+1);calls.push(call);const {id,method,params}=call;
      switch(method){
        case 'agent-status': process.send({id,result:{installed:true,authenticated,models:authenticated?[model]:[]}});break;
        case 'agent-login': pendingLogin={id,requestId:params.requestId,process};process.send({id,event:{type:'link',url:'https://auth.openai.com/synthetic-login',code:null}});break;
        case 'agent-logout': authenticated=false;process.send({id,result:null});break;
        case 'cancel':
          if(pendingLogin?.requestId===params.requestId){process.finish(pendingLogin.id,'cancelled');pendingLogin=null;}
          if(pendingRequest?.requestId===params.requestId){process.finish(pendingRequest.id,'cancelled');pendingRequest=null;}
          process.send({id,result:null});break;
        case 'request': {
          process.send({id,event:{type:'started'}});
          process.send({id,event:{type:'headers',status:200,contentType:'text/event-stream',retryAfter:null,requestId:'synthetic-request'}});
          process.send({id,event:{type:'activity',kind:'summary',id:'summary:fixture:0',text:'Checking the supplied material.',operation:'append'}});
          process.send({id,event:{type:'chunk',bytes:[...Buffer.from('data: {"choices":[{"delta":{"content":"合成回答"}}]}\n\n')]}});
          if(requestMode==='interrupted'){setTimeout(()=>process.kill(),10);break;}
          if(requestMode==='waiting'){pendingRequest={id,requestId:params.requestId,process};break;}
          process.send({id,event:{type:'chunk',bytes:[...Buffer.from('data: [DONE]\n\n')]}});
          process.finish(id);break;
        }
        default: throw Error('Unexpected method '+method);
      }
    }
    done();
  }});
  process.kill=()=>{if(process.killed)return;process.killed=true;process.stdout.end();process.emit('exit',0);};
  process.stdin.on('finish',()=>process.kill());worker=process;return process;
}
const server=await createServer({root,configFile:path.join(root,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false},plugins:[
  previewAgentBridge({executable:path.resolve(root,'synthetic-only-never-launched.exe'),spawnProcess:fakeProcess}),
  {name:'preview-agent-ui-fixture',configureServer(s){s.middlewares.use('/agent-fixture',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/ai-connections.tsx"></script></body></html>');});}},
]});
let browser,page;
try{
  await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1360,height:860},hasTouch:true});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){errors.push('External request '+url.origin);return route.abort();}return route.continue();});
  await context.addInitScript(()=>{window.open=(...args)=>{window.__loginWindowArgs=args;return null;};});
  page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/agent-fixture');
  const dialog=page.getByRole('dialog',{name:'AI 连接',exact:true});await dialog.waitFor();
  assert.equal(await dialog.getByLabel('API Key',{exact:true}).isEnabled(),false);
  const availability=await page.evaluate(async()=>{const ipc=await import('/src/provider-ipc.ts');return {keys:ipc.supportsProviderKeyStorage(),chatgpt:ipc.supportsAgentConnections('codex'),kimi:ipc.supportsAgentConnections('kimi')};});
  assert.deepEqual(availability,{keys:false,chatgpt:true,kimi:false});checks.push('browser enables only ChatGPT; native key storage remains disabled');

  await dialog.getByLabel('连接',{exact:true}).selectOption('codex');
  await dialog.getByRole('button',{name:'登录 ChatGPT',exact:true}).click();
  await dialog.getByRole('button',{name:'打开登录页面',exact:true}).waitFor();
  assert.ok(pendingLogin);assert.equal(await page.evaluate(()=>window.__loginWindowArgs[0]),'https://auth.openai.com/synthetic-login');
  await page.screenshot({path:path.join(captures,'desktop-login.png')});
  await dialog.getByRole('button',{name:'取消登录',exact:true}).click();
  await dialog.getByText('已取消登录。',{exact:true}).waitFor();assert.equal(pendingLogin,null);checks.push('browser login URL and cancellation traverse real IPC and middleware');

  await dialog.getByRole('button',{name:'登录 ChatGPT',exact:true}).click();
  await dialog.getByRole('button',{name:'打开登录页面',exact:true}).waitFor();
  authenticated=true;pendingLogin.process.finish(pendingLogin.id);pendingLogin=null;
  await dialog.getByLabel('模型',{exact:true}).waitFor();
  await dialog.getByLabel('思考',{exact:true}).selectOption('high');
  await dialog.getByRole('button',{name:'使用此连接',exact:true}).click();
  await dialog.getByText('已选用 ChatGPT。',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>{const state=JSON.parse(localStorage.getItem('daguan:device-ai-connections:v2'));const active=state.connections.find(x=>x.id===state.active);return [active.kind,active.model,active.reasoningEffort,active.vision];}),['codex',model.id,'high',true]);
  await page.screenshot({path:path.join(captures,'desktop-connected.png')});checks.push('successful login loads actual catalog response and saves model, vision and effort');

  await page.setViewportSize({width:390,height:844});
  assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
  await page.screenshot({path:path.join(captures,'phone-connected.png')});checks.push('390px connection panel has no horizontal overflow');
  await dialog.getByLabel('连接',{exact:true}).selectOption('doubao');
  assert.equal(await dialog.getByLabel('API Key',{exact:true}).isEnabled(),false);
  await dialog.getByLabel('连接',{exact:true}).selectOption('codex');await dialog.getByLabel('模型',{exact:true}).waitFor();

  const executeRequest=()=>page.evaluate(async()=>{
    const ipc=await import('/src/provider-ipc.ts');const state=JSON.parse(localStorage.getItem('daguan:device-ai-connections:v2'));const connection=state.connections.find(x=>x.id===state.active);const events=[];
    try{await ipc.startProviderRequest(crypto.randomUUID(),{connection,model:connection.model,system:'Synthetic test only',prompt:'No external model',images:[],thinking:true,stream:true},event=>events.push(event));return {events,error:null};}catch(error){return {events,error:String(error)};}
  });
  const success=await executeRequest();assert.equal(success.error,null);assert.deepEqual(success.events.map(x=>x.type),['started','headers','activity','chunk','chunk','finished']);assert.equal(success.events.at(-1).error,null);assert.match(Buffer.from(success.events[3].bytes).toString(),/合成回答/);assert.equal(success.events[2].text,'Checking the supplied material.');checks.push('real stream decoder preserves public activity separately from UTF-8 answer and explicit terminal');

  requestMode='interrupted';const interrupted=await executeRequest();assert.equal(interrupted.error,'interrupted');assert.equal(interrupted.events.some(x=>x.type==='finished'&&!x.error),false);checks.push('worker disconnect rejects without false successful finished event');
  requestMode='waiting';
  const cancelled=await page.evaluate(async()=>{const ipc=await import('/src/provider-ipc.ts');const state=JSON.parse(localStorage.getItem('daguan:device-ai-connections:v2'));const connection=state.connections.find(x=>x.id===state.active);const events=[],requestId=crypto.randomUUID();try{await ipc.startProviderRequest(requestId,{connection,model:connection.model,system:'Synthetic test only',prompt:'Cancellation',images:[],thinking:true,stream:true},event=>{events.push(event);if(event.type==='chunk')void ipc.cancelProviderRequest(requestId);});return{events,error:null};}catch(error){return{events,error:String(error)};}});
  assert.equal(cancelled.error,'cancelled');assert.equal(cancelled.events.at(-1).type,'finished');assert.equal(cancelled.events.at(-1).error,'cancelled');checks.push('in-flight generation cancellation reaches provider and returns cancelled');

  await dialog.getByRole('button',{name:'退出登录',exact:true}).click();await dialog.getByRole('button',{name:'登录 ChatGPT',exact:true}).waitFor();assert.equal(authenticated,false);checks.push('logout returns the browser UI to signed-out state');
  assert.deepEqual(errors,[]);
  assert.equal(calls.some(c=>c.method.includes('key')),false);
  await writeFile(path.join(captures,'ui-report.json'),JSON.stringify({passed:true,checks,externalRequests:0,realModelCalls:0,methodCounts:Object.fromEntries([...new Set(calls.map(c=>c.method))].map(m=>[m,calls.filter(c=>c.method===m).length]))},null,2));
  console.log(`PASS ${checks.length} browser ChatGPT integration checks; no external requests or real model calls.`);
}catch(error){if(page)console.error(await page.locator('body').innerText());throw error;}finally{await browser?.close();await server.close();worker?.kill();}
