import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE||'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin='http://127.0.0.1:5173',output=path.resolve('tmp/preprocessing-browser');fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true}),context=await browser.newContext(),calls=[];
await context.route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(url.origin!==origin&&/^https?:/.test(url.protocol))return route.abort();
 if(url.pathname==='/api/assist/v2/connection')return route.fulfill({contentType:'application/json',body:JSON.stringify({connection:{source:'platform',configured:true,hasKey:true,model:'deepseek-flash',revision:'mock-platform',platformConfigured:true}})});
 if(url.pathname==='/api/assist/v2'){const body=request.postDataJSON();assert.equal(body.task,'preprocess');calls.push(body.sources.map(s=>s.id));return route.fulfill({contentType:'application/json',body:JSON.stringify({scenes:[{summary:'Fixture scene',entities:['Mara'],locations:['store'],events:['waits'],keywords:['购物'],sourceIds:[body.sources[0].id],quotes:[{sourceId:body.sources[0].id,quote:body.sources[0].text.slice(0,60)}],status:'explicit'}],usage:{prompt_tokens:100,completion_tokens:50}})});}return route.continue();});
const page=await context.newPage();
async function waitStatus(status){for(let i=0;i<100;i++){const actual=await page.evaluate(async()=>{const p=await import('/lib/local-assist/preprocessing.ts');return (await p.getPreprocessTask('qa-preprocess','qa-preprocess-book'))?.status;});if(actual===status)return;await page.waitForTimeout(200);}throw new Error('Preprocessing did not reach '+status);}
try{
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 const batches=await page.evaluate(async()=>{const db=await import('/lib/local-data/database.ts'),p=await import('/lib/local-assist/preprocessing.ts');db.setActiveLocalWorkspace('qa-preprocess');window.testBook={id:'qa-preprocess-book',title:'Fixture',author:'test',format:'TXT',chapters:[{id:'1',title:'One',paragraphs:['Mara waited at the grocery checkout. '.repeat(300),'Later she remembered the appointment. '.repeat(300)]}]};const prepared=await p.prepareBookPreprocessing(window.testBook);await p.startPreprocessing('qa-preprocess',window.testBook,1000);return prepared.batches.length;});
 await waitStatus('budget-paused');assert.equal(calls.length,0,'budget must prevent model calls');assert(batches>=2);
 await page.evaluate(async()=>{const p=await import('/lib/local-assist/preprocessing.ts');await Promise.all([p.startPreprocessing('qa-preprocess',window.testBook,1000000),p.startPreprocessing('qa-preprocess',window.testBook,1000000)]);});
 await waitStatus('completed');assert.equal(calls.length,batches,'concurrent starts must not duplicate calls');
 await page.evaluate(async()=>{const p=await import('/lib/local-assist/preprocessing.ts');await p.startPreprocessing('qa-preprocess',window.testBook,1000000);});await page.waitForTimeout(800);assert.equal(calls.length,batches,'completed batches must be reused');
 const task=await page.evaluate(async()=>{const p=await import('/lib/local-assist/preprocessing.ts');return p.getPreprocessTask('qa-preprocess','qa-preprocess-book');});assert.equal(task.input,batches*100);assert.equal(task.output,batches*50);
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({passed:true,batches,actualMockCalls:calls.length,input:task.input,output:task.output,realModelCalls:0},null,2));console.log('PASS mocked preprocessing browser: budget pause, concurrent start, source validation, batch reuse and exact usage. '+JSON.stringify({batches,calls:calls.length}));
}finally{await browser.close();}
