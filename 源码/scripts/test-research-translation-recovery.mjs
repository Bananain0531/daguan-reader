import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const output=path.resolve('.sites-runtime/research-translation-recovery-tests');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'entry.mjs'),"export * from '../../lib/research-translation-client';export * from '../../lib/research-translation-cache';export * from '../../lib/research-translation-blocks';");
await build({
  entryPoints:[path.join(output,'entry.mjs')],outfile:path.join(output,'client.js'),
  bundle:true,format:'esm',platform:'browser',logLevel:'silent',tsconfig:path.resolve('tsconfig.json'),
  // Every model request in this regression is injected. Fail closed if a test
  // accidentally reaches the live transport, and avoid unrelated worker imports.
  plugins:[{name:'mock-only-research-transport',setup(builder){
    builder.onResolve({filter:/^\.\/local-assist\/research-client$/},()=>({path:'research-client',namespace:'mock-research'}));
    builder.onLoad({filter:/.*/,namespace:'mock-research'},()=>({contents:"export async function assistResearchFetch(){throw new Error('Recovery tests must inject a mock fetcher');}",loader:'js'}));
  }}]
});
const server=http.createServer((request,response)=>{
  if(request.url==='/client.js'){
    response.setHeader('Content-Type','text/javascript');response.end(fs.readFileSync(path.join(output,'client.js')));
  }else{
    response.setHeader('Content-Type','text/html');response.end('<!doctype html><meta charset="UTF-8"><title>Translation automatic recovery QA</title>');
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const checks=await page.evaluate(async()=>{
    const m=await import('/client.js'),checks=[];
    const identity={model:'recovery-mock',providerRevision:'recovery-r1',cacheKey:'research-translation-v1:'+'d'.repeat(64)};
    const check=(condition,message)=>{if(!condition)throw Error(message);};
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const eventually=async(predicate,message)=>{
      const deadline=performance.now()+2000;
      while(!predicate()){if(performance.now()>deadline)throw Error(message);await sleep(2);}
    };
    const within=async(work,message,timeout=3000)=>{
      let timer;try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),timeout);})]);}finally{clearTimeout(timer);}
    };
    const fixture=count=>[{page:1,text:Array.from({length:count},(_,index)=>`Paragraph ${index+1}. Original measurements preserve 12 mg and p < 0.05. All results remain complete.`).join('\n\n')}];
    const json=(value,status=200,headers={})=>Response.json(value,{status,headers});
    const entries=blocks=>blocks.map(block=>({id:block.id,translation:'完整译文：'+block.text}));
    const success=blocks=>json({...identity,translations:entries(blocks)});
    const envelope=(value,status=200)=>new Response(JSON.stringify({status,data:value}),{headers:{'Content-Type':'application/vnd.transight.stream+json'}});
    let serial=0;
    const create=(label,count,post,extra={})=>{
      const owner='recovery-'+label,paperId='pdf-'+(++serial).toString(16).padStart(64,'0'),calls=[];
      const job=m.createResearchTranslationJob({owner,paperId,title:'Automatic recovery fixture',pages:fixture(count),pageCount:1,onChange:()=>{},minimumIntervalMs:0,recoveryIntervalMs:0,maximumConcurrency:1,maximumBatchBlocks:3,...extra,fetcher:async(_url,init={})=>{
        if((init.method||'GET')==='GET')return json(identity);
        const input=JSON.parse(init.body);calls.push(input);return post(input,calls.length,init);
      }});
      return {job,calls,owner,paperId,cache:()=>m.loadResearchTranslationCache(owner,paperId,identity.cacheKey)};
    };

    for(const transport of ['direct','gateway']){
      let scenario,keptIds=[],missingId='',durableBeforeRetry=[];
      scenario=create('partial-'+transport,6,async(input,attempt)=>{
        if(attempt===1){
          keptIds=input.blocks.slice(0,2).map(block=>block.id);missingId=input.blocks[2].id;
          const partial={...identity,translations:entries(input.blocks.slice(0,2)),missingBlockIds:[missingId]};
          return transport==='gateway'?envelope(partial):json(partial);
        }
        if(input.blocks.some(block=>block.id===missingId))durableBeforeRetry=await scenario.cache();
        return success(input.blocks);
      });
      await scenario.job.load();check(scenario.calls.length===0,'Cache load cannot start a model request');
      await within(scenario.job.start(),'Partial output recovery did not finish');
      const snapshot=scenario.job.getSnapshot();
      check(snapshot.phase==='complete'&&snapshot.completed===6,'A declared valid partial response must automatically finish');
      check(scenario.calls.slice(1).every(input=>input.blocks.every(block=>!keptIds.includes(block.id))),'Accepted partial translations must never be sent again');
      const missingCalls=scenario.calls.slice(1).filter(input=>input.blocks.some(block=>block.id===missingId));
      check(missingCalls.length===1&&missingCalls[0].blocks.length===1,'Only the declared missing paragraph is retried as a singleton');
      check(keptIds.every(id=>durableBeforeRetry.some(row=>row.id===id)),'Accepted partial translations must be durable before retrying the missing paragraph');
      check((await scenario.cache()).length===6,'Every accepted recovered paragraph must be cached');
      scenario.job.dispose();checks.push(transport+' partial output commits valid rows before automatically retrying only missing paragraphs');
    }

    for(const malformed of ['duplicate','undeclared-partial','incorrect-missing']){
      let scenario,initialIds=[],cacheBeforeFirstSingle=-1;
      scenario=create('malformed-'+malformed,6,async(input,attempt)=>{
        if(attempt===1){
          initialIds=input.blocks.map(block=>block.id);
          if(malformed==='duplicate')return json({...identity,translations:[...entries(input.blocks.slice(0,2)),entries(input.blocks)[0]]});
          if(malformed==='undeclared-partial')return json({...identity,translations:entries(input.blocks.slice(0,2))});
          return json({...identity,translations:entries(input.blocks.slice(0,2)),missingBlockIds:[input.blocks[0].id]});
        }
        if(cacheBeforeFirstSingle<0)cacheBeforeFirstSingle=(await scenario.cache()).length;
        return success(input.blocks);
      });
      await scenario.job.load();await within(scenario.job.start(),'Malformed batch isolation did not finish');
      check(scenario.job.getSnapshot().phase==='complete','A malformed batch must automatically recover through valid singleton responses');
      const replacements=scenario.calls.slice(1).filter(input=>input.blocks.some(block=>initialIds.includes(block.id)));
      check(replacements.length===3&&replacements.every(input=>input.blocks.length===1),'Every untrusted batch paragraph must be retried separately');
      check(cacheBeforeFirstSingle===0,'A malformed or undeclared partial response must not become cached progress');
      check((await scenario.cache()).length===6,'Valid isolated replacements must become durable');
      scenario.job.dispose();checks.push(malformed+' output cannot enter cache and automatically falls back to isolated paragraphs');
    }

    {
      let brokenId='';
      const scenario=create('exhaustion',6,(input,attempt)=>{
        if(attempt===1){brokenId=input.blocks[0].id;return json({error:'Incomplete batch',errorCode:'research_translation_incomplete'},502);}
        if(input.blocks.some(block=>block.id===brokenId))return json({error:'Incomplete singleton',errorCode:'research_translation_incomplete'},502);
        return success(input.blocks);
      });
      await scenario.job.load();await within(scenario.job.start(),'An exhausted paragraph stranded the rest of the document');
      const snapshot=scenario.job.getSnapshot(),brokenCalls=scenario.calls.filter(input=>input.blocks.some(block=>block.id===brokenId));
      check(brokenCalls.length===3,'A permanently incomplete paragraph must stop after three total attempts');
      check(scenario.calls.slice(1).filter(input=>input.blocks.some(block=>block.id===brokenId)).every(input=>input.blocks.length===1),'Exhausted retries must remain isolated');
      check(snapshot.phase==='error'&&snapshot.completed===5&&snapshot.blocks.filter(block=>block.status==='error').length===1,'The exhausted paragraph remains retryable while every other paragraph completes');
      check(snapshot.blocks.every(block=>block.status!=='translating'),'Recovery must settle without stranded in-flight state');
      check((await scenario.cache()).length===5,'Successful paragraphs around an exhausted paragraph must remain cached');
      const exhaustedCount=scenario.calls.length;await sleep(40);check(scenario.calls.length===exhaustedCount,'Exhaustion cannot create an automatic retry loop');
      scenario.job.dispose();checks.push('per-paragraph attempts are bounded at three and exhausted errors do not block unrelated paragraphs');
    }

    for(const transport of ['direct','gateway'])for(const status of [502,504]){
      const scenario=create('interrupted-'+transport+'-'+status,3,(input,attempt)=>{
        if(attempt===1)return transport==='gateway'?envelope({error:'Fixture interrupted'},status):json({error:'Fixture interrupted'},status);
        return success(input.blocks);
      });
      await scenario.job.load();await within(scenario.job.start(),'Interrupted provider request did not settle');
      await sleep(30);
      check(scenario.job.getSnapshot().phase==='error'&&scenario.calls.length===1,'An unknown provider outcome must not replay a potentially paid request');
      await within(scenario.job.retry(),'Explicit retry did not finish');
      check(scenario.calls.length===2&&scenario.job.getSnapshot().phase==='complete'&&(await scenario.cache()).length===3,'Explicit retry must recover all unfinished blocks');
      scenario.job.dispose();checks.push(transport+' '+status+' stops and recovers on explicit resume');
    }
    {
      const scenario=create('network',1,(input,attempt)=>{if(attempt===1)throw new TypeError('Fixture network disconnected');return success(input.blocks);});
      await scenario.job.load();await within(scenario.job.start(),'Network interruption did not settle');
      check(scenario.calls.length===1&&scenario.job.getSnapshot().phase==='error','Lost connectivity must wait for explicit resume');
      await within(scenario.job.retry(),'Retry after connectivity returned did not finish');
      check(scenario.calls.length===2&&scenario.job.getSnapshot().phase==='complete','Explicit retry must recover after network interruption');
      scenario.job.dispose();checks.push('network interruption retains progress and recovers on explicit resume');
    }
    {
      const starts=[];
      const scenario=create('exponential-backoff',1,(input,attempt)=>{
        starts.push(performance.now());
        if(attempt<3)return json({error:'Incomplete singleton',errorCode:'research_translation_incomplete'},502);
        return success(input.blocks);
      },{recoveryIntervalMs:30});
      await scenario.job.load();await within(scenario.job.start(),'Exponential backoff did not finish');
      check(scenario.job.getSnapshot().phase==='complete'&&starts.length===3,'Incomplete singleton must use its finite attempt budget');
      check(starts[1]-starts[0]>=25&&starts[2]-starts[1]>=50,'Incomplete output recovery must increase the second backoff');
      scenario.job.dispose();checks.push('known incomplete output uses increasing bounded backoff delays');
    }
    for(const transport of ['direct','gateway']){
      const starts=[];
      const scenario=create('minute-'+transport,1,(input,attempt)=>{
        starts.push(performance.now());
        if(attempt===1){
          if(transport==='gateway')return envelope({error:'Minute quota exceeded',quotaKind:'minute',retryAfterMs:30},429);
          return json({error:'Minute quota exceeded',quotaKind:'minute'},429,{'Retry-After':'1'});
        }
        return success(input.blocks);
      });
      await scenario.job.load();await within(scenario.job.start(),'Minute quota wait did not finish');
      check(scenario.calls.length===2&&scenario.job.getSnapshot().phase==='complete','A minute quota response must automatically resume after its wait');
      check(starts[1]-starts[0]>=(transport==='gateway'?25:900),'Minute quota recovery must honor body metadata or the Retry-After header');
      scenario.job.dispose();checks.push(transport+' minute quota honors Retry-After and automatically resumes');
    }

    {
      const starts=[];
      const scenario=create('concurrent-minute-spacing',9,(input,attempt)=>{
        starts.push(performance.now());
        if(attempt===1)return json({error:'Minute quota exceeded',quotaKind:'minute',retryAfterMs:120},429);
        return success(input.blocks);
      },{maximumConcurrency:2,minimumIntervalMs:40});
      await scenario.job.load();await within(scenario.job.start(),'Concurrent minute quota recovery did not finish');
      check(scenario.job.getSnapshot().phase==='complete','A shared minute wait must recover every queued paragraph');
      check(starts.every((time,index)=>!index||time-starts[index-1]>=34),'Workers waking from the same minute backoff must preserve shared request-start spacing');
      scenario.job.dispose();checks.push('concurrent workers preserve shared request spacing after a common minute quota wait');
    }
    for(const status of [401,403,409]){
      const scenario=create('fatal-'+status,9,()=>json({error:'Fixture access denied'},status));
      await scenario.job.load();await within(scenario.job.start(),'Fatal access failure did not settle');
      check(scenario.calls.length===1&&scenario.job.getSnapshot().phase==='error','Fatal '+status+' must immediately stop queued requests');
      check((await scenario.cache()).length===0,'An access failure cannot become cached progress');
      scenario.job.dispose();checks.push(status+' access or provider revision failures stop automatically without retrying');
    }
    for(const transport of ['direct','gateway'])for(const providerStatus of [401,402,403]){
      const scenario=create('provider-fatal-'+transport+'-'+providerStatus,9,()=>{
        const failure={error:'Provider credentials or balance rejected',providerStatus};
        return transport==='gateway'?envelope(failure,502):json(failure,502);
      });
      await scenario.job.load();await within(scenario.job.start(),'Provider access failure did not settle');
      check(scenario.calls.length===1&&scenario.job.getSnapshot().phase==='error','Wrapped provider '+providerStatus+' must stop instead of retrying the outer 502');
      check((await scenario.cache()).length===0,'Rejected provider credentials or balance cannot become cached progress');
      scenario.job.dispose();checks.push(transport+' provider '+providerStatus+' metadata stops recovery despite an outer 502 response');
    }    for(const quotaKind of ['user-day','site-day']){
      const scenario=create('fatal-'+quotaKind,9,()=>json({error:'Daily quota exhausted',quotaKind,retryAfterMs:1},429));
      await scenario.job.load();await within(scenario.job.start(),'Daily quota failure did not settle');
      check(scenario.calls.length===1&&scenario.job.getSnapshot().phase==='error','Daily quotas must stop instead of using minute recovery');
      scenario.job.dispose();checks.push(quotaKind+' quotas stop the document even when retry metadata is present');
    }

    {
      let fail=true;
      const scenario=create('pause-backoff',1,input=>fail?json({error:'Incomplete result',errorCode:'research_translation_incomplete'},502):success(input.blocks),{recoveryIntervalMs:1000});
      await scenario.job.load();const run=scenario.job.start();
      await eventually(()=>scenario.calls.length===1,'The initial delayed-retry request did not start');await sleep(30);
      const pausedAt=performance.now();scenario.job.pause();await within(run,'Pausing a recovery delay did not settle promptly',250);
      check(performance.now()-pausedAt<250&&scenario.calls.length===1&&scenario.job.getSnapshot().phase==='paused','Pause must cancel the backoff without dispatching a recovery request');
      check((await scenario.cache()).length===0,'A paused failed request cannot become cached');
      fail=false;await within(scenario.job.start(),'A fresh explicit action after canceling backoff did not finish');
      check(scenario.calls.length===2&&scenario.job.getSnapshot().phase==='complete','The reader can resume once after canceling recovery');
      scenario.job.dispose();checks.push('pause cancels a pending backoff promptly and a later explicit resume remains usable');
    }

    {
      const replies=[],accepted=[],states=[];let active=0,peak=0,aborts=0,job;
      const scenario=create('concurrency-cache',12,(input,_attempt,init)=>{
        active++;peak=Math.max(peak,active);init.signal.addEventListener('abort',()=>aborts++,{once:true});
        return new Promise(resolve=>replies.push(()=>{
          active--;
          if(!accepted.length){accepted.push(...input.blocks.slice(0,2).map(block=>block.id));resolve(json({...identity,translations:entries(input.blocks.slice(0,2)),missingBlockIds:[input.blocks[2].id]}));}
          else resolve(success(input.blocks));
        }));
      },{maximumConcurrency:2,onChange:snapshot=>{states.push(snapshot.completed);if(job&&snapshot.phase==='translating'&&snapshot.completed===2)job.pause();}});
      job=scenario.job;await job.load();const run=job.start();
      await eventually(()=>replies.length===2,'Two bounded requests did not start');await sleep(20);
      check(scenario.calls.length===2&&peak===2,'Automatic recovery must never exceed two in-flight requests');
      replies[0]();await within(run,'Pause during concurrent partial recovery did not settle',300);
      check(scenario.calls.length===2&&aborts===2&&job.getSnapshot().completed===2,'Committed partial progress must pause both workers before queued recovery dispatch');
      replies[1]();await sleep(20);
      const durable=await scenario.cache();check(durable.length===2&&accepted.every(id=>durable.some(row=>row.id===id)),'Ignored-abort sibling results cannot replace the committed partial cache');
      job.dispose();
      let resumedActive=0,resumedPeak=0;const resumedCalls=[];
      const resumed=m.createResearchTranslationJob({owner:scenario.owner,paperId:scenario.paperId,title:'Automatic recovery fixture',pages:fixture(12),pageCount:1,onChange:()=>{},minimumIntervalMs:0,recoveryIntervalMs:0,maximumConcurrency:2,maximumBatchBlocks:3,fetcher:async(_url,init={})=>{
        if((init.method||'GET')==='GET')return json(identity);
        const input=JSON.parse(init.body);resumedCalls.push(input);resumedActive++;resumedPeak=Math.max(resumedPeak,resumedActive);await sleep(15);resumedActive--;return success(input.blocks);
      }});
      await resumed.load();check(resumed.getSnapshot().completed===2&&resumedCalls.length===0,'A fresh job restores partial cache without starting model work');
      await within(resumed.start(),'A fresh job could not resume remaining cached work');
      check(resumed.getSnapshot().phase==='complete'&&resumed.getSnapshot().completed===12,'A fresh job must finish every remaining paragraph');
      check(resumedCalls.every(input=>input.blocks.every(block=>!accepted.includes(block.id))),'Resume cannot retranslate the two durable partial rows');
      const sent=resumedCalls.flatMap(input=>input.blocks.map(block=>block.id));
      check(sent.length===10&&new Set(sent).size===10&&resumedPeak===2,'Concurrent resume cannot duplicate or exceed two in-flight requests');
      resumed.dispose();checks.push('two-worker recovery preserves partial cache on pause, rejects late replies, and resumes only missing source IDs');
    }
    return checks;
  });
  assert.deepEqual(errors,[]);
  const report={passed:true,checks,errors,realModelCalls:0};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{
  await browser.close();await new Promise(resolve=>server.close(resolve));
}



