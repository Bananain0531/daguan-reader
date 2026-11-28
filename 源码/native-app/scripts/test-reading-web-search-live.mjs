// Opt-in public, keyless HTTP smoke. No AI, credentials or existing library.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
if(!process.argv.includes('--public-keyless'))throw new Error('Use --public-keyless to request the official free public search/fetch endpoints.');
const app=path.resolve(import.meta.dirname,'..'),reader=path.resolve(app,'..').replaceAll('\\','/');
const output=path.join(app,'test-results/reading-web-search-live');await mkdir(output,{recursive:true});
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const browser=await chromium.launch({channel:'msedge'}),context=await browser.newContext(),page=await context.newPage();
const origin='http://127.0.0.1:1442',rpc=[],errors=[],external=[];
page.on('pageerror',error=>errors.push(error.message));
await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(/^https?:$/.test(url.protocol)&&url.origin!==origin){external.push(url.href);return route.abort();}
  if(url.pathname==='/__reading-web-test')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated public web test</title>'});
  if(url.pathname==='/__reader_agent/rpc'){const body=route.request().postDataJSON();rpc.push(body);assert.ok(['web-request','cancel'].includes(body.method),'No AI or credentials may be invoked');}
  return route.continue();
});
try{
  await page.goto(origin+'/__reading-web-test');
  const result=await page.evaluate(async reader=>{
    const service=await import('/@fs/'+reader+'/lib/reading-web-search.ts'),owner='synthetic-public-web-smoke';
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000),start=performance.now();
    try{
      const [a,b]=await Promise.all([service.searchReadingWeb({query:'Hamlet publication history',limit:2,owner},controller.signal),service.searchReadingWeb({query:'Hamlet publication history',limit:2,owner},controller.signal)]);
      const searchMs=Math.round(performance.now()-start);
      const page=a.sources[0]?await service.readReadingWeb(a.sources[0],controller.signal,owner):null;
      const totalMs=Math.round(performance.now()-start);
      const cached=await service.searchReadingWeb({query:'Hamlet publication history',limit:2,owner});
      const cachedPage=a.sources[0]?await service.readReadingWeb(a.sources[0],undefined,owner):null;
      return {a,b,page,cached,cachedPage,searchMs,totalMs};
    }finally{clearTimeout(timer);}
  },reader);
  assert.equal(result.a.status,'searched');assert.equal(result.b.status,'searched');assert.ok(result.a.sources.length>0);assert.equal(result.page?.status,'searched');assert.ok(result.page?.sources[0]?.content?.length>200);assert.equal(result.cached.status,'cached');assert.equal(result.cachedPage.status,'cached');assert.equal(rpc.length,2);assert.ok(result.totalMs<10000);
  await page.reload();
  const restored=await page.evaluate(async reader=>{const service=await import('/@fs/'+reader+'/lib/reading-web-search.ts');return service.searchReadingWeb({query:'Hamlet publication history',limit:2,owner:'synthetic-public-web-smoke'});},reader);
  assert.equal(restored.status,'cached');assert.equal(rpc.length,2);assert.equal(errors.length,0);assert.equal(external.length,0);
  const beforePlan=rpc.length;
  const planned=await page.evaluate(async reader=>{
    const service=await import('/@fs/'+reader+'/lib/local-assist/reading-background.ts'),events=[],start=performance.now();
    const input={owner:'synthetic-real-background-plan',title:'Hamlet',author:'William Shakespeare',question:'请结合作者经历与时代背景解释这部作品',spoilerFree:true,onActivity:event=>events.push(event)};
    const plans=service.planReadingBackground(input),background=await service.prepareReadingBackground(input);
    return {plans,background,events,elapsedMs:Math.round(performance.now()-start)};
  },reader);
  const planRpc=rpc.slice(beforePlan).filter(call=>call.method==='web-request');
  assert.ok(planRpc.filter(call=>call.params.body.kind==='search').length<=2);assert.ok(planRpc.filter(call=>call.params.body.kind==='read').length<=2);
  assert.ok(planned.elapsedMs<10800);assert.ok(planned.background.sources.length>0,'the actual mixed Chinese/English queries must retrieve relevant real sources');assert.ok(planned.background.sources.every(source=>/^https?:\/\//.test(source.url)&&source.text.length>0));
  const report={passed:6,checks:['real frontend → token-protected preview bridge → native helper → free search','same-query in-flight deduplication','hit-only real page extraction within shared 10s budget','search/page cache suppress repeated network','persistent cache after reload in isolated browser','actual bilingual author/era planning returns relevant sources within shared budget'],rpc:rpc.map(call=>call.params.body),searchMs:result.searchMs,totalMs:result.totalMs,sources:result.a.sources,page:result.page,planned,errors,external,realAIRequests:0};
  await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,sources:report.sources.map(s=>({title:s.title,url:s.url,snippetCharacters:s.snippet.length})),page:report.page.sources.map(s=>({url:s.url,contentCharacters:s.content?.length})),planned:{...planned,background:{...planned.background,sources:planned.background.sources.map(s=>({title:s.title,url:s.url,textCharacters:s.text.length,kind:s.kind}))}}},null,2));
}finally{await browser.close();}
