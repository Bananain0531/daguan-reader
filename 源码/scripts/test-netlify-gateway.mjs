import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
import {createReaderGateway} from '../netlify/reader-gateway.mjs';
import {restoreProxyRequest} from '../lib/proxy-request.mjs';

const output = path.resolve('.sites-runtime/gateway-tests');
fs.mkdirSync(output, {recursive: true});
fs.writeFileSync(path.join(output, 'reader-json.mjs'), ts.transpileModule(fs.readFileSync('lib/reader-json.ts', 'utf8'),
  {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText);
const {readerJSON} = await import(pathToFileURL(path.join(output, 'reader-json.mjs')));
const frontendOrigin = 'https://transight-gateway-test.netlify.app', backendOrigin = 'https://reader.example.invalid';
const proxySecret = 'test-only-private-gateway-key-not-used-in-production';
const settings = {frontendOrigin, backendOrigin, proxySecret};
const request = (route, method = 'POST', origin = frontendOrigin) => new Request(frontendOrigin + route, {method,
  headers: {origin, cookie: '__Secure-transight.session_token=test-cookie', 'content-type': 'application/json', 'x-transight-client-ip': '203.0.113.99', 'accept-encoding': 'gzip, deflate, br, zstd'},
  ...(method === 'GET' ? {} : {body: '{}'})});
let calls = 0;
const gateway = createReaderGateway(settings, async incoming => {
  calls++;
  assert.equal(new URL(incoming.url).origin, backendOrigin);
  assert.equal(incoming.headers.get('x-transight-client-ip'), '198.51.100.4');
  assert.equal(incoming.headers.get('x-transight-proxy-key'), proxySecret);
  assert.equal(incoming.headers.get('cookie'), '__Secure-transight.session_token=test-cookie');
  assert.equal(incoming.headers.get('accept-encoding'), 'identity');
  assert.equal(incoming.headers.get('x-transight-nearby-stream'),null);
  if (incoming.method === 'POST') assert.equal(await incoming.text(), '{}');
  return Response.json({result: {primary: '测试翻译'}});
}, 5);
assert.equal((await gateway(request('/api/analysis', 'POST', 'https://foreign.invalid'), {ip: '198.51.100.4'})).status, 403);
assert.equal(calls, 0);
const response = await gateway(request('/api/analysis'), {ip: '198.51.100.4'});
assert.match(response.headers.get('content-type'), /transight.stream/);
assert.equal(response.headers.get('cache-control'), 'private, no-store');
assert.equal((await readerJSON(response, 'fallback')).result.primary, '测试翻译');
const researchResponse = await gateway(request('/api/research'), {ip: '198.51.100.4'});
assert.match(researchResponse.headers.get('content-type'), /transight.stream/);
assert.equal((await readerJSON(researchResponse, 'fallback')).result.primary, '测试翻译');
const imageResearchResponse = await gateway(request('/api/research/vision'), {ip: '198.51.100.4'});
assert.match(imageResearchResponse.headers.get('content-type'), /transight.stream/);
assert.equal((await readerJSON(imageResearchResponse, 'fallback')).result.primary, '测试翻译');
const documentResearchResponse = await gateway(request('/api/research/document-vision'), {ip: '198.51.100.4'});
assert.match(documentResearchResponse.headers.get('content-type'), /transight.stream/);
assert.equal((await readerJSON(documentResearchResponse, 'fallback')).result.primary, '测试翻译');
const documentIdentityResponse = await gateway(request('/api/research/document-vision', 'GET'), {ip: '198.51.100.4'});
assert.match(documentIdentityResponse.headers.get('content-type'), /application\/json/);
// Modern clients must see the primary meaning while the final frame is still
// pending, through one provider request; caching and errors retain plain JSON.
const nearbyRequest=request('/api/analysis');nearbyRequest.headers.set('x-transight-nearby-stream','1');
let completeNearby, nearbyCalls=0, nativeAborted=false;
const nativeGateway=createReaderGateway(settings,async incoming=>{
  nearbyCalls++;assert.equal(incoming.headers.get('x-transight-nearby-stream'),'1');
  incoming.signal.addEventListener('abort',()=>{nativeAborted=true;},{once:true});
  return new Response(new ReadableStream({start(controller){
    controller.enqueue(new TextEncoder().encode('{"primary":"信件"}\n'));
    completeNearby=()=>{controller.enqueue(new TextEncoder().encode('{"result":{"primary":"信件","modules":[]}}\n'));controller.close();};
  }}),{headers:{'Content-Type':'application/vnd.transight.nearby+ndjson'}});
});
const nativeResponse=await nativeGateway(nearbyRequest,{ip:'198.51.100.4'});
assert.match(nativeResponse.headers.get('content-type'),/nearby\+ndjson/);
assert.equal(nativeResponse.headers.get('cache-control'),'private, no-store');
const nativeReader=nativeResponse.body.getReader();
assert.match(new TextDecoder().decode((await nativeReader.read()).value),/信件/);
assert.equal(nearbyCalls,1);completeNearby();
assert.match(new TextDecoder().decode((await nativeReader.read()).value),/"result"/);
assert.equal((await nativeReader.read()).done,true);assert.equal(nativeAborted,false);
const nativeCache=createReaderGateway(settings,async()=>Response.json({result:{primary:'缓存词义',cached:true}}));
assert.equal((await (await nativeCache(nearbyRequest,{})).json()).result.cached,true);
const nativeError=createReaderGateway(settings,async()=>Response.json({error:'调用额度已用完'},{status:429}));
const quotaResponse=await nativeError(nearbyRequest,{});assert.equal(quotaResponse.status,429);assert.equal((await quotaResponse.json()).error,'调用额度已用完');
let cancelledNative=false;
const nativeCancellation=createReaderGateway(settings,async incoming=>{
  incoming.signal.addEventListener('abort',()=>{cancelledNative=true;},{once:true});
  return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"pending":true}\n'));}}),{headers:{'Content-Type':'application/vnd.transight.nearby+ndjson'}});
});
const cancelledReader=(await nativeCancellation(nearbyRequest,{})).body.getReader();await cancelledReader.read();await cancelledReader.cancel();assert.equal(cancelledNative,true);
// Plot follow-ups use the same low-latency native stream through Netlify.
const plotRequest=request('/api/analysis');plotRequest.headers.set('x-transight-question-stream','1');
let plotCalls=0,completePlot;
const plotGateway=createReaderGateway(settings,async incoming=>{
  plotCalls++;assert.equal(incoming.headers.get('x-transight-question-stream'),'1');
  return new Response(new ReadableStream({start(controller){
    controller.enqueue(new TextEncoder().encode('{"primary":"他担心真相暴露。"}\n'));
    completePlot=()=>{controller.enqueue(new TextEncoder().encode('{"result":{"primary":"他担心真相暴露。","task":"question"}}\n'));controller.close();};
  }}),{headers:{'Content-Type':'application/vnd.transight.nearby+ndjson'}});
});
const plotResponse=await plotGateway(plotRequest,{});
assert.match(plotResponse.headers.get('content-type'),/nearby\+ndjson/);
assert.equal(plotResponse.headers.get('cache-control'),'private, no-store');
const plotReader=plotResponse.body.getReader();
assert.match(new TextDecoder().decode((await plotReader.read()).value),/真相暴露/);
assert.equal(plotCalls,1);completePlot();
assert.match(new TextDecoder().decode((await plotReader.read()).value),/"result"/);
assert.equal((await plotReader.read()).done,true);
const plotError=await nativeError(plotRequest,{});assert.equal(plotError.status,429);assert.equal((await plotError.json()).error,'调用额度已用完');
const plotCancelledReader=(await nativeCancellation(plotRequest,{})).body.getReader();
cancelledNative=false;await plotCancelledReader.read();await plotCancelledReader.cancel();assert.equal(cancelledNative,true);
const aiDictionaryGateway=createReaderGateway(settings,async incoming=>{
  assert.equal(new URL(incoming.url).pathname,'/api/analysis/dictionary');
  assert.equal(incoming.headers.get('x-transight-question-stream'),null);
  return Response.json({result:{headword:'check',groups:[{pos:'v.',meanings:['检查']}]}});
},5);
const dictionaryRequest=request('/api/analysis/dictionary');dictionaryRequest.headers.set('x-transight-question-stream','1');
const dictionaryResponse=await aiDictionaryGateway(dictionaryRequest,{});
assert.match(dictionaryResponse.headers.get('content-type'),/transight.stream/);
assert.equal((await readerJSON(dictionaryResponse,'fallback')).result.headword,'check');
const providerGateway=createReaderGateway(settings,async incoming=>{
  assert.equal(new URL(incoming.url).pathname,'/api/analysis/provider');
  assert.equal(incoming.headers.get('origin'),settings.frontendOrigin);
  return Response.json({connected:true,model:'fixture-custom'});
},5);
const providerResponse=await providerGateway(request('/api/analysis/provider'),{});
assert.match(providerResponse.headers.get('content-type'),/transight.stream/);
assert.equal((await readerJSON(providerResponse,'fallback')).connected,true);
const pendingPayload={summaryProgress:{phase:'waiting',completed:8,total:40,retryAfterMs:1200,message:'正在等待每分钟调用额度恢复。'}};
const pendingGateway=createReaderGateway(settings,async()=>Response.json(pendingPayload,{status:202}),5);
assert.deepEqual(await readerJSON(await pendingGateway(request('/api/analysis'),{ip:'198.51.100.4'}),'fallback'),pendingPayload);
const imported={entry:{id:'test-import',title:'A long book'}};
const importGateway=createReaderGateway(settings,async()=>{await new Promise(resolve=>setTimeout(resolve,35));return Response.json(imported,{status:201});},5);
const importRequest=request('/api/library?view=entry');importRequest.headers.set('x-transight-import-id','11111111-1111-4111-8111-111111111111');
const importResponse=await importGateway(importRequest,{ip:'198.51.100.4'});
assert.match(importResponse.headers.get('content-type'),/transight.stream/);
assert.deepEqual(await readerJSON(importResponse,'fallback'),imported);
const openGateway=createReaderGateway(settings,async()=>Response.json({book:{title:'A long book'}}),5);
const openRequest=request('/api/library/test-import','GET');openRequest.headers.set('x-transight-library-stream','1');
const opened=await openGateway(openRequest,{ip:'198.51.100.4'});assert.match(opened.headers.get('content-type'),/transight.stream/);assert.equal((await readerJSON(opened,'fallback')).book.title,'A long book');
assert.equal((await (await openGateway(request('/api/library/test-import','GET'),{ip:'198.51.100.4'})).json()).book.title,'A long book');
assert.equal((await (await importGateway(request('/api/library'),{ip:'198.51.100.4'})).json()).entry.id,'test-import','Legacy open tabs retain ordinary JSON');
const largeBook={book:{text:'Mara said "hello". 雨停了😀\n'.repeat(110000)}},largeBytes=new TextEncoder().encode(JSON.stringify(largeBook));
const largeGateway=createReaderGateway(settings,async()=>{let offset=0;const response=new Response(new ReadableStream({async pull(controller){await new Promise(resolve=>setTimeout(resolve,2));if(offset>=largeBytes.length){controller.close();return;}const end=Math.min(offset+65537,largeBytes.length);controller.enqueue(largeBytes.subarray(offset,end));offset=end;}}),{headers:{'Content-Type':'application/json'}});response.json=()=>{throw new Error('The edge must never parse an entire book');};return response;},1);
assert.deepEqual(await readerJSON(await largeGateway(openRequest,{ip:'198.51.100.4'}),'fallback'),largeBook);
const cookieGateway = createReaderGateway(settings, async () => new Response('{}', {headers: {'set-cookie': '__Secure-transight.session_token=test; HttpOnly; Secure; SameSite=Lax'}}));
const cookie = await cookieGateway(request('/api/auth/sign-in/username'), {ip: '198.51.100.4'});
assert.match(cookie.headers.get('set-cookie'), /HttpOnly; Secure/);
assert.equal(cookie.headers.get('netlify-cdn-cache-control'), 'no-store');
for (const status of [401, 403, 429, 502]) {
  const failure = createReaderGateway(settings, async () => Response.json({error: '原始错误 ' + status}, {status}), 5);
  await assert.rejects(() => failure(request('/api/analysis'), {ip: '198.51.100.4'}).then(r => readerJSON(r, 'fallback')), new RegExp('原始错误 ' + status));
}
await assert.rejects(() => readerJSON(Response.json({error: '普通接口错误'}, {status: 429}), 'fallback'), /普通接口错误/);
for (const status of [502, 503]) {
  await assert.rejects(() => readerJSON(new Response('Error - temporary response', {status}), '稍后重试'),
    error => error.message === '稍后重试' && error.status === status);
}
await assert.rejects(() => readerJSON(new Response('<html>temporary upstream response</html>'), '稍后重试'),
  error => error.message === '稍后重试' && error.status === 502);
const original = new Request(backendOrigin + '/api/auth/sign-in/username', {headers: {'cf-connecting-ip': '192.0.2.10',
  'x-transight-proxy-key': proxySecret, 'x-transight-proxy-origin': frontendOrigin, 'x-transight-client-ip': '198.51.100.4'}});
const trusted = restoreProxyRequest(original, {origin: frontendOrigin, secret: proxySecret});
assert.equal(trusted.headers.get('cf-connecting-ip'), '198.51.100.4');
assert.equal(trusted.headers.get('x-transight-proxy-key'), null);
for (const config of [{origin: frontendOrigin, secret: 'wrong'}, {origin: 'https://foreign.invalid', secret: proxySecret}, {}]) {
  assert.equal(restoreProxyRequest(original, config).headers.get('cf-connecting-ip'), '192.0.2.10');
}
let aborted = false;
const cancellation = createReaderGateway(settings, incoming => new Promise((resolve, reject) => incoming.signal.addEventListener('abort', () => {aborted = true; reject(new Error('cancelled'));}, {once: true})), 5);
const cancelResponse = await cancellation(request('/api/analysis'), {ip: '198.51.100.4'});
const cancelReader = cancelResponse.body.getReader();
assert.ok((await cancelReader.read()).value.length);
await cancelReader.cancel();
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(aborted, true);

// A response delayed beyond the old CDN rewrite timeout still sends an
// immediate header/body and remains valid JSON when its result arrives.
const slow = createReaderGateway(settings, async () => {
  await new Promise(resolve => setTimeout(resolve, 27_000));
  return Response.json({result: {primary: '超过 26 秒仍完整返回'}});
}, 1000);
const start = Date.now(), slowResponse = await slow(request('/api/analysis'), {ip: '198.51.100.4'});
assert.ok(Date.now() - start < 1000);
assert.equal((await readerJSON(slowResponse, 'fallback')).result.primary, '超过 26 秒仍完整返回');
assert.ok(Date.now() - start >= 26_000);
console.log('PASS: gateway cookie forwarding, private caching, foreign-origin rejection, trusted visitor IP, streamed errors and cancellation, and a delayed response beyond 26 seconds.');
