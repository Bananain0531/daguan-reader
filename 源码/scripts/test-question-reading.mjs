// Exercise the real reading plan, cache keys, batching, validation and recovery.
// Only the provider and storage boundary is synthetic; no credentials or network.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mock} from 'node:test';

globalThis.fetch=()=>{throw new Error('Real network is forbidden in question-reading tests');};
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/local-assist/question-reading';
 export * from './lib/local-assist/reading-question-plan';
 export * from './lib/local-assist/question-reading-context';
 export {hashContent} from './lib/content-index';
`},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',plugins:[{name:'question-reading-synthetic-boundaries',setup(b){
 b.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'synthetic'}));
 b.onResolve({filter:/deepseek-client$/},()=>({path:'provider',namespace:'synthetic'}));
 b.onResolve({filter:/^\.\/connection$/},()=>({path:'connection',namespace:'synthetic'}));
 b.onResolve({filter:/book-local-index$/},()=>({path:'local-index',namespace:'synthetic'}));
 b.onLoad({filter:/.*/,namespace:'synthetic'},({path})=>({contents:path==='database'?`
  export const localGet=async(owner,key)=>{await globalThis.fixture.beforeGet?.(owner,key);return structuredClone(globalThis.fixture.store.get(owner+'\\n'+key));};
  export const localSet=async(owner,key,value)=>{globalThis.fixture.store.set(owner+'\\n'+key,structuredClone(value));globalThis.fixture.writes.push({owner,key,value:structuredClone(value)});await globalThis.fixture.afterSet?.(owner,key,value);};
 `:path==='local-index'?`export const retrieveBookLocalEvidence=async input=>{globalThis.fixture.localIndexCalls=(globalThis.fixture.localIndexCalls||[]).concat(input);return globalThis.fixture.localIndex(input);};`:path==='connection'?`
  export const assistSnapshotRevision=s=>JSON.stringify({connection:s.connection,settings:s.settings});
  export const localProviderConfig=async(owner,stage,bookId,settings,onActivity,scope,snapshot)=>{
   if(snapshot.workspace!==owner)throw Error('Snapshot workspace mismatch');
   const value={owner,stage,bookId,settings,scope,snapshot,model:snapshot.connection.model};
   globalThis.fixture.configs.push(value);return value;
  };
 `:`export const deepSeekJSON=(config,system,data,signal)=>globalThis.fixture.model(config,system,data,signal);`}));
}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const checks=[];
const makeSnapshot=(model='synthetic-model-a',workspace='synthetic')=>Object.freeze({workspace,scope:'english-chat',connection:Object.freeze({id:'fixture',kind:'openai',name:'Synthetic API',endpoint:'https://synthetic.invalid',model,reasoningEffort:'medium'}),settings:{model:'deepseek-flash',thinking:true,maxTokens:4096}});
const snapshot=makeSnapshot();
const makeBook=(count=1,size=100)=>({id:'synthetic-book',title:'The Letter by the River',author:'Synthetic',format:'TXT',chapters:Array.from({length:count},(_,chapter)=>({id:'chapter-'+chapter,title:'Chapter '+(chapter+1),paragraphs:[('[chapter-'+chapter+'] '+('Mara found the original letter and followed its evidence. ').repeat(Math.ceil(size/55))).slice(0,size)]}))});
const calls=(stage)=>globalThis.fixture.calls.filter(call=>call.stage===stage);
const readCalls=()=>calls('reading-question-read');
const originalOrder=(a,b)=>{const x=a.id.match(/\d+/g).map(Number),y=b.id.match(/\d+/g).map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];};
function reply(config,_system,data){
 if(config.stage==='reading-question-check')return {sufficient:false,searchTerms:[]};
 if(config.stage==='reading-question-merge')return {summary:data.notes.join(' | ').slice(0,2600)};
 return {summary:data.sources.map(source=>source.text.match(/\[chapter-\d+\]/)?.[0]||source.id).join('；'),evidence:data.sources.slice(0,12).map(source=>({id:source.id,quote:source.text.slice(0,80)}))};
}
function reset({store=new Map(),respond=reply}={}){
 globalThis.fixture={store,writes:[],calls:[],configs:[],live:0,maxLive:0,
  async model(config,system,data,signal){signal?.throwIfAborted();const call={...config,system,data:structuredClone(data),signal};this.calls.push(call);this.live++;this.maxLive=Math.max(this.maxLive,this.live);try{return await respond(config,system,data,signal,call);}finally{this.live--;}}
 };
}
const exhaustiveQuestion='请逐章详细完整梳理所有章节。';
function options(book,extra={}){const passages=app.getQuestionPassages(book);return {owner:'synthetic',bookId:book.id,title:book.title,question:exhaustiveQuestion,passages,initialSources:passages.slice(0,1),chapterTitles:book.chapters.map(chapter=>chapter.title),chapterKinds:book.chapters.map(chapter=>chapter.kind||'content'),scope:'全书',snapshot,...extra};}
function validate(result,opts){app.questionReadingSchema.parse(result.context);assert.equal(result.context.passages,opts.passages.length);assert.equal(result.context.characters,opts.passages.reduce((n,p)=>n+p.text.length,0));assert.equal(result.context.scope,opts.scope);}
const waitUntil=async(condition)=>{const deadline=performance.now()+2000;while(!condition()){if(performance.now()>deadline)throw Error('Synthetic provider did not start');await new Promise(resolve=>setImmediate(resolve));}};

reset();
const shortBook=makeBook(3,500);shortBook.chapters[0].paragraphs=['Title page only'];shortBook.chapters[2].paragraphs=['FINAL ORIGINAL: Mara discovered that the envelope contained a key.'];
const short=options(shortBook),direct=await app.prepareQuestionReading(short);validate(direct,short);assert.equal(direct.context.method,'original');assert.deepEqual(direct.sources,short.passages);assert.match(direct.sources.at(-1).text,/FINAL ORIGINAL/);assert.equal(fixture.calls.length,0);checks.push('Short book queried from its title page supplies the complete original, including the ending, without an extra reading call');

reset();const general=await app.prepareQuestionReading(options(makeBook(20,9000),{question:'你是什么模型？'}));assert.equal(general.context,undefined);assert.equal(fixture.calls.length,0);checks.push('General assistant questions do not trigger full-book reading');

reset();const longBook=makeBook(32,9000),long=options(longBook),stages=[];
const complete=await app.prepareQuestionReading({...long,onActivity:event=>stages.push(event)});validate(complete,long);assert.equal(complete.context.coverage,'complete');assert.equal(complete.context.method,'on-demand');assert.ok(complete.context.notes.length<=8);assert.ok(calls('reading-question-merge').length>0);assert.ok(fixture.maxLive<=2);
const scanned=readCalls().flatMap(call=>call.data.sources).sort(originalOrder);assert.equal(new Set(scanned.map(source=>source.id)).size,scanned.length);assert.ok(scanned.map(source=>source.text).join('')===long.passages.map(p=>p.text).join(''),'Every permitted original character must reach a read batch once, regardless of concurrent request ordering');assert.ok(readCalls().length>8);assert.match(scanned.at(-1).text,/Mara found/);assert.ok(complete.sources.some(source=>source.chapter===31),'Original evidence must include the ending, not only the first batches');
assert.ok(stages.some(event=>/0\/\d+ 批/.test(event.text)));assert.match(stages.at(-1).text,/已完成全书阅读/);assert.ok(!JSON.stringify(complete).includes('synthetic.invalid'));checks.push('Explicit chapter-by-chapter exhaustive reading still covers all original text, merges all notes, and keeps late-book original evidence');
assert.match(complete.context.notes.map(note=>note.summary).join('\n'),/\[chapter-31\]/,'The final merge retains the terminal chapter note');
const count=fixture.calls.length;await app.prepareQuestionReading(long);assert.equal(fixture.calls.length,count,'Repeating the same exhaustive request reuses its completed batch notes and merge');checks.push('Repeated explicit exhaustive requests reuse their compatible reading and merge caches');

const existingStore=fixture.store;reset({store:existingStore});await app.prepareQuestionReading({...long,owner:'another-workspace',snapshot:makeSnapshot('synthetic-model-a','another-workspace')});assert.ok(readCalls().length>0);reset({store:existingStore});await app.prepareQuestionReading({...long,snapshot:makeSnapshot('synthetic-model-b')});assert.ok(readCalls().length>0);assert.ok(fixture.configs.every(config=>config.model==='synthetic-model-b'));checks.push('Workspace and model snapshots isolate caches');
const revisedBook=structuredClone(longBook);revisedBook.chapters.at(-1).paragraphs[0]+=' NEW_FINAL_FACT';reset({store:existingStore});await app.prepareQuestionReading(options(revisedBook));assert.ok(readCalls().length>0&&readCalls().length<app.groupQuestionPassages(app.getQuestionPassages(revisedBook)).length);assert.ok(readCalls().some(call=>call.data.sources.some(source=>source.text.includes('NEW_FINAL_FACT'))));checks.push('Original text changes invalidate their affected batches while preserving compatible completed batches');

const terminalEvidence='TAIL_UNIQUE_EVIDENCE: Mara finally returned the original letter.';
reset({respond:(config,system,data)=>{
 const value=reply(config,system,data);
 if(config.stage==='reading-question-read'){
  const terminal=data.sources.find(source=>source.text.includes(terminalEvidence));
  const first=data.sources[0],last=data.sources.at(-1);
  return {summary:terminal?'The final batch records '+terminalEvidence:value.summary,evidence:[
   {id:first.id,quote:first.text.slice(0,80)},
   {id:terminal?.id||last.id,quote:terminal?terminalEvidence:last.text.slice(-80)},
  ]};
 }
 return value;
}});
const veryLongBook=makeBook(180,9000);veryLongBook.chapters.at(-1).paragraphs[0]+=' '+terminalEvidence;
const veryLong=options(veryLongBook),veryLongResult=await app.prepareQuestionReading(veryLong);validate(veryLongResult,veryLong);
assert.ok(readCalls().length>70,'The regression must exceed the former sequential evidence budget');
const savedVeryLongNotes=fixture.writes.filter(item=>item.key.startsWith('assist:question-read:')).map(item=>item.value);assert.ok(savedVeryLongNotes.every(note=>note.evidence.length>=2));const finalNote=savedVeryLongNotes.find(note=>note.evidence.some(item=>item.quote===terminalEvidence));assert.ok(finalNote);assert.notEqual(finalNote.evidence[0].quote,terminalEvidence);assert.equal(finalNote.evidence.at(-1).quote,terminalEvidence,'The unique ending must be the last quote, not merely the last batch first quote');
const veryLongScanned=readCalls().flatMap(call=>call.data.sources).sort(originalOrder);assert.equal(new Set(veryLongScanned.map(source=>source.id)).size,veryLongScanned.length);assert.ok(veryLongScanned.map(source=>source.text).join('')===veryLong.passages.map(p=>p.text).join(''));
assert.equal(veryLongResult.context.coverage,'complete');assert.ok(veryLongResult.sources.some(source=>source.text.includes(terminalEvidence)),'The final batch unique quote must survive the 28k final evidence budget');assert.ok(veryLongResult.sources.some(source=>source.chapter===0));assert.ok(veryLongResult.sources.reduce((total,source)=>total+source.text.length,0)<=28000);assert.match(veryLongResult.context.notes.map(note=>note.summary).join('\n'),/TAIL_UNIQUE_EVIDENCE/);checks.push('Over 70 reading batches retain complete original coverage and the final unique original quote within the final evidence budget');

reset();const smallLong=options(makeBook(10,9000));let changed=false;fixture.model=async function(config,system,data,signal){signal.throwIfAborted();this.calls.push({...config,system,data:structuredClone(data),signal});if(!changed){changed=true;this.activeModel='different-current-model';}return reply(config,system,data);};await app.prepareQuestionReading(smallLong);assert.ok(fixture.configs.every(config=>config.snapshot===snapshot&&config.model==='synthetic-model-a'&&config.scope==='english-chat'));checks.push('All batches and merges retain the submitted model snapshot when a current selection changes');

reset();const partial=options(makeBook(10,9000),{preparedReading:{title:'Partial',scope:'部分预处理',availableScenes:1,notes:[{chapter:1,summary:'Only the opening was prepared.',status:'explicit'}]}});await app.prepareQuestionReading(partial);assert.ok(readCalls().length>0);reset();await app.prepareQuestionReading({...partial,question:'这本书讲了什么？',preparedReading:{...partial.preparedReading,scope:'全书'}});assert.equal(fixture.calls.length,0);checks.push('Partial preparation cannot pretend to satisfy exhaustive reading; ordinary prepared overviews need no preliminary model call');

reset();const scopedBook=makeBook(12,9000);scopedBook.chapters[8].paragraphs.push('UNREAD_SECRET_ENDING');const boundary={chapter:5,paragraph:0,offset:1200},allowed=app.getQuestionPassages(scopedBook,boundary),restricted=options(scopedBook,{scope:'已读范围',passages:allowed,initialSources:allowed.slice(0,1)});const limited=await app.prepareQuestionReading(restricted);validate(limited,restricted);assert.equal(limited.context.coverage,'complete');assert.ok(!JSON.stringify(fixture.calls).includes('UNREAD_SECRET_ENDING'));assert.ok(readCalls().flatMap(call=>call.data.sources).sort(originalOrder).map(p=>p.text).join('')===allowed.map(p=>p.text).join(''));assert.ok(limited.sources.every(source=>source.chapter<=boundary.chapter));checks.push('Complete coverage of an allowed reading prefix never scans or cites unread text');
reset();const limitedWithFullPreparation=await app.prepareQuestionReading({...restricted,preparedReading:{title:'Whole book',scope:'全书',availableScenes:12,notes:[{chapter:12,summary:'UNREAD_PREPARED_NOTE',status:'explicit'}]}});assert.ok(readCalls().length>0);assert.equal(limitedWithFullPreparation.context.scope,'已读范围');assert.ok(!JSON.stringify(readCalls()).includes('UNREAD_PREPARED_NOTE'));checks.push('Full-book preparation cannot bypass the actual permitted-prefix scan or leak later notes into it');

reset({respond:(config,system,data)=>config.stage==='reading-question-check'?{sufficient:false,searchTerms:['Mara']}:reply(config,system,data)});
const focused=options(makeBook(10,9000),{question:'她为什么改变了决定？'}),focusedResult=await app.prepareQuestionReading(focused);assert.equal(calls('reading-question-check').length,1);assert.equal(readCalls().length,0);assert.equal(calls('reading-question-merge').length,0);assert.equal(focusedResult.context.coverage,'targeted');checks.push('Focused questions perform at most one semantic expansion and never escalate into a hidden full-book scan');
assert.ok(calls('reading-question-check').every(call=>call.data.evidenceCoverage.kind==='retrieved-excerpts'&&call.data.evidenceCoverage.availablePassages===focused.passages.length&&call.data.evidenceCoverage.availableCharacters===focused.passages.reduce((total,source)=>total+source.text.length,0)));checks.push('Semantic evidence assessment receives explicit excerpt-only coverage and the size of the original still available to read');
reset({respond:(config,system,data)=>config.stage==='reading-question-check'?{sufficient:true,searchTerms:[]}:reply(config,system,data)});const sufficient=await app.prepareQuestionReading(focused);assert.equal(calls('reading-question-check').length,1);assert.equal(readCalls().length,0);assert.equal(sufficient.context.coverage,'targeted');checks.push('Sufficient focused evidence records targeted coverage and avoids repeated checking or full-book reading');

reset();const followup=options(makeBook(10,9000),{question:'请逐章详细梳理她为什么这样做。',historyQuestions:['较早无关话题','请解释 Mara 对来信的态度。','她发现了哪些可疑线索？']});await app.prepareQuestionReading(followup);assert.ok(readCalls().length>0);assert.ok(readCalls().every(call=>call.data.purpose.includes('Mara')&&call.data.purpose.includes('可疑线索')&&call.data.purpose.includes(followup.question)&&!call.data.purpose.includes('较早无关话题')));const beforeChangedHistory=readCalls().length;await app.prepareQuestionReading({...followup,historyQuestions:['请解释另一个人物 Ada 的行为。','她承诺过什么？']});assert.ok(readCalls().length>beforeChangedHistory,'Different referents must not reuse the previous question-specific scan cache');assert.ok(readCalls().slice(beforeChangedHistory).every(call=>call.data.purpose.includes('Ada')&&!call.data.purpose.includes('Mara')));checks.push('Explicit exhaustive scans preserve the latest two user questions and isolate caches when a follow-up referent changes');

reset();let failedOnce=false;const failedEvents=[];fixture.model=async function(config,system,data,signal){signal.throwIfAborted();this.calls.push({...config,system,data:structuredClone(data),signal});if(config.stage==='reading-question-read'&&data.sources.some(source=>source.text.includes('[chapter-4]'))&&!failedOnce){failedOnce=true;throw Error('Synthetic provider failure');}return reply(config,system,data);};
await assert.rejects(app.prepareQuestionReading({...smallLong,onActivity:event=>failedEvents.push(event)}),/Synthetic provider failure/);assert.ok(!failedEvents.some(event=>/已完成全书阅读/.test(event.text)));const goodBatchKeys=[...fixture.store.keys()].filter(key=>key.includes('assist:question-read:'));assert.ok(goodBatchKeys.length>0);const failedStore=fixture.store;reset({store:failedStore});const resumed=await app.prepareQuestionReading(smallLong);validate(resumed,smallLong);assert.equal(resumed.context.coverage,'complete');assert.ok(readCalls().length<app.groupQuestionPassages(smallLong.passages).length);checks.push('A failed batch never produces complete coverage; retry reuses only previously completed reading batches');

reset({respond:(config,system,data)=>{if(config.stage==='reading-question-merge')throw Error('Synthetic merge failure');return reply(config,system,data);}});const mergeEvents=[];await assert.rejects(app.prepareQuestionReading({...long,onActivity:event=>mergeEvents.push(event)}),/Synthetic merge failure/);assert.ok(!mergeEvents.some(event=>/已完成全书阅读/.test(event.text)));assert.equal(readCalls().length,app.groupQuestionPassages(long.passages).length);const mergeStore=fixture.store;reset({store:mergeStore});const mergedAfterRetry=await app.prepareQuestionReading(long);validate(mergedAfterRetry,long);assert.equal(readCalls().length,0);assert.ok(calls('reading-question-merge').length>0);checks.push('Merge failure retains all finished reading batches; retry merges them without re-reading or false completion');

reset();const controller=new AbortController(),cancelEvents=[];let writeCount=0;fixture.afterSet=async(_owner,key)=>{if(key.startsWith('assist:question-read:')&&++writeCount===1)controller.abort(new DOMException('Synthetic stop','AbortError'));};await assert.rejects(app.prepareQuestionReading({...smallLong,signal:controller.signal,onActivity:event=>cancelEvents.push(event)}),{name:'AbortError'});assert.ok(!cancelEvents.some(event=>/已完成全书阅读/.test(event.text)));const stoppedStore=fixture.store,cachedBatches=[...stoppedStore.keys()].filter(key=>key.includes('assist:question-read:')).length;assert.ok(cachedBatches>0);reset({store:stoppedStore});const afterStop=await app.prepareQuestionReading(smallLong);validate(afterStop,smallLong);assert.ok(readCalls().length<app.groupQuestionPassages(smallLong.passages).length);checks.push('Stopping preserves finished batch checkpoints, never a false completion; a new call continues from those caches');

reset({respond:(config,system,data)=>config.stage==='reading-question-read'?{summary:'Grounded note',evidence:[{id:data.sources[0].id,quote:'fabricated quotation not in original'},{id:'invented-id',quote:data.sources[0].text.slice(0,20)}]}:reply(config,system,data)});const invalidQuotes=await app.prepareQuestionReading(smallLong);assert.ok(!JSON.stringify(invalidQuotes).includes('fabricated quotation'));assert.ok(fixture.writes.filter(item=>item.key.startsWith('assist:question-read:')).every(item=>item.value.evidence.length===0));checks.push('Generated quotes or IDs not found in their actual batch are excluded from evidence and persisted notes');

reset({respond:()=>({summary:'',evidence:[]})});await assert.rejects(app.prepareQuestionReading(smallLong),/未完整返回/);assert.equal([...fixture.store.keys()].filter(key=>key.includes('assist:question-read:')).length,0);checks.push('Invalid structured output is retried but never cached as a completed reading batch');

reset({respond:()=>new Promise(()=>{})});mock.timers.enable({apis:['setTimeout']});try{
 const pending=app.prepareQuestionReading(smallLong);const rejected=assert.rejects(pending,/本次补充阅读超时/);await waitUntil(()=>fixture.calls.length>=1);mock.timers.tick(180000);await rejected;assert.equal(fixture.store.size,0);assert.ok(fixture.calls.every(call=>call.signal.aborted));
}finally{mock.timers.reset();}checks.push('Individual provider batches retain a bounded timeout and cancel hanging requests without a UI-wide total deadline');

// First-answer latency is bounded by the number of model round-trips, not by
// waiting for every chapter to acquire a generated note.
reset();
const quickBook=makeBook(180,9000);
quickBook.chapters.unshift({id:'cover',title:'Copyright',kind:'information',paragraphs:['COPYRIGHT_ONLY_DO_NOT_SUMMARIZE '.repeat(500)]});
quickBook.chapters[1].paragraphs[0]='STORY_OPENING: Mara discovered an abandoned railway station. '+quickBook.chapters[1].paragraphs[0];
quickBook.chapters.at(-1).paragraphs[0]+=' STORY_ENDING: Mara restored the station with her neighbours.';
const quick=options(quickBook,{question:'这本书讲了什么？'}),fast=await app.prepareQuestionReading(quick);
assert.equal(fixture.calls.length,0,'An ordinary book overview must not wait for model assessment, scanning, or merging');
assert.equal(fixture.writes.length,0,'Reading existing overview caches must not fill missing notes in the foreground');
assert.equal(fast.context.coverage,'targeted');assert.notEqual(fast.context.method,'on-demand');
assert.equal(fast.context.availablePassages,quick.passages.length);assert.equal(fast.context.availableCharacters,quick.passages.reduce((n,p)=>n+p.text.length,0));
assert.equal(fast.context.passages,fast.sources.length);assert.equal(fast.context.characters,fast.sources.reduce((n,p)=>n+p.text.length,0));
assert.ok(fast.context.characters>5000&&fast.context.characters<=28000);assert.ok(fast.sources.length<=250);
assert.ok(fast.sources.some(source=>source.text.includes('STORY_OPENING')));assert.ok(fast.sources.some(source=>source.text.includes('STORY_ENDING')));
assert.ok(fast.sources.some(source=>source.chapter>60&&source.chapter<130));assert.ok(!fast.sources.some(source=>source.text.includes('COPYRIGHT_ONLY_DO_NOT_SUMMARIZE')));
assert.ok(fast.context.chapterMap.length>0&&fast.context.chapterMap.length<=80);
for(const entry of fast.context.chapterMap)assert.equal(entry.title,quickBook.chapters[entry.chapter-1].title.slice(0,80));
for(const source of fast.sources)assert.equal(source.text,quickBook.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end));
checks.push('A very long ordinary overview performs zero preliminary model calls and supplies bounded real opening, middle, ending, and chapter structure instead of cover text');

for(const question of ['全书总结一下。','请概括整本书。','这本书的主题是什么？']){
 reset();const result=await app.prepareQuestionReading({...quick,question});assert.equal(fixture.calls.length,0);assert.equal(result.context.coverage,'targeted');assert.ok(result.sources.some(source=>source.chapter===quickBook.chapters.length-1));
}
checks.push('Ordinary whole-book summary and theme wording do not accidentally trigger exhaustive chapter reading');

// Compatible checkpoints from the previous slow implementation remain useful,
// but a missing checkpoint must never launch a foreground reading batch.
reset();const cachedOverview=options(longBook,{question:'这本书讲了什么？'}),oldGroups=app.groupQuestionPassages(cachedOverview.passages);
const genericPurpose='梳理本段人物、事件、转折、论点及其因果；保留主要具体信息。';
for(const index of [0,oldGroups.length-1]){
 const group=oldGroups[index],data={title:cachedOverview.title,scope:cachedOverview.scope,purpose:genericPurpose,sources:group.map(({id,text})=>({id,text}))};
 const key='assist:question-read:'+await app.hashContent({version:'question-reading-1',revision:JSON.stringify({connection:snapshot.connection,settings:snapshot.settings}),connection:snapshot.connection,data});
 fixture.store.set('synthetic\n'+key,{summary:index===0?'LEGACY_OPENING_NOTE':'LEGACY_ENDING_NOTE',evidence:[{id:group[0].id,quote:group[0].text.slice(0,80)}]});
}
const legacy=await app.prepareQuestionReading(cachedOverview);assert.equal(fixture.calls.length,0);assert.equal(fixture.writes.length,0);assert.equal(legacy.context.coverage,'targeted');assert.equal(legacy.context.method,'on-demand');assert.ok(legacy.context.notes.some(note=>note.summary==='LEGACY_OPENING_NOTE'));assert.ok(legacy.context.notes.some(note=>note.summary==='LEGACY_ENDING_NOTE'));
const cachedStore=fixture.store;reset({store:cachedStore});const isolatedLegacy=await app.prepareQuestionReading({...cachedOverview,snapshot:makeSnapshot('other-overview-model')});assert.equal(isolatedLegacy.context.notes.length,0);assert.equal(fixture.calls.length,0);
reset({store:cachedStore});const allowedPrefix=app.getQuestionPassages(longBook,{chapter:4,paragraph:0,offset:1000});const boundedLegacy=await app.prepareQuestionReading({...cachedOverview,scope:'已读范围',passages:allowedPrefix,initialSources:allowedPrefix.slice(0,1)});assert.ok(!JSON.stringify(boundedLegacy).includes('LEGACY_ENDING_NOTE'));assert.ok(boundedLegacy.sources.every(source=>source.chapter<=4));assert.equal(fixture.calls.length,0);
checks.push('Ordinary overviews reuse compatible old partial reading checkpoints without filling gaps, crossing model identities, or leaking unread-scope notes');

reset();let unavailableCheckpoints=0;
fixture.beforeGet=async(_owner,key)=>{if(key.startsWith('assist:question-read:')){unavailableCheckpoints++;throw new Error('Synthetic optional checkpoint unavailable');}};
const missingCheckpoint=await app.prepareQuestionReading(quick);
assert.ok(unavailableCheckpoints>0,'The test must actually exercise the optional checkpoint lookup');
assert.equal(fixture.calls.length,0);assert.equal(fixture.writes.length,0);assert.equal(missingCheckpoint.context.coverage,'targeted');
assert.ok(missingCheckpoint.sources.some(source=>source.text.includes('STORY_OPENING')));assert.ok(missingCheckpoint.sources.some(source=>source.text.includes('STORY_ENDING')));
assert.ok(missingCheckpoint.sources.every(source=>source.text===quickBook.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end)));
checks.push('An unavailable optional question-reading checkpoint is a cache miss; original overview evidence still reaches the final-answer path without preliminary AI calls');

reset({respond:()=>{throw new Error('Synthetic optional expansion failure');}});
const degraded=await app.prepareQuestionReading(focused);assert.equal(fixture.calls.length,1);assert.equal(degraded.context.coverage,'targeted');assert.ok(degraded.sources.length>1);assert.equal(readCalls().length,0);
checks.push('Optional semantic expansion failure retains original evidence and continues toward the final answer without scanning the book');

reset({respond:()=>new Promise(()=>{})});mock.timers.enable({apis:['setTimeout']});try{
 const pending=app.prepareQuestionReading(focused);await waitUntil(()=>fixture.calls.length===1);mock.timers.tick(30000);const result=await pending;assert.equal(result.context.coverage,'targeted');assert.ok(result.sources.length>0);assert.ok(fixture.calls[0].signal.aborted);assert.equal(readCalls().length,0);
}finally{mock.timers.reset();}
checks.push('Optional expansion has a 30-second budget and falls back to bounded original material without a second assessment');

reset({respond:()=>new Promise(()=>{})});const userStop=new AbortController();const pendingFocused=app.prepareQuestionReading({...focused,signal:userStop.signal});const stoppedFocused=assert.rejects(pendingFocused,{name:'AbortError'});await waitUntil(()=>fixture.calls.length===1);userStop.abort(new DOMException('User stopped','AbortError'));await stoppedFocused;assert.ok(fixture.calls[0].signal.aborted);assert.equal(readCalls().length,0);
checks.push('A user stop during optional expansion cancels the request rather than turning into a fallback answer');

reset();const indexedBook=makeBook(10,40000),indexedOptions=options(indexedBook,{question:'她为什么改变了决定？',localIndex:{book:indexedBook,shelf:'english'}}),indexedPassage=indexedOptions.passages.find(source=>source.chapter===4);
fixture.localIndex=async()=>({sources:[indexedPassage],semanticUsed:true,lexicalReady:true,indexReady:true,elapsedMs:12});
const indexedResult=await app.prepareQuestionReading(indexedOptions);assert.equal(fixture.localIndexCalls.length,1);assert.equal(fixture.calls.length,0);assert.ok(indexedResult.sources.some(source=>source.chapter===4));assert.equal(indexedResult.context.coverage,'targeted');
checks.push('Available local semantic evidence reaches focused answers without a preliminary paid model expansion');
reset();const chapterPassages=indexedOptions.passages.filter(source=>source.chapter===4);
fixture.localIndex=async()=>({sources:[{...indexedPassage,text:'STALE_OR_INVENTED_TEXT'},indexedOptions.passages.at(-1)],semanticUsed:true,lexicalReady:true,indexReady:true,elapsedMs:2});
const rejectedIndex=await app.prepareQuestionReading({...indexedOptions,question:'这一章她为什么改变了决定？',passages:chapterPassages,initialSources:chapterPassages.slice(0,1)});
assert.ok(rejectedIndex.sources.every(source=>source.chapter===4));assert.ok(!JSON.stringify(rejectedIndex).includes('STALE_OR_INVENTED_TEXT'));assert.equal(fixture.localIndexCalls[0].boundary.chapter,4);assert.equal(fixture.localIndexCalls[0].chapter,4);
checks.push('Stale local text and sources outside the permitted chapter never enter the final answer material');
reset();fixture.localIndex=async()=>{throw Error('Synthetic unavailable local model');};const offlineIndex=await app.prepareQuestionReading(indexedOptions);assert.ok(offlineIndex.sources.length>0);assert.equal(readCalls().length,0);
checks.push('Missing local embedding runtime retains the original retrieval path without blocking the answer');
console.log('PASS '+checks.length+' question-reading service checks');
for(const check of checks)console.log('  '+check);
