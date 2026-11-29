// Exercise the actual research service prompts using synthetic provider replies.
// This test opens an isolated origin and never invokes an external model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const out=path.resolve(app,'../../.impeccable/review/research-open-chat-20261127');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const server=await createServer({root:app,configFile:path.join(app,'vite.config.ts'),server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try {
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({channel:'msedge',executablePath:process.env.EDGE_EXECUTABLE});
  const page=await browser.newPage(),external=[];
  await page.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin)||!url.startsWith('http'))return route.continue();external.push(url);return route.abort();});
  await page.goto(origin);
  const result=await page.evaluate(async reader=>{
    const {runResearchAnalysis,researchSystemInstructions,validateResearchAnswer,prepareResearchMaterial}=await import('/@fs/'+reader+'/lib/research-analysis.ts');
    const {runResearchVision,researchVisionInstructions,validateVisionAnswer}=await import('/@fs/'+reader+'/lib/research-vision.ts');
    const {researchRuntimeModel}=await import('/@fs/'+reader+'/lib/research-chat-policy.ts');
    const calls=[],answer={title:'当前模型',answer:'当前所选模型为 fixture-model。',sections:[],citedPages:[]};
    const config={service:'codex',model:'fixture-model',request:async body=>{calls.push({system:body.system,data:JSON.parse(body.prompt),imageCount:body.images.length});return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});}};
    const request={action:'question',title:'Synthetic paper',pages:[{page:1,text:'The study compared two groups.'}],question:'你是什么模型？'};
    const first=await runResearchAnalysis('synthetic-test',request,undefined,undefined,config);
    const next=await runResearchAnalysis('synthetic-test',{...request,question:'换个话题，你是什么模型？',selection:{page:1,text:'The study compared two groups.'},history:[{role:'user',content:'解释这篇文章的实验方法。'},{role:'assistant',content:'旧历史不应决定当前模型身份。'}]},undefined,undefined,config);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const visionRequest={title:'Synthetic paper',page:1,image:{dataUrl:canvas.toDataURL('image/png'),width:8,height:8,region:{x:0,y:0,width:1,height:1}},context:'A chart from the paper.',question:'先不讨论论文，介绍一下你的能力。',history:[{role:'user',content:'这张图说明什么？'},{role:'assistant',content:'前一轮图表解读。'}]};
    const vision=await runResearchVision('synthetic-test',visionRequest,undefined,undefined,config);
    let textReject=false,visionReject=false;
    try{validateResearchAnswer({...answer,citedPages:[99]},prepareResearchMaterial(request));}catch{textReject=true;}
    try{validateVisionAnswer({...answer,citedPages:[99]},visionRequest);}catch{visionReject=true;}
    return {calls,first,next,vision,textReject,visionReject,defaultModel:researchRuntimeModel({...config,model:'default'}),systems:[researchSystemInstructions,researchVisionInstructions]};
  },reader);
  assert.equal(result.calls.length,3);
  for(const call of result.calls){
    assert.match(call.system,/问答允许自由交流，不限于当前论文/);
    assert.match(call.system,/用户本轮问题决定当前话题/);
    assert.match(call.system,/不追加不必要的图表分析/);
    assert.deepEqual(call.data.runtimeModel,{service:'ChatGPT',requestedModel:'fixture-model',selection:'本次请求配置的模型'});
    assert.ok(!('url' in call.data.runtimeModel));
  }
  assert.equal(result.calls[0].data.history.length,0);
  assert.equal(result.calls[1].data.history.length,2);
  assert.equal(result.calls[2].data.history.length,2);
  assert.equal(result.calls[2].imageCount,1);
  for(const reply of [result.first,result.next,result.vision]){assert.deepEqual(reply.citedPages,[]);assert.deepEqual(reply.sections,[]);assert.equal(reply.answer,'当前所选模型为 fixture-model。');}
  assert.deepEqual(result.defaultModel,{service:'ChatGPT',requestedModel:null,selection:'服务默认模型'});
  assert.ok(result.textReject&&result.visionReject,'Out-of-scope page references must remain rejected');
  assert.deepEqual(external,[]);
  const checks=['text first and follow-up turns use the same open conversation policy','attached image and old history do not impose a different topic policy','runtime identity contains only actual request model/service; default has no invented model','general answers with empty citations survive unchanged','unsupported document/image citations remain rejected'];
  fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,external,realModelCalls:0},null,2));
  console.log('PASS '+checks.length+' research conversation service checks');
} finally {await browser?.close();await server.close();}
