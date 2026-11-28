import assert from 'node:assert/strict';
import {createServer, request as httpRequest} from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {previewAgentBridge} from './preview-agent-bridge.mjs';

const script=fileURLToPath(import.meta.url);
if(process.argv.includes('--worker')) {
  const running=new Map();let cancelled=0;
  const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
  createInterface({input:process.stdin}).on('line',line=>{
    const call=JSON.parse(line);
    if(call.method==='cancel') {
      const target=running.get(call.params.requestId);
      if(target){clearTimeout(target.timer);running.delete(call.params.requestId);cancelled++;send({id:target.id,error:'cancelled'});}
      send({id:call.id,result:null});return;
    }
    if(call.method==='key-status'){send({id:call.id,result:false});return;}
    if(call.method==='key-save'||call.method==='key-remove'){send({id:call.id,result:null});return;}
    if(call.method==='agent-status'){send({id:call.id,result:{installed:true,authenticated:false,models:[],cancelled}});return;}
    if(call.method==='agent-login'){send({id:call.id,event:{type:'link',url:call.params.kind==='kimi'?'https://auth.kimi.com/device?state=synthetic':'https://auth.openai.com/authorize?state=synthetic',code:null}});send({id:call.id,event:{type:'finished',error:null}});send({id:call.id,result:null});return;}
    if(call.method==='agent-logout'){send({id:call.id,result:null});return;}
    if(call.params.body.prompt==='invalid-wire'){process.stdout.write('{bad}\n');return;}
    if(call.params.body.prompt.startsWith('typed-error:')) {
      const error=call.params.body.prompt.slice('typed-error:'.length);
      send({id:call.id,event:{type:'finished',error}});send({id:call.id,error});return;
    }
    send({id:call.id,event:{type:'started'}});
    send({id:call.id,event:{type:'activity',kind:'summary',id:'summary:fixture:0',text:'Checking the supplied material.',operation:'append'}});
    const timer=setTimeout(()=>{running.delete(call.params.requestId);send({id:call.id,event:{type:'chunk',bytes:call.params.body.prompt==='large-chunk'?Array(80000).fill(65):[65,73]}});send({id:call.id,event:{type:'finished',error:null}});send({id:call.id,result:null});},call.params.body.prompt==='slow'?4000:call.params.body.prompt==='background-delay'?850:5);
    running.set(call.params.requestId,{id:call.id,timer});
  }).on('close',()=>{for(const item of running.values())clearTimeout(item.timer);process.exit(0);});
} else {
  let middleware;
  const children=[];
  const plugin=previewAgentBridge({executable:process.execPath,requestTimeoutMs:600,preprocessingTimeoutMs:1300,loginTimeoutMs:1000,maxBodyBytes:10000,
    spawnProcess:(executable,_args,options)=>{const child=spawn(executable,[script,'--worker'],options);children.push(child);return child;}});
  assert.equal(plugin.apply({}, {command:'build',mode:'development'}),false);
  assert.equal(plugin.apply({}, {command:'serve',mode:'production'}),false);
  assert.equal(plugin.config().define['import.meta.env.READER_AGENT_PREVIEW'],'true');
  const server=createServer((req,res)=>{
    if(req.headers['x-test-stalled']==='1')Object.defineProperty(res,'writableLength',{get:()=>8_000_001});
    middleware(req,res,()=>{res.statusCode=404;res.end();});
  });
  plugin.configureServer({config:{mode:'development',server:{host:'127.0.0.1'}},httpServer:server,middlewares:{use:handler=>{middleware=handler;}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const host=`127.0.0.1:${server.address().port}`,origin=`http://${host}`;
  async function call(path,{headers={},method='GET',body}={}) {
    return new Promise((resolve,reject)=>{
      const req=httpRequest(origin+path,{method,headers},res=>{let raw='';res.setEncoding('utf8');res.on('data',data=>raw+=data);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,raw}));});
      req.on('error',reject);if(body!==undefined)req.write(typeof body==='string'?body:JSON.stringify(body));req.end();
    });
  }
  const bootstrap={'X-Reader-Preview':'1','Sec-Fetch-Site':'same-origin'};
  try {
    assert.equal((await call('/__reader_agent/session')).status,403);
    assert.equal((await call('/__reader_agent/session',{headers:{...bootstrap,Host:'evil.test'}})).status,403);
    assert.equal((await call('/__reader_agent/session',{headers:{...bootstrap,Origin:'https://evil.test'}})).status,403);
    assert.equal((await call('/__reader_agent/session',{headers:{...bootstrap,'Sec-Fetch-Site':'cross-site'}})).status,403);
    const session=await call('/__reader_agent/session',{headers:bootstrap});
    assert.equal(session.status,200);assert.equal(session.headers['cache-control'],'no-store');assert.equal(session.headers['access-control-allow-origin'],undefined);
    const {token,kinds}=JSON.parse(session.raw);assert.deepEqual(kinds,['codex','kimi']);assert.match(token,/^[a-f0-9]{64}$/);
    const headers={...bootstrap,Origin:origin,'Content-Type':'application/json','X-Reader-Token':token};
    const rpc=(body,extra={})=>call('/__reader_agent/rpc',{method:'POST',headers:{...headers,...extra},body});
    const status={id:'status',method:'agent-status',params:{kind:'codex'}};
    assert.equal((await rpc(status,{'X-Reader-Token':'incorrect'})).status,403);
    assert.equal((await rpc(status,{Origin:''})).status,403);
    assert.equal((await rpc({...status,params:{kind:'claude'}})).status,400);
    assert.equal((await rpc({...status,method:'key-save'})).status,400);
    assert.equal((await rpc({...status,params:{kind:'codex',appId:'other'}})).status,400);
    assert.equal(children.length,0,'invalid requests must not spawn the provider');
    assert.equal((await rpc(status)).status,200);assert.equal(children.length,1);
    assert.equal((await rpc({...status,id:'kimi-status',params:{kind:'kimi',model:'kimi-fixture'}})).status,200);
    const kimiLogin=await rpc({id:'kimi-login',method:'agent-login',params:{kind:'kimi',requestId:randomUUID()}});assert.equal(kimiLogin.status,200);assert.ok(kimiLogin.raw.includes('https://auth.kimi.com/device'));
    assert.equal((await rpc({id:'kimi-logout',method:'agent-logout',params:{kind:'kimi'}})).status,200);
    assert.equal((await rpc({id:'key',method:'key-save',params:{profile:'deepseek',key:'synthetic-not-a-real-key'}})).status,200);
    assert.equal(JSON.parse((await rpc({id:'key-status',method:'key-status',params:{profile:'deepseek'}})).raw).result,false);
    assert.equal((await rpc({id:'key-remove',method:'key-remove',params:{profile:'deepseek'}})).status,200);
    for(const params of [{profile:'../other',key:'synthetic'},{profile:'codex',key:'synthetic'},{profile:'deepseek',key:'bad\nkey'},{profile:'deepseek',key:'synthetic',appId:'other'}])assert.equal((await rpc({id:'bad-key',method:'key-save',params})).status,400);
    assert.equal((await rpc({id:'key-read',method:'key-read',params:{profile:'deepseek'}})).status,400);

    const body=(prompt='synthetic')=>({id:randomUUID(),method:'request',params:{requestId:randomUUID(),body:{connection:{id:'codex',kind:'codex',name:'ChatGPT',endpoint:'',model:'test',vision:true,jsonMode:false,reasoningEffort:'default'},model:'test',system:'Synthetic fixture only',prompt,images:[],thinking:false,stream:true}}});
    assert.equal((await rpc({...body(),params:{requestId:randomUUID(),body:{connection:{kind:'openai'}}}})).status,400);
    const api=body();api.params.body.connection={id:'openai-api',kind:'openai',name:'Synthetic API',endpoint:'https://example.invalid/v1/chat/completions',model:'fixture',vision:false,jsonMode:true,reasoningEffort:'default'};api.params.body.model='fixture';
    assert.equal((await rpc(api)).status,200);
    for(const endpoint of ['http://example.invalid/v1/chat/completions','https://example.invalid?key=x','https://user:pass@example.invalid']){const unsafe=structuredClone(api);unsafe.id=randomUUID();unsafe.params.requestId=randomUUID();unsafe.params.body.connection.endpoint=endpoint;assert.equal((await rpc(unsafe)).status,400);}
    const deepseek=body();delete deepseek.params.body.connection;deepseek.params.body.model='deepseek-flash';assert.equal((await rpc(deepseek)).status,200);
    const kimi=body();kimi.params.body.connection={...kimi.params.body.connection,id:'kimi',kind:'kimi',name:'Kimi Code',model:'kimi-fixture',reasoningEffort:'high'};kimi.params.body.model='kimi-fixture';assert.equal((await rpc(kimi)).status,200);
    for(const error of ['agent-signed-out','rate-limited','usage-limit-exceeded','request-budget-exceeded','context-too-long','service-busy','output-backpressure','interrupted']) {
      const failure=await rpc(body(`typed-error:${error}`));
      const records=failure.raw.trim().split('\n').map(JSON.parse);
      assert.equal(records.find(line=>line.event?.type==='finished').event.error,error);
      assert.equal(records.at(-1).error,error);
    }
    const unknownFailure=await rpc(body('typed-error:PRIVATE_ERROR_MUST_NOT_LEAK'));
    assert.ok(unknownFailure.raw.includes('"error":"agent-failed"'));
    assert.ok(!unknownFailure.raw.includes('PRIVATE_ERROR_MUST_NOT_LEAK'));
    const job=body();const output=await rpc(job);
    const lines=output.raw.trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines.map(line=>line.event?.type??'result'),['started','activity','chunk','finished','result']);
    assert.deepEqual(lines[1].event,{type:'activity',kind:'summary',id:'summary:fixture:0',text:'Checking the supplied material.',operation:'append'});
    assert.ok(lines.every(line=>line.id===job.id));assert.equal((await rpc(job)).status,409);
    const largeChunk=await rpc(body('large-chunk'));
    const largeLines=largeChunk.raw.trim().split('\n').map(JSON.parse);
    assert.equal(largeLines.find(line=>line.event?.type==='chunk').event.bytes.length,80000);
    assert.equal(largeLines.at(-1).result,null,'normal socket backpressure must not cancel a valid chunk');
    assert.ok(largeLines.every(line=>!line.error));
    const [stalled,healthy]=await Promise.all([rpc(body('slow'),{'X-Test-Stalled':'1'}),rpc(body())]);
    assert.ok(stalled.raw.includes('"error":"output-backpressure"'));
    assert.ok(!stalled.raw.includes('"error":"cancelled"'),'output congestion is not a user cancellation');
    assert.equal(healthy.raw.trim().split('\n').map(JSON.parse).at(-1).result,null,'a stalled consumer cannot cancel a healthy sibling');
    const login=await rpc({id:'login',method:'agent-login',params:{kind:'codex',requestId:randomUUID()}});
    assert.ok(login.raw.includes('https://auth.openai.com/authorize'));assert.ok(login.raw.includes('"result":null'));
    const timeout=await rpc(body('slow'));assert.ok(timeout.raw.includes('"error":"timeout"'));
    const interactive=await rpc(body('background-delay'));assert.ok(interactive.raw.includes('"error":"timeout"'),'front-of-house requests retain the short deadline');
    const preprocessing=body('background-delay');preprocessing.params.body.task='preprocess';
    const prepared=await rpc(preprocessing);assert.ok(prepared.raw.includes('"result":null'));assert.ok(prepared.raw.trim().split('\n').map(JSON.parse).every(record=>!record.error&&!record.event?.error),'explicit preprocessing can finish beyond the interactive deadline');
    assert.equal((await rpc(preprocessing)).status,409,'completed preprocessing cannot be submitted twice');
    const invalidTask=body();invalidTask.params.body.task='unbounded';assert.equal((await rpc(invalidTask)).status,400);
    const stuckPreprocess=body('slow');stuckPreprocess.params.body.task='preprocess';
    const stuckResult=await rpc(stuckPreprocess);assert.ok(stuckResult.raw.includes('"error":"timeout"'));
    assert.equal((await rpc(stuckPreprocess)).status,409,'unknown preprocessing is not automatically repeated');
    const stopPreprocess=body('slow');stopPreprocess.params.body.task='preprocess';const stopStarted=performance.now();
    const inFlight=rpc(stopPreprocess);await new Promise(resolve=>setTimeout(resolve,50));
    await rpc({id:randomUUID(),method:'cancel',params:{requestId:stopPreprocess.params.requestId}});
    assert.ok((await inFlight).raw.includes('"error":"cancelled"'));assert.ok(performance.now()-stopStarted<600,'user stop never waits for the long preprocessing deadline');
    let after=JSON.parse((await rpc(status)).raw);assert.ok(after.result.cancelled>=1);
    const slow=body('slow');
    await new Promise((resolve,reject)=>{
      const req=httpRequest(origin+'/__reader_agent/rpc',{method:'POST',headers},res=>{res.once('data',()=>{req.destroy();resolve();});});
      req.on('error',err=>{if(err.code!=='ECONNRESET')reject(err);});req.end(JSON.stringify(slow));
    });
    // The next request shares the ordered stdio channel with cancellation.
    after=JSON.parse((await rpc(status)).raw);assert.ok(after.result.cancelled>=2);
    const large=await call('/__reader_agent/rpc',{method:'POST',headers:{...headers,'Content-Length':'12000'},body:'x'.repeat(12000)});assert.equal(large.status,413);
    const malformed=await rpc(body('invalid-wire'));assert.ok(malformed.raw.includes('"error":"interrupted"'));assert.ok(!malformed.raw.includes('{bad}'));
    const restart=await rpc(status);assert.equal(restart.status,200);assert.equal(children.length,2);
    const active=rpc(body('slow'));await new Promise(resolve=>setTimeout(resolve,30));plugin.closeBundle();
    assert.ok((await active).raw.includes('"error":"cancelled"'));
    console.log(JSON.stringify({passed:true,cases:61,externalModelCalls:0,children:children.length}));
  } finally {
    plugin.closeBundle();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await Promise.all(children.filter(child=>child.exitCode===null).map(child=>new Promise(resolve=>child.once('exit',resolve))));
  }
}
