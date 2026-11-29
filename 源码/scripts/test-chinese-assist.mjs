import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fetch=()=>{throw new Error('Synthetic test must never use the network');};
globalThis.chineseFixture={store:new Map(),calls:[],books:new Map()};
const bundle=await build({stdin:{contents:[
  'export * from "./lib/chinese-analysis-client";',
  'export * from "./lib/chinese-analysis-types";',
  'export * from "./lib/chinese-retrieval";',
  'export * from "./lib/chinese-lexical";',
  'export * from "./lib/chinese-lexical-client";',
  'export * from "./lib/chinese-types";',
  'export * from "./lib/content-index";',
  'export * from "./lib/local-assist/settings";',
].join('\n'),resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'synthetic-local-data',setup(builder){
  builder.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'fake'}));
  builder.onResolve({filter:/local-data\/chinese$/},()=>({path:'chinese',namespace:'fake'}));
  builder.onResolve({filter:/(?:local-assist\/transport|^\.\/transport)$/},()=>({path:'transport',namespace:'fake'}));
  builder.onResolve({filter:/^\.\/connection$/},()=>({path:'connection',namespace:'fake'}));
  builder.onResolve({filter:/\?worker$/},()=>({path:'worker',namespace:'fake'}));
  builder.onLoad({filter:/.*/,namespace:'fake'},args=>({contents:{
    database:`const key=(owner,id)=>owner+'\\n'+id;
      export const activeLocalWorkspace=()=> globalThis.chineseFixture.active||'test';
      export const localGet=async(owner,id)=>structuredClone(globalThis.chineseFixture.store.get(key(owner,id)));
      export const localSet=async(owner,id,value)=>{globalThis.chineseFixture.store.set(key(owner,id),structuredClone(value));};
      export const localList=async(owner,prefix)=>[...globalThis.chineseFixture.store].filter(([id])=>id.startsWith(key(owner,prefix))).map(([id,value])=>({key:id.slice(owner.length+1),value:structuredClone(value)}));
      export const localMutate=async(owner,id,fn)=>{const value=fn(await localGet(owner,id));await localSet(owner,id,value);return value;};
      export const localSetGuarded=async()=>{throw new Error('No preprocessing requests are allowed in this test');};`,
    chinese:`export const loadLocalChineseBook=async(owner,id)=>({book:globalThis.chineseFixture.books.get(owner+'\\n'+id)});`,
    transport:`export const assistFetch=async(payload,options,owner)=>{options?.signal?.throwIfAborted();globalThis.chineseFixture.calls.push({payload:structuredClone(payload),owner});return globalThis.chineseFixture.answer(payload);};`,
    connection:`export const localConnectionInfo=async()=>({configured:false,revision:'test'});`,
    worker:`export default class Worker {constructor(){throw new Error('No preprocessing worker needed for lookup');}}`,
  }[args.path]}));
}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const f=globalThis.chineseFixture;
const generic='山边的清晨有雾，树梢的露珠反射阳光。'.repeat(70);
const book={id:'zh-fixture',title:'合成小说',author:'本机测试',chapters:[{title:'第一章',paragraphs:Array.from({length:95},()=>generic)}]};
book.chapters[0].paragraphs[70]='他把最后的钱留给母亲，于是独自步行去城里。';
book.chapters[0].paragraphs[85]='多年之后，他的真实身份终于被揭晓。';
f.books.set('test\n'+book.id,book);f.books.set('other\n'+book.id,book);
f.answer=payload=>Response.json({result:{title:'合成回答',primary:'根据本轮原文作答。',sections:[],citations:payload.sources.slice(0,1),scope:payload.input.scope,scopeKey:payload.input.scopeKey,contentRevision:payload.input.contentRevision}});
const revision=await app.chineseContentRevision(book);
const input={bookId:book.id,action:'question',question:'主人公离开缘由',position:{chapter:0,paragraph:80,offset:generic.length},contentRevision:revision};
await app.runChineseAnalysis(input,{},'test');
assert.ok(!f.calls.at(-1).payload.sources.some(s=>s.paragraph===70));
const originalCalls=f.calls.length;
assert.equal((await app.runChineseAnalysis(input,{},'test')).cached,true);
assert.equal(f.calls.length,originalCalls);

const preprocessRevision=await app.hashContent(book.chapters);
f.store.set('test\npreprocess:task:'+book.id,{bookId:book.id,title:book.title,revision:preprocessRevision,spec:'scenes-v1',status:'running',completed:1,total:9});
const scene=(paragraph,max=paragraph)=>{const text=book.chapters[0].paragraphs[paragraph];return {id:'scene-'+paragraph,summary:'主人公离开缘由',entities:[],events:[],keywords:['主人公','离开','缘由'],locations:[],provenanceMaxAnchor:{chapter:0,paragraph:max,offset:book.chapters[0].paragraphs[max].length},sources:[{id:'pre-'+paragraph,text,anchor:{chapter:0,paragraph,start:0,end:text.length}}]};};
f.store.set('test\npreprocess:batch:'+preprocessRevision+':scenes-v1:batch1',{revision:preprocessRevision,status:'partial',scenes:[scene(70),scene(85),{...scene(75),sources:[{id:'tampered',text:'并非原文的内容',anchor:{chapter:0,paragraph:75,start:0,end:8}}]}]});
const partial=await app.runChineseAnalysis(input,{},'test');
assert.equal(f.calls.length,originalCalls+1,'New usable index evidence must update the request/cache');
const sources=f.calls.at(-1).payload.sources;
assert.ok(sources.some(s=>s.paragraph===70&&s.text===book.chapters[0].paragraphs[70]));
assert.ok(sources.every(s=>s.paragraph<=80));
assert.ok(sources.every(s=>!s.text.includes('并非原文')));
assert.ok(partial.preprocessedSources>0);
assert.equal((await app.runChineseAnalysis(input,{},'test')).cached,true);
const boundedInput={...input,question:'请解释主人公离开缘由',position:{chapter:0,paragraph:80,offset:100}};
f.store.set('test\npreprocess:batch:'+preprocessRevision+':scenes-v1:batch1',{revision:preprocessRevision,status:'partial',scenes:[{...scene(70),provenanceMaxAnchor:{chapter:0,paragraph:80,offset:101}}]});
const boundedResult=await app.runChineseAnalysis(boundedInput,{},'test');
assert.equal(boundedResult.preprocessedSources,0,'A summary derived from even one unread character cannot inform retrieval');
assert.ok(f.calls.at(-1).payload.sources.every(s=>s.paragraph<80||s.paragraph===80&&s.end<=100));
await app.runChineseAnalysis(input,{},'other');
assert.ok(!f.calls.at(-1).payload.sources.some(s=>s.paragraph===70),'Libraries must isolate derived indexes');

await app.saveAISettings('test',{...app.defaultAISettings,thinking:true});
const beforeSetting=f.calls.length;
await app.runChineseAnalysis(input,{},'test');
assert.equal(f.calls.length,beforeSetting+1,'Changed model settings must invalidate analysis cache');
const abort=new AbortController();abort.abort();
await assert.rejects(app.runChineseAnalysis(input,{signal:abort.signal},'test'));
assert.equal(f.calls.length,beforeSetting+1);

const chaptersBook={id:'chapter-scope-fixture',title:'范围合成样本',chapters:[{id:'a',title:'前一章',paragraphs:['上一章中的独有内容。']},{id:'b',title:'当前章',paragraphs:['当前章中的独有内容。']} ]};
f.books.set('test\n'+chaptersBook.id,chaptersBook);
const chaptersRevision=await app.chineseContentRevision(chaptersBook),chapterPosition={chapter:1,paragraph:0,offset:4};
const prefixRequest=app.chineseAnalysisRequestSchema.parse({bookId:chaptersBook.id,action:'summarize',position:chapterPosition,scope:'chapter'});
const prefixMaterial=await app.prepareChineseMaterial(chaptersBook,prefixRequest);
const chapterRequest=app.chineseAnalysisRequestSchema.parse({...prefixRequest,summaryScope:'chapter',characters:true});
const chapterMaterial=await app.prepareChineseMaterial(chaptersBook,chapterRequest);
assert.ok(prefixMaterial.sources.some(source=>source.chapter===0));
assert.ok(chapterMaterial.sources.every(source=>source.chapter===1));
assert.notEqual(chapterMaterial.scopeKey,prefixMaterial.scopeKey);
assert.ok(chapterMaterial.scopeKey.startsWith('zh2:'));
const legacyPrefix=`zh1:${chaptersRevision}:1:0:${chaptersBook.chapters[1].paragraphs[0].length}`;
assert.equal(app.chineseHistoryWithinScope(legacyPrefix,chapterMaterial),false);
assert.equal(app.chineseHistoryWithinScope(prefixMaterial.scopeKey,chapterMaterial),false);
assert.equal(app.chineseHistoryWithinScope(legacyPrefix,prefixMaterial),true);
await app.runChineseAnalysis(prefixRequest,{},'test');
const prefixCalls=f.calls.length;
await app.runChineseAnalysis({...chapterRequest,history:[{question:'旧前缀问题',answer:'上一章中的独有内容。',scopeKey:legacyPrefix}]},{},'test');
assert.equal(f.calls.length,prefixCalls+1,'Current-chapter summary must not reuse an old prefix summary cache');
assert.ok(f.calls.at(-1).payload.sources.every(source=>source.chapter===1));
assert.equal(f.calls.at(-1).payload.input.characters,true);
assert.deepEqual(f.calls.at(-1).payload.input.history,[]);

const lexical={primary:'行走。',term:'行',kind:'character',pinyin:'xíng',senses:[{pinyin:'xíng',meaning:'行走；做。'},{pinyin:'háng',meaning:'行列；行业。'}],contextMeaning:'',origin:{status:'not-applicable',source:'',explanation:''}};
f.answer=()=>Response.json({result:lexical});
const beforeLexical=f.calls.length;
assert.equal((await app.lookupChineseLexical('test',book,'行',null)).pinyin,'xíng');
f.answer=()=>{throw new Error('Offline: the cached result must be reused');};
assert.equal((await app.lookupChineseLexical('test',book,'行',null)).cached,true);
assert.equal(f.calls.length,beforeLexical+1);
await assert.rejects(app.lookupChineseLexical('test',book,'book',null));
assert.equal(f.calls.length,beforeLexical+1);
const idiom={...lexical,term:'豁然开朗',kind:'idiom',pinyin:'huò rán kāi lǎng',origin:{status:'uncertain',source:'不应渲染的来源',explanation:'出处尚不能确认。'}};
const crossedBook={id:'crossed',title:'跨段原文',chapters:[{title:'第一章',paragraphs:['小径尽头','行至门前。']}]};
f.answer=()=>Response.json({result:lexical});
await app.lookupChineseLexical('test',crossedBook,'行',{start:{chapter:0,paragraph:0,offset:2},end:{chapter:0,paragraph:1,offset:1},text:'尽头\n行'});
assert.equal(f.calls.at(-1).payload.input.context,'小径尽头\n行');
assert.ok(!f.calls.at(-1).payload.input.context.includes('至门前'),'Lexical context must not include unread text after the selection');
assert.equal(app.validateChineseLexicalAnswer(idiom,'豁然开朗').origin.source,'');
assert.throws(()=>app.validateChineseLexicalAnswer({...idiom,origin:{status:'known',source:'',explanation:''}},'豁然开朗'));
assert.throws(()=>app.validateChineseLexicalAnswer({...idiom,origin:{status:'not-applicable',source:'',explanation:''}},'豁然开朗'));
assert.throws(()=>app.validateChineseLexicalAnswer(lexical,'别字'));

// A late response after cancellation cannot publish a completed derived result.
let release;const gate=new Promise(resolve=>{release=resolve;});
f.answer=async()=>{await gate;return Response.json({result:{...lexical,term:'走'}});};
const cancelled=new AbortController(),beforeCancelled=f.store.size;
const pending=app.lookupChineseLexical('test',book,'走',null,{signal:cancelled.signal});
for(let attempts=0;f.calls.at(-1)?.payload.input.term!=='走';attempts++){assert.ok(attempts<100);await new Promise(resolve=>setTimeout(resolve,1));}
f.active='other';cancelled.abort();release();await assert.rejects(pending);
assert.equal(f.store.size,beforeCancelled);
// Explicit owner binding survives a workspace change even for a completed cache.
f.answer=()=>Response.json({result:{...lexical,term:'来'}});
await app.lookupChineseLexical('test',book,'来',null);
assert.equal(f.calls.at(-1).owner,'test');
assert.ok([...f.store].some(([key,value])=>key.startsWith('test\nassist:result:zh-lexical:')&&value.term==='来'));
assert.ok(![...f.store].some(([key,value])=>key.startsWith('other\nassist:result:zh-lexical:')&&value.term==='来'));
console.log('PASS: Chinese partial preprocessing, original-only evidence, spoiler boundary, library isolation, cache refresh, cancellation, lexical offline cache and uncertain-origin validation.');
