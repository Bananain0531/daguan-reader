// Real native IPC -> original assist route/provider parser/billing SQL.
// Only synthetic credentials, in-memory DB and a non-networked provider mock.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startPaidServiceFixture,paidFixturePayload} from './native-paid-service-fixture.mjs';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(app,'test-results/native-paid-e2e');fs.mkdirSync(out,{recursive:true});
const checks=[];const scope='Actual Windows WebView2/Tauri pull stream to original assist/v2, provider parser and one original billing ledger; synthetic provider, credentials and in-memory SQLite only';
const report=extra=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'RUNNING',scope,checks,...extra},null,2));report({});
const pass=name=>{checks.push({name,status:'PASS'});console.log('PASS '+name);report({});};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test,label){for(let i=0;i<100;i++){if(await test())return;await sleep(50);}throw new Error('Timed out: '+label);}
async function run(args,env){await new Promise((resolve,reject)=>{const p=spawn(process.execPath,args,{cwd:app,env,stdio:'inherit',windowsHide:true});p.once('error',reject);p.once('exit',code=>code===0?resolve():reject(new Error('Native test build failed '+code)));});}
let fixture,child,browser;
try {
  fixture=await startPaidServiceFixture();
  const env={...process.env,TRANSIGHT_ACCOUNT_ORIGIN:fixture.origin};
  const inheritedPath=process.env.PATH||process.env.Path||'';for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
  env.PATH=path.dirname(process.execPath)+';'+inheritedPath;
  const tools=process.env.TRANSIGHT_NATIVE_TOOLS||path.resolve(app,'../.native-tools');
  if(fs.existsSync(path.join(tools,'cargo/bin/cargo.exe'))){env.CARGO_HOME=path.join(tools,'cargo');env.RUSTUP_HOME=path.join(tools,'rustup');env.PATH=path.join(tools,'mingw64/bin')+';'+path.join(tools,'cargo/bin')+';'+env.PATH;env.CC='gcc';env.CXX='g++';}
  await run([path.join(app,'node_modules/@tauri-apps/cli/tauri.js'),'build','--no-bundle','--debug'],env);
  pass('real native paid-stream binary builds against a synthetic service only');
  const portServer=net.createServer();await new Promise(resolve=>portServer.listen(0,'127.0.0.1',resolve));const port=portServer.address().port;await new Promise(resolve=>portServer.close(resolve));
  const profile=fs.mkdtempSync(path.join(out,'webview-profile-'));const exe=path.join(app,'src-tauri/target/debug/transight-native.exe');
  child=spawn(exe,[],{cwd:path.dirname(exe),env:{...env,TRANSIGHT_NATIVE_TEST_RUNTIME_DIR:path.join(profile,'native-runtime'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,WEBVIEW2_USER_DATA_FOLDER:profile},windowsHide:true,stdio:'ignore'});
  let ready=false;for(let i=0;i<80;i++){if(child.exitCode!==null)throw new Error('Native stream app exited before WebView2');try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok){ready=true;break;}}catch{}await sleep(250);}assert.ok(ready);
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href);
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);const context=browser.contexts()[0];let page;
  for(let i=0;i<60;i++){page=context.pages().find(p=>/tauri\.localhost|tauri:\/\/localhost/.test(p.url()));if(page)break;await sleep(250);}assert.ok(page);
  await page.getByRole('heading',{name:'今天，从哪一本开始？'}).waitFor({timeout:30000});
  await page.getByRole('button',{name:'登录账户',exact:true}).click();await page.locator('#account-username').fill(fixture.adminUsername);await page.locator('#account-password').fill(fixture.adminPassword);await page.getByRole('button',{name:'登录并继续阅读',exact:true}).click();await page.getByRole('button',{name:'账户管理',exact:true}).waitFor({timeout:30000});
  const api=async(route,body)=>page.evaluate(async({route,body})=>{const r=await fetch(route,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};},{route,body});
  const connection=await api('/api/analysis/provider');assert.equal(connection.status,200);assert.equal(connection.body.connection.source,'platform');assert.equal(connection.body.connection.configured,true);assert.equal(connection.body.connection.model,'deepseek-flash');assert.equal(connection.body.connection.apiKey,undefined);
  pass('original account cookie and safe platform connection metadata reach the native AI path');
  const adminId=fixture.snapshot().adminUserId;
  const wallet=id=>fixture.snapshot().wallets.find(w=>w.owner_id===id);
  const syntheticProfileKey='SYNTHETIC-PROFILE-NO-REAL-KEY-'+randomUUID();
  const profileDraft={source:'custom',service:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',apiKey:syntheticProfileKey,webSearch:false,searchProtocol:'deepseek'};
  const profileCall=async(method,body,route='/api/analysis/provider')=>page.evaluate(async({method,body,route})=>{
    const response=await fetch(route,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});return {status:response.status,body:await response.json()};
  },{method,body,route});
  const providerCallsBefore=fixture.snapshot().ai.providerCalls;
  const publicProfiles=[];
  let profileResponse=await profileCall('PATCH',profileDraft);assert.equal(profileResponse.status,200);assert.equal(profileResponse.body.profile.source,'custom');assert.equal(profileResponse.body.profile.hasKey,true);publicProfiles.push(profileResponse.body);
  profileResponse=await api('/api/analysis/provider');assert.equal(profileResponse.body.connection.source,'platform');assert.equal(profileResponse.body.profiles.length,1);publicProfiles.push(profileResponse.body);
  const {apiKey:_unused,...savedDraft}=profileDraft;
  profileResponse=await profileCall('PUT',savedDraft);assert.equal(profileResponse.status,200);assert.equal(profileResponse.body.connection.source,'custom');publicProfiles.push(profileResponse.body);
  profileResponse=await profileCall('DELETE');assert.equal(profileResponse.status,200);assert.equal(profileResponse.body.connection.source,'platform');assert.equal(profileResponse.body.profiles.length,1);publicProfiles.push(profileResponse.body);
  profileResponse=await profileCall('DELETE',undefined,'/api/analysis/provider?scope=all');assert.equal(profileResponse.status,200);assert.equal(profileResponse.body.connection.source,'platform');assert.deepEqual(profileResponse.body.profiles,[]);publicProfiles.push(profileResponse.body);
  assert.ok(!JSON.stringify(publicProfiles).includes(syntheticProfileKey));assert.equal(fixture.snapshot().ai.providerCalls,providerCallsBefore);
  pass('native AI profile save, activation, platform reset and exact clear-all use original encrypted storage without returning keys or calling a provider');
  async function begin(slot='one') {
    return page.evaluate(async({slot,payload})=>{
      const abort=new AbortController();const response=await fetch('/api/assist/v2',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:abort.signal});
      const state={status:response.status,type:response.headers.get('content-type'),abort,reader:response.body.getReader(),frames:[],raw:'',firstPrimary:false,done:false,error:null};
      (window.__paidNativeTests||={})[slot]=state;
      state.finished=(async()=>{const decoder=new TextDecoder();let buffered='';try{while(true){const part=await state.reader.read();if(part.done)break;const text=decoder.decode(part.value,{stream:true});state.raw+=text;buffered+=text;let at;while((at=buffered.indexOf('\n'))>=0){const line=buffered.slice(0,at);buffered=buffered.slice(at+1);if(line.trim()){const value=JSON.parse(line);state.frames.push(value);if(typeof value.primary==='string')state.firstPrimary=true;}}}buffered+=decoder.decode();if(buffered.trim())state.frames.push(JSON.parse(buffered));}catch(error){state.error={name:error.name,message:error.message};}finally{state.done=true;}})();
      return {status:state.status,type:state.type};
    },{slot,payload:paidFixturePayload()});
  }
  async function finish(slot='one'){return page.evaluate(async slot=>{const s=window.__paidNativeTests[slot];await s.finished;return {status:s.status,type:s.type,frames:s.frames,raw:s.raw,error:s.error};},slot);}
  fixture.setScenario('slow');let balance=wallet(adminId).balance,usageBefore=fixture.snapshot().ai.usageRows.length;
  const opened=await begin();assert.equal(opened.status,200);assert.match(opened.type,/nearby\+ndjson/);
  await page.waitForFunction(()=>window.__paidNativeTests.one.firstPrimary);assert.equal(await page.evaluate(()=>window.__paidNativeTests.one.done),false);
  fixture.release();let result=await finish();assert.equal(result.error,null);assert.equal(result.frames.filter(v=>v.result).length,1);assert.match(result.frames.find(v=>v.result).result.primary,/合成结果中文😀/);
  await until(()=>wallet(adminId).reserved===0,'success settlement');assert.equal(wallet(adminId).balance,balance-fixture.actualChargeMicros);assert.equal(fixture.snapshot().ai.usageRows.length,usageBefore+1);
  pass('original NDJSON preview precedes completion and exact provider usage charges the one original ledger once');
  for(const scenario of ['missingUsage','providerInterrupted']) {
    fixture.setScenario(scenario);balance=wallet(adminId).balance;const held=wallet(adminId).reserved;usageBefore=fixture.snapshot().ai.usageRows.length;
    await begin(scenario);result=await finish(scenario);assert.equal(result.frames.filter(v=>v.result).length,0);assert.ok(result.frames.some(v=>v.error)||result.error);
    await until(()=>wallet(adminId).reserved===held+fixture.reservationMicros,scenario+' pending hold');assert.equal(wallet(adminId).balance,balance);assert.equal(fixture.snapshot().ai.usageRows.length,usageBefore);
    assert.ok(fixture.snapshot().ai.reservations.some(r=>r.owner_id===adminId&&r.status==='pending'&&r.reason?.startsWith('usage_unknown:')));
    pass(scenario+' never invents usage, releases unknown funds or creates a usage ledger row');
  }
  for(const kind of ['consumerCancel','abortSignal']) {
    await until(()=>fixture.snapshot().ai.activeProviderStreams===0,'previous provider closed');fixture.setScenario('slow');balance=wallet(adminId).balance;const held=wallet(adminId).reserved;const cancelled=fixture.snapshot().ai.providerCancelled;
    await begin(kind);await page.waitForFunction(slot=>window.__paidNativeTests[slot].firstPrimary,kind);
    if(kind==='consumerCancel')await page.evaluate(async slot=>{await window.__paidNativeTests[slot].reader.cancel();},kind);else await page.evaluate(slot=>window.__paidNativeTests[slot].abort.abort(),kind);
    await finish(kind);await until(()=>fixture.snapshot().ai.providerCancelled>cancelled&&fixture.snapshot().ai.activeProviderStreams===0,'native cancellation reaches original provider');
    assert.equal(wallet(adminId).balance,balance);assert.equal(wallet(adminId).reserved,held+fixture.reservationMicros);
    pass(kind+' crosses real native HTTP and original AbortSignal chain while retaining the unknown hold');
  }
  // Node-side operator session is separate from the native jar and never exposed to the renderer.
  const opLogin=await fetch(fixture.origin+'/api/auth/sign-in/username',{method:'POST',headers:{Origin:fixture.origin,'Content-Type':'application/json'},body:JSON.stringify({username:fixture.adminUsername,password:fixture.adminPassword,rememberMe:false})});assert.equal(opLogin.status,200);
  const opCookie=opLogin.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');assert.ok(opCookie);
  await api('/api/auth/sign-out',{});
  const username='paid_native_'+randomUUID().replaceAll('-','').slice(0,10);let registered=await api('/api/auth/sign-up/username',{username,password:fixture.adminPassword});assert.equal(registered.status,200);
  const ordinary=(await api('/api/account')).body.user.id.slice('transight:'.length);let calls=fixture.snapshot().ai.providerCalls;
  fixture.setScenario('success');await begin('insufficient');result=await finish('insufficient');assert.equal(result.status,402);assert.ok(result.frames.some(v=>v.error));assert.equal(fixture.snapshot().ai.providerCalls,calls);assert.equal(fixture.snapshot().ai.reservations.filter(r=>r.owner_id===ordinary).length,0);
  pass('insufficient original wallet returns native HTTP 402 before any provider call or reservation');
  const credited=await fetch(fixture.origin+'/api/admin/accounts/'+ordinary+'/credit',{method:'POST',headers:{Origin:fixture.origin,Cookie:opCookie,'Content-Type':'application/json'},body:JSON.stringify({amountMicros:fixture.reservationMicros,reason:'Synthetic concurrent reservation only',idempotencyKey:randomUUID()})});assert.equal(credited.status,200);
  fixture.setScenario('concurrentGate');calls=fixture.snapshot().ai.providerCalls;
  await Promise.all([begin('parallelA'),begin('parallelB')]);
  await until(()=>fixture.snapshot().ai.providerCalls===calls+1,'one gated provider');assert.equal(wallet(ordinary).reserved,fixture.reservationMicros);
  const statuses=await page.evaluate(()=>[window.__paidNativeTests.parallelA.status,window.__paidNativeTests.parallelB.status].sort());assert.deepEqual(statuses,[200,402]);
  fixture.release();const parallel=await Promise.all([finish('parallelA'),finish('parallelB')]);assert.equal(parallel.filter(r=>r.frames.some(v=>v.result)).length,1);
  await until(()=>wallet(ordinary).reserved===0,'concurrent settlement');assert.equal(wallet(ordinary).balance,fixture.reservationMicros-fixture.actualChargeMicros);assert.equal(fixture.snapshot().ai.providerCalls,calls+1);assert.equal(fixture.snapshot().ai.usageRows.filter(r=>r.owner_id===ordinary).length,1);
  pass('concurrent native attempts cannot overspend: one provider, one HTTP 402 and one exact settlement');
  await api('/api/auth/sign-out',{});calls=fixture.snapshot().ai.providerCalls;fixture.setScenario('success');await begin('unauthenticated');result=await finish('unauthenticated');assert.equal(result.status,401);assert.ok(result.frames.some(v=>v.error));assert.equal(fixture.snapshot().ai.providerCalls,calls);
  pass('unauthenticated original assist requests preserve HTTP 401 without provider calls');
  const crossOrigin=await fetch(fixture.origin+'/api/assist/v2',{method:'POST',headers:{Origin:'https://untrusted.example.invalid',Cookie:opCookie,'Content-Type':'application/json'},body:JSON.stringify(paidFixturePayload())});assert.equal(crossOrigin.status,403);assert.equal(fixture.snapshot().ai.providerCalls,calls);
  pass('original assist CSRF rejection preserves HTTP 403 without leaking an unknown server error');
  report({status:'PASS',checks,snapshot:fixture.snapshot(),realUserDatabase:false,realPayment:false,realProvider:false,deliveryBinary:false});console.log('PASS actual native paid AI streaming and original authoritative billing lifecycle');
}catch(error){report({status:'FAIL',error:error instanceof Error?error.message:String(error)});throw error;}
finally{if(browser)await browser.close().catch(()=>{});if(child&&child.exitCode===null)child.kill();if(fixture)await fixture.close();}
