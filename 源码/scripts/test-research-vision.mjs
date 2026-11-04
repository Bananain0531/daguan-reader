import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {deflateSync} from 'node:zlib';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/research-vision-tests');
fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['research-vision','research-vision-types','research-document-types','research-types','deepseek-client','analysis-api'])compile('lib/'+name+'.ts',name);
compile('app/api/research/vision/route.ts','route');
fs.writeFileSync(path.join(output,'analysis-material.mjs'),'export class AnalysisError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-store.mjs'),'export class LibraryError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'text-storage.mjs'),'export class TextStorageError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-api.mjs'),`import {LibraryError} from './library-store.mjs';export let owner='vision-owner';export function setOwner(value){owner=value;}export async function libraryUser(){if(!owner)throw new LibraryError('登录失效',401);return owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
fs.writeFileSync(path.join(output,'ai-connection-config.mjs'),`import {AnalysisError} from './analysis-material.mjs';export let config={provider:'custom',key:'fixture-custom-key',model:'fixture-text',visionModel:'qwen3.8-flash',url:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',service:'qwen',cacheIdentity:'fixture-custom'};export const calls=[];export function setConfig(value){config=value;}export function requireVisionConfig(config){if(config.provider==='platform')return {...config,model:'deepseek-flash',visionModel:'deepseek-flash',url:'https://api.deepseek.com/chat/completions',service:'deepseek',webSearch:false,searchProtocol:'none',cacheIdentity:'platform:vision:deepseek-flash'};if(!config.visionModel)throw new AnalysisError('请配置图像理解模型',400);return {...config,model:config.visionModel};}export async function resolveAccountVisionConfig(owner){calls.push(owner);return requireVisionConfig(config);}`);
fs.writeFileSync(path.join(output,'ai-endpoint.mjs'),`import {AnalysisError} from './analysis-material.mjs';export const calls=[];export async function assertPublicAIEndpoint(url){calls.push(url);if(!['https://api.deepseek.com/chat/completions','https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'].includes(url))throw new AnalysisError('非公网地址',400);return url;}`);
fs.writeFileSync(path.join(output,'ai-usage.mjs'),`export const calls=[];export async function reserveAIRequest(owner){calls.push(owner);}`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs')));
const {researchVisionRequestSchema,researchVisionLimits}=await load('research-vision-types');
const {validateResearchImage,validateVisionAnswer,runResearchVision,testResearchVision,researchVisionJSON}=await load('research-vision');
const connection=await load('ai-connection-config'),{setOwner}=await load('library-api'),{POST}=await load('route');
const fixtureConfig={...connection.config};
const crc=bytes=>{let n=0xffffffff;for(const value of bytes){n^=value;for(let bit=0;bit<8;bit++)n=n&1?(n>>>1)^0xedb88320:n>>>1;}return (n^0xffffffff)>>>0;};
const chunk=(type,data)=>{const length=Buffer.alloc(4);length.writeUInt32BE(data.length);const sum=Buffer.alloc(4);sum.writeUInt32BE(crc(Buffer.concat([Buffer.from(type),data])));return Buffer.concat([length,Buffer.from(type),data,sum]);};
function png(width,height,noise=false){const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;const pixels=Buffer.alloc(height*(1+width*3),128);let state=777;for(let y=0;y<height;y++){pixels[y*(1+width*3)]=0;if(noise)for(let x=1;x<=width*3;x++){state^=state<<13;state^=state>>>17;state^=state<<5;pixels[y*(1+width*3)+x]=state&255;}}return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64');}
const image={dataUrl:png(80,60),width:80,height:60,region:{x:0.2,y:0.3,width:0.4,height:0.3}};
const input={title:'Scanned paper',page:3,image,question:'请解读图表并说明看不清的部分。'};
const answer={title:'图表解读',answer:'图中展示了两组样本。',sections:[{heading:'观察与限制',content:'图注过小，无法确认精确数值。',pages:[3]}],citedPages:[3]};
const requests=[];
let handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
const fetcher=async(url,init)=>{requests.push({url,init,body:JSON.parse(init.body)});return handler(url,init);};
assert.equal(researchVisionRequestSchema.safeParse(input).success,true,'A pure scanned PDF needs no text pages');
assert.deepEqual(validateResearchImage(image),image);
for(const bad of [
  {...input,image:{...image,dataUrl:'https://example.org/image.png'}},
  {...input,image:{...image,dataUrl:'data:image/svg+xml;base64,PHN2Zz4='}},
  {...input,image:{...image,dataUrl:'data:image/gif;base64,R0lGODlh'}},
  {...input,image:{...image,width:8193}},
  {...input,image:{...image,width:8000,height:8000}},
  {...input,image:{...image,region:{x:0.9,y:0,width:0.5,height:1}}},
  {...input,context:'x'.repeat(8001)},
  {...input,history:Array.from({length:5},()=>({role:'user',content:'x'.repeat(3000)}))},
  {...input,apiKey:'browser-secret'},
])assert.equal(researchVisionRequestSchema.safeParse(bad).success,false);
assert.throws(()=>validateResearchImage({...image,width:81}),/实际尺寸/);
assert.throws(()=>validateResearchImage({...image,dataUrl:'data:image/png;base64,'+Buffer.alloc(100).toString('base64')}),/PNG/);
assert.throws(()=>validateResearchImage({...image,dataUrl:'data:image/jpeg;base64,'+Buffer.alloc(100).toString('base64')}),/JPEG/);
const result=await runResearchVision('vision-owner',input,undefined,fetcher);
assert.equal(requests.length,1);assert.equal(result.answer,answer.answer);assert.match(result.scope,/第 3 页框选区域/);assert.match(result.scope,/非全文审阅/);
const wire=requests[0];assert.equal(wire.url,fixtureConfig.url);assert.equal(wire.init.redirect,'manual');assert.equal(wire.init.headers.Authorization,'Bearer fixture-custom-key');assert.equal(wire.body.model,'qwen3.8-flash');assert.equal(wire.body.enable_thinking,false);assert.equal(wire.body.stream,false);
assert.match(wire.body.messages[1].content[1].text,/图像 1.*PDF 第 3 页.*归一化区域/);
assert.equal(wire.body.messages[1].content[2].type,'image_url');assert.equal(wire.body.messages[1].content[2].image_url.url,image.dataUrl,'Image bytes must be an actual multimodal input, never just serialized text');
const textData=JSON.parse(wire.body.messages[1].content[0].text);assert.deepEqual(textData.allowedPages,[3]);assert.equal(textData.context,'');assert.equal('image' in textData,false);assert.equal(JSON.stringify(textData).includes('base64'),false);
assert.throws(()=>validateVisionAnswer({...answer,citedPages:[4]},input),/未提供/);
assert.throws(()=>validateVisionAnswer({...answer,sections:[{...answer.sections[0],pages:[2]}]},input),/未提供/);
// Earlier picture pixels, not just earlier generated answers, must accompany
// the new image when the user asks to compare figures across physical pages.
const previousImage={...image,width:40,height:30,dataUrl:png(40,30)};
const multi={...input,page:10,context:'Current page caption',previousImages:[{page:3,image:previousImage,context:'Earlier figure caption'},{page:8,image,context:'Another figure caption'}],history:[{role:'assistant',content:'An earlier answer claimed evidence on page 9. This claim is not source evidence.'}],question:'请比较前面两张图与这张图的差别。'};
const multiAnswer={...answer,citedPages:[10,3,8,3],sections:[{...answer.sections[0],pages:[8,3,10]}]};
assert.equal(researchVisionRequestSchema.safeParse(multi).success,true);
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(multiAnswer)}}]});
const multiResult=await runResearchVision('vision-owner',multi,undefined,fetcher);
assert.deepEqual(multiResult.citedPages,[3,8,10]);assert.deepEqual(multiResult.sections[0].pages,[3,8,10]);assert.match(multiResult.scope,/3 张图像.*第 3、8、10 页/);assert.match(multiResult.scope,/仅分析本次实际提供/);
const multiWire=requests.at(-1).body.messages;assert.equal(multiWire.length,2,'All image inputs belong to one user message');
const parts=multiWire[1].content;assert.equal(parts.length,7);assert.deepEqual(parts.filter(part=>part.type==='image_url').map(part=>part.image_url.url),[previousImage.dataUrl,image.dataUrl,image.dataUrl]);
for(const [index,page] of [3,8,10].entries())assert.match(parts[1+index*2].text,new RegExp(`图像 ${index+1}.*PDF 第 ${page} 页.*归一化区域`));
const multiData=JSON.parse(parts[0].text);assert.deepEqual(multiData.allowedPages,[3,8,10]);assert.deepEqual(multiData.imageSources.map(source=>source.page),[3,8,10]);assert.deepEqual(multiData.imageSources.map(source=>source.current),[false,false,true]);assert.deepEqual(multiData.imageSources.map(source=>source.context),['Earlier figure caption','Another figure caption','Current page caption']);assert.equal(JSON.stringify(multiData).includes('base64'),false);assert.match(multiWire[0].content,/历史答案不是证据/);
assert.throws(()=>validateVisionAnswer({...multiAnswer,citedPages:[9]},multi),/未提供/,'History-only page claims never expand allowed image citations');
assert.throws(()=>validateVisionAnswer({...multiAnswer,sections:[{...answer.sections[0],pages:[2]}]},multi),/未提供/);
const samePage={...input,previousImages:[{page:3,image:previousImage}]};assert.deepEqual(validateVisionAnswer(answer,samePage).citedPages,[3]);
assert.equal(researchVisionRequestSchema.safeParse({...multi,previousImages:[...multi.previousImages,{page:5,image}]}).success,false,'At most two earlier images plus the current image');
assert.equal(researchVisionRequestSchema.safeParse({...multi,previousImages:[{...multi.previousImages[0],context:'x'.repeat(8001)}]}).success,false);
assert.equal(researchVisionRequestSchema.safeParse({...multi,context:'x'.repeat(8000),previousImages:multi.previousImages.map(source=>({...source,context:'x'.repeat(8000)}))}).success,false,'Aggregate context is at most 16000 characters');
assert.equal(researchVisionRequestSchema.safeParse({...multi,context:'x'.repeat(8000),previousImages:[{...multi.previousImages[0],context:'x'.repeat(8000)}]}).success,true,'Two full allowed context blocks fit exactly');
const largeImage={...image,width:900,height:800,dataUrl:png(900,800,true)};
assert.ok(Buffer.from(largeImage.dataUrl.split(',')[1],'base64').length>researchVisionLimits.imageBytes/2);assert.ok(validateResearchImage(largeImage));
const oversized={...input,image:largeImage,previousImages:[{page:2,image:largeImage}]};
assert.ok(JSON.stringify(oversized).length<researchVisionLimits.requestBytes,'Aggregate image protection must operate before the independent JSON body limit');
assert.equal(researchVisionRequestSchema.safeParse(oversized).success,false,'Individually valid images cannot exceed 4 MB together');
let beforeAggregate=requests.length;await assert.rejects(()=>runResearchVision('vision-owner',oversized,undefined,fetcher),error=>error.status===400);assert.equal(requests.length,beforeAggregate);
await assert.rejects(()=>researchVisionJSON({...fixtureConfig,owner:'vision-owner'},'fixture',{},[{page:2,image:largeImage},{page:3,image:largeImage}],undefined,fetcher),error=>error.status===413);assert.equal(requests.length,beforeAggregate,'Low-level multimodal transport also enforces the aggregate byte limit');
await assert.rejects(()=>runResearchVision('vision-owner',{...input,previousImages:[{page:2,image:{...image,width:81}}]},undefined,fetcher),/实际尺寸/);assert.equal(requests.length,beforeAggregate,'Every earlier image must pass actual header validation too');
for(const status of [400,401,402,403,429,500,302]){
  handler=async()=>new Response('unsafe echoed key fixture-custom-key and '+image.dataUrl,{status});
  await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher),error=>{assert.equal(error.message.includes('fixture-custom-key'),false);assert.equal(error.message.includes('base64'),false);return error.status===(status===429?429:502);});
}
handler=async()=>{throw new Error('Network failure fixture-custom-key '+image.dataUrl);};
await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher),error=>error.status===502&&!error.message.includes('fixture-custom-key')&&!error.message.includes('base64'));
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'not json fixture-custom-key'}}]});
await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher),error=>error.status===502&&!error.message.includes('fixture-custom-key'));
handler=async()=>Response.json({choices:[{finish_reason:'length',message:{content:JSON.stringify(answer)}}]});await assert.rejects(()=>runResearchVision('vision-owner',input,undefined,fetcher),/未完整/);
const before=requests.length;
connection.setConfig({...fixtureConfig,visionModel:undefined});for(const request of [input,multi])await assert.rejects(()=>runResearchVision('vision-owner',request,undefined,fetcher),error=>error.status===400);assert.equal(requests.length,before,'No automatic text-model or platform-key fallback for one or multiple images');
connection.setConfig(fixtureConfig);
const abort=new AbortController();abort.abort();await assert.rejects(()=>runResearchVision('vision-owner',input,abort.signal,fetcher),error=>error.status===504);assert.equal(requests.length,before);
await assert.rejects(()=>runResearchVision('',input,undefined,fetcher),error=>error.status===401);
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({left:'red',right:'blue'})}}]});
assert.equal((await testResearchVision({...fixtureConfig,owner:'vision-owner'},undefined,fetcher)).status,'available');
assert.match(requests.at(-1).body.messages[1].content[2].image_url.url,/^data:image\/png;base64,/);
assert.equal(requests.at(-1).body.messages[1].content[0].text.includes('red'),false,'Probe must not supply its expected answer');
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"left":"blue","right":"red"}'}}]});await assert.rejects(()=>testResearchVision({...fixtureConfig,owner:'vision-owner'},undefined,fetcher),/未通过实际图片/);
// Platform defaults use their own server key and Flash even when the platform
// text model is Pro, without touching a retained/custom Qwen configuration.
const platformFixture={...fixtureConfig,provider:'platform',key:'fixture-platform-only-key',model:'deepseek-v4-pro',visionModel:'untrusted-custom-model',url:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'};
connection.setConfig(platformFixture);
for(const [source,expected] of [[input,answer],[multi,multiAnswer]]){
  handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(expected)}}]});
  const count=requests.length,platformResult=await runResearchVision('new-platform-account',source,undefined,fetcher);
  assert.equal(requests.length,count+1);assert.equal(platformResult.answer,expected.answer);
  const platformWire=requests.at(-1);assert.equal(platformWire.url,'https://api.deepseek.com/chat/completions');assert.equal(platformWire.init.headers.Authorization,'Bearer fixture-platform-only-key');assert.equal(platformWire.body.model,'deepseek-flash');assert.deepEqual(platformWire.body.thinking,{type:'disabled'});assert.deepEqual(platformWire.body.response_format,{type:'json_object'});assert.equal(platformWire.body.max_tokens,3000);assert.equal(platformWire.body.stream,false);
  assert.equal('enable_thinking' in platformWire.body,false,'Qwen-specific fields cannot leak into platform DeepSeek requests');
  assert.equal(platformWire.body.messages[1].content.filter(part=>part.type==='image_url').length,source===multi?3:1);
  assert.equal(JSON.stringify(platformWire.body).includes('fixture-custom-key'),false);
  assert.deepEqual(platformResult.citedPages,[...new Set(expected.citedPages)].sort((a,b)=>a-b));
}
handler=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:'{"left":"red","right":"blue"}'}}]});
assert.equal((await testResearchVision({...platformFixture,owner:'new-platform-account'},undefined,fetcher)).status,'available');
assert.equal(requests.at(-1).url,'https://api.deepseek.com/chat/completions');assert.equal(requests.at(-1).body.model,'deepseek-flash');assert.equal(requests.at(-1).init.headers.Authorization,'Bearer fixture-platform-only-key');assert.equal(requests.at(-1).body.messages[1].content.filter(part=>part.type==='image_url').length,1);
for(const failedConfig of [platformFixture,fixtureConfig]){
  connection.setConfig(failedConfig);handler=async()=>new Response('private echoed provider state',{status:403});
  const count=requests.length;await assert.rejects(()=>runResearchVision('vision-owner',multi,undefined,fetcher),error=>error.status===502);assert.equal(requests.length,count+1,'Provider errors do not retry another provider or key');
  assert.equal(requests.at(-1).url,failedConfig.provider==='platform'?'https://api.deepseek.com/chat/completions':fixtureConfig.url);assert.equal(requests.at(-1).init.headers.Authorization,`Bearer ${failedConfig.key}`);
}
connection.setConfig(fixtureConfig);
// Authenticated route and body bounds are checked without touching a real key.
const routeRequest=(body,headers={})=>new Request('https://reader.example/api/research/vision',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
setOwner('');assert.equal((await POST(routeRequest(input))).status,401);setOwner('vision-owner');
assert.equal((await POST(routeRequest(input,{'X-Reading-Owner':'other'}))).status,409);
assert.equal((await POST(routeRequest({...input,page:501}))).status,400);
assert.equal((await POST(routeRequest('x'.repeat(researchVisionLimits.requestBytes+1)))).status,413);
const originalFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
try{const response=await POST(routeRequest(input));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal((await response.json()).result.answer,answer.answer);}finally{globalThis.fetch=originalFetch;}
console.log(JSON.stringify({passed:true,checks:'actual single/multi image_url bytes in one labelled user message, custom own key/model; platform own server key/official endpoint/fixed DeepSeek Flash independent of Pro text choice/disabled thinking/JSON/3000-token output cap; single and multi image platform + actual deterministic probe; no-text scans; image header/byte/pixel/context bounds; actual-image-only citations; auth/owner; sanitized errors/redirect/cancellation; no automatic provider/key fallback and custom missing image model still fails; no real provider called'}));
