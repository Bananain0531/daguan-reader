import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.fetch=()=>{throw Error('Real network forbidden');};
const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`export * from './lib/analysis-material';export * from './lib/analysis-types';export * from './lib/local-assist/retrieval-core';`},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const book={id:'synthetic-boundary',title:'River letters',author:'Fixture',format:'TXT',chapters:[
 {id:'first',title:'Chapter One',paragraphs:['Mara waits beside the river.','She opens an old letter.','']},
 {id:'last',title:'Chapter Two',paragraphs:['FUTURE_SENTINEL: the hidden answer is revealed.']},
]};
const raw=JSON.stringify(book),start={chapter:0,paragraph:0,offset:0};
const request=(point,spoilerFree=true)=>api.analysisRequestSchema.parse({task:'question',bookId:book.id,settings:{...api.defaultAnalysisSettings,spoilerFree},question:'What is this book about?',readingBoundary:point});
let count=0;
for(const point of [{chapter:8,paragraph:99,offset:10000},{chapter:0,paragraph:99,offset:1000}]){
 for(const spoiler of [true,false]){
  const input=request(point,spoiler),normalized=api.normalizeAnalysisReadingRequest(book,input);
  assert.deepEqual(normalized.readingBoundary,start);assert.deepEqual(input.readingBoundary,point,'No persisted progress is mutated');
  assert.equal(api.prepareAnalysisMaterial(book,input).scope,spoiler?'read':'book');count++;
 }
}
const clipped=api.normalizeAnalysisReadingRequest(book,request({chapter:0,paragraph:1,offset:1000}));
assert.deepEqual(clipped.readingBoundary,{chapter:0,paragraph:1,offset:book.chapters[0].paragraphs[1].length});count++;
const valid=request({chapter:0,paragraph:0,offset:7});assert.deepEqual(api.normalizeAnalysisReadingRequest(book,valid),valid);count++;
const blank={chapter:0,paragraph:2,offset:0};assert.deepEqual(api.validateCutoff(book,blank),blank);assert.equal(api.prepareAnalysisMaterial(book,request(blank)).scope,'read');count++;
const paragraphs=book.chapters.flatMap((ch,chapter)=>ch.paragraphs.map((text,paragraph)=>({chapter,paragraph,text})));
for(const input of [clipped,api.normalizeAnalysisReadingRequest(book,request({chapter:10,paragraph:50,offset:90}))]){
 const end=input.readingBoundary,result=api.retrieveEvidence(api.createLocalIndex(paragraphs),'hidden answer river letter','',end,end);
 assert(!JSON.stringify(result.paragraphs).includes('FUTURE_SENTINEL'));
 for(const p of result.paragraphs){assert(p.chapter<end.chapter||p.chapter===end.chapter&&p.paragraph<=end.paragraph);if(p.chapter===end.chapter&&p.paragraph===end.paragraph)assert(p.text.length<=end.offset);}
 count++;
}
const validAnchor={start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:4}};
for(const anchor of [
 {...validAnchor,end:{chapter:0,paragraph:99,offset:1}},
 {...validAnchor,end:{chapter:0,paragraph:0,offset:1000}},
 {...validAnchor,start:{chapter:0,paragraph:0,offset:-1}},
 {...validAnchor,end:{chapter:0,paragraph:0,offset:2.5}},
 {...validAnchor,end:{chapter:1,paragraph:0,offset:4}},
]){
 const input={...valid,anchor,readingBoundary:undefined};assert.equal(api.normalizeAnalysisReadingRequest(book,input),input,'A selection must never be repaired into another selection');
 assert.throws(()=>api.prepareAnalysisMaterial(book,input),/位置无效/);count++;
}
assert.equal(api.readSelection(book,validAnchor).text,'Mara');assert.deepEqual(validAnchor,{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:4}});count++;
assert.deepEqual(api.normalizeAnalysisReadingBoundary(book,{chapter:-1,paragraph:0,offset:0}),start);
assert.deepEqual(api.normalizeAnalysisReadingBoundary(book,{chapter:0,paragraph:0,offset:NaN}),start);
assert.deepEqual(api.normalizeAnalysisReadingBoundary(book,{chapter:0,paragraph:0,offset:-100}),start);count++;
assert.deepEqual(api.normalizeAnalysisReadingBoundary({...book,chapters:[{id:'empty',title:'Image leaf',paragraphs:[]},...book.chapters]},undefined),{chapter:1,paragraph:0,offset:0});
assert.throws(()=>api.normalizeAnalysisReadingRequest({...book,chapters:[]},valid),/没有可供问答的正文/);count++;
assert.throws(()=>api.prepareAnalysisMaterial(book,{...valid,task:'summary',summaryBoundary:{chapter:0,paragraph:99,offset:0}}),/截止位置/,'Explicit summary/selection boundaries remain strict');count++;
assert.equal(JSON.stringify(book),raw,'Book content and canonical coordinates stay untouched');
console.log('PASS '+count+' analysis reading-boundary regression checks; real AI requests: 0');
