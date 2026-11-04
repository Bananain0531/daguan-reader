import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import ts from 'typescript';import {pathToFileURL} from 'node:url';import {DatabaseSync} from 'node:sqlite';import {createHash} from 'node:crypto';
const output=path.resolve('.sites-runtime/summary-continuation-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-content','sample-book','analysis-types','word-lexeme','analysis-material','content-index','deepseek-client','plot-conversation','deepseek-analysis','analysis-evidence','ai-usage','summary-progress','ai-endpoint','ai-provider-presets']){
 const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");fs.writeFileSync(path.join(output,name+'.mjs'),code);
}fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={};');
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{env}=await load('fixture');
const {analysisRequestSchema,defaultAnalysisSettings}=await load('analysis-types'),{prepareAnalysisMaterial}=await load('analysis-material'),{analyzeDeepSeek}=await load('deepseek-analysis'),{SummaryPending,summaryProgressSchema,waitForSummaryRetry}=await load('summary-progress'),{AIQuotaError}=await load('ai-usage');
const sqlite=new DatabaseSync(':memory:');for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync('drizzle/'+file,'utf8'));
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let values=[];return {bind(...v){values=v;return this;},async run(){return {meta:{changes:Number(statement.run(...values).changes)}};},async first(){return statement.get(...values)||null;}};}};
env.AI_LIMITS_ENABLED='true';
const config={key:'fixture-only',model:'deepseek-flash',owner:'summary-qa'};
const book={id:'long-summary',title:'Independent half-million-word fixture',author:'QA',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:Array.from({length:100},(_,i)=>`Day${i}. `+'Mara kept her promise. '.repeat(1250))}]};
const sourceWords=book.chapters[0].paragraphs.join(' ').trim().split(/\s+/).length;assert.ok(sourceWords>=500000);
const input=analysisRequestSchema.parse({task:'summary',bookId:book.id,mode:'deepseek',settings:defaultAnalysisSettings,summaryScope:'book'}),material=prepareAnalysisMaterial(book,input),memory=new Map(),seen=new Map();
const originalNow=Date.now;let now=Date.parse('2026-10-10T00:00:00Z'),calls=0,steps=0,waits=0,result,lastProgress=0,mergeCalls=0;
Date.now=()=>now;
const fetcher=async(_url,init)=>{
 const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content),leaf=!!data.paragraphs;
 assert.ok(data.allowedReferenceIds.length);calls++;now+=500;
 const key=createHash('sha256').update(JSON.stringify(leaf?data.paragraphs:data.orderedNotes)).digest('hex');seen.set(key,(seen.get(key)||0)+1);
 const reference=data.allowedReferenceIds[0],text='Mara 守住承诺，等待中的细节记录了人物关系与事情的变化。';
 const payload={primary:leaf||data.requiredModuleIds.length?text.repeat(6):'Mara 在等待中保持承诺，故事以承诺得到回应结束。',primaryReferences:[reference],modules:data.requiredModuleIds.map(id=>({id,items:[{text:text.repeat(3),references:[reference]}]}))};
 if(!leaf)mergeCalls++;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(payload)}}]});
};
const resources={summary:{get:async key=>memory.get(key)||null,save:async(key,value)=>memory.set(key,value)},summaryStep:{maxRequests:8,timeBudgetMs:65000}};
try{
 for(;steps<250;steps++){
  const before=calls;
  try{result=await analyzeDeepSeek(material,input,config,undefined,fetcher,resources);break;}
  catch(error){assert.ok(error instanceof SummaryPending);const progress=summaryProgressSchema.parse(error.progress);assert.ok(progress.completed>=lastProgress);lastProgress=progress.completed;
   assert.ok(calls-before<=8,'Every server batch stays within the real-attempt budget');
   if(progress.phase==='waiting'){waits++;assert.ok(progress.retryAfterMs>=1000&&progress.retryAfterMs<=61000);now+=progress.retryAfterMs;}else now+=progress.retryAfterMs;
  }
 }
 assert.ok(result,'A half-million-word summary finishes across batches');assert.ok(steps>1);assert.ok(waits>0);assert.ok(result.summaryMemory.total>100);assert.ok(mergeCalls>1,'Hierarchical reductions also resume');assert.ok([...seen.values()].every(count=>count===1),'Valid saved leaf/reduction notes are never regenerated');
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_ai_usage').get().n,calls,'Every actual provider attempt is counted');
 const repeated=await analyzeDeepSeek(material,input,config,undefined,fetcher,resources);assert.equal(repeated.summaryMemory.reused,repeated.summaryMemory.total);assert.equal(calls,[...seen.keys()].length+1,'Repeated full request reuses all leaves/reductions; only final merge is regenerated');
 // Daily caps stop processing rather than being treated as a minute wait.
 env.AI_USER_DAILY_LIMIT='1';await assert.rejects(()=>analyzeDeepSeek(material,input,config,undefined,fetcher,resources),error=>error instanceof AIQuotaError&&error.kind==='user-day');delete env.AI_USER_DAILY_LIMIT;
 env.AI_SITE_DAILY_LIMIT='1';await assert.rejects(()=>analyzeDeepSeek(material,input,config,undefined,fetcher,resources),error=>error instanceof AIQuotaError&&error.kind==='site-day');delete env.AI_SITE_DAILY_LIMIT;
 // A slow batch yields after persisting siblings, then resumes those exact notes.
 delete env.AI_LIMITS_ENABLED;const shortBook={...book,id:'slow',chapters:[{id:'one',title:'One',paragraphs:book.chapters[0].paragraphs.slice(0,3)}]},shortInput={...input,bookId:'slow'},slowMemory=new Map();let clock=0;
 const slowResources={summary:{get:async key=>slowMemory.get(key)||null,save:async(key,value)=>slowMemory.set(key,value)},summaryStep:{maxRequests:8,timeBudgetMs:65000,now:()=>clock}};
 const slowFetcher=async(...args)=>{const response=await fetcher(...args);clock+=50000;return response;};
 await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(shortBook,shortInput),shortInput,config,undefined,slowFetcher,slowResources),error=>error instanceof SummaryPending&&error.progress.completed===2);assert.equal(slowMemory.size,2);
 slowResources.summaryStep.now=()=>0;const resumed=await analyzeDeepSeek(prepareAnalysisMaterial(shortBook,shortInput),shortInput,config,undefined,fetcher,slowResources);assert.ok(resumed.summaryMemory.reused>=2);
 const cancelled=new AbortController();cancelled.abort();await assert.rejects(()=>waitForSummaryRetry(60000,cancelled.signal),error=>error.name==='AbortError');
 const waiting=new AbortController(),promise=waitForSummaryRetry(60000,waiting.signal);waiting.abort();await assert.rejects(()=>promise,error=>error.name==='AbortError');
 console.log(JSON.stringify({passed:true,sourceWords,steps:steps+1,minuteWaits:waits,leafBlocks:result.summaryMemory.total,actualProviderCalls:calls,quotaCounted:true,dailyCapsPreserved:true,noRepeatedNotes:true,slowBatchesResumed:true,cancelledWaits:true}));
}finally{Date.now=originalNow;sqlite.close();}
