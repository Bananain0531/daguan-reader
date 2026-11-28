import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {createReaderGateway} from '../netlify/reader-gateway.mjs';

// The real route, preprocessing service, grounding parser and provider transport
// run together. Authentication, config and every actual network request are mocked.
const folder=path.resolve('.sites-runtime/preprocessing-server-tests');fs.mkdirSync(folder,{recursive:true});
const target=file=>path.join(folder,file.replace(/\.ts$/,'.mjs'));
function write(file,code){fs.mkdirSync(path.dirname(target(file)),{recursive:true});fs.writeFileSync(target(file),code);}
function compile(file){
  const output=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>{
      if(!id.startsWith('.')&&!id.startsWith('@/')&&id!=='cloudflare:workers')return `from '${id}'`;
      const destination=id==='cloudflare:workers'?path.join(folder,'cloudflare-fixture.mjs'):id.startsWith('@/')?target(id.slice(2)+'.ts'):target(path.relative('.',path.resolve(path.dirname(file),id+'.ts')));
      let relative=path.relative(path.dirname(target(file)),destination).replaceAll('\\','/');if(!relative.startsWith('.'))relative='./'+relative;
      return `from '${relative}'`;
    });write(file,output);
}
for(const file of ['app/api/assist/v2/route.ts','lib/local-assist/preprocessing-service.ts','lib/local-assist/preprocessing-core.ts','lib/deepseek-client.ts','lib/analysis-material.ts','lib/ai-usage.ts','lib/reader-json.ts'])compile(file);
write('cloudflare-fixture.ts','export const env={};');
write('fixture.ts',`export const state={config:{provider:'platform',key:'test-private-api-key-never-forward',model:'test-model'},owner:'preprocess-contract-owner'};`);
write('lib/library-api.ts',`import {state} from '../fixture.mjs';export async function libraryUser(){return state.owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
write('lib/analysis-api.ts','export async function readAnalysisJson(request){return request.json();}');
write('lib/local-ai-config.ts',`import {state} from '../fixture.mjs';export async function resolveLocalAIConfig(){return state.config;}`);
write('lib/ai-endpoint.ts',`export async function assertPublicAIEndpoint(){throw Error('Unexpected custom endpoint');}`);
const unused='()=>{throw Error("Unexpected unrelated assist task");}';
for(const [name,exports] of [
  ['book-content',['contentParagraphs','bookLayout','readingLocationLabel']],
  ['local-assist/server-reading',['runLocalReading']],['research-analysis',['runResearchAnalysis']],['research-vision',['runResearchVision']],
  ['research-document-vision',['runResearchDocumentVision','researchDocumentVisionCacheKey']],['research-translation-service',['runResearchTranslation','researchTranslationIdentity']],
  ['ai-connection-config',['requireVisionConfig']],['ai-dictionary',['runAIDictionary']],['favorite-translation',['translateFavoriteContent']],
])write('lib/'+name+'.ts',exports.map(name=>`export const ${name}=${unused};`).join('\n'));
for(const [name,exports] of [['research-types',['researchRequestSchema']],['research-vision-types',['researchVisionRequestSchema']],['research-document-types',['researchDocumentVisionRequestSchema']],['research-translation-types',['researchTranslationRequestSchema']],['ai-dictionary-types',['aiDictionaryRequestSchema']]])write('lib/'+name+'.ts',exports.map(name=>`export const ${name}={parse:${unused}};`).join('\n')+(name==='research-translation-types'?"export const RESEARCH_TRANSLATION_INCOMPLETE='research_translation_incomplete';":''));
write('lib/chinese-analysis.ts',`export const chineseSystemInstructions='unused';export const validateChineseAnswer=${unused};`);
const load=file=>import(pathToFileURL(target(file)));
const {POST}=await load('app/api/assist/v2/route.ts'),{state}=await load('fixture.ts'),{readerJSON}=await load('lib/reader-json.ts');
const {closedPreprocessScenes,preprocessUsage}=await load('lib/local-assist/preprocessing-service.ts');
const privateRaw='PRIVATE_REJECTED_MODEL_TEXT_NEVER_FORWARD';
const sources=[{id:'c0p0o0',text:'Mara waited by the grocery checkout. She checked the time.',anchor:{chapter:0,paragraph:0,start:0,end:56}},{id:'c0p1o0',text:'Then she remembered the appointment and hurried outside.',anchor:{private:'NEVER_FORWARD_SOURCE_ANCHOR'}}];
const scene=(index=0)=>({summary:index?'She hurries outside.':'Mara waits at checkout.',entities:['Mara'],locations:['grocery checkout'],events:['waits'],keywords:['结账'],sourceIds:[sources[index].id],quotes:[{sourceId:sources[index].id,quote:index?'remembered the appointment':'Mara waited by the grocery checkout.'}],status:'explicit'});
const usage={prompt_tokens:371,completion_tokens:123};
const model=(value,finish='stop',counts={...usage,private:state.config.key})=>Response.json({choices:[{finish_reason:finish,message:{content:typeof value==='string'?value:JSON.stringify(value)}}],...(counts===null?{}:{usage:counts})});
const invalidQuote={...scene(1),summary:privateRaw,quotes:[{sourceId:sources[1].id,quote:'The telephone rang before she left.'}]};
const issue=(sceneIndex,code,message,sourceIds=[])=>({sceneIndex,code,message,sourceIds});
const invalidResponse=issue(null,'invalid-response','AI 场景记录未完整返回。');
const error=(issues,inputCount=0,truncated=false,counts=usage)=>({error:'这一批场景记录未通过原文核对，可重新处理此批。',status:502,errorCode:'preprocess_output_invalid',providerOutcome:'completed',usage:counts,preprocessRecovery:{issues,inputCount,recoveredQuotes:0,truncated}});
const quoteIssue={...issue(1,'invalid-quote','场景引文与原文不一致。',[sources[1].id]),quoteIndex:0};
const cases=[
  {name:'complete grounded response',response:()=>model({scenes:[{...scene(),private:privateRaw}]}),expected:{scenes:[scene()],usage}},
  {name:'valid scene survives rejected neighbor',response:()=>model({scenes:[scene(),invalidQuote]}),expected:{scenes:[scene()],usage,preprocessRecovery:{issues:[quoteIssue],inputCount:2,recoveredQuotes:0,truncated:false}}},
  {name:'all quotes invalid preserves usage',response:()=>model({scenes:[invalidQuote]}),status:502,expected:error([{...quoteIssue,sceneIndex:0}],1)},
  {name:'unknown source cannot leak into issues',response:()=>model({scenes:[{...scene(),sourceIds:[privateRaw]}]}),status:502,expected:error([issue(0,'invalid-source','场景原文位置无法核对。')],1)},
  {name:'empty scenes require repair',response:()=>model({scenes:[]}),status:502,expected:error([issue(null,'empty-scenes','AI 未返回可核对的场景记录。')])},
  {name:'wrong model schema preserves usage',response:()=>model({scenes:privateRaw}),status:502,expected:error([invalidResponse])},
  {name:'truncated output salvages only closed scene',response:()=>model('{"scenes":['+JSON.stringify(scene())+',{"summary":"'+privateRaw,'length'),expected:{scenes:[scene()],usage,preprocessRecovery:{issues:[invalidResponse],inputCount:1,recoveredQuotes:0,truncated:true}}},
  {name:'truncated first scene not salvaged',response:()=>model('{"scenes":[{"summary":"'+privateRaw,'length'),status:502,expected:error([invalidResponse],0,true)},
  {name:'broken JSON salvages closed scene with explicit issue',response:()=>model('{"scenes":['+JSON.stringify(scene())+',{"summary":"'+privateRaw),expected:{scenes:[scene()],usage,preprocessRecovery:{issues:[invalidResponse],inputCount:1,recoveredQuotes:0,truncated:false}}},
  {name:'invalid completion envelope preserves usage',response:()=>Response.json({usage:{...usage,private:privateRaw},private:privateRaw}),status:502,expected:error([invalidResponse])},
  {name:'received output without usage is known completed',response:()=>model(privateRaw,'stop',null),status:502,expected:error([invalidResponse],0,false,{})},
  {name:'network error remains outcome uncertain',response:()=>{throw Error(privateRaw+' '+state.config.key);},status:502,expected:{error:'暂时无法连接 AI 服务，请检查网络后重试。',status:502}},
  {name:'unreadable provider envelope remains uncertain',response:()=>new Response(privateRaw,{headers:{'Content-Type':'application/json'}}),status:502,expected:{error:'AI 服务的响应格式无法读取，请重试。',status:502}},
  ...[401,402,403,429].map(status=>({name:'provider '+status,response:()=>new Response(privateRaw,{status,headers:status===429?{'Retry-After':'2'}:{}}),status:status===429?429:502,expected:{error:({401:'AI 接口密钥无效，请检查配置。',402:'AI 服务账号余额不足，请在开放平台检查额度。',403:'AI 服务拒绝了本次请求，请检查账号权限。',429:'AI 服务请求过于频繁，请稍后重试。'})[status],status:status===429?429:502,providerStatus:status,...(status===429?{retryAfterMs:2000}:{})}})),
  {name:'unknown provider 5xx remains outcome uncertain',response:()=>new Response(privateRaw,{status:503}),status:502,expected:{error:'AI 服务暂时繁忙，请稍后重试。',status:502}},
];
const settings={backendOrigin:'https://backend.invalid',frontendOrigin:'https://preprocess-contract.invalid',proxySecret:'preprocess-contract-gateway-secret-at-least-32-characters'};
const gateway=createReaderGateway(settings,request=>POST(request),1);
const request=(stream,source=sources)=>new Request(settings.frontendOrigin+'/api/assist/v2',{method:'POST',headers:{Origin:settings.frontendOrigin,'Content-Type':'application/json',...(stream?{'X-Transight-Assist-Stream':'1'}:{})},body:JSON.stringify({task:'preprocess',sources:source,budget:{maxOutputTokens:2400},stream})});
let providerReply,providerRequests=0,checked=0;const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
  providerRequests++;assert.equal(String(url),'https://api.deepseek.com/chat/completions');assert.equal(options.headers.Authorization,'Bearer '+state.config.key);
  const body=JSON.parse(options.body);assert.equal(body.stream,false,'background preprocessing must never start provider streaming');assert.ok(!('max_tokens' in body));
  assert.match(body.messages[0].content,/严禁翻译、改写/);assert.match(body.messages[0].content,/最多 6 个/);
  assert.deepEqual(JSON.parse(body.messages[1].content),{sources:sources.map(({id,text})=>({id,text}))});
  return providerReply();
};
try{
  for(const transport of ['direct JSON','gateway JSON','direct NDJSON','gateway NDJSON'])for(const test of cases){
    providerReply=test.response;const before=providerRequests,stream=transport.includes('NDJSON');
    const response=transport.startsWith('gateway')?await gateway(request(stream),{}):await POST(request(stream));
    const clone=stream?undefined:response.clone(),wire=await response.text();assert.equal(providerRequests,before+1,transport+' '+test.name+' no hidden retries');
    assert.ok(!wire.includes(privateRaw),transport+' '+test.name+' rejected raw content');assert.ok(!wire.includes(state.config.key),transport+' '+test.name+' private key');assert.ok(!wire.includes('NEVER_FORWARD_SOURCE_ANCHOR'));
    assert.match(response.headers.get('cache-control'),/private, no-store/);
    if(stream){assert.equal(response.status,200);assert.deepEqual(wire.trim().split('\n').map(line=>JSON.parse(line)),[{pending:true},test.expected],transport+' '+test.name);}
    else{
      const status=test.status||200;assert.deepEqual(JSON.parse(wire),transport.startsWith('gateway')?{status,data:test.expected}:test.expected,transport+' '+test.name);
      assert.equal(response.status,transport.startsWith('gateway')?200:status);
      if(status===200)assert.deepEqual(await readerJSON(clone,'fallback'),test.expected);
      else await assert.rejects(()=>readerJSON(clone,'fallback'),received=>{
        assert.equal(received.status,status);assert.equal(received.code,test.expected.errorCode);
        if(test.expected.providerOutcome){assert.equal(received.providerOutcome,'completed');assert.deepEqual(received.usage,test.expected.usage);assert.deepEqual(received.preprocessRecovery,test.expected.preprocessRecovery);}
        else assert.equal(received.providerOutcome,undefined);
        return true;
      });
    }
    checked++;
  }
  for(const [status,invalidSources] of [[400,[sources[0],sources[0]]],[400,Array.from({length:401},(_,index)=>({id:'s'+index,text:'x'}))],[400,[{id:'a',text:'x'.repeat(30001)}]],[413,Array.from({length:3},(_,index)=>({id:'s'+index,text:'x'.repeat(30000)}))]]){
    const before=providerRequests,response=await POST(request(false,invalidSources));assert.equal(response.status,status);assert.equal(providerRequests,before,'Invalid batch must fail before provider request');
  }
}finally{globalThis.fetch=originalFetch;}
assert.deepEqual(preprocessUsage({prompt_tokens:'10',completion_tokens:-1,input_tokens:12,output_tokens:19,private:privateRaw}),{prompt_tokens:12,completion_tokens:19});
assert.deepEqual(closedPreprocessScenes('{"other":{"scenes":[{}]}}'),[]);
const escapedRow={quote:'brace } and escaped " end',nested:{a:[1,2]}};
assert.deepEqual(closedPreprocessScenes('{"scenes":['+JSON.stringify(escapedRow)+',{"unfinished":"'),[escapedRow]);
assert.deepEqual(closedPreprocessScenes('{"scenes":[{"unfinished":"nested } and \\"'),[]);
console.log(`PASS preprocessing server: ${checked} direct/gateway JSON/NDJSON cases; exact-source grounding, explicit partial salvage, sanitized usage on invalid output, bounded input, zero external calls and no hidden retries.`);
