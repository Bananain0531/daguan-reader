import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {createReaderGateway} from '../netlify/reader-gateway.mjs';

// Exercise the actual route, response reader and shared error classes. Only
// authentication, configuration and task execution are isolated from services.
const folder=path.resolve('.sites-runtime/local-assist-translation-contract-tests');
fs.mkdirSync(folder,{recursive:true});
function write(name,code){
  const target=path.join(folder,name+'.mjs');
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,code);
}
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id==='cloudflare:workers'?'./cloudflare-fixture.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  write(name,code);
}
for(const name of ['analysis-material','ai-usage','deepseek-client','research-translation-types','research-translation-quality','reader-json'])compile('lib/'+name+'.ts',name);
compile('lib/research-translation-service.ts','actual-research-translation-service');
compile('app/api/assist/v2/route.ts','route');
write('fixture',`
  export const state={outcome:null,calls:[],owner:'contract-owner',config:{provider:'custom',key:'contract-private-key-never-forward',model:'contract-model',url:'https://provider.invalid/v1/chat/completions',revision:'contract-revision'}};
  export async function runTranslation(owner,input,signal,fetcher,cacheKey,config){
    state.calls.push({owner,input,signal,fetcher,cacheKey,config});
    if(state.outcome instanceof Error)throw state.outcome;
    return state.outcome;
  }
`);
write('cloudflare-fixture','export const env={};');
write('book-content',`const unused=()=>{throw new Error('Unexpected book-content call');};export {unused as contentParagraphs,unused as bookLayout,unused as readingLocationLabel};`);
write('library-api',`import {state} from './fixture.mjs';export async function libraryUser(){return state.owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
write('analysis-api','export async function readAnalysisJson(request){return request.json();}');
write('local-ai-config',`import {state} from './fixture.mjs';export async function resolveLocalAIConfig(){return state.config;}`);
write('ai-connection-config',`import {state} from './fixture.mjs';export async function resolveAccountAIConfig(){return state.config;}export function requireVisionConfig(config){return config;}`);
write('ai-endpoint',`export async function assertPublicAIEndpoint(){throw new Error('Unexpected provider endpoint resolution');}`);
write('research-translation-service',`export {runTranslation as runResearchTranslation} from './fixture.mjs';export async function researchTranslationIdentity(){throw new Error('Unexpected identity call');}`);
const unused='()=>{throw new Error("Unexpected unrelated assist task");}';
for(const [name,exports] of [
  ['local-assist/server-reading',['runLocalReading']],
  ['research-analysis',['runResearchAnalysis']],
  ['research-vision',['runResearchVision']],
  ['research-document-vision',['runResearchDocumentVision','researchDocumentVisionCacheKey']],
  ['ai-dictionary',['runAIDictionary']],
  ['favorite-translation',['translateFavoriteContent']],
])write(name,exports.map(name=>`export const ${name}=${unused};`).join('\n'));
for(const [name,schema] of [['research-types','researchRequestSchema'],['research-vision-types','researchVisionRequestSchema'],['research-document-types','researchDocumentVisionRequestSchema'],['ai-dictionary-types','aiDictionaryRequestSchema']])write(name,`export const ${schema}={parse:${unused}};`);
write('local-assist/preprocessing-service',`import {AnalysisError} from '../analysis-material.mjs';export class PreprocessingOutputError extends AnalysisError {}export const runPreprocessing=${unused};`);
write('chinese-analysis',`export const chineseSystemInstructions='unused';export const validateChineseAnswer=${unused};`);

const load=name=>import(pathToFileURL(path.join(folder,name+'.mjs')));
const {POST}=await load('route'),{readerJSON}=await load('reader-json'),{state}=await load('fixture');
const {AnalysisError}=await load('analysis-material'),{AIQuotaError}=await load('ai-usage');
const {DeepSeekHTTPError,DeepSeekOutputError}=await load('deepseek-client');
const {ResearchTranslationOutputError}=await load('actual-research-translation-service');
const {RESEARCH_TRANSLATION_INCOMPLETE}=await load('research-translation-types');
const hash='a'.repeat(64),blocks=[0,1,2].map(index=>({id:`p1-b${index}-${hash.slice(0,16)}`,page:1,index,text:`Scientific source block ${index}.`,sourceHash:hash}));
const input={documentId:'pdf-'+hash,title:'Translation contract fixture',targetLanguage:'zh-CN',providerRevision:state.config.revision,blocks};
const partial={model:state.config.model,providerRevision:state.config.revision,cacheKey:'contract-cache',translations:blocks.slice(0,2).map(block=>({id:block.id,translation:'已完整验证的译文。'})),missingBlockIds:[blocks[2].id]};
const rawSecret='contract-raw-model-content-never-forward';
function privateFields(error){return Object.assign(error,{apiKey:state.config.key,raw:rawSecret,details:{connection:state.config}});}
function failure(name,error,metadata={}){return {name,outcome:privateFields(error),status:error.status,expected:{error:error.message,status:error.status,...metadata}};}
const cases=[
  {name:'partial answer',outcome:partial,status:200,expected:partial},
  failure('incomplete batch',new ResearchTranslationOutputError(),{errorCode:RESEARCH_TRANSLATION_INCOMPLETE}),
  failure('minute quota',new AIQuotaError('一分钟额度暂满','minute',12000),{quotaKind:'minute',retryAfterMs:12000}),
  failure('user day quota',new AIQuotaError('用户今日额度已满','user-day'),{quotaKind:'user-day',retryAfterMs:0}),
  failure('site day quota',new AIQuotaError('站点今日额度已满','site-day'),{quotaKind:'site-day',retryAfterMs:0}),
  ...[401,402,403].map(status=>failure('provider '+status,new DeepSeekHTTPError('请检查 AI 接口配置 '+status,status),{providerStatus:status})),
  failure('provider rate limit',new DeepSeekHTTPError('AI 服务请求过快',429,45000),{providerStatus:429,retryAfterMs:45000}),
  failure('provider rate limit without delay',new DeepSeekHTTPError('AI 服务请求过快',429),{providerStatus:429}),
  failure('raw output error',new DeepSeekOutputError('json',rawSecret)),
  failure('unrecognized metadata',Object.assign(new AnalysisError('公开且稳定的错误',502),{code:'unrecognized-code',providerStatus:401,retryAfterMs:123,quotaKind:'minute'})),
  {name:'unexpected private error',outcome:privateFields(new Error(state.config.key+' '+rawSecret)),status:503,expected:{error:'助读暂时无法完成，请稍后重试。',status:503}},
];
const settings={backendOrigin:'https://backend.invalid',frontendOrigin:'https://translation-contract.invalid',proxySecret:'contract-gateway-secret-at-least-32-characters'};
const gateway=createReaderGateway(settings,request=>POST(request),1);
function request(stream){return new Request(settings.frontendOrigin+'/api/assist/v2',{method:'POST',headers:{Origin:settings.frontendOrigin,'Content-Type':'application/json',...(stream?{'X-Transight-Assist-Stream':'1'}:{})},body:JSON.stringify({task:'research-translation',input,stream})});}
async function verifyReader(response,test){
  if(test.status===200){assert.deepEqual(await readerJSON(response,'fallback'),test.expected);return;}
  await assert.rejects(()=>readerJSON(response,'fallback'),error=>{
    assert.equal(error.message,test.expected.error,test.name);
    assert.equal(error.status,test.status,test.name);
    assert.equal(error.code,test.expected.errorCode,test.name);
    for(const key of ['quotaKind','providerStatus','retryAfterMs'])assert.equal(error[key],test.expected[key],test.name+' '+key);
    assert.ok(!JSON.stringify(error).includes(rawSecret));
    return true;
  });
}
const originalFetch=globalThis.fetch;let providerRequests=0,verified=0;
globalThis.fetch=async()=>{providerRequests++;throw new Error('Provider requests are forbidden in this contract test');};
try{
  for(const transport of ['direct JSON','gateway JSON','direct NDJSON','gateway NDJSON'])for(const test of cases){
    const stream=transport.includes('NDJSON');state.outcome=test.outcome;
    const before=state.calls.length,response=transport.startsWith('gateway')?await gateway(request(stream),{}):await POST(request(stream));
    const clientResponse=stream?undefined:response.clone(),wire=await response.text();
    assert.equal(state.calls.length,before+1,transport+' '+test.name+' dispatch count');
    const called=state.calls.at(-1);assert.equal(called.owner,state.owner);assert.deepEqual(called.input,input);assert.equal(called.config.key,state.config.key);assert.equal(called.signal.aborted,false);
    assert.match(response.headers.get('cache-control'),/private, no-store/);
    assert.ok(!wire.includes(state.config.key),transport+' '+test.name+' private key');
    assert.ok(!wire.includes(rawSecret),transport+' '+test.name+' raw model content');
    if(stream){
      assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/application\/vnd\.transight\.nearby\+ndjson/);
      assert.deepEqual(wire.trim().split('\n').map(line=>JSON.parse(line)),[{pending:true},test.expected],transport+' '+test.name);
    }else{
      const envelope=JSON.parse(wire);
      if(transport.startsWith('gateway')){assert.equal(response.status,200);assert.deepEqual(envelope,{status:test.status,data:test.expected},transport+' '+test.name);}
      else{assert.equal(response.status,test.status);assert.deepEqual(envelope,test.expected,transport+' '+test.name);}
      await verifyReader(clientResponse,test);
    }
    verified++;
  }
}finally{globalThis.fetch=originalFetch;}
assert.equal(providerRequests,0,'Contract tests cannot make actual provider requests');
console.log(`PASS assist v2 translation contract: ${verified} direct/gateway JSON/NDJSON cases preserve partial IDs and approved error metadata, hide private content, and make zero provider requests.`);

