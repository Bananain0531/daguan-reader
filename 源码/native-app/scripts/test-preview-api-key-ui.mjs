// Real settings UI -> provider IPC -> loopback bridge. Only the stdio worker is
// synthetic; its key store stays in memory. No provider executable or network.
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import {createServer} from 'vite';
import {previewAgentBridge} from './preview-agent-bridge.mjs';

const root=path.resolve(import.meta.dirname,'..');
const out=path.resolve(root,'../../.impeccable/review/preview-api-key-20261127');
const syntheticKey='synthetic-'+randomBytes(24).toString('hex');
const scrub=value=>String(value).split(syntheticKey).join('[synthetic key redacted]');
const checks=[],calls=[],errors=[],external=[],savedProfiles=new Set(),pending=new Map();
let requestMode='success',worker,browser,page,spawnCount=0;
const mark=name=>{checks.push(name);console.log('PASS '+name);};
function fakeProcess(executable,args,options){
 assert(executable.endsWith('synthetic-api-only-never-launched.exe'));
 assert.deepEqual(args,[]);assert.equal(options.windowsHide,true);assert.equal(options.shell,false);spawnCount++;
 const proc=new EventEmitter();proc.stdout=new PassThrough();proc.killed=false;
 proc.send=message=>proc.stdout.write(JSON.stringify(message)+'\n');
 proc.finish=(id,error=null)=>{proc.send({id,event:{type:'finished',error}});proc.send(error?{id,error}:{id,result:null});};
 let buffer='';
 proc.stdin=new Writable({write(chunk,_encoding,done){
  buffer+=chunk.toString();let at;
  while((at=buffer.indexOf('\n'))>=0){
   const call=JSON.parse(buffer.slice(0,at));buffer=buffer.slice(at+1);
   const {id,method,params}=call;
   // Never retain raw RPC params or a key in reports/logs.
   calls.push({method,profile:params.profile,requestId:params.requestId,
    ...(method==='request'?{model:params.body.model,connectionKind:params.body.connection?.kind,connectionId:params.body.connection?.id,hasConnection:!!params.body.connection}:{}),
    ...(method==='key-save'?{matchedSyntheticKey:params.key===syntheticKey}:{})});
   switch(method){
    case 'key-status':proc.send({id,result:savedProfiles.has(params.profile)});break;
    case 'key-save':
     if(params.key!==syntheticKey)proc.send({id,error:'invalid-key'});
     else{savedProfiles.add(params.profile);proc.send({id,result:null});}break;
    case 'key-remove':savedProfiles.delete(params.profile);proc.send({id,result:null});break;
    case 'balance':proc.send({id,result:{isAvailable:true,balanceInfos:[]}});break;
    case 'agent-status':proc.send({id,result:{installed:false,authenticated:false,models:[]}});break;
    case 'request':{
     const profile=params.body.connection?.id??'deepseek';
     if(!savedProfiles.has(profile)){proc.finish(id,'missing-key');break;}
     proc.send({id,event:{type:'started'}});
     if(requestMode==='error'){proc.finish(id,'invalid-key');break;}
     if(requestMode==='untrusted-error'){proc.finish(id,'untrusted provider diagnostic '+syntheticKey);break;}
     proc.send({id,event:{type:'headers',status:200,contentType:'application/json',retryAfter:null,requestId:'synthetic-api-request'}});
     if(requestMode==='hold'){pending.set(params.requestId,{id,proc});break;}
     const response=JSON.stringify({model:params.body.model,choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}],usage:{prompt_tokens:7,completion_tokens:3}});
     proc.send({id,event:{type:'chunk',bytes:[...Buffer.from(response)]}});
     proc.finish(id);break;
    }
    case 'cancel':{
     const request=pending.get(params.requestId);if(request){pending.delete(params.requestId);request.proc.finish(request.id,'cancelled');}
     proc.send({id,result:null});break;
    }
    default:done(new Error('Unexpected synthetic method'));return;
   }
  }
  done();
 }});
 proc.kill=()=>{if(proc.killed)return;proc.killed=true;proc.stdout.end();proc.emit('exit',0);};
 proc.stdin.on('finish',()=>proc.kill());worker=proc;return proc;
}
const server=await createServer({root,configFile:path.join(root,'vite.config.ts'),
 cacheDir:path.join(root,'test-results/vite-preview-api-'+process.pid),
 server:{host:'127.0.0.1',port:0,hmr:false},plugins:[
 previewAgentBridge({executable:path.resolve(root,'synthetic-api-only-never-launched.exe'),spawnProcess:fakeProcess}),
 {name:'api-settings-bridge-fixture',configureServer(server){server.middlewares.use('/api-settings-fixture',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/ai-settings-cards.tsx"></script></body></html>');});}}
]});
try{
 await mkdir(out,{recursive:true});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE??'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1360,height:860},reducedMotion:'reduce'});
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.origin);return route.abort();}return route.continue();});
 page=await context.newPage();page.on('pageerror',error=>errors.push(scrub(error.message)));
 await page.goto(origin+'/api-settings-fixture');
 const dialog=page.getByRole('dialog',{name:'AI 设置',exact:true});
 const button=name=>dialog.getByRole('button',{name,exact:true});
 const keyField=dialog.getByLabel('API Key',{exact:true});
 await keyField.waitFor();
 await page.waitForFunction(()=>!document.querySelector('input[type=password]').disabled);
 assert.equal(await keyField.isEnabled(),true);
 assert.deepEqual(await page.evaluate(async()=>{const ipc=await import('/src/provider-ipc.ts');return{keys:ipc.supportsProviderKeyStorage(),codex:ipc.supportsAgentConnections('codex'),kimi:ipc.supportsAgentConnections('kimi'),configured:await ipc.providerKeyStatus()};}),{keys:true,codex:true,kimi:true,configured:false});
 mark('Loopback preview exposes enabled API Key UI and real key-status RPC');

 async function assertNoKeyInStorage(){
  const safe=await page.evaluate(key=>[localStorage,sessionStorage].every(storage=>Array.from({length:storage.length},(_,i)=>storage.key(i)).every(name=>!name.includes(key)&&!(storage.getItem(name)||'').includes(key))),syntheticKey);
  assert(safe,'Synthetic key must never enter localStorage or sessionStorage');
 }
 await keyField.fill(syntheticKey);await assertNoKeyInStorage();
 await button('保存设置').click();await dialog.getByText('翻译设置已保存。',{exact:true}).waitFor();
 assert.equal(await keyField.inputValue(),'');assert(savedProfiles.has('deepseek'));
 assert(calls.some(call=>call.method==='key-save'&&call.profile==='deepseek'&&call.matchedSyntheticKey));
 assert.equal(await page.evaluate(async()=>(await import('/src/provider-ipc.ts')).providerKeyStatus()),true);
 await assertNoKeyInStorage();
 mark('DeepSeek key save reaches fake worker, clears input, and stays out of browser storage');

 await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
 let request=calls.filter(call=>call.method==='request').at(-1);
 assert.equal(request.hasConnection,false);assert.equal(request.model,'deepseek-flash');
 await page.screenshot({path:path.join(out,'deepseek-validated.png')});
 mark('Real settings validation sends DeepSeek without a connection override and decodes its response');

 requestMode='hold';await button('验证连接').click();await button('取消验证').waitFor();
 await page.waitForTimeout(50);assert.equal(pending.size,1);
 await button('取消验证').click();await dialog.getByText('已取消验证。',{exact:true}).waitFor();
 assert.equal(pending.size,0);assert(calls.some(call=>call.method==='cancel'));
 assert.equal(await button('验证连接').isEnabled(),true);
 mark('Settings cancel traverses IPC and bridge, settles request, and restores controls');

 requestMode='error';await button('验证连接').click();await dialog.getByRole('alert').waitFor();
 assert.match(await dialog.getByRole('alert').innerText(),/Key/);
 assert.equal(await button('验证连接').isEnabled(),true);
 requestMode='success';await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
 mark('Provider error is shown and a subsequent validation succeeds');

 await button('移除 Key').click();await dialog.getByText('已移除 Key。',{exact:true}).waitFor();
 assert.equal(await page.evaluate(async()=>(await import('/src/provider-ipc.ts')).providerKeyStatus()),false);
 assert.equal(await button('验证连接').isDisabled(),true);
 mark('DeepSeek key remove updates worker status and disables validation');

 await dialog.getByRole('combobox',{name:'API 服务商',exact:true}).click();
 await page.getByRole('option',{name:'豆包 · 火山方舟',exact:true}).click();
 await page.waitForFunction(()=>!document.querySelector('input[type=password]').disabled);
 await dialog.getByLabel('接口地址',{exact:true}).fill('https://api.synthetic.invalid/v1/chat/completions');
 await dialog.getByLabel('翻译模型 ID',{exact:true}).fill('synthetic-chat');
 await keyField.fill(syntheticKey);await button('保存设置').click();await dialog.getByText('翻译设置已保存。',{exact:true}).waitFor();
 assert.equal(await keyField.inputValue(),'');assert(savedProfiles.has('doubao'));assert.equal(savedProfiles.has('deepseek'),false);
 await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
 request=calls.filter(call=>call.method==='request').at(-1);
 assert.equal(request.connectionKind,'openai');assert.equal(request.connectionId,'doubao');assert.equal(request.model,'synthetic-chat');
 await assertNoKeyInStorage();await page.screenshot({path:path.join(out,'openai-compatible-validated.png')});
 mark('OpenAI-compatible profile saves and validates through the same bridge, isolated from DeepSeek');

 await page.reload();await keyField.waitFor();await button('移除 Key').waitFor();
 assert.equal(await keyField.inputValue(),'');assert.match(await dialog.getByRole('combobox',{name:'API 服务商',exact:true}).innerText(),/豆包/);
 await assertNoKeyInStorage();
 mark('Reload restores configuration and worker key status without exposing key contents');

 requestMode='untrusted-error';
 const sanitized=await page.evaluate(async()=>{const ipc=await import('/src/provider-ipc.ts'),connections=await import('/@fs/E:/Transight-无服务器版/源码/lib/local-assist/connections.ts');const connection=connections.activeConnection('translation'),events=[];
  try{await ipc.startProviderRequest(crypto.randomUUID(),{connection,model:connection.model,system:'Synthetic only',prompt:'Synthetic diagnostic',images:[],thinking:false,stream:false},event=>events.push(event));return{error:null,events};}catch(error){return{error:String(error),events};}});
 assert.equal(sanitized.error,'agent-failed');assert.equal(sanitized.events.at(-1).error,'agent-failed');
 assert(!JSON.stringify(sanitized).includes(syntheticKey),'Bridge must not echo untrusted provider error details');
 requestMode='success';
 mark('Bridge sanitizes untrusted provider errors before returning them to the browser');

 await button('移除 Key').click();await dialog.getByText('已移除 Key。',{exact:true}).waitFor();
 assert.equal(await page.evaluate(async()=>(await import('/src/provider-ipc.ts')).providerKeyStatus('doubao')),false);
 assert.equal(savedProfiles.size,0);await assertNoKeyInStorage();
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(pending.size,0);assert.equal(spawnCount,1);
 mark('All synthetic keys removed; no browser storage leak, external request, or real process launch');

 await rm(path.join(out,'failure.json'),{force:true});
 await writeFile(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,synthetic:true,realModelCalls:0,realCredentialAccess:0,externalRequests:0,spawnCount,worker:'in-memory injectable fake',methodCounts:Object.fromEntries([...new Set(calls.map(call=>call.method))].map(method=>[method,calls.filter(call=>call.method===method).length])),errors},null,2));
 console.log('PASS '+checks.length+' preview API Key integration checks.');
}catch(error){
 const safe=scrub(error.stack||error);
 await mkdir(out,{recursive:true});await writeFile(path.join(out,'failure.json'),JSON.stringify({status:'FAIL',error:safe,checks,errors,external,methodCounts:Object.fromEntries([...new Set(calls.map(call=>call.method))].map(method=>[method,calls.filter(call=>call.method===method).length]))},null,2));
 console.error(safe);process.exitCode=1;
}finally{await browser?.close();await server.close();worker?.kill();}

