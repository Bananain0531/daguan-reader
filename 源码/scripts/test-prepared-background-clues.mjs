import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fixture={store:new Map()};
globalThis.fetch=()=>{throw new Error('Real network forbidden');};
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:[
  'export * from "./lib/local-assist/preprocessing-core";',
  'export * from "./lib/local-assist/preprocessing-service";',
  'export * from "./lib/local-assist/preprocessing";',
  'export * from "./lib/local-assist/prepared-reading-context";',
  'export * from "./lib/local-assist/reading-background-clues";',
  'export {hashContent} from "./lib/content-index";',
].join('\n')},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'isolated-prepared-clues',setup(b){
  b.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'fixture'}));
  b.onResolve({filter:/\/connection$/},()=>({path:'connection',namespace:'fixture'}));
  b.onResolve({filter:/\/transport$/},()=>({path:'transport',namespace:'fixture'}));
  b.onResolve({filter:/\?worker$/},()=>({path:'worker',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:{
    database:`export const activeLocalWorkspace=()=> 'fixture';export const localGet=async(owner,key)=>fixture.store.get(owner+'|'+key);export const localList=async(owner,prefix)=>[...fixture.store].filter(([key])=>key.startsWith(owner+'|'+prefix)).map(([key,value])=>({key:key.slice(owner.length+1),value}));export const localSet=()=>{throw Error('No new AI tasks');};export const localMutate=localSet;export const localSetGuarded=localSet;`,
    connection:`export const localConnectionInfo=()=>{throw Error('No provider access');};export const captureAssistModelSnapshot=localConnectionInfo;`,
    transport:`export const assistFetch=()=>{throw Error('No model calls');};`,
    worker:'export default class UnusedWorker {}',
  }[path]}));
}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const paragraph='The estate was subject to an entail, which shaped the marriage negotiations.';
const book={id:'classic',title:'Synthetic classic',author:'Fixture author',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:[paragraph]}]};
const batch=app.preprocessingBatches(book)[0],source=batch.sources[0];
const original={summary:'The family discusses an arrangement.',entities:['family'],locations:[],events:['discussion'],keywords:[],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:paragraph}],status:'explicit'};
const clue={kind:'society',term:'entail',quoteIndex:0};
const parsed=app.parseSceneRecords({scenes:[{...original,contextClues:[clue,{kind:'era',term:'French Revolution',quoteIndex:0},{kind:'author',term:'estate',quoteIndex:9}]}]},batch,'revision');
assert.equal(parsed.issues.length,0);assert.deepEqual(parsed.scenes[0].contextClues,[clue]);
assert.equal(app.parseSceneRecords({scenes:[original]},batch,'revision').scenes[0].contextClues,undefined);
const many=app.parseSceneRecords({scenes:Array.from({length:6},()=>({...original,contextClues:[clue,{kind:'culture',term:'marriage',quoteIndex:0}]}))},batch,'revision');
assert.equal(many.scenes.reduce((sum,scene)=>sum+(scene.contextClues?.length||0),0),4);
assert.equal(app.PREPROCESS_VERSION,'scenes-v1');
let capturedPrompt='';
const service=await app.runPreprocessing({sources:[source]},{model:'deepseek-flash',provider:'custom',request:async body=>{capturedPrompt=body.system;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({scenes:[{...original,contextClues:[clue]}]})}}]});}});
assert.deepEqual(service.scenes[0].contextClues,[clue]);assert.match(capturedPrompt,/不可把叙述者或虚构人物的经历当作作者生平/);
assert.match(app.preparedReadingInstruction,/不是已核实的外部知识/);

const novel={...book,chapters:Array.from({length:120},(_,index)=>({id:String(index),title:'Chapter '+index,paragraphs:[index===115?paragraph:'Clouds drifted over the quiet lake. Chapter '+index+'.']}))};
const batches=app.preprocessingBatches(novel),revision=await app.hashContent(novel.chapters),scenes=[];
for(const candidate of batches){const s=candidate.sources[0];const saved=app.parseSceneRecords({scenes:[{...original,summary:'A scene in the book.',sourceIds:[s.id],quotes:[{sourceId:s.id,quote:s.text}]}]},candidate,revision).scenes;scenes.push(...saved);fixture.store.set('fixture|preprocess:batch:'+revision+':scenes-v1:'+candidate.id,{revision,scenes:saved,status:'complete'});}
fixture.store.set('fixture|preprocess:task:'+novel.id,{bookId:novel.id,shelf:'english',revision,spec:'scenes-v1',status:'completed',total:batches.length,completed:batches.length,updatedAt:Date.now()});
const answerContext=await app.lookupPreparedReading('fixture',novel,'婚姻关系与当时社会制度有什么关联？');
assert.ok(answerContext.sources.some(s=>s.anchor.chapter===115));
assert.ok(answerContext.context.backgroundClues.some(item=>item.kind==='society'&&item.chapter===116));
assert.equal(answerContext.context.scope,'全书');assert.ok(answerContext.context.notes.length<=96);
assert.ok(answerContext.context.notes.reduce((sum,note)=>sum+note.summary.length,0)+JSON.stringify(answerContext.context.backgroundClues).length<=16000);
assert.equal(app.preparedReadingSchema.safeParse(answerContext.context).success,true);
const beforeReveal=await app.lookupPreparedReading('fixture',novel,'婚姻关系与社会制度',{chapter:20,paragraph:0,offset:novel.chapters[20].paragraphs[0].length});
assert.ok(beforeReveal.sources.every(s=>s.anchor.chapter<=20));assert.ok(!beforeReveal.context.backgroundClues?.some(item=>item.chapter===116));assert.equal(beforeReveal.context.scope,'已读范围');
fixture.store.delete('fixture|preprocess:batch:'+revision+':scenes-v1:'+batches[30].id);
assert.equal((await app.lookupPreparedReading('fixture',novel,'时代背景')).context.scope,'部分预处理');
const corrupted={...scenes[0],contextClues:[{kind:'author',term:'Invented life fact',quoteIndex:0}]};
assert.ok(!app.sceneBackgroundClues(corrupted).some(clue=>clue.term==='Invented life fact'));
const plain=structuredClone(answerContext.context);delete plain.backgroundClues;assert.equal(app.preparedReadingSchema.safeParse(plain).success,true);
console.log('PASS grounded optional literary cues, compact output, old-cache enrichment, Chinese-to-English context retrieval, bounded prompts, partial coverage and spoiler-safe background clues.');
