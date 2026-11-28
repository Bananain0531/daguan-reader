// Real settings UI -> provider IPC -> loopback bridge -> in-memory fake worker.
// No real CLI, login profile, credential file, provider request or outside URL.
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import {createServer} from 'vite';
import {previewAgentBridge} from './preview-agent-bridge.mjs';

const root=path.resolve(import.meta.dirname,'..');
const out=path.resolve(root,'../../.impeccable/review/preview-kimi-20261127');
const checks=[],calls=[],errors=[],external=[],pending=new Map();
const models=[
 {id:'kimi-synthetic-a',name:'Kimi · 合成模型 A',vision:true,efforts:['off','high']},
 {id:'kimi-synthetic-b',name:'Kimi · 合成模型 B',vision:true,efforts:['off','low','high']},
];
const loginUrl='https://auth.kimi.com/synthetic-device-login',loginCode='SYNTH-0001';
let installed=false,authenticated=false,loginPending=null,requestMode='success',worker,browser,page,spawnCount=0;
const mark=name=>{checks.push(name);console.log('PASS '+name);};
function fakeProcess(executable,args,options){
 assert(executable.endsWith('synthetic-kimi-only-never-launched.exe'));
 assert.deepEqual(args,[]);assert.equal(options.windowsHide,true);assert.equal(options.shell,false);spawnCount++;
 const proc=new EventEmitter();proc.stdout=new PassThrough();proc.killed=false;
 proc.send=message=>proc.stdout.write(JSON.stringify(message)+'\n');
 proc.finish=(id,error=null)=>{proc.send({id,event:{type:'finished',error}});proc.send(error?{id,error}:{id,result:null});};
 let buffer='';
 proc.stdin=new Writable({write(chunk,_encoding,done){
  buffer+=chunk.toString();let at;
  while((at=buffer.indexOf('\n'))>=0){
   const {id,method,params}=JSON.parse(buffer.slice(0,at));buffer=buffer.slice(at+1);
   calls.push({method,kind:params.kind,model:params.model,requestId:params.requestId,
    ...(method==='request'?{connectionKind:params.body.connection?.kind,model:params.body.model,effort:params.body.connection?.reasoningEffort,vision:params.body.connection?.vision,stream:params.body.stream}:{}),});
   switch(method){
    case 'key-status':proc.send({id,result:false});break;
    case 'balance':proc.send({id,result:{isAvailable:true,balanceInfos:[]}});break;
    case 'agent-status':proc.send({id,result:params.kind==='kimi'?{installed,authenticated,models:authenticated?models:[]}:{installed:false,authenticated:false,models:[]}});break;
    case 'agent-login':
     assert.equal(params.kind,'kimi');assert(installed);loginPending={id,requestId:params.requestId,proc};
     proc.send({id,event:{type:'link',url:loginUrl,code:loginCode}});break;
    case 'agent-logout':assert.equal(params.kind,'kimi');authenticated=false;proc.send({id,result:null});break;
    case 'cancel':{
     if(loginPending?.requestId===params.requestId){const request=loginPending;loginPending=null;request.proc.finish(request.id,'cancelled');}
     const request=pending.get(params.requestId);if(request){pending.delete(params.requestId);request.proc.finish(request.id,'cancelled');}
     proc.send({id,result:null});break;
    }
    case 'request':{
     assert.equal(params.body.connection?.kind,'kimi');assert(authenticated);
     proc.send({id,event:{type:'started'}});
     if(requestMode==='error'){proc.finish(id,'agent-failed');break;}
     proc.send({id,event:{type:'headers',status:200,contentType:params.body.stream?'text/event-stream':'application/json',retryAfter:null,requestId:'synthetic-kimi-request'}});
     if(requestMode==='hold'){pending.set(params.requestId,{id,proc});break;}
     if(params.body.stream){
      proc.send({id,event:{type:'activity',kind:'summary',id:'summary:kimi-fixture:0',text:'Checking the supplied material.',operation:'append'}});
      proc.send({id,event:{type:'chunk',bytes:[...Buffer.from('data: {"choices":[{"delta":{"content":"合成回答"}}]}\n\n')]}});
      proc.send({id,event:{type:'chunk',bytes:[...Buffer.from('data: [DONE]\n\n')]}});
     }else{
      const response=JSON.stringify({model:params.body.model,choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}],usage:{prompt_tokens:7,completion_tokens:3}});
      proc.send({id,event:{type:'chunk',bytes:[...Buffer.from(response)]}});
     }
     proc.finish(id);break;
    }
    default:done(new Error('Unexpected synthetic method '+method));return;
   }
  }
  done();
 }});
 proc.kill=()=>{if(proc.killed)return;proc.killed=true;proc.stdout.end();proc.emit('exit',0);};
 proc.stdin.on('finish',()=>proc.kill());worker=proc;return proc;
}
const server=await createServer({root,configFile:path.join(root,'vite.config.ts'),
 cacheDir:path.join(root,'test-results/vite-preview-kimi-'+process.pid),
 server:{host:'127.0.0.1',port:0,hmr:false},plugins:[
 previewAgentBridge({executable:path.resolve(root,'synthetic-kimi-only-never-launched.exe'),spawnProcess:fakeProcess}),
 {name:'kimi-settings-bridge-fixture',configureServer(server){server.middlewares.use('/kimi-settings-fixture',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/ai-settings-cards.tsx"></script></body></html>');});}}
]});
try{
 await mkdir(out,{recursive:true});await server.listen();const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE??'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
 browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1360,height:860},reducedMotion:'reduce'});
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.origin);return route.abort();}return route.continue();});
 await context.addInitScript(()=>{window.__openedSyntheticUrls=[];window.open=(url)=>{window.__openedSyntheticUrls.push(String(url));return null;};});
 page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin+'/kimi-settings-fixture');
 const dialog=page.getByRole('dialog',{name:'AI 设置',exact:true});await dialog.waitFor();
 const button=name=>dialog.getByRole('button',{name,exact:true});
 async function chooseProvider(choice){
  const deck=dialog.locator('.ai-provider-deck');
  if(await deck.locator('[data-deck-front=true]').getAttribute('data-provider-choice')===choice)return;
  if(await deck.getAttribute('data-expanded')==='false')await deck.locator('[data-deck-front=true]').click();
  await deck.locator('[data-provider-choice="'+choice+'"]').click();
  await deck.locator('[data-deck-front=true][data-provider-choice="'+choice+'"]').waitFor();
  assert.equal(await deck.getAttribute('data-expanded'),'false');
 }
 async function chooseOption(label,name){await dialog.getByRole('combobox',{name:label,exact:true}).click();await page.getByRole('option',{name,exact:true}).click();}
 const selected=()=>page.evaluate(async()=>{const c=await import('/@fs/E:/Transight-无服务器版/源码/lib/local-assist/connections.ts');return {translation:c.activeConnection('translation'),chat:['english-chat','chinese-chat','research-chat'].map(scope=>c.activeConnection(scope))};});
 const initial=await selected();
 assert.equal(await page.evaluate(async()=>(await import('/src/provider-ipc.ts')).supportsAgentConnections('kimi')),true);
 await chooseProvider('kimi');await button('安装官方客户端').waitFor();
 await button('安装官方客户端').click();
 assert.deepEqual(await page.evaluate(()=>window.__openedSyntheticUrls),['https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html']);
 assert.equal(await dialog.getByRole('combobox',{name:'翻译模型',exact:true}).isDisabled(),true);
 mark('Expanded deck selects Kimi; missing runtime shows official install action without opening an outside page');

 installed=true;await button('刷新状态').click();await button('登录 Kimi Code').waitFor();
 await button('登录 Kimi Code').click();await button('打开登录页面').waitFor();
 assert(loginPending);assert.equal(await dialog.locator('.ai-login-code').innerText(),loginCode);
 assert.equal((await page.evaluate(()=>window.__openedSyntheticUrls)).length,1,'Kimi login link is not silently opened');
 await button('打开登录页面').click();assert.equal(await page.evaluate(()=>window.__openedSyntheticUrls.at(-1)),loginUrl);
 await page.screenshot({path:path.join(out,'desktop-device-login.png')});
 await button('取消登录').click();await dialog.getByText('已取消登录。',{exact:true}).waitFor();assert.equal(loginPending,null);
 assert.equal(authenticated,false);assert.equal(await button('保存设置').isDisabled(),true);
 mark('Device URL/code, explicit open and cancellation traverse real IPC and leave signed-out state');

 await button('登录 Kimi Code').click();await button('打开登录页面').waitFor();
 authenticated=true;const login=loginPending;loginPending=null;login.proc.finish(login.id);
 await button('退出登录').waitFor();await dialog.getByText('已登录，选择翻译模型后保存。',{exact:true}).waitFor();
 await chooseOption('翻译模型',models[1].name);
 await button('刷新状态').waitFor({state:'visible'});
 await page.waitForFunction(()=>!document.querySelector('[aria-label="翻译推理强度"]').disabled);
 assert(calls.some(call=>call.method==='agent-status'&&call.kind==='kimi'&&call.model===models[1].id));
 await dialog.getByRole('combobox',{name:'翻译推理强度',exact:true}).click();
 assert.deepEqual(await page.getByRole('option').allTextContents(),['默认','关闭','低','高']);
 await page.getByRole('option',{name:'低',exact:true}).click();
 await button('保存设置').click();await dialog.getByText('翻译设置已保存。',{exact:true}).waitFor();
 const saved=await selected();assert.deepEqual([saved.translation.kind,saved.translation.model,saved.translation.reasoningEffort,saved.translation.vision],['kimi',models[1].id,'low',true]);
 assert.deepEqual(saved.chat,initial.chat);
 mark('Login loads model catalog, model change refreshes Kimi options, and save preserves other chat scopes');

 await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
 const validation=calls.filter(call=>call.method==='request').at(-1);
 assert.deepEqual([validation.connectionKind,validation.model,validation.effort,validation.vision],['kimi',models[1].id,'low',true]);
 await page.screenshot({path:path.join(out,'desktop-connected.png')});
 mark('Saved Kimi model and reasoning strength reach real bridge validation request');

 await chooseProvider('api');await dialog.getByLabel('API Key',{exact:true}).waitFor();
 await chooseProvider('codex');await button('安装官方客户端').waitFor();
 await chooseProvider('kimi');await button('退出登录').waitFor();
 assert.match(await dialog.getByRole('combobox',{name:'翻译模型',exact:true}).innerText(),/合成模型 B/);
 assert.equal(await dialog.getByRole('combobox',{name:'翻译推理强度',exact:true}).innerText(),'低');
 assert.deepEqual(await selected(),saved);
 mark('Switching expanded deck between API, ChatGPT and Kimi retains saved Kimi choice');

 requestMode='hold';await button('验证连接').click();await button('取消验证').waitFor();
 await page.waitForTimeout(50);assert.equal(pending.size,1);
 await button('取消验证').click();await dialog.getByText('已取消验证。',{exact:true}).waitFor();assert.equal(pending.size,0);
 assert.equal(await button('验证连接').isEnabled(),true);
 mark('Kimi validation cancellation settles worker and returns controls to ready');

 requestMode='error';await button('验证连接').click();await dialog.getByRole('alert').waitFor();
 assert.equal(await button('验证连接').isEnabled(),true);
 requestMode='success';await button('验证连接').click();await dialog.getByText('连接验证成功。',{exact:true}).waitFor();
 mark('Kimi worker failure is recoverable with a subsequent successful validation');

 const stream=await page.evaluate(async()=>{const ipc=await import('/src/provider-ipc.ts'),c=await import('/@fs/E:/Transight-无服务器版/源码/lib/local-assist/connections.ts'),connection=c.activeConnection('translation'),events=[];
  await ipc.startProviderRequest(crypto.randomUUID(),{connection,model:connection.model,system:'Synthetic only',prompt:'Synthetic stream',images:[],thinking:true,stream:true},event=>events.push(event));return events;});
 assert.deepEqual(stream.map(event=>event.type),['started','headers','activity','chunk','chunk','finished']);
 assert.equal(stream[2].text,'Checking the supplied material.');assert.match(Buffer.from(stream[3].bytes).toString(),/合成回答/);
 assert.equal(stream.at(-1).error,null);
 mark('Kimi stream carries public progress separately from UTF-8 answer and terminal event');

 const blocked=await page.evaluate(async()=>{const ipc=await import('/src/provider-ipc.ts');const urls=['https://evil.invalid/device','http://auth.kimi.com/device','https://user:password@auth.kimi.com/device'];const errors=[];for(const url of urls){try{await ipc.providerAgentOpenUrl('kimi',url);errors.push(null);}catch(error){errors.push(String(error));}}return errors;});
 assert.deepEqual(blocked,['invalid-request','invalid-request','invalid-request']);
 mark('Kimi login URL whitelist rejects outside origin, insecure protocol and URL credentials');

 await page.reload();await button('退出登录').waitFor();assert.deepEqual(await selected(),saved);
 assert.match(await dialog.getByRole('combobox',{name:'翻译模型',exact:true}).innerText(),/合成模型 B/);
 await page.setViewportSize({width:375,height:812});
 assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
 await page.screenshot({path:path.join(out,'mobile-connected.png')});
 mark('Reload restores Kimi status/configuration; 375px settings have no horizontal overflow');

 await button('退出登录').click();await dialog.getByText('已退出登录。',{exact:true}).waitFor();await button('登录 Kimi Code').waitFor();
 assert.equal(authenticated,false);assert.equal(await button('验证连接').isDisabled(),true);
 assert.equal(await dialog.getByRole('combobox',{name:'翻译模型',exact:true}).isDisabled(),true);
 assert(calls.some(call=>call.method==='agent-logout'&&call.kind==='kimi'));
 const storage=await page.evaluate(()=>[localStorage,sessionStorage].flatMap(storage=>Array.from({length:storage.length},(_,i)=>({key:storage.key(i),value:storage.getItem(storage.key(i))}))));
 assert(!JSON.stringify(storage).includes(loginCode));assert(!JSON.stringify(storage).includes(loginUrl));
 assert(!storage.some(item=>/access.?token|refresh.?token|credential|oauth/i.test(item.key)));
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(pending.size,0);assert.equal(loginPending,null);assert.equal(spawnCount,1);
 mark('Logout clears UI authorization; no credentials in browser storage, outside network or actual process launch');

 await rm(path.join(out,'failure.json'),{force:true});
 await writeFile(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,synthetic:true,realModelCalls:0,realCredentialAccess:0,externalRequests:0,spawnCount,worker:'in-memory injectable fake',methodCounts:Object.fromEntries([...new Set(calls.map(call=>call.method))].map(method=>[method,calls.filter(call=>call.method===method).length])),errors},null,2));
 console.log('PASS '+checks.length+' preview Kimi integration checks.');
}catch(error){
 await mkdir(out,{recursive:true});await writeFile(path.join(out,'failure.json'),JSON.stringify({status:'FAIL',error:String(error.stack||error),checks,errors,external,methodCounts:Object.fromEntries([...new Set(calls.map(call=>call.method))].map(method=>[method,calls.filter(call=>call.method===method).length]))},null,2));
 await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
 console.error(error);process.exitCode=1;
}finally{await browser?.close();await server.close();worker?.kill();}
