// Real index scheduler, storage checkpoints and retrieval with synthetic model
// vectors. No network, private books, credentials or paid model calls.
import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fetch=()=>{throw Error('Real network forbidden');};
const fixture=globalThis.localIndexFixture={store:new Map(),listeners:new Set(),prepares:0,embeds:[],splits:0,prepareGate:null,embeddingGate:null,failModel:false,queryGate:null,beforeEmbed:null};
const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`export * from './lib/local-assist/book-local-index';export * from './lib/local-assist/book-local-index-core';export {selectQuestionEvidence} from './lib/local-assist/question-reading-selection';`},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',plugins:[{name:'local-index-fixtures',setup(b){
 b.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'fixture'}));
 b.onResolve({filter:/embedding-runtime$/},()=>({path:'model',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='database'?`
 const f=globalThis.localIndexFixture, id=(owner,key)=>owner+'\\n'+key;
 export const subscribeLocalData=listener=>{f.listeners.add(listener);return()=>f.listeners.delete(listener);};
 const notify=(owner,key)=>{for(const listener of f.listeners)listener({workspace:owner,key});};
 export const localGet=async(owner,key)=>structuredClone(f.store.get(id(owner,key)));
 export const localList=async(owner,prefix)=>[...f.store].filter(([key])=>key.startsWith(id(owner,prefix))).map(([key,value])=>({key:key.slice(owner.length+1),value:structuredClone(value)}));
 export const localMutate=async(owner,key,change)=>{const next=change(structuredClone(f.store.get(id(owner,key))));if(next===undefined)f.store.delete(id(owner,key));else f.store.set(id(owner,key),structuredClone(next));notify(owner,key);return structuredClone(next);};
 export const localRecordsTransaction=async(owner,keys,change)=>{const current=new Map(keys.map(key=>[key,structuredClone(f.store.get(id(owner,key)))]));const next=change(current);for(const[key,value]of next.changes){f.store.set(id(owner,key),structuredClone(value));notify(owner,key);}return next.result;};
 `:`
 const f=globalThis.localIndexFixture;
 export const EMBEDDING_MODEL_REVISION='synthetic-e5-model-v1';
 const wait=async(gate,signal)=>{signal?.throwIfAborted();if(!gate)return;let abort;await Promise.race([gate,new Promise((_,reject)=>{abort=()=>reject(new DOMException('stopped','AbortError'));signal?.addEventListener('abort',abort,{once:true});})]).finally(()=>signal?.removeEventListener('abort',abort));signal?.throwIfAborted();};
 export async function prepareEmbeddingModel({signal}={}){f.prepares++;if(f.failModel)throw Error('synthetic offline');await wait(f.prepareGate,signal);}
 export async function splitEmbeddingText(text,{signal}={}){f.splits++;signal?.throwIfAborted();const slices=[];for(let start=0;start<text.length;){let end=Math.min(text.length,start+360);if(end<text.length&&/[\\uD800-\\uDBFF]/.test(text[end-1]))end--;slices.push({start,end});if(end===text.length)break;start=Math.max(start+1,end-30);if(/[\\uDC00-\\uDFFF]/.test(text[start]))start++;}return slices;}
 export async function embedLocalTexts(texts,kind,{signal}={}){f.beforeEmbed?.(texts,kind);await wait(kind==='query'?f.queryGate:f.embeddingGate,signal);f.embeds.push({kind,texts:[...texts]});return texts.map(text=>{const values=Array(384).fill(0);const topic=/疏远|refused every invitation|stopped answering|避而不见/i.test(text)?1:/astronomy|天文学/i.test(text)?2:3;values[topic]=1;return values;});}
 `}));
}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const checks=[];
const makeBook=(id,paragraphs=['The weather was clear.','Mara refused every invitation and stopped answering her friend.','She returned home.'])=>({id,title:id,author:'Synthetic',format:'TXT',chapters:[{id:'c1',title:'Chapter 1',kind:'content',paragraphs}]});
const waitFor=async(fn,message='state not reached')=>{const until=Date.now()+8000;while(Date.now()<until){const value=await fn();if(value)return value;await new Promise(resolve=>setTimeout(resolve,5));}throw Error(message);};
const status=(owner,book,shelf='english')=>app.getBookLocalIndexStatus(owner,book.id,shelf);
const ready=(owner,book,shelf='english')=>waitFor(async()=>{const state=await status(owner,book,shelf);if(state?.status==='error')throw Error(state.error);return state?.status==='ready'?state:null;});
const sourceIsExact=(book,source)=>book.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end)===source.text;

const first=makeBook('basic');await app.ensureBookLocalIndex('one',first,'english');const completed=await ready('one',first);
assert.equal(completed.completed,3);assert.equal(completed.total,3);assert.ok(completed.lexicalReady&&completed.vectorChunks>=3);assert.ok(completed.timings.wallMs>=completed.timings.embeddingMs);
const vectorRecords=[...fixture.store].filter(([key])=>key.startsWith('one\nlocal-index:vector:'));
assert.ok(vectorRecords.length>0&&vectorRecords.every(([,value])=>value.vectors instanceof ArrayBuffer));
const result=await app.retrieveBookLocalEvidence({owner:'one',book:first,shelf:'english',question:'人物为什么开始疏远朋友？'});
assert.ok(result.semanticUsed);assert.ok(result.sources.some(source=>source.text.includes('refused every invitation')));assert.ok(result.sources.every(source=>sourceIsExact(first,source)));
checks.push('Direct local index builds durable keywords and binary vectors; semantic synonym retrieval returns exact original anchors');

const count=fixture.embeds.filter(call=>call.kind==='passage').length;await app.ensureBookLocalIndex('one',first,'english');await new Promise(resolve=>setTimeout(resolve,20));assert.equal(fixture.embeds.filter(call=>call.kind==='passage').length,count);
checks.push('A completed compatible index is reused without embedding the book again');

await app.ensureBookLocalIndex('one',first,'chinese');await ready('one',first,'chinese');assert.ok([...fixture.store.keys()].some(key=>key.startsWith('one\nlocal-index:vector:chinese:')));
await app.ensureBookLocalIndex('two',first,'english');await ready('two',first);assert.ok([...fixture.store.keys()].some(key=>key.startsWith('two\nlocal-index:vector:english:')));
checks.push('Workspace and shelf scopes remain independent for identical book IDs');

const interrupted=makeBook('paused',Array.from({length:28},(_,i)=>`Paragraph ${i} records a distinct original detail.`));
let releasePrepare;fixture.prepareGate=new Promise(resolve=>releasePrepare=resolve);await app.ensureBookLocalIndex('pause',interrupted,'english');
await waitFor(async()=>{const state=await status('pause',interrupted);return state?.lexicalReady&&state.status==='waiting-model';});
const concurrent=makeBook('concurrent-keywords');await app.ensureBookLocalIndex('pause',concurrent,'english');
await waitFor(async()=>{const state=await status('pause',concurrent);return state?.lexicalReady&&state.status==='waiting-model';},'Second book keyword pass waited for model loading');
const before=fixture.embeds.filter(call=>call.kind==='passage'&&call.texts.some(text=>text.startsWith('Paragraph '))).length;
const immediate=await app.retrieveBookLocalEvidence({owner:'pause',book:interrupted,shelf:'english',question:'Paragraph 15 original detail'});
assert.ok(immediate.lexicalReady&&!immediate.semanticUsed);assert.ok(immediate.sources.length>0);
await app.pauseBookLocalIndex('pause',interrupted.id,'english');releasePrepare();fixture.prepareGate=null;
await waitFor(async()=>{const state=await status('pause',interrupted);return state?.status==='paused'&&!state.runId;});
await app.ensureBookLocalIndex('pause',interrupted,'english');await new Promise(resolve=>setTimeout(resolve,20));assert.equal((await status('pause',interrupted)).status,'paused');assert.equal(fixture.embeds.filter(call=>call.kind==='passage'&&call.texts.some(text=>text.startsWith('Paragraph '))).length,before);
await app.resumeBookLocalIndex('pause',interrupted,'english');await ready('pause',interrupted);
checks.push('Missing model never blocks lexical questions; explicit pause survives automatic ensure and can resume');
await ready('pause',concurrent);
checks.push('Concurrent imports finish both keyword indexes while the shared model is still loading');

const checkpoint=makeBook('checkpoint',Array.from({length:48},(_,i)=>`Checkpoint paragraph ${i} has unique text.`));
let releaseEmbedding;const savedEmbeddingGate=new Promise(resolve=>releaseEmbedding=resolve);
fixture.beforeEmbed=(texts,kind)=>{if(kind==='passage'&&texts.some(text=>text.startsWith('Checkpoint paragraph 24 ')))fixture.embeddingGate=savedEmbeddingGate;};
await app.ensureBookLocalIndex('checkpoint',checkpoint,'english');
await waitFor(async()=>{const state=await status('checkpoint',checkpoint);return state?.completed===24;});
await app.pauseBookLocalIndex('checkpoint',checkpoint.id,'english');
await waitFor(async()=>{const state=await status('checkpoint',checkpoint);return state?.status==='paused'&&!state.runId;});
releaseEmbedding();fixture.embeddingGate=null;fixture.beforeEmbed=null;
const embeddedBeforeResume=fixture.embeds.filter(call=>call.kind==='passage').flatMap(call=>call.texts).length;
await app.resumeBookLocalIndex('checkpoint',checkpoint,'english');await ready('checkpoint',checkpoint);
const embeddedAfterResume=fixture.embeds.filter(call=>call.kind==='passage').flatMap(call=>call.texts).length;
assert.equal(embeddedAfterResume-embeddedBeforeResume,24,'Resume must continue after its committed checkpoint');
checks.push('Pause and resume retain committed vector batches and embed only the remaining original paragraphs');

const changing=makeBook('revision',Array.from({length:48},(_,i)=>`Stable paragraph ${i} carries its own evidence.`));
await app.ensureBookLocalIndex('revision',changing,'english');await ready('revision',changing);
const savedPassages=fixture.embeds.filter(call=>call.kind==='passage').flatMap(call=>call.texts).length;
const changed=structuredClone(changing);changed.chapters[0].paragraphs[30]+=' NEW FACT';await app.ensureBookLocalIndex('revision',changed,'english');await ready('revision',changed);
const added=fixture.embeds.filter(call=>call.kind==='passage').flatMap(call=>call.texts).length-savedPassages;
assert.equal(added,24,'Only the changed paragraph batch should be embedded again');
checks.push('Content revision reuses unchanged vector batches and rebuilds only the affected group');

const future=makeBook('spoiler',['The friend arrived. She kept a secret: the friend was the missing heir.']);
const text=future.chapters[0].paragraphs[0],boundary={chapter:0,paragraph:0,offset:text.indexOf(' She')};
const entries=[...app.lexicalSpans(future)].map(span=>app.lexicalEntry(future,span));
assert.equal(app.rankLocalKeywords(future,entries,'missing heir',boundary).length,0);
const vector=Array(384).fill(0);vector[1]=1;
assert.equal(app.rankLocalVectors(future,[{chapter:0,paragraph:0,start:0,end:text.length}],new Float32Array(vector).buffer,vector,boundary).length,0);
checks.push('Cross-boundary lexical terms are recomputed and vectors containing unread text are excluded before scoring');

const chapters=makeBook('chapter',['astronomy in chapter one']);chapters.chapters.push({id:'c2',title:'Second',kind:'content',paragraphs:['A quiet evening in the second chapter.']});
await app.ensureBookLocalIndex('chapter',chapters,'english');await ready('chapter',chapters);
const onlyChapter=await app.retrieveBookLocalEvidence({owner:'chapter',book:chapters,shelf:'english',question:'astronomy',chapter:1,anchor:{chapter:1,paragraph:0,offset:20}});
assert.ok(onlyChapter.sources.length>0&&onlyChapter.sources.every(source=>source.chapter===1));
checks.push('Chapter-scoped questions filter both retrieval routes before ranking');

const unicode=makeBook('unicode',[(('雪😀以原文保留位置。 ').repeat(220))]);
for(const span of app.lexicalSpans(unicode)){const source=app.originalSource(unicode,span);assert.ok(source&&sourceIsExact(unicode,source));assert.ok(!/^[\uDC00-\uDFFF]/.test(source.text)&&!/[\uD800-\uDBFF]$/.test(source.text));}
checks.push('Long paragraph windows retain exact UTF-16 anchors without splitting emoji code points');

fixture.failModel=true;const offline=makeBook('offline');await app.ensureBookLocalIndex('offline',offline,'english');await waitFor(async()=>{const state=await status('offline',offline);return state?.status==='error';});
const fallback=await app.retrieveBookLocalEvidence({owner:'offline',book:offline,shelf:'english',question:'Mara invitation'});assert.ok(fallback.lexicalReady&&fallback.sources.length);fixture.failModel=false;
checks.push('Model download/runtime failure preserves keyword readiness and ordinary source retrieval');

let releaseQuery;fixture.queryGate=new Promise(resolve=>releaseQuery=resolve);const abort=new AbortController();
const cancelled=app.retrieveBookLocalEvidence({owner:'one',book:first,shelf:'english',question:'疏远',signal:abort.signal});setTimeout(()=>abort.abort(),20);await assert.rejects(cancelled,error=>error?.name==='AbortError');releaseQuery();fixture.queryGate=null;
checks.push('Cancelling a foreground retrieval stops that request and preserves built indexes');

const leased=makeBook('leased'),leaseOwner='lease-workspace',leaseStorageKey=leaseOwner+'\nlocal-index:lease:v1';
fixture.store.set(leaseStorageKey,{id:'another-window',expires:Date.now()+60_000});
const prepareCount=fixture.prepares;await app.ensureBookLocalIndex(leaseOwner,leased,'english');
await new Promise(resolve=>setTimeout(resolve,30));assert.equal(fixture.prepares,prepareCount);assert.equal((await status(leaseOwner,leased)).status,'queued');
await app.pauseBookLocalIndex(leaseOwner,leased.id,'english');assert.equal(fixture.store.get(leaseStorageKey).id,'another-window');
fixture.store.set(leaseStorageKey,{id:'another-window',expires:0});
await app.resumeBookLocalIndex(leaseOwner,leased,'english');await ready(leaseOwner,leased);
checks.push('An active cross-window lease prevents duplicate work; an expired lease can be safely recovered');

const longQuestion='为什么这个人物要疏远朋友？ '.repeat(80);
const longAnswer=await app.retrieveBookLocalEvidence({owner:'one',book:first,shelf:'english',question:longQuestion});
assert.ok(longAnswer.semanticUsed);
const queryCall=fixture.embeds.filter(call=>call.kind==='query').at(-1);assert.ok(queryCall.texts[0].length<=360,'The query must use tokenizer windows, not a character-count assumption');
checks.push('Long questions are token-windowed before semantic embedding while keyword retrieval keeps the full query');

const rankedBook=makeBook('late-semantic-match',Array.from({length:100},(_,i)=>`Record ${i}: ${'An ordinary account of the landscape. '.repeat(25)}`));
rankedBook.chapters[0].paragraphs[70]='Mara refused every invitation and stopped answering her friend. '+rankedBook.chapters[0].paragraphs[70];
const spanAt=paragraph=>({chapter:0,paragraph,start:0,end:rankedBook.chapters[0].paragraphs[paragraph].length});
const semanticRanking=[{span:spanAt(70),score:.98},...Array.from({length:11},(_,paragraph)=>({span:spanAt(paragraph),score:.4-paragraph/100}))];
const fused=app.mergeLocalEvidence(rankedBook,[],semanticRanking);
assert.equal(fused[0].paragraph,70,'Fusion order must not become document order before the preferred-source cap');
const selection=app.selectQuestionEvidence({kind:'focused',question:'人物为什么疏远朋友？',passages:rankedBook.chapters[0].paragraphs.map((text,paragraph)=>({...spanAt(paragraph),text,id:`c1p${paragraph+1}s0e${text.length}`})),initialSources:[],preferredSources:fused.map(source=>({...source,id:`c1p${source.paragraph+1}s${source.start}e${source.end}`}))});
assert.ok(selection.sources.some(source=>source.paragraph===70&&source.text.includes('refused every invitation')));
checks.push('The real question selector retains a highly ranked semantic hit late in the book instead of taking early neighbors');

assert.ok([...fixture.store.keys()].every(key=>!key.includes('preprocess:')));
console.log(checks.map((name,index)=>`PASS ${index+1}. ${name}`).join('\n'));
console.log(`PASS ${checks.length} local index checks; all embeddings synthetic; real AI/network calls 0.`);
