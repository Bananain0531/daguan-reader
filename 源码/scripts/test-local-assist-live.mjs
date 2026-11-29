import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true}),origin='http://127.0.0.1:5173',output=path.resolve('tmp/local-assist-live');fs.mkdirSync(output,{recursive:true});
try{
 const auth=path.resolve('tmp/unified-ui-auth.json');
 if(!fs.existsSync(auth)){console.log('PENDING live AI: no local QA session.');process.exitCode=0;}
 else{
  const context=await browser.newContext({storageState:auth}),page=await context.newPage();
  const accountResponse=await context.request.get(origin+'/api/account'),account=await accountResponse.json();
  if(!account.user||!/^unified_|^zhqa_/.test(account.user.username||'')){console.log('PENDING live AI: QA session unavailable.');}
  else{
   const infoResponse=await context.request.get(origin+'/api/assist/v2/connection'),info=await infoResponse.json();
   if(!info.connection?.configured)console.log('PENDING live AI: platform model unavailable.');
   else{
    await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
    const answer=await page.evaluate(async owner=>{
      const db=await import('/lib/local-data/database.ts'),reading=await import('/lib/local-assist/reading.ts'),types=await import('/lib/analysis-types.ts'),nearby=await import('/lib/nearby-response.ts');
      db.setActiveLocalWorkspace(owner);
      const text='Mara hurried to the library for the appointment.',book={id:'qa-live-local-evidence',title:'Original QA fixture',author:'Transight QA',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:['Mara was relaxed as she chose apples at the grocery store.','At checkout she looked at her watch and remembered her library appointment was starting in five minutes.',text]}]};
      const input={task:'question',bookId:book.id,mode:'deepseek',settings:{...types.defaultAnalysisSettings,spoilerFree:true},anchor:{start:{chapter:0,paragraph:2,offset:0},end:{chapter:0,paragraph:2,offset:text.length}},question:'她购物时很悠闲，为什么后来突然匆忙？她在哪里想起了约定？',summaryScope:'read',depthScope:'auto'},started=performance.now();let first;
      const response=await reading.localReadingFetch(book,input,{},owner),value=await nearby.readNearbyResponse(response,primary=>{if(primary&&first===undefined)first=performance.now()-started;});
      return {result:value.result,firstMs:first,totalMs:performance.now()-started};
    },account.user.id);
    assert.equal(answer.result.task,'question');assert(answer.result.primary?.length>10);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({passed:true,scope:'One original three-paragraph QA fixture; no user book uploaded',modelCalls:1,...answer},null,2));console.log(JSON.stringify({passed:true,model:answer.result.model,firstMs:Math.round(answer.firstMs||answer.totalMs),totalMs:Math.round(answer.totalMs),primary:answer.result.primary}));
   }
  }
 }
}finally{await browser.close();}
