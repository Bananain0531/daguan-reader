import assert from 'node:assert/strict';
import {createServer,request as httpRequest} from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {previewAgentBridge} from './preview-agent-bridge.mjs';

const script=fileURLToPath(import.meta.url),slowBudget=process.argv.includes('--slow-budget');
if(process.argv.includes('--worker')){
  const pending=new Map();const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
  createInterface({input:process.stdin}).on('line',line=>{
    const call=JSON.parse(line);
    if(call.method==='cancel'){const item=pending.get(call.params.requestId);if(item){clearTimeout(item.timer);pending.delete(call.params.requestId);send({id:item.id,error:'cancelled'});}send({id:call.id,result:null});return;}
    const body=call.params.body;
    const timer=setTimeout(()=>{pending.delete(call.params.requestId);send({id:call.id,result:{query:body.query||body.url,sources:[{id:'web-fixture',title:'Synthetic public source',url:'https://example.org/book',snippet:'Verified fixture snippet',...(body.kind==='read'?{content:'Verified fixture page'}:{}),fetchedAt:Date.now(),kind:body.kind==='read'?'page':'search'}]}});},body.query==='slow'?5000:body.query==='slow-budget-success'?12000:body.query==='slow-budget-stop'?60000:10);
    pending.set(call.params.requestId,{timer,id:call.id});
  }).on('close',()=>{for(const item of pending.values())clearTimeout(item.timer);process.exit(0);});
}else{
  let middleware,spawned=0;const checks=[];
  const plugin=previewAgentBridge({executable:process.execPath,requestTimeoutMs:slowBudget?undefined:180,spawnProcess:(exec,_args,options)=>{spawned++;return spawn(exec,[script,'--worker'],options);}});
  const server=createServer((req,res)=>middleware(req,res,()=>{res.statusCode=404;res.end();}));
  plugin.configureServer({config:{mode:'development',server:{host:'127.0.0.1'}},httpServer:server,middlewares:{use:fn=>middleware=fn}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  const call=(path,method,body,headers)=>new Promise((resolve,reject)=>{const request=httpRequest(origin+path,{method,headers},response=>{let raw='';response.setEncoding('utf8');response.on('data',c=>raw+=c);response.on('end',()=>resolve({status:response.statusCode,raw}));});request.on('error',reject);if(body)request.write(JSON.stringify(body));request.end();});
  try{
    const bootstrap={'X-Reader-Preview':'1'},session=await call('/__reader_agent/session','GET',null,bootstrap),token=JSON.parse(session.raw).token;
    const headers={...bootstrap,'Content-Type':'application/json',Origin:origin,'X-Reader-Token':token};
    const rpc=(body,other={})=>call('/__reader_agent/rpc','POST',body,{...headers,...other});
    const request=body=>({id:randomUUID(),method:'web-request',params:{requestId:randomUUID(),body}});
    if(slowBudget){
      const start=Date.now(),value=await rpc(request({kind:'search',query:'slow-budget-success'}));
      assert.equal(JSON.parse(value.raw).result.sources.length,1);assert.ok(Date.now()-start>=11000);checks.push('real bridge permits a twelve-second synthetic search');
      const stop=request({kind:'search',query:'slow-budget-stop'}),pending=rpc(stop);await new Promise(resolve=>setTimeout(resolve,30));
      await rpc({id:'stop-long',method:'cancel',params:{requestId:stop.params.requestId}});assert.equal(JSON.parse((await pending).raw).error,'cancelled');checks.push('real bridge still cancels a long search on user stop');
    }else{
    assert.equal((await rpc(request({kind:'search',query:'Hamlet'}),{Origin:'https://evil.example'})).status,403);
    for(const body of [{kind:'search',query:'x',endpoint:'https://evil.example'},{kind:'search',query:'http://127.0.0.1/'},{kind:'search',query:'x',limit:100},{kind:'read',url:'file:///C:/secret'},{kind:'execute',query:'x'}])assert.equal((await rpc(request(body))).status,400);
    assert.equal(spawned,0);checks.push('origin/token guard, strict method shape and invalid request rejection before worker');
    const search=await rpc(request({kind:'search',query:'Hamlet',limit:2}));assert.equal(search.status,200);assert.equal(JSON.parse(search.raw).result.sources[0].snippet,'Verified fixture snippet');
    const read=await rpc(request({kind:'read',url:'https://example.org/book'}));assert.equal(JSON.parse(read.raw).result.sources[0].content,'Verified fixture page');checks.push('search/read source payload passes through existing preview transport');
    const slow=request({kind:'search',query:'slow'}),pending=rpc(slow);await new Promise(r=>setTimeout(r,25));await rpc({id:'stop',method:'cancel',params:{requestId:slow.params.requestId}});assert.equal(JSON.parse((await pending).raw).error,'cancelled');checks.push('shared cancel command cancels web request');
    const timeout=await rpc(request({kind:'search',query:'slow'}));assert.equal(JSON.parse(timeout.raw).error,'timeout');checks.push('bounded preview timeout cancels worker request');
    const duplicate=request({kind:'search',query:'same'});assert.equal((await rpc(duplicate)).status,200);assert.equal((await rpc(duplicate)).status,409);checks.push('duplicate request IDs cannot replay search');
    }
  }finally{plugin.closeBundle();await new Promise(resolve=>server.close(resolve));}
  console.log(JSON.stringify({passed:checks.length,checks,realNetworkRequests:0},null,2));
}
