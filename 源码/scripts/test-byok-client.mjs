import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import ts from 'typescript';import {pathToFileURL} from 'node:url';
const out=path.resolve('.sites-runtime/byok-client-tests');fs.mkdirSync(out,{recursive:true});
for(const name of ['deepseek-client','ai-endpoint','ai-usage']){
 const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");fs.writeFileSync(path.join(out,name+'.mjs'),code);
}
fs.writeFileSync(path.join(out,'analysis-material.mjs'),"export class AnalysisError extends Error{constructor(message,status=400){super(message);this.status=status;}}");fs.writeFileSync(path.join(out,'fixture.mjs'),'export const env={};');
fs.writeFileSync(path.join(out,'billed-provider-fetch.mjs'),ts.transpileModule(fs.readFileSync('lib/billed-provider-fetch.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("'cloudflare:workers'","'./fixture.mjs'").replace("'./billing'","'./billing.mjs'").replace("'./analysis-material'","'./analysis-material.mjs'"));
fs.writeFileSync(path.join(out,'billing.mjs'),"export async function reservePlatformAI(){return null}export async function settlePlatformAI(){}export async function failPlatformAI(){}");
const load=name=>import(pathToFileURL(path.join(out,name+'.mjs'))),{normalizeAIEndpoint,isPublicAIAddress,assertPublicAIEndpoint}=await load('ai-endpoint'),{deepSeekJSON,completionBody}=await load('deepseek-client');
assert.equal(normalizeAIEndpoint('https://api.openai.com'),'https://api.openai.com/v1/chat/completions');
assert.equal(normalizeAIEndpoint('https://api.openai.com/v1/'),'https://api.openai.com/v1/chat/completions');
assert.equal(normalizeAIEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1'),'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
assert.equal(normalizeAIEndpoint('https://api.deepseek.com/chat/completions'),'https://api.deepseek.com/chat/completions');
for(const bad of ['http://api.openai.com/v1','https://key@api.openai.com','https://api.openai.com/?key=x','https://api.openai.com/#key','https://api.openai.com:8443','https://localhost/v1','https://example.local/v1','https://127.0.0.1/v1','https://2130706433','https://0x7f000001','https://[::1]/v1','https://api.openai.com/v1/responses','https://api.openai.com/v1/messages'])assert.throws(()=>normalizeAIEndpoint(bad),undefined,bad);
for(const ip of ['0.0.0.0','10.1.1.1','127.0.0.1','100.64.1.1','169.254.169.254','172.16.0.1','192.168.2.1','192.0.2.10','198.18.0.1','203.0.113.1','224.0.0.1','::1','::ffff:7f00:1','fd00::1','fe80::1','2001:db8::1','2002:7f00:1::','2001::1','3fff::1'])assert.equal(isPublicAIAddress(ip),false,ip);
for(const ip of ['1.1.1.1','8.8.8.8','172.32.2.1','2606:4700::1111','2001:4860:4860::8888','2a00:1450:4001:81b::200e'])assert.equal(isPublicAIAddress(ip),true,ip);
const {env}=await load('fixture');let blockedDNS=0;await assert.rejects(()=>assertPublicAIEndpoint('https://preview.transight-check.net/v1',undefined,async()=>{blockedDNS++;return Response.json({});}),/本地预览/);assert.equal(blockedDNS,0);env.AI_PUBLIC_EGRESS_ONLY='true';
let dnsCalls=0;const resolver=async url=>{dnsCalls++;assert.match(String(url),/^https:\/\/cloudflare-dns.com\/dns-query\?/);return Response.json({Status:0,Answer:[{type:1,data:'1.1.1.1',TTL:60}]});};
await assertPublicAIEndpoint('https://llm.transight-check.net/v1',undefined,resolver);await assertPublicAIEndpoint('https://llm.transight-check.net/v1',undefined,resolver);assert.equal(dnsCalls,2,'Both record types checked once then cached');
await assert.rejects(()=>assertPublicAIEndpoint('https://private.transight-check.net/v1',undefined,async()=>Response.json({Status:0,Answer:[{type:1,data:'127.0.0.1',TTL:60}]})),/公网/);
await assert.rejects(()=>assertPublicAIEndpoint('https://mixed.transight-check.net/v1',undefined,async url=>Response.json({Status:0,Answer:[String(url).endsWith('AAAA')?{type:28,data:'fd00::1'}:{type:1,data:'1.1.1.1'}]})),/公网/);
await assert.rejects(()=>assertPublicAIEndpoint('https://unavailable.transight-check.net/v1',undefined,async()=>{throw new Error('resolver failure');}),/公网/);
const config={provider:'custom',url:'https://api.openai.com/v1',key:'test-secret-only',model:'gpt-4.1-mini'},completion=value=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
let calls=0;const result=await deepSeekJSON(config,'Return JSON',{},undefined,async(url,init)=>{calls++;assert.equal(url,'https://api.openai.com/v1/chat/completions');assert.equal(init.headers.Authorization,'Bearer test-secret-only');assert.equal(init.redirect,'manual');const body=JSON.parse(init.body);assert.equal(body.model,config.model);assert.equal(body.max_completion_tokens,3500);assert.equal(body.max_tokens,undefined);assert.equal(body.thinking,undefined);return completion({ok:true});});assert.deepEqual(result,{ok:true});assert.equal(calls,1);
const generic=completionBody({...config,model:'Qwen/Qwen3-8B'},'https://api.siliconflow.cn/v1/chat/completions','JSON',{},2048);assert.equal(generic.max_tokens,2048);assert.equal(generic.thinking,undefined);
const reasoning=completionBody({...config,model:'gpt-5'},'https://api.openai.com/v1/chat/completions','JSON',{},512);assert.equal(reasoning.temperature,undefined);assert.equal(reasoning.max_completion_tokens,4096);
// Official presets must support bounded JSON replies without spending their
// output budget on hidden reasoning. Unverified model/host combinations stay generic.
const presets=[
 {service:'qwen',url:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',model:'qwen-plus',switchName:'enable_thinking',switchValue:false},
 {service:'qwen',url:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',model:'qwen-flash',switchName:'enable_thinking',switchValue:false},
 {service:'doubao',url:'https://ark.cn-beijing.volces.com/api/v3/chat/completions',model:'doubao-seed-2-1-pro-260915',switchName:'thinking',switchValue:{type:'disabled'}},
 {service:'glm',url:'https://open.bigmodel.cn/api/paas/v4/chat/completions',model:'glm-4.7',switchName:'thinking',switchValue:{type:'disabled'}},
 {service:'kimi',url:'https://api.moonshot.cn/v1/chat/completions',model:'kimi-k2.5',switchName:'thinking',switchValue:{type:'disabled'}},
 {service:'kimi',url:'https://api.moonshot.ai/v1/chat/completions',model:'kimi-k2.6',switchName:'thinking',switchValue:{type:'disabled'}},
];
for(const preset of presets){
 const providerConfig={...config,...preset};
 const body=completionBody(providerConfig,preset.url,'JSON',{},512);assert.deepEqual(body[preset.switchName],preset.switchValue);assert.equal(body.temperature,preset.service==='kimi'?undefined:0.2);assert.deepEqual(body.response_format,{type:'json_object'});assert.equal(body.max_tokens,512);assert.equal(body.stream,false);
 const output=await deepSeekJSON(providerConfig,'Return JSON',{test:'connection'},undefined,async(url,init)=>{assert.equal(url,preset.url);assert.equal(init.headers.Authorization,'Bearer test-secret-only');const sent=JSON.parse(init.body);assert.deepEqual(sent[preset.switchName],preset.switchValue);if(preset.service==='kimi')assert.equal('temperature' in sent,false);return completion({ok:true});},512);assert.deepEqual(output,{ok:true});
 for(const [override,url] of [[{service:'generic'},preset.url],[{},'https://api.siliconflow.cn/v1/chat/completions'],[{model:'unverified-model'},preset.url],[{},'https://'+new URL(preset.url).hostname+'.relay.invalid/v1/chat/completions']]){
  const genericBody=completionBody({...providerConfig,...override},url,'JSON',{},512);assert.equal(genericBody.thinking,undefined);assert.equal(genericBody.enable_thinking,undefined);assert.equal(genericBody.temperature,0.2);
 }
}
const workspaceBody=completionBody({...config,service:'qwen',model:'qwen-plus'},'https://workspace-id.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions','JSON',{},512);assert.equal(workspaceBody.enable_thinking,false);
for(const [service,model,url] of [['qwen','qwen-max','https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'],['doubao','ep-unknown-model','https://ark.cn-beijing.volces.com/api/v3/chat/completions'],['glm','glm-5.3','https://open.bigmodel.cn/api/paas/v4/chat/completions'],['kimi','kimi-k3','https://api.moonshot.cn/v1/chat/completions']]){
 const untouched=completionBody({...config,service,model},url,'JSON',{},512);assert.equal(untouched.thinking,undefined);assert.equal(untouched.enable_thinking,undefined);
}
const previews=[];await deepSeekJSON({...config,onPrimary:text=>previews.push(text)},'JSON',{},undefined,async()=>completion({primary:'含义',modules:[]}));assert.deepEqual(previews,['含义'],'A provider ignoring stream still supplies the final JSON and meaning');
const event=content=>'data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]});await deepSeekJSON({...config,onPrimary:text=>previews.push(text)},'JSON',{},undefined,async()=>new Response(event('{"primary":"流式结果","modules":[]}'),{headers:{'content-type':'text/event-stream'}}));assert.deepEqual(previews,['含义','流式结果'],'Compatible SSE may finish with stop and EOF');
let redirects=0;await assert.rejects(()=>deepSeekJSON(config,'JSON',{},undefined,async()=>{redirects++;return new Response('test-secret-only',{status:307,headers:{location:'https://evil.test'}});}),/重定向/);assert.equal(redirects,1,'Never follow redirects with credentials');
let failures=0;await assert.rejects(()=>deepSeekJSON(config,'JSON',{},undefined,async()=>{failures++;return new Response('upstream leaked test-secret-only',{status:401});}),error=>/密钥无效/.test(error.message)&&!error.message.includes('test-secret-only'));assert.equal(failures,1,'No silent platform fallback or auth retry');
let sent=0;const aborted=new AbortController();aborted.abort();await assert.rejects(()=>deepSeekJSON(config,'JSON',{},aborted.signal,async()=>{sent++;return completion({ok:true});}),/取消/);assert.equal(sent,0);
console.log('BYOK client checks passed: endpoint normalization/public destination checks, provider body compatibility, JSON/SSE, cancellation, no redirect/secret leakage/fallback.');
