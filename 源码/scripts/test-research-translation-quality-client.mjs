import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const output=path.resolve('.sites-runtime/research-translation-quality-client-tests');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'entry.mjs'),"export * from '../../lib/research-translation-client';export * from '../../lib/research-translation-cache';export * from '../../lib/research-translation-blocks';");
await build({
  entryPoints:[path.join(output,'entry.mjs')],outfile:path.join(output,'client.js'),
  bundle:true,format:'esm',platform:'browser',logLevel:'silent',tsconfig:path.resolve('tsconfig.json'),
  // Keep the real browser client/cache, but fail closed if a test omits its
  // injected provider. This regression never calls an external model.
  plugins:[{name:'mock-only-research-transport',setup(builder){
    builder.onResolve({filter:/^\.\/local-assist\/research-client$/},()=>({path:'research-client',namespace:'mock-research'}));
    builder.onLoad({filter:/.*/,namespace:'mock-research'},()=>({contents:"export async function assistResearchFetch(){throw new Error('Quality client tests must inject a mock fetcher');}",loader:'js'}));
  }}]
});
const server=http.createServer((request,response)=>{
  if(request.url==='/client.js'){
    response.setHeader('Content-Type','text/javascript');response.end(fs.readFileSync(path.join(output,'client.js')));
  }else{
    response.setHeader('Content-Type','text/html');response.end('<!doctype html><meta charset="UTF-8"><title>Translation quality client QA</title>');
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage(),errors=[],remote=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue();
    remote.push(route.request().url());return route.abort();
  });
  await page.goto(origin);
  const checks=await page.evaluate(async()=>{
    const m=await import('/client.js'),checks=[];
    const identity={model:'quality-mock',providerRevision:'quality-r1',cacheKey:'research-translation-v1:'+'7'.repeat(64)};
    const check=(condition,message)=>{if(!condition)throw Error(message);};
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const eventually=async(predicate,message)=>{
      const deadline=performance.now()+2500;
      while(!predicate()){if(performance.now()>deadline)throw Error(message);await sleep(2);}
    };
    const within=async(work,message,timeout=3500)=>{
      let timer;try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),timeout);})]);}finally{clearTimeout(timer);}
    };
    const recall='本 Recall Comparison for p300_fatigue_inventory_label';
    const f1='10 F1 Comparison for p300_fatigue_inventory_label';
    const body='The participants completed the fatigue assessment before the experiment.';
    const translated=new Map([
      [recall,'基于P300疲劳量表标签的召回率比较'],
      [f1,'基于P300疲劳量表标签的F1得分比较'],
      [body,'受试者在实验开始前完成了疲劳评估。']
    ]);
    const preserve=[
      ['Accuracy Comparison for p300_fatigue_inventory_label','基于P300疲劳量表标签的准确率比较'],
      [body,translated.get(body)],
      ['LR LDA KNN CART NB SVM MLP','LR LDA KNN CART NB SVM MLP'],
      ['Gao et al. (2024)','Gao et al. (2024)'],
      ['Gao, J.; Smith, A.','Gao, J.; Smith, A.'],
      ['10.3389/fnins.2024.1234567','10.3389/fnins.2024.1234567'],
      ['P300 p300_fatigue_inventory_label 12 mg','P300 p300_fatigue_inventory_label 12 mg'],
      ['Frontiers in Neuroscience','Frontiers in Neuroscience'],
      ['Smith, A. (2024). The measurement of fatigue in the laboratory. Journal of Neuroscience, 12, 32–40.','Smith, A. (2024). The measurement of fatigue in the laboratory. Journal of Neuroscience, 12, 32–40.']
    ];
    const pagesFor=texts=>[{page:1,text:texts.join('\n\n')}];
    const json=value=>Response.json(value);
    const reply=(transport,value)=>transport==='gateway'?new Response(JSON.stringify({status:200,data:value}),{headers:{'Content-Type':'application/vnd.transight.stream+json'}}):json(value);
    const goodEntries=blocks=>blocks.map(block=>({id:block.id,translation:translated.get(block.text.trim())||'图中报告了完整的实验结果。'}));
    const success=(transport,blocks)=>reply(transport,{...identity,translations:goodEntries(blocks)});
    let serial=0;
    const create=(label,pages,post,extra={})=>{
      const owner=extra.owner||'quality-'+label,paperId=extra.paperId||'pdf-'+(++serial).toString(16).padStart(64,'0'),calls=[],states=[];
      let gets=0;
      const job=m.createResearchTranslationJob({owner,paperId,title:'Translation quality fixture',pages,pageCount:1,minimumIntervalMs:0,recoveryIntervalMs:0,maximumConcurrency:1,maximumBatchBlocks:12,...extra,onChange:snapshot=>{states.push(snapshot);extra.onChange?.(snapshot);},fetcher:async(_url,init={})=>{
        if((init.method||'GET')==='GET'){gets++;return json(identity);}
        const input=JSON.parse(init.body);calls.push(input);return post(input,calls.length,init);
      }});
      return {job,calls,states,owner,paperId,gets:()=>gets,cache:()=>m.loadResearchTranslationCache(owner,paperId,identity.cacheKey)};
    };
    const seed=async(scenario,pages,translationFor,continuityVersion,pageCount=1)=>{
      const document=await m.buildResearchTranslationBlocks(pages,pageCount);
      const rows=document.blocks.map(block=>({...block,translation:translationFor(block.text.trim()),...(continuityVersion===2?{continuityVersion:2}:{})}));
      for(let at=0;at<rows.length;at+=12)await m.saveResearchTranslationCache(scenario.owner,scenario.paperId,identity.cacheKey,rows.slice(at,at+12));
      return rows;
    };
    const idsOf=rows=>rows.map(row=>row.id).sort();
    const sameIds=(actual,expected)=>JSON.stringify([...actual].sort())===JSON.stringify([...expected].sort());

    {
      const pages=pagesFor(['Time (s)','DNA',body]);
      const scenario=create('axis-cache',pages,(input,attempt)=>json({...identity,translations:input.blocks.map(block=>({id:block.id,translation:attempt===1?'Time (s)':'时间（s）'}))}));
      const rows=await seed(scenario,pages,text=>text===body?translated.get(body):text,2);
      await scenario.job.load();
      const labels=new Set(rows.filter(row=>['Time (s)','DNA'].includes(row.text.trim())).map(row=>row.id));
      scenario.job.checkFigureLabels(labels);
      await within(scenario.job.start(1,labels),'Figure label verification did not settle');
      check(scenario.calls.length===2&&scenario.calls.every(input=>input.blocks.length===1&&input.blocks[0].text.trim()==='Time (s)'),'Copied single-word axis label alone must retry; DNA and body must not');
      check(scenario.job.getSnapshot().blocks.find(block=>block.text.trim()==='Time (s)').translation==='时间（s）','Translated axis label must reach the PDF overlay');
      checks.push('verified short chart label replaces a copied English cache, retries a copied reply and preserves formulae and prose');scenario.job.dispose();
    }

    // These are the exact two chart headings that previously counted as
    // complete even with the current continuity marker in the old cache.
    for(const continuityVersion of [undefined,2])for(const transport of ['direct','gateway']){
      const pages=pagesFor([recall,...preserve.map(([source])=>source),f1]);
      const translations=new Map(preserve),scenario=create('legacy-'+continuityVersion+'-'+transport,pages,input=>success(transport,input.blocks));
      const before=await seed(scenario,pages,text=>translations.get(text)||text,continuityVersion);
      const bad=before.filter(row=>[recall,f1].includes(row.text.trim())),good=before.filter(row=>!bad.some(item=>item.id===row.id));
      check(bad.length===2,'The legacy fixture must retain exactly the two original OCR headings');
      await scenario.job.load();await sleep(30);
      const loaded=scenario.job.getSnapshot();
      check(scenario.calls.length===0,'Opening legacy cache must not automatically invoke translation');
      check(loaded.phase==='idle'&&loaded.completed===good.length&&loaded.total===before.length,'Untranslated legacy headings cannot make the document complete, including continuityVersion 2');
      check(loaded.blocks.filter(block=>bad.some(row=>row.id===block.id)).every(block=>block.status==='pending'),'Both copied chart headings must await an explicit start');
      check(good.every(row=>loaded.blocks.some(block=>block.id===row.id&&block.status==='complete'&&block.translation===row.translation)),'Chinese translations, model codes, authors, DOI, journal and bibliography must remain readable without repair');
      const loadedCache=await scenario.cache();
      check(loadedCache.length===before.length&&before.every(row=>loadedCache.some(saved=>saved.id===row.id&&saved.translation===row.translation)),'A read-only cache load must preserve the existing durable rows');
      await within(scenario.job.start(),'Explicit legacy repair did not finish');
      check(sameIds(scenario.calls.flatMap(input=>input.blocks.map(block=>block.id)),idsOf(bad)),'Explicit start must send exactly the two copied headings once');
      check(scenario.job.getSnapshot().phase==='complete'&&scenario.job.getSnapshot().completed===before.length,'Qualified replacements must finish the document');
      const repaired=await scenario.cache();
      check(bad.every(row=>repaired.some(saved=>saved.id===row.id&&saved.translation===translated.get(row.text.trim())&&saved.continuityVersion===2)),'Qualified Chinese replacements must overwrite the copied headings durably');
      check(good.every(row=>repaired.some(saved=>saved.id===row.id&&saved.translation===row.translation)),'Repair cannot replace unrelated cached rows');
      scenario.job.dispose();
      const restored=create('restored',pages,()=>{throw Error('A repaired cache must not request translation');},{owner:scenario.owner,paperId:scenario.paperId});
      await restored.job.load();await restored.job.start();await sleep(20);
      check(restored.job.getSnapshot().phase==='complete'&&restored.job.getSnapshot().completed===before.length&&restored.calls.length===0,'A fresh job must restore qualified replacements with zero model calls');
      restored.job.dispose();checks.push(transport+' legacy cache '+(continuityVersion===2?'with current continuity marker':'without continuity marker')+' demotes exactly two copied headings, preserves valid rows, repairs explicitly and reloads without requests');
    }

    {
      const base=[{page:1,text:preserve.slice(0,4).map(([source])=>source).join('\n\n')}];
      const added=[...base,{page:2,text:[recall,preserve[7][0],f1].join('\n\n'),imageTextStart:0}];
      const translations=new Map(preserve),scenario=create('incremental',base,input=>success('direct',input.blocks),{pageCount:2});
      const seeded=await seed(scenario,added,text=>translations.get(text)||text,2,2);
      await scenario.job.load();
      const update=await scenario.job.updatePages(added,{incremental:true});await sleep(25);
      const snapshot=scenario.job.getSnapshot(),bad=seeded.filter(row=>[recall,f1].includes(row.text.trim()));
      check(!update.interrupted&&scenario.gets()===1&&scenario.calls.length===0,'Incremental page preparation must apply quality filtering without reloading identity or starting model work');
      check(snapshot.total===seeded.length&&snapshot.completed===seeded.length-2&&snapshot.phase!=='complete','Incrementally restored copied headings cannot count as completed progress');
      check(bad.every(row=>snapshot.blocks.some(block=>block.id===row.id&&block.flow==='image'&&block.status==='pending')),'New OCR cache rows must pass the same heading quality guard');
      check(seeded.filter(row=>!bad.some(item=>item.id===row.id)).every(row=>snapshot.blocks.some(block=>block.id===row.id&&block.status==='complete'&&block.translation===row.translation)),'Incremental quality filtering must retain existing Chinese and protected strings');
      await within(scenario.job.start(),'Incremental quality repair did not finish');
      check(sameIds(scenario.calls.flatMap(input=>input.blocks.map(block=>block.id)),idsOf(bad))&&scenario.job.getSnapshot().phase==='complete','Explicit incremental repair must send only the two newly restored copied headings');
      scenario.job.dispose();checks.push('incremental OCR update applies cached-English quality guard while preserving existing translations and avoiding automatic requests');
    }

    for(const transport of ['direct','gateway']){
      const pages=pagesFor([body,recall,f1]);let acceptedId='',badIds=[],cacheBeforeRetry=[];
      let scenario;
      scenario=create('partial-'+transport,pages,async(input,attempt)=>{
        if(attempt===1){
          acceptedId=input.blocks[0].id;badIds=input.blocks.slice(1).map(block=>block.id);
          // Every requested ID is present and schema-valid. Only its contents
          // reveal that two rows were copied instead of translated.
          return reply(transport,{...identity,translations:input.blocks.map((block,index)=>({id:block.id,translation:index?block.text:translated.get(body)}))});
        }
        if(!cacheBeforeRetry.length)cacheBeforeRetry=await scenario.cache();
        return success(transport,input.blocks);
      });
      await scenario.job.load();await within(scenario.job.start(),'Schema-valid copied English partial output did not recover');
      check(scenario.calls[0].blocks.length===3&&scenario.calls.length===3,'One mixed batch must recover only its two copied English rows');
      check(scenario.calls.slice(1).every(input=>input.blocks.length===1)&&sameIds(scenario.calls.slice(1).flatMap(input=>input.blocks.map(block=>block.id)),badIds),'Copied rows must retry as isolated singletons without resending an accepted row');
      check(cacheBeforeRetry.length===1&&cacheBeforeRetry[0].id===acceptedId&&cacheBeforeRetry[0].translation===translated.get(body),'Accepted Chinese output must be durable before any quality retry, with no copied row cached');
      check(scenario.states.some(snapshot=>snapshot.completed===1&&snapshot.completed<snapshot.total),'Accepted Chinese output must become readable while quality repair continues');
      check(scenario.job.getSnapshot().phase==='complete'&&(await scenario.cache()).length===3,'Qualified singleton responses must complete and persist all three paragraphs');
      scenario.job.dispose();checks.push(transport+' schema-valid mixed output commits Chinese immediately and retries only copied English as singletons');
    }

    for(const transport of ['direct','gateway']){
      const pages=pagesFor([body,recall,f1]);let brokenId='';
      const scenario=create('exhausted-'+transport,pages,input=>{
        const translations=input.blocks.map(block=>{
          if(block.text.trim()===recall){brokenId=block.id;return {id:block.id,translation:block.text};}
          return {id:block.id,translation:translated.get(block.text.trim())};
        });
        return reply(transport,{...identity,translations});
      });
      await scenario.job.load();await within(scenario.job.start(),'Permanently copied English did not settle after its finite retry budget');
      const snapshot=scenario.job.getSnapshot(),brokenCalls=scenario.calls.filter(input=>input.blocks.some(block=>block.id===brokenId)),cached=await scenario.cache();
      check(brokenCalls.length===3&&brokenCalls.slice(1).every(input=>input.blocks.length===1),'Permanently copied English must stop after three total attempts and isolate its retries');
      check(snapshot.phase==='error'&&snapshot.completed===2&&snapshot.blocks.filter(block=>block.status==='error').length===1&&snapshot.blocks.find(block=>block.id===brokenId)?.status==='error','Unchanged English must remain an error while qualified neighboring paragraphs complete');
      check(snapshot.blocks.every(block=>block.status!=='translating')&&cached.length===2&&!cached.some(row=>row.id===brokenId),'Exhaustion cannot strand in-flight state or persist copied English as completed cache');
      const settledCount=scenario.calls.length;await sleep(50);
      check(scenario.calls.length===settledCount,'An exhausted quality failure cannot create an automatic retry loop');
      scenario.job.dispose();checks.push(transport+' permanently unchanged English remains an error after three attempts while qualified neighbors remain cached');
    }

    for(const transport of ['direct','gateway']){
      const pages=pagesFor([body,recall,f1]);let repair=false,acceptedId='';
      const scenario=create('pause-'+transport,pages,input=>{
        if(repair)return success(transport,input.blocks);
        acceptedId=input.blocks.find(block=>block.text.trim()===body)?.id||acceptedId;
        return reply(transport,{...identity,translations:input.blocks.map(block=>({id:block.id,translation:block.text.trim()===body?translated.get(body):block.text}))});
      },{recoveryIntervalMs:1000});
      await scenario.job.load();const run=scenario.job.start();
      await eventually(()=>scenario.job.getSnapshot().completed===1&&!!scenario.job.getSnapshot().retrying,'The mixed response did not reach its quality recovery delay');
      const beforePause=await scenario.cache();
      check(beforePause.length===1&&beforePause[0].id===acceptedId,'Pause fixture must retain the accepted Chinese row before canceling recovery');
      const pausedAt=performance.now();scenario.job.pause();await within(run,'Pausing a quality retry delay did not settle promptly',300);await sleep(35);
      check(performance.now()-pausedAt<350&&scenario.calls.length===1&&scenario.job.getSnapshot().phase==='paused'&&scenario.job.getSnapshot().completed===1,'Pause must cancel quality recovery promptly without dispatching either singleton');
      check((await scenario.cache()).length===1,'Canceled quality retries cannot persist their copied English candidates');
      repair=true;await within(scenario.job.start(),'Explicit resume after pausing quality recovery did not finish');
      check(scenario.calls.length===3&&scenario.calls.slice(1).every(input=>input.blocks.length===1&&!input.blocks.some(block=>block.id===acceptedId)),'Explicit resume must repair only the two pending copied headings as singletons');
      check(scenario.job.getSnapshot().phase==='complete'&&(await scenario.cache()).length===3,'Pause and resume must preserve accepted progress and finish qualified replacements');
      scenario.job.dispose();checks.push(transport+' pause cancels quality backoff promptly and explicit resume preserves Chinese progress while repairing only pending rows');
    }
    return checks;
  });
  assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
  const report={passed:true,checks,errors,remoteRequests:remote,realModelCalls:0};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(error){
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({passed:false,error:error instanceof Error?error.stack:String(error),realModelCalls:0},null,2));throw error;
}finally{
  await browser.close();await new Promise(resolve=>server.close(resolve));
}
