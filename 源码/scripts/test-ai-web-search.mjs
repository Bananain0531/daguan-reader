import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';

const out=path.resolve('.sites-runtime/ai-web-search-tests');fs.mkdirSync(out,{recursive:true});
for(const name of ['ai-web-search','ai-endpoint']){
  const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");
  fs.writeFileSync(path.join(out,name+'.mjs'),code);
}
fs.writeFileSync(path.join(out,'fixture.mjs'),'export const env={};');
fs.writeFileSync(path.join(out,'analysis-material.mjs'),"export class AnalysisError extends Error{constructor(message,status=400){super(message);this.status=status;}}");
fs.writeFileSync(path.join(out,'ai-usage.mjs'),"export const reservations=[];export let reject=false;export function rejectQuota(value){reject=value;}export class AIQuotaError extends Error{};export async function reserveAIRequest(...args){if(reject)throw new AIQuotaError('quota');reservations.push(args);}");
const load=name=>import(pathToFileURL(path.join(out,name+'.mjs')));
const {searchAIWeb,parseAIWebSearchResponse,AIWebSearchError,testAIWebSearch}=await load('ai-web-search');
const usage=await load('ai-usage');
const url='https://www.gutenberg.org/ebooks/1184',fake='https://example.net/invented';
const source={url,title:'The Count of Monte Cristo'};
const samples={
  deepseek:{stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',...source}]},{type:'text',text:'实际搜索结果。'}]},
  qwen:{output:{choices:[{finish_reason:'stop',message:{content:'实际搜索结果。'}}],search_info:{search_results:[source]}}},
  doubao:{status:'completed',output:[{type:'web_search_call',status:'completed',action:{type:'search'}},{type:'message',role:'assistant',content:[{type:'output_text',text:'实际搜索结果。',annotations:[{type:'url_citation',...source}]}]}]},
  glm:{choices:[{finish_reason:'stop',message:{content:'实际搜索结果。'}}],web_search:[{link:url,title:source.title}]},
};
for(const [protocol,sample] of Object.entries(samples)){
  assert.deepEqual(parseAIWebSearchResponse(protocol,sample),{text:'实际搜索结果。',sources:[source]});
}
// Prose URLs, tool names without results, fabricated citation types, and private links never prove a search.
for(const [protocol,sample] of [
  ['deepseek',{stop_reason:'end_turn',content:[{type:'text',text:fake,citations:[{url:fake}]}]}],
  ['qwen',{output:{choices:[{finish_reason:'stop',message:{content:fake}}]}}],
  ['doubao',{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:fake,annotations:[{type:'url_citation',url:fake}]}]}]}],
  ['glm',{choices:[{finish_reason:'stop',message:{content:fake}}]}],
  ['deepseek',{stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:'https://key@safe.example.org/'}]},{type:'text',text:'source'}]}],
  ['glm',{choices:[{finish_reason:'stop',message:{content:'source'}}],web_search:[{link:'https://127.0.0.1/private'}]}],
])assert.throws(()=>parseAIWebSearchResponse(protocol,sample),error=>error instanceof AIWebSearchError&&error.reason==='no-sources');
for(const [protocol,sample] of [
  ['deepseek',{...samples.deepseek,stop_reason:'max_tokens'}],['qwen',{output:{...samples.qwen.output,choices:[{finish_reason:'length'}]}}],
  ['doubao',{...samples.doubao,status:'incomplete'}],['glm',{...samples.glm,choices:[{finish_reason:'length'}]}],
])assert.throws(()=>parseAIWebSearchResponse(protocol,sample),error=>error.reason==='incomplete');

const endpoints={
  deepseek:['https://api.deepseek.com/v1/chat/completions','https://api.deepseek.com/anthropic/v1/messages'],
  qwen:['https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions','https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation'],
  doubao:['https://ark.cn-beijing.volces.com/api/v3/chat/completions','https://ark.cn-beijing.volces.com/api/v3/responses'],
  glm:['https://open.bigmodel.cn/api/paas/v4/chat/completions','https://open.bigmodel.cn/api/paas/v4/chat/completions'],
};
const config={key:'fixture-user-only-key',model:'fixture-model',provider:'custom',owner:'reader-a',background:true,webSearch:true};
let attempts=0,callbacks=0;
for(const [protocol,[endpoint,destination]] of Object.entries(endpoints)){
  const result=await searchAIWeb({...config,url:endpoint,searchProtocol:protocol,beforeRequest(){callbacks++;}},{query:'book',system:'Return JSON.',maxSearches:500},undefined,{fetcher:async(target,init)=>{
    attempts++;assert.equal(target,destination);assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer '+config.key);assert.equal(new URL(target).origin,new URL(endpoint).origin);
    const body=JSON.parse(init.body);assert.equal(body.model,config.model);assert.equal(JSON.stringify(body).includes(config.key),false);
    if(protocol==='deepseek'){assert.equal(body.tools[0].max_uses,1);assert.equal(init.headers['x-api-key'],config.key);}
    if(protocol==='qwen'){assert.equal(body.parameters.search_options.enable_source,true);assert.equal(body.parameters.search_options.forced_search,true);}
    if(protocol==='doubao'){assert.equal(body.max_tool_calls,1);assert.deepEqual(body.tools[0].sources,['doubao']);}
    if(protocol==='glm'){assert.equal(body.tools[0].web_search.search_result,true);assert.equal(body.tools[0].web_search.require_search,true);}
    return Response.json(samples[protocol]);
  }});
  assert.equal(result.sources[0].url,url);
}
assert.equal(attempts,4);assert.equal(callbacks,4);assert.equal(usage.reservations.length,4);assert.ok(usage.reservations.every(args=>args[0]==='reader-a'&&args[2]===true));

// An explicit protocol on a relay must use that relay's own path, never the official host.
const relay='https://openrouter.ai/company/v1/chat/completions';
await searchAIWeb({...config,url:relay,searchProtocol:'deepseek'},{query:'book'},undefined,{fetcher:async(target,init)=>{
  assert.equal(target,'https://openrouter.ai/company/anthropic/v1/messages');assert.equal(init.headers.Authorization,'Bearer '+config.key);return Response.json(samples.deepseek);
}});
const deep={...config,url:endpoints.deepseek[0],searchProtocol:'deepseek'};
for(const [status,reason] of [[302,'unavailable'],[401,'authentication'],[403,'authentication'],[429,'quota'],[500,'unavailable']]){
  let called=0;await assert.rejects(searchAIWeb(deep,{query:'book'},undefined,{fetcher:async()=>{called++;return new Response('secret-upstream-diagnostic',{status,headers:status===302?{Location:'https://bad.example.org/steal'}:{}});}}),error=>error.reason===reason&&!error.message.includes('secret-upstream'));assert.equal(called,1);
}
await assert.rejects(searchAIWeb(deep,{query:'book'},undefined,{fetcher:async()=>new Response('x'.repeat(220001))}),error=>error.reason==='incomplete');
await assert.rejects(searchAIWeb(deep,{query:'book'},undefined,{fetcher:async()=>new Response('secret malformed JSON')}),error=>error.reason==='unavailable'&&!error.message.includes('secret'));
await assert.rejects(searchAIWeb(deep,{query:'book'},undefined,{timeoutMs:5,fetcher:async(_,init)=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}))}),error=>error.reason==='timeout');
const abort=new AbortController();abort.abort();let outbound=0;
await assert.rejects(searchAIWeb(deep,{query:'book'},abort.signal,{fetcher:async()=>{outbound++;return Response.json(samples.deepseek);}}),error=>error.name==='AbortError');assert.equal(outbound,0);
const before=usage.reservations.length;
for(const [extra,reason] of [[{webSearch:false},'disabled'],[{searchProtocol:'none'},'disabled'],[{searchProtocol:'kimi'},'unsupported']])await assert.rejects(searchAIWeb({...deep,...extra},{query:'book'}),error=>error.reason===reason);
assert.equal(usage.reservations.length,before);
usage.rejectQuota(true);await assert.rejects(searchAIWeb(deep,{query:'book'}),error=>error instanceof usage.AIQuotaError);usage.rejectQuota(false);
assert.deepEqual(await testAIWebSearch({...deep,webSearch:false}),{status:'disabled',message:'联网搜索未开启。'});
assert.equal((await testAIWebSearch({...deep,searchProtocol:'kimi'})).status,'unavailable');
const oldFetch=globalThis.fetch;
try{
  globalThis.fetch=async()=>Response.json(samples.deepseek);assert.equal((await testAIWebSearch(deep)).status,'available');
  globalThis.fetch=async()=>new Response('failure',{status:403});assert.equal((await testAIWebSearch(deep)).status,'unavailable');
}finally{globalThis.fetch=oldFetch;}
console.log('AI web-search adapters: metadata, four protocols, credential routing, limits, failures, quota and capability tests passed.');
