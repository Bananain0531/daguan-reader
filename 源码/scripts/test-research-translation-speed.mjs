import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const output=path.resolve('.sites-runtime/research-translation-speed-tests');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'entry.mjs'),`export * from '../../lib/research-translation-client';export * from '../../lib/research-translation-cache';export * from '../../lib/research-translation-blocks';`);
await build({entryPoints:[path.join(output,'entry.mjs')],outfile:path.join(output,'client.js'),bundle:true,format:'esm',platform:'browser',logLevel:'silent',tsconfig:path.resolve('tsconfig.json')});
const server=http.createServer((request,response)=>{
  if(request.url==='/client.js'){response.setHeader('Content-Type','text/javascript');response.end(fs.readFileSync(path.join(output,'client.js')));}
  else{response.setHeader('Content-Type','text/html');response.end('<!doctype html><meta charset="UTF-8"><title>Translation request packing benchmark</title>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const context=await browser.newContext(),forbidden=[],errors=[];
  await context.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue();
    forbidden.push(route.request().url());return route.abort();
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  const result=await page.evaluate(async()=>{
    const m=await import('/client.js'),checks=[];
    const check=(condition,message)=>{if(!condition)throw Error(message);};
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const identity={model:'speed-mock',providerRevision:'speed-r1',cacheKey:'research-translation-v1:'+'5'.repeat(64)};
    const minimumIntervalMs=20,providerLatencyMs=60;
    const short=(page,index)=>`Page ${page} paragraph ${index+1} reports a complete experimental result with 12 mg and p < 0.05.`;
    const long=(page,index)=>(`Experiment ${page}.${index+1} measured 12 mg in each independent sample and preserved p < 0.05. `).repeat(20);
    const pages=Array.from({length:8},(_,index)=>({page:index+1,text:Array.from({length:12},(_,paragraph)=>index===6?long(index+1,paragraph):short(index+1,paragraph)).join('\n\n')}));
    const source=(await m.buildResearchTranslationBlocks(pages,pages.length)).blocks;
    check(source.length===96,'The mixed fixture must preserve exactly ninety-six physical paragraph blocks');
    check(source.some(block=>block.text.length>1500)&&source.some(block=>block.text.length<150),'The fixture must include both long prose and many short paragraphs');
    const expected=new Map(source.map(block=>[block.id,block]));
    const text=block=>('完整译文：'+block.text).trim();
    let serial=0;
    async function run(label,{legacy=false,seed=false}={}){
      const owner='speed-'+label,paperId='pdf-'+(++serial).toString(16).padStart(64,'0'),calls=[];
      let active=0,maximumActive=0,firstCompletedMs=null,started=0;
      if(seed)await m.saveResearchTranslationCache(owner,paperId,identity.cacheKey,[{...source[0],translation:text(source[0])}]);
      const job=m.createResearchTranslationJob({owner,paperId,title:'Lossless mixed paragraph benchmark',pages,pageCount:pages.length,onChange:snapshot=>{
        if(started&&firstCompletedMs===null&&snapshot.completed>(seed?1:0))firstCompletedMs=performance.now()-started;
      },minimumIntervalMs,maximumConcurrency:2,...(legacy?{maximumBatchBlocks:3}:{}),fetcher:async(url,init={})=>{
        check(url==='/api/research/translation','The benchmark must never call an unrelated endpoint');
        if((init.method||'GET')==='GET')return Response.json(identity);
        check(init.method==='POST','Only injected local translation POSTs are permitted');
        const input=JSON.parse(init.body),call={at:Date.now(),atMs:performance.now()-started,ids:input.blocks.map(block=>block.id),characters:input.blocks.reduce((sum,block)=>sum+block.text.length,0)};
        calls.push(call);active++;maximumActive=Math.max(maximumActive,active);
        try{
          check(input.blocks.length<=12&&call.characters<=5400,'The browser packer must retain both request bounds');
          for(const block of input.blocks){const original=expected.get(block.id);check(original&&block.text===original.text&&block.sourceHash===original.sourceHash&&block.page===original.page&&block.index===original.index,'Packing cannot merge, rewrite, or relocate source paragraphs');}
          await sleep(providerLatencyMs);
          return Response.json({...identity,translations:input.blocks.map(block=>({id:block.id,translation:text(block)}))});
        }finally{active--;}
      }});
      await job.load();check(calls.length===0,'Loading identity and cache must not request a translation');
      const loaded=job.getSnapshot();check(loaded.completed===(seed?1:0),'The independent scenario must load exactly its seeded cache rows');
      started=performance.now();let timer;
      try{await Promise.race([job.start(1),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' did not settle')),10000);})]);}finally{clearTimeout(timer);}
      const elapsedMs=performance.now()-started,snapshot=job.getSnapshot(),cached=await m.loadResearchTranslationCache(owner,paperId,identity.cacheKey);
      check(snapshot.phase==='complete'&&snapshot.completed===source.length,'Every source paragraph must finish');
      check(cached.length===source.length,'Every completed paragraph must be durable');
      const submitted=calls.flatMap(call=>call.ids),wanted=source.filter(block=>!seed||block.id!==source[0].id).map(block=>block.id);
      check(submitted.length===wanted.length&&new Set(submitted).size===wanted.length&&wanted.every(id=>submitted.includes(id)),'Every uncached physical ID must be requested exactly once');
      for(const block of snapshot.blocks){const original=expected.get(block.id);check(original&&block.text===original.text&&block.sourceHash===original.sourceHash&&block.translation===text(original),'Snapshot translations and their original anchors must survive unchanged');}
      for(const entry of cached){const original=expected.get(entry.id);check(original&&entry.translation===text(original)&&entry.sourceHash===original.sourceHash,'Cache rows must retain the exact accepted translation for their source ID');}
      check(maximumActive===2,'The benchmark must exercise exactly two overlapping model requests');
      const gaps=calls.slice(1).map((call,index)=>call.at-calls[index].at);
      check(gaps.every(gap=>gap>=minimumIntervalMs-1),'Batch packing must not increase the configured request-start rate');
      check(seed?calls[0].ids.length>3:calls[0].ids.length<=3,'Only a fresh document uses the small initial translation batch');
      if(legacy)check(calls.every(call=>call.ids.length<=3),'The legacy control must retain three-block requests');
      else check(calls.some(call=>call.ids.length>3),'The optimized scenario must actually pack short paragraphs together');
      const countBeforeReload=calls.length;
      await job.load();await job.start();
      check(calls.length===countBeforeReload&&job.getSnapshot().completed===source.length,'Reloading or continuing a completed cache must not repeat a translation POST');
      job.dispose();
      return {label,paragraphs:source.length,translationPosts:calls.length,elapsedMs:Math.round(elapsedMs),firstCompletedMs:Math.round(firstCompletedMs),firstBatchBlocks:calls[0].ids.length,maximumBatchBlocks:Math.max(...calls.map(call=>call.ids.length)),maximumSourceCharacters:Math.max(...calls.map(call=>call.characters)),maximumConcurrency:maximumActive,minimumStartSpacingMs:Math.min(...gaps),calls};
    }
    const legacy=await run('legacy',{legacy:true}),optimized=await run('optimized'),resumed=await run('cached-resume',{seed:true});
    check(optimized.translationPosts<=legacy.translationPosts*.6,'Adaptive packing must cut at least forty percent of requests on the mixed fixture');
    check(optimized.elapsedMs<legacy.elapsedMs*.8,'Fewer request rounds must reduce measured browser time under the same mocked provider latency and scheduling');
    check(optimized.firstBatchBlocks===legacy.firstBatchBlocks,'The initial readable batch must remain as small as the legacy control');
    checks.push('real browser compares legacy and default client jobs with identical source, injected provider latency, request spacing, concurrency and complete translations');
    checks.push('short paragraphs pack into larger requests while long prose retains the source character bound and every original ID, hash, physical anchor and exact accepted translation');
    checks.push('fresh translation keeps a small first batch; cached progress skips that warmup and completed cache reload or continuation performs zero translation POSTs');
    checks.push('request count and measured completion time improve without increasing concurrency or the configured request-start rate');
    return {passed:true,checks,fixture:{pages:pages.length,paragraphs:source.length,sourceCharacters:source.reduce((sum,block)=>sum+block.text.length,0)},minimumIntervalMs,providerLatencyMs,legacy,optimized,resumed,requestReductionPercent:Math.round((1-optimized.translationPosts/legacy.translationPosts)*1000)/10,mocked:true,realModelCalls:0};
  });
  assert.deepEqual(forbidden,[],'The browser must never issue an external request');assert.deepEqual(errors,[]);
  const report={...result,forbiddenRequests:forbidden,pageErrors:errors};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
  const compact=value=>{const result={...value};delete result.calls;return result;};
  console.log('PASS',JSON.stringify({...report,legacy:compact(report.legacy),optimized:compact(report.optimized),resumed:compact(report.resumed),output}));
  await context.close();
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
