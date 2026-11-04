// Original AI route + real original billing, synthetic loopback fixtures only.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import ts from 'typescript';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

const appRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const price={version:'SYNTHETIC-ONLY-NATIVE-TEST',model:'deepseek-flash',maxInputTokens:100,maxOutputTokens:3500,hit:1,miss:2,output:3,conversionNumerator:1,conversionDenominator:1};
export const reservationMicros=10_700;
export const actualChargeMicros=20;
const usage={prompt_cache_hit_tokens:2,prompt_cache_miss_tokens:3,prompt_tokens:5,completion_tokens:4,total_tokens:9};
let activeFixture=false;
export function paidFixturePayload(stream=true){return {task:'reading-summary-merge',stream,input:{task:'summary',range:'synthetic-only',notes:[{primary:'Synthetic original notes; no user book.',modules:[]}]}};}

function originalLoader({reader,output,moduleUrls,resolvePackage}) {
  const contextUrl=pathToFileURL(path.join(output,'context.mjs')).href;
  const mapped=new Map(moduleUrls);
  function sourceFile(input){
    for(const candidate of [input,input+'.ts',input+'.tsx',input+'.js',input+'.mjs',path.join(input,'index.ts')])if(fs.existsSync(candidate)&&fs.statSync(candidate).isFile())return path.resolve(candidate);
    throw new Error('Original AI fixture dependency could not be resolved: '+path.relative(reader,input));
  }
  function compile(input){
    const file=sourceFile(input);
    if(mapped.has(file))return mapped.get(file);
    if(!file.startsWith(path.resolve(reader)+path.sep))throw new Error('Original AI fixture source escaped reader root');
    const relative=path.relative(reader,file).replace(/\.(?:tsx?|mjs|js)$/,'.mjs');
    const target=path.join(output,'paid-original',relative),url=pathToFileURL(target).href;
    mapped.set(file,url);fs.mkdirSync(path.dirname(target),{recursive:true});
    let code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
    function resolve(specifier){
      if(['cloudflare:workers','next/headers','@/app/chatgpt-auth','server-only'].includes(specifier))return contextUrl;
      if(specifier.startsWith('node:'))return specifier;
      if(specifier.startsWith('@/'))return compile(path.join(reader,specifier.slice(2)));
      if(specifier.startsWith('.'))return compile(path.resolve(path.dirname(file),specifier));
      return resolvePackage(specifier);
    }
    code=code.replace(/\bfrom\s+(['"])([^'"]+)\1/g,(_m,_q,id)=>'from '+JSON.stringify(resolve(id)))
      .replace(/\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,(_m,_q,id)=>'import('+JSON.stringify(resolve(id))+')')
      .replace(/import\.meta\.env\.DEV/g,'true').replace(/import\.meta\.env\.SSR/g,'true');
    fs.writeFileSync(target,code);return url;
  }
  return relative=>import(compile(path.join(reader,relative)));
}

export async function startPaidServiceFixture(){
  if(activeFixture)throw new Error('Only one paid fixture may own the in-process provider mock');
  activeFixture=true;
  const originalFetch=globalThis.fetch;
  let restoreFetch=()=>{};
  const state={scenario:'success',providerCalls:0,providerCancelled:0,providerInterrupted:0,providerCompleted:0};
  const active=new Set();
  let fixture;
  try {
    fixture=await startOriginalServiceFixture({routeFactory:async context=>{
      const {env,db}=context;
      Object.assign(env,{DEEPSEEK_API_KEY:'SYNTHETIC-NO-REAL-KEY-'+randomBytes(12).toString('hex'),DEEPSEEK_MODEL:'deepseek-flash',BILLING_ENABLED:'true',BILLING_PRICES_JSON:JSON.stringify([price]),AI_LIMITS_ENABLED:'false'});
      const load=originalLoader(context);
      const assist=await load('app/api/assist/v2/route.ts');
      const provider=await load('app/api/analysis/provider/route.ts');
      const encoder=new TextEncoder();
      function modelFetch(_input,init={}){
        state.providerCalls++;
        const body=typeof init.body==='string'?JSON.parse(init.body):{};
        assert.equal(body.model,price.model);assert.equal(body.max_tokens,3500);
        const scenario=state.scenario;
        if(scenario==='providerRejected')return Response.json({error:'Synthetic provider quota rejection'}, {status:429});
        const id='synthetic-response-'+randomUUID();
        const frame=(content,finish_reason=null)=>'data: '+JSON.stringify({id,model:price.model,choices:[{delta:{content},finish_reason}]})+'\r\n\r\n';
        const first=frame('{"primary":"合成结果中文😀"');
        const final=frame(',"modules":[]}', 'stop')+(scenario==='missingUsage'?'':'data: '+JSON.stringify({id,model:price.model,choices:[],usage})+'\n\n')+'data: [DONE]\n\n';
        let controller,timer,closed=false,finishedWire=false;
        const cleanup=()=>{clearTimeout(timer);init.signal?.removeEventListener('abort',aborted);active.delete(control);};
        const fail=(reason)=>{if(closed)return;closed=true;cleanup();controller.error(reason);};
        const aborted=()=>{if(closed)return;state.providerCancelled++;fail(new DOMException('Synthetic provider observed request abort','AbortError'));};
        const push=wire=>{const bytes=encoder.encode(wire);for(let offset=0;offset<bytes.length;offset+=7)controller.enqueue(bytes.subarray(offset,offset+7));};
        const control={finish(){if(closed)return;finishedWire=true;push(final);closed=true;cleanup();state.providerCompleted++;controller.close();},abort:aborted};
        const source=new ReadableStream({start(value){
          controller=value;active.add(control);init.signal?.addEventListener('abort',aborted,{once:true});
          if(init.signal?.aborted){aborted();return;}
          push(first);
          if(scenario==='providerInterrupted')timer=setTimeout(()=>{state.providerInterrupted++;fail(new Error('Synthetic provider stream interrupted'));},80);
          else if(!['slow','concurrentGate'].includes(scenario))timer=setTimeout(control.finish,120);
        },cancel(){if(closed)return;if(!finishedWire)state.providerCancelled++;closed=true;cleanup();}});
        return new Response(source,{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
      }
      globalThis.fetch=async(input,init)=>{
        const url=new URL(input instanceof Request?input.url:String(input));
        if(url.origin==='https://api.deepseek.com'&&url.pathname==='/chat/completions'&&!url.search&&!url.hash)return modelFetch(input,init);
        if(url.protocol==='http:'&&url.hostname==='127.0.0.1')return originalFetch(input,init);
        throw new Error('Synthetic fixture blocked non-loopback/non-mocked outbound request');
      };
      restoreFetch=()=>{globalThis.fetch=originalFetch;};
      return {
        async handle(request){const url=new URL(request.url);if(url.pathname==='/api/assist/v2'&&request.method==='POST')return assist.POST(request);if(url.pathname==='/api/analysis/provider'&&['GET','PATCH','PUT','POST','DELETE'].includes(request.method))return provider[request.method](request);return undefined;},
        snapshot(){return {...state,activeProviderStreams:active.size,reservationMicros,actualChargeMicros,
          reservations:db.prepare('SELECT id,owner_id,status,reserved_amount,charged_amount,actual_cost,reason FROM billing_reservations ORDER BY created_at,id').all(),
          usageRows:db.prepare('SELECT owner_id,kind,amount,reference_id FROM billing_ledger WHERE kind=\'usage\' ORDER BY created_at,id').all()};},
        async close(){for(const request of [...active])request.abort();await new Promise(resolve=>setTimeout(resolve,25));restoreFetch();},
      };
    }});
    return {...fixture,reservationMicros,actualChargeMicros,
      setScenario(name){if(!['success','missingUsage','providerInterrupted','slow','concurrentGate','providerRejected'].includes(name))throw new Error('Unknown synthetic provider scenario');if(active.size)throw new Error('Close or release the active synthetic request before changing scenario');state.scenario=name;},
      release(){for(const request of [...active])request.finish();},
      snapshot(){const original=fixture.snapshot();return {...original,scope:'Original assist/v2, deepSeekJSON, billedProviderFetch and billing SQL; synthetic provider and in-memory SQLite only',ai:original.extension};},
      async close(){try{await fixture.close();}finally{restoreFetch();activeFixture=false;}},
    };
  }catch(error){if(fixture)await fixture.close().catch(()=>{});restoreFetch();activeFixture=false;throw error;}
}

async function selfTest(){
  const out=path.join(appRoot,'test-results/native-paid-service');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'RUNNING',scope:'Original paid AI synthetic HTTP service regression; no live supplier/user data'}));
  const fixture=await startPaidServiceFixture();const checks=[];
  const cookie=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ');
  const call=(route,body,cookies='',signal)=>fetch(fixture.origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:fixture.origin,'Content-Type':'application/json',...(cookies?{Cookie:cookies}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal});
  const wait=async predicate=>{const until=Date.now()+5000;while(!predicate()){if(Date.now()>until)throw new Error('Synthetic accounting state did not converge');await new Promise(resolve=>setTimeout(resolve,10));}};
  const mark=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);};
  try{
    const login=await call('/api/auth/sign-in/username',{username:fixture.adminUsername,password:fixture.adminPassword,rememberMe:false});assert.equal(login.status,200);const adminCookie=cookie(login);
    async function user(funded){const username='paid_fixture_'+randomUUID().replaceAll('-','').slice(0,10);const signup=await call('/api/auth/sign-up/username',{username,password:'synthetic-'+randomBytes(18).toString('hex')});assert.equal(signup.status,200);const auth=cookie(signup),data=await signup.json();if(funded){const credit=await call('/api/admin/accounts/'+data.user.id+'/credit',{amountMicros:reservationMicros,reason:'SYNTHETIC fixture reserve seed; no payment',idempotencyKey:randomUUID()},adminCookie);assert.equal(credit.status,200);}return {id:data.user.id,cookie:auth};}
    const connection=await call('/api/analysis/provider',undefined,adminCookie);assert.equal(connection.status,200);assert.equal((await connection.json()).connection.source,'platform');mark('original provider identity route uses original account and platform config');
    const empty=await user(false),before=fixture.snapshot().ai.providerCalls;const denied=await call('/api/assist/v2',paidFixturePayload(),empty.cookie);assert.equal(denied.status,402);assert.equal((await denied.json()).errorCode,'insufficient_balance');assert.equal(fixture.snapshot().ai.providerCalls,before);mark('insufficient original wallet rejects with 402 before any provider call');
    const funded={id:fixture.snapshot().adminUserId,cookie:adminCookie},initialBalance=fixture.snapshot().wallets.find(row=>row.owner_id===funded.id).balance;fixture.setScenario('success');const response=await call('/api/assist/v2',paidFixturePayload(),funded.cookie);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/nearby\+ndjson/);const reader=response.body.getReader(),decoder=new TextDecoder();let raw=decoder.decode((await reader.read()).value,{stream:true});assert.match(raw,/primary/);assert.doesNotMatch(raw,/"result"/);while(true){const chunk=await reader.read();if(chunk.done)break;raw+=decoder.decode(chunk.value,{stream:true});}raw+=decoder.decode();reader.releaseLock();assert.match(raw,/合成结果中文😀/);assert.match(raw,/"result"/);const settled=fixture.snapshot().ai.reservations.find(row=>row.owner_id===funded.id);assert.equal(settled.status,'settled');assert.equal(settled.charged_amount,actualChargeMicros);const wallet=await (await call('/api/wallet',undefined,funded.cookie)).json();assert.equal(wallet.balanceMicros,initialBalance-actualChargeMicros);assert.equal(wallet.heldMicros,0);mark('original NDJSON arrives progressively and real usage settles the original ledger once');
    for(const scenario of ['missingUsage','providerInterrupted']){const owner=await user(true);fixture.setScenario(scenario);const stream=await call('/api/assist/v2',paidFixturePayload(),owner.cookie);const text=await stream.text();assert.match(text,/"error"/);assert.doesNotMatch(text,/"result"/);const row=fixture.snapshot().ai.reservations.find(row=>row.owner_id===owner.id);assert.equal(row.status,'pending');assert.match(row.reason,/usage_unknown:/);const w=await(await call('/api/wallet',undefined,owner.cookie)).json();assert.equal(w.balanceMicros,reservationMicros);assert.equal(w.heldMicros,reservationMicros);mark('original '+scenario+' keeps reservation frozen without fabricated charge/release');}
    const cancelled=await user(true);fixture.setScenario('slow');const cancellations=fixture.snapshot().ai.providerCancelled;const controller=new AbortController();const pending=await call('/api/assist/v2',paidFixturePayload(),cancelled.cookie,controller.signal);const consumer=pending.body.getReader();assert.ok(!(await consumer.read()).done);await consumer.cancel();consumer.releaseLock();controller.abort();await wait(()=>fixture.snapshot().ai.providerCancelled>cancellations&&fixture.snapshot().ai.reservations.some(row=>row.owner_id===cancelled.id&&row.reason?.startsWith('usage_unknown:')));assert.equal(fixture.snapshot().ai.reservations.find(row=>row.owner_id===cancelled.id).status,'pending');mark('real HTTP consumer cancellation reaches original provider abort and unknown-usage hold');
    const concurrent=await user(true);fixture.setScenario('concurrentGate');const calls=fixture.snapshot().ai.providerCalls;const pair=await Promise.all([call('/api/assist/v2',paidFixturePayload(),concurrent.cookie),call('/api/assist/v2',paidFixturePayload(),concurrent.cookie)]);assert.deepEqual(pair.map(r=>r.status).sort(),[200,402]);assert.equal(fixture.snapshot().ai.providerCalls,calls+1);fixture.release();await Promise.all(pair.map(r=>r.text()));const cw=await(await call('/api/wallet',undefined,concurrent.cookie)).json();assert.equal(cw.balanceMicros,reservationMicros-actualChargeMicros);assert.equal(cw.heldMicros,0);assert.equal(fixture.snapshot().ai.reservations.filter(row=>row.owner_id===concurrent.id&&row.status==='settled').length,1);mark('concurrent original SQL reservations admit one call and reject overspend');
    const report={status:'PASS',scope:'Original AI route, provider parser, billing core and SQL with real HTTP streaming; synthetic credentials/provider/memory DB only',checks,snapshot:fixture.snapshot(),realPayment:false,realUserDatabase:false};const out=path.join(appRoot,'test-results/native-paid-service');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log('PASS original paid AI fixture: '+checks.length+' checks; no real supplier or payment calls');
  }finally{await fixture.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)selfTest().catch(error=>{const out=path.join(appRoot,'test-results/native-paid-service');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'FAIL',scope:'Original paid AI synthetic HTTP service regression; no live supplier/user data',error:error.message},null,2));console.error('FAIL original paid AI fixture:',error.message);process.exitCode=1;});
