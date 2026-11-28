import assert from 'node:assert/strict';
import {build} from 'esbuild';

// Real planner, checkpoint validator, reconciliation and prepared lookup;
// only storage and remote/model boundaries are replaced. No account is needed.
const output=await build({stdin:{resolveDir:process.cwd(),contents:`
 export * from './lib/local-assist/preprocessing-core';
 export * from './lib/local-assist/preprocessing';
 export {hashContent} from './lib/content-index';
`},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'title-leaf-local-only-fixture',setup(b){
 b.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'fake'}));
 b.onResolve({filter:/\/connection$/},()=>({path:'connection',namespace:'fake'}));
 b.onResolve({filter:/\/transport$/},()=>({path:'transport',namespace:'fake'}));
 b.onResolve({filter:/preprocessing-worker\?worker$/},()=>({path:'worker',namespace:'fake'}));
 b.onLoad({filter:/.*/,namespace:'fake'},({path})=>({contents:path==='worker'?'export default class UnusedWorker {}':path==='connection'?`
  export async function localConnectionInfo(){globalThis.fixture.connectionCalls++;throw Error('Local reconciliation must not query a provider');}
  export async function captureAssistModelSnapshot(){globalThis.fixture.snapshotCalls++;throw Error('Local reconciliation must not require an AI account');}
 `:path==='transport'?`export async function assistFetch(){globalThis.fixture.modelCalls++;throw Error('Real model calls forbidden');}`:`
  const id=(owner,key)=>owner+'\\n'+key;let queue=Promise.resolve();
  const copy=value=>value===undefined?undefined:structuredClone(value);
  export const localGet=async(owner,key)=>copy(globalThis.fixture.store.get(id(owner,key)));
  export const localMutate=(owner,key,update)=>{const result=queue.then(()=>{const value=update(copy(globalThis.fixture.store.get(id(owner,key))));if(value===undefined)globalThis.fixture.store.delete(id(owner,key));else globalThis.fixture.store.set(id(owner,key),copy(value));return copy(value);});queue=result.catch(()=>{});return result;};
  export const localSet=(owner,key,value)=>localMutate(owner,key,()=>value);
  export const localList=async(owner,prefix)=>[...globalThis.fixture.store].filter(([key])=>key.startsWith(id(owner,prefix))).map(([key,value])=>({key:key.slice(owner.length+1),value:copy(value)}));
  export const localSetGuarded=(owner,key,value,guard,allow)=>{const result=queue.then(()=>{if(!allow(copy(globalThis.fixture.store.get(id(owner,guard)))))return false;globalThis.fixture.store.set(id(owner,key),copy(value));return true;});queue=result.catch(()=>{});return result;};
 `}));
}}]});
globalThis.window=new EventTarget();
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false}});
globalThis.fetch=()=>{throw Error('No network permitted');};
globalThis.fixture={store:new Map(),modelCalls:0,connectionCalls:0,snapshotCalls:0};
const app=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
const cases=[];
const pass=name=>{cases.push(name);console.log('PASS '+name);};
const makeBook=(chapters,id='synthetic-title-book')=>({id,title:'Meet Cute Club',author:'Jack Harbon',format:'EPUB',chapters:chapters.map((chapter,i)=>({id:'chapter-'+i,title:'Section '+(i+1),...chapter}))});
const chapter=(paragraphs,kind='information')=>({kind,paragraphs});
const narrow=makeBook([
 chapter(['Meet','Cute','Club','Jack Harbon']),
 chapter(['Meet','Cute','Club']),
 chapter(['  MEET   CUTE CLUB  ',' Jack Harbon ']),
 chapter(['Meet Cute Club','Jack','Harbon']),
 chapter(['Meet Cute Club','A poem about four friends.']),
 chapter(['Meet Cute Club','Jack Harbon writes novels about friendship.']),
 chapter(['Copyright © 2026. All rights reserved.']),
 chapter(['Jack Harbon']),
 chapter(['Meet','Cute','Club'],'content'),
 chapter(['Meet','Cute','Club'],'heading'),
 chapter(['Meet!','Cute!','Club!']),
]);
const untouched=structuredClone(narrow);
assert.deepEqual(narrow.chapters.map((_,i)=>app.isTitleOnlyPreprocessChapter(narrow,i)),[true,true,true,true,false,false,false,false,false,false,false]);
assert.deepEqual(app.preprocessingBatches(narrow).map(b=>b.chapter),[4,5,6,7,8,9,10]);
assert.deepEqual(narrow,untouched,'Classification and planning never rewrite original chapters or anchors');
pass('Only exact title/title-author leaves are excluded; extra text, biography, copyright, author-only content and matching poems/headings remain');

const untyped=makeBook([{title:'Title page',paragraphs:['Meet','Cute','Club']},chapter(['Mara wrote a poem.'],'content'),{paragraphs:['Meet','Cute','Club']}]);
assert.equal(app.isTitleOnlyPreprocessChapter(untyped,0),true);
assert.equal(app.isTitleOnlyPreprocessChapter(untyped,2),false);
const emptyIdentity={...untyped,title:'',author:''};assert.equal(app.isTitleOnlyPreprocessChapter(emptyIdentity,0),false);
pass('Explicitly named untyped title leaves can be recognized; unnamed same-title text and missing identities remain eligible');

const completeBook=makeBook(Array.from({length:42},(_,i)=>i===1?chapter(['Meet','Cute','Club','Jack Harbon']):i===5?chapter(['Meet','Cute','Club']):chapter([`Mara kept the letter in original chapter ${i}. Her mother had trusted her with this memory.`],'content')));
const originalBatches=book=>book.chapters.map((c,chapter)=>({id:`scenes-v1:c${chapter}:b0`,chapter,
 sources:c.paragraphs.map((text,paragraph)=>({id:`c${chapter}p${paragraph}o0`,text,anchor:{chapter,paragraph,start:0,end:text.length}})),
 tokens:c.paragraphs.reduce((n,text)=>n+app.estimateTokens(text),0),maxAnchor:{chapter,paragraph:c.paragraphs.length-1,offset:c.paragraphs.at(-1).length}}));
const legacyBatches=originalBatches(completeBook);
const current=app.preprocessingBatches(completeBook);
assert.equal(current.length,40);
for(const batch of current){assert.deepEqual(batch,legacyBatches[batch.chapter]);assert.deepEqual(app.preprocessingBatches(completeBook,[batch.chapter]),[batch]);}
const valid=legacyBatches[0],source=valid.sources[0];
assert.equal(app.parseSceneRecords({scenes:[]},valid,'test').issues[0].code,'empty-scenes','A normal body batch still rejects a silent empty model response');
pass('All 40 body batch IDs, source text and UTF-16 anchors remain unchanged, and empty body responses still fail');

async function seed(owner,shelf='english',taskId=completeBook.id,taskOverrides={},fixtureBook=completeBook){
 const book=structuredClone(fixtureBook),revision=await app.hashContent(book.chapters),prefix=`preprocess:batch:${revision}:${app.PREPROCESS_VERSION}:`;
 fixture.store.set(owner+'\n'+shelf+':book:'+book.id,book);
 fixture.store.set(owner+'\n'+shelf+':entry:'+book.id,{id:book.id,title:book.title,chapter:0});
 const cache=new Map();
 for(const batch of originalBatches(book)){
  const skip=[1,5].includes(batch.chapter),source=batch.sources[0];
  const scenes=skip?[]:app.parseSceneRecords({scenes:[{summary:`The letter matters in chapter ${batch.chapter}.`,entities:['Mara'],locations:[],events:['keeps the letter'],keywords:['letter'],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:source.text}],status:'explicit'}]},batch,revision).scenes;
  const value={revision,scenes,status:skip?'failed':'complete',pendingSourceIds:skip?batch.sources.map(s=>s.id):[],issues:skip?[{sceneIndex:null,code:'empty-scenes',message:'AI 未返回可核对的场景记录。',sourceIds:[]}]:[],attempts:skip?6:1,input:skip?600:100,output:skip?60:10,completedAt:123456};
  const key=owner+'\n'+prefix+batch.id;fixture.store.set(key,value);cache.set(key,structuredClone(value));
 }
 const task={bookId:book.id,shelf,title:book.title,revision,spec:app.PREPROCESS_VERSION,status:'failed',completed:40,total:42,processed:42,failedBatches:2,partialBatches:0,input:5200,output:520,reserved:0,requests:{},connection:'previous-paid-model',updatedAt:Date.now(),error:'2 batches require repair',timings:{preparationMs:9,requestMs:9000,validationMs:11,saveMs:20,requests:52,activeWallMs:7777},...taskOverrides};
 fixture.store.set(owner+'\npreprocess:task:'+taskId,structuredClone(task));
 return {owner,shelf,taskId,book,cache,task};
}
function unchangedCaches(seed){for(const [key,value]of seed.cache)assert.deepEqual(fixture.store.get(key),value,'Paid and historical title checkpoints must remain byte-for-byte logically unchanged');}
function localOnly(){assert.equal(fixture.modelCalls,0);assert.equal(fixture.connectionCalls,0);assert.equal(fixture.snapshotCalls,0);}
function completed(task){assert.equal(task.status,'completed');assert.equal(task.total,40);assert.equal(task.completed,40);assert.equal(task.processed,40);assert.equal(task.failedBatches,0);assert.equal(task.partialBatches,0);assert.equal(task.reserved,0);assert.ok(!task.inFlight);}

for(const shelf of ['english','chinese']){
 const seeded=await seed('title-query-'+shelf,shelf,shelf==='chinese'?'chinese:'+completeBook.id:completeBook.id);
 const task=await app.getPreprocessTask(seeded.owner,seeded.taskId,seeded.book);completed(task);unchangedCaches(seeded);localOnly();
 assert.equal(task.input,seeded.task.input);assert.equal(task.output,seeded.task.output);assert.deepEqual(task.timings,seeded.task.timings);
 const lookup=await app.lookupPreparedReading(seeded.owner,seeded.book,'What is the letter about?',undefined,shelf);
 assert.equal(lookup.context.scope,'全书');assert.equal(lookup.context.availableScenes,40);
 assert.ok(lookup.context.notes.every(note=>![2,6].includes(note.chapter)));
 const bound=await app.lookupPreparedReading(seeded.owner,seeded.book,'letter',{chapter:10,paragraph:0,offset:seeded.book.chapters[10].paragraphs[0].length},shelf);
 assert.equal(bound.context.scope,'已读范围');assert.ok(bound.context.notes.every(note=>note.chapter<=11));
 unchangedCaches(seeded);localOnly();
}
pass('Old 42-batch English/Chinese tasks converge locally to 40 completed batches, retaining paid caches/usage and full or spoiler-bounded prepared reading');

const started=await seed('title-start');
await app.startPreprocessing(started.owner,started.book,undefined,false,{shelf:'english',chapter:0});
completed(await app.getPreprocessTask(started.owner,started.taskId,started.book));unchangedCaches(started);localOnly();
pass('Continuing an old pending-title task requires neither a model call nor provider/snapshot access when all effective batches already exist');

for(const flags of [{status:'uncertain',needsAcknowledgement:true},{status:'paused',inFlight:'old-request',requests:{old:{batchId:legacyBatches[1].id,reserved:50,startedAt:Date.now()}}},{status:'running',queueId:'live-queue',queueUntil:Date.now()+60000}]){
 const seeded=await seed('protected-'+String(cases.length)+'-'+Object.keys(flags).join('-'),'english',completeBook.id,flags);
 const task=await app.getPreprocessTask(seeded.owner,seeded.taskId,seeded.book);
 assert.equal(task.total,42);assert.notEqual(task.status,'completed');unchangedCaches(seeded);localOnly();
}
pass('Uncertain, in-flight or live-queued tasks are never silently cleared by title-only reconciliation');

for(const flags of [{status:'cancelled'},{reserved:50},{spec:'scenes-future'},{revision:'changed-book-revision'}]){
 const seeded=await seed('identity-protected-'+JSON.stringify(flags),'english',completeBook.id,flags);
 const task=await app.reconcileTitleOnlyPreprocessing(seeded.owner,seeded.book,seeded.taskId);
 assert.deepEqual(task,seeded.task,'Cancellation, budget reservations and mismatched identities must retain the original checkpoint');unchangedCaches(seeded);localOnly();
}
pass('Cancelled, reserved and stale version/revision tasks are untouched');

const missingBody=await seed('body-still-pending','english',completeBook.id,{status:'completed',completed:42,failedBatches:0});
const bodyKey=[...missingBody.cache.keys()].find(key=>key.endsWith(legacyBatches[0].id));
const failedBody={...fixture.store.get(bodyKey),scenes:[],status:'failed',pendingSourceIds:[legacyBatches[0].sources[0].id],issues:[{sceneIndex:null,code:'empty-scenes',message:'Still needs source analysis',sourceIds:[]}]};
fixture.store.set(bodyKey,failedBody);missingBody.cache.set(bodyKey,structuredClone(failedBody));
const bodyTask=await app.reconcileTitleOnlyPreprocessing(missingBody.owner,missingBody.book);
assert.equal(bodyTask.status,'failed');assert.equal(bodyTask.total,40);assert.equal(bodyTask.completed,39);assert.equal(bodyTask.failedBatches,1);
const partial=await app.lookupPreparedReading(missingBody.owner,missingBody.book,'letter',undefined,'english');
assert.equal(partial.context.scope,'部分预处理');assert.equal(partial.context.availableScenes,39);unchangedCaches(missingBody);localOnly();
pass('A missing body result remains pending and prevents full-book coverage even when the old task claimed completed');

const oldTitleSuccess=await seed('old-title-scenes','english',completeBook.id,{status:'completed',completed:42,failedBatches:0});
for(const chapter of [1,5]){
 const batch=legacyBatches[chapter],source=batch.sources[0],cacheKey=[...oldTitleSuccess.cache.keys()].find(key=>key.endsWith(batch.id));
 const scenes=app.parseSceneRecords({scenes:[{summary:'A previously generated title-only scene about the letter.',sourceIds:[source.id],quotes:[{sourceId:source.id,quote:source.text}],status:'explicit'}]},batch,oldTitleSuccess.task.revision).scenes;
 assert.equal(scenes.length,1);
 const value={...fixture.store.get(cacheKey),status:'complete',scenes,pendingSourceIds:[],issues:[]};fixture.store.set(cacheKey,value);oldTitleSuccess.cache.set(cacheKey,structuredClone(value));
}
const oldTitleLookup=await app.lookupPreparedReading(oldTitleSuccess.owner,oldTitleSuccess.book,'letter',undefined,'english');
assert.equal(oldTitleLookup.context.scope,'全书');assert.equal(oldTitleLookup.context.availableScenes,40);
assert.ok(oldTitleLookup.context.notes.every(note=>![2,6].includes(note.chapter)));
completed(await app.getPreprocessTask(oldTitleSuccess.owner,oldTitleSuccess.taskId,oldTitleSuccess.book));unchangedCaches(oldTitleSuccess);localOnly();
pass('Already-paid title-only scenes remain stored but do not inflate prepared coverage or leak into question context');

const legacyImported=makeBook(Array.from({length:42},(_,i)=>({
 title:`第${i+1}节`,paragraphs:i===0?['Copyright © 2026. All rights reserved.']:i===1?['Meet','Cute','Club','Jack Harbon']:i===2?['To anyone who has kept a letter.']:i===3?['Contents','Chapter 1','Chapter 2']:i===4?['About the Author','Jack Harbon writes novels about friendship.']:i===5?['Meet','Cute','Club']:i===8?['Meet','Cute','Club']:[`Mara kept the letter in original chapter ${i}. Her mother had trusted her with this memory.`]
})), 'legacy-generic-title-book');
assert.ok(legacyImported.chapters.every(c=>c.kind===undefined));
assert.deepEqual(legacyImported.chapters.flatMap((_,i)=>app.isTitleOnlyPreprocessChapter(legacyImported,i)?[i]:[]),[1,5]);
const legacyBefore=structuredClone(legacyImported),legacyOriginal=originalBatches(legacyImported);
assert.equal(app.preprocessingBatches(legacyImported).length,40);
for(const batch of app.preprocessingBatches(legacyImported))assert.deepEqual(batch,legacyOriginal[batch.chapter]);
assert.deepEqual(legacyImported,legacyBefore);
const frontPoem=makeBook([{title:'第1节',paragraphs:['Meet!','Cute!','Club!']},{title:'第2节',paragraphs:['The sky was blue.']}]);
assert.equal(app.isTitleOnlyPreprocessChapter(frontPoem,0),false,'A short poem cannot be reclassified by stripping its punctuation');
const importedSeed=await seed('legacy-imported','english',legacyImported.id,{},legacyImported);
const importedTask=await app.getPreprocessTask(importedSeed.owner,importedSeed.taskId,importedSeed.book);completed(importedTask);unchangedCaches(importedSeed);localOnly();
await app.startPreprocessing(importedSeed.owner,importedSeed.book,undefined,false,{shelf:'english',chapter:6});
const importedLookup=await app.lookupPreparedReading(importedSeed.owner,importedSeed.book,'letter',undefined,'english');
assert.equal(importedLookup.context.scope,'全书');assert.equal(importedLookup.context.availableScenes,40);
unchangedCaches(importedSeed);localOnly();
pass('Legacy generic 第N节 chapters without kind retain original anchors and locally converge 42→40; only exact leading title leaves are excluded, not later same-title text or punctuation-bearing poems');

console.log('PASS '+cases.length+' title-leaf preprocessing regression groups; zero real/model/account calls.');
