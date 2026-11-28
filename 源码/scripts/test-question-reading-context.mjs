import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fetch=()=>{throw new Error('Real network forbidden');};
const buildResult=await build({stdin:{resolveDir:process.cwd(),contents:[
  "export * from './lib/local-assist/question-reading-context';",
  "export * from './lib/local-assist/server-reading';",
  "export * from './lib/local-assist/dispatch';",
  "export * from './lib/analysis-types';",
].join('\n')},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const app=await import('data:text/javascript;base64,'+Buffer.from(buildResult.outputFiles[0].text).toString('base64'));
const whole={scope:'全书',coverage:'complete',method:'on-demand',passages:220,characters:70000,notes:[{summary:'The expedition began in the harbour, crossed a desert and finally discovered an archive.'}]};
assert.equal(app.questionReadingSchema.safeParse(whole).success,true);
assert.equal(app.questionReadingSchema.safeParse({...whole,method:'original',notes:[]}).success,true);
for(const invalid of [{...whole,passages:-1},{...whole,scope:'无限全书'},{...whole,notes:[{summary:'x'.repeat(2601)}]},{...whole,notes:Array.from({length:9},()=>({summary:'A note.'}))}])assert.equal(app.questionReadingSchema.safeParse(invalid).success,false);
let calls=0,seen;
const completion=value=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
const config={model:'deepseek-flash',provider:'custom',service:'deepseek',request:async body=>{calls++;seen=body;return completion({primary:'远征队从港口出发，穿越沙漠，最终找到档案。',primaryReferences:[],modules:[]});}};
const input={bookId:'fixture',task:'question',mode:'deepseek',question:'这本书讲什么？',readingBoundary:{chapter:0,paragraph:0,offset:20},settings:{...app.defaultAnalysisSettings,spoilerFree:false}};
const payload={task:'reading',input,material:{task:'question',scope:'book',selection:null,range:'全书'},sources:[{chapter:0,paragraph:0,text:'THE EXPEDITION'}],questionReading:whole};
const answer=await app.runLocalReading(payload,config,new AbortController().signal);
assert.equal(calls,1);assert.equal(answer.primary,'远征队从港口出发，穿越沙漠，最终找到档案。');
assert.match(seen.prompt,/questionReading/);assert.match(seen.prompt,/discovered an archive/);
assert.match(seen.system,/scope 内所有原文/);assert.match(seen.system,/书名猜测/);assert.match(seen.system,/notes 不能当作逐字原文/);
const count=calls;
await assert.rejects(app.runLocalReading({...payload,input:{...input,settings:{...input.settings,spoilerFree:true}}},config,new AbortController().signal),/边界/);assert.equal(calls,count);
const partial={...whole,scope:'已读范围',coverage:'complete',notes:[{summary:'The expedition begins in the harbour.'}]};
await app.runLocalReading({...payload,input:{...input,settings:{...input.settings,spoilerFree:true}},questionReading:partial},config,new AbortController().signal);
const targeted=await app.runLocalReading({...payload,completePrefix:true,questionReading:{...whole,coverage:'targeted'}},config,new AbortController().signal);
assert.equal(targeted.retrieval.method,'hybrid','A current-chapter prefix cannot relabel targeted context as full-text.');
const oversized={...payload,sources:Array.from({length:4},(_,chapter)=>({chapter,paragraph:0,text:'x'.repeat(22500)})),questionReading:{...whole,notes:Array.from({length:8},()=>({summary:'n'.repeat(2600)}))}};
await assert.rejects(app.runLocalReading(oversized,config,new AbortController().signal),error=>error.status===413);

const chinese={task:'chinese',input:{action:'question',title:'远征',scope:'全书原文',scopeKey:'scope',contentRevision:'fixture',question:'这本书讲什么？',spoilerFree:false,questionReading:whole},sources:[{id:'s1',text:'远征',chapter:0,paragraph:0,start:0,end:2,chapterTitle:'封面'}]};
const chineseConfig={...config,request:async body=>{seen=body;return completion({primary:'根据完整范围的阅读笔记，远征队最终找到档案。',title:'远征主线',sections:[],citations:[]});}};
const cn=await(await app.dispatchAssist(chinese,'fixture',chineseConfig)).json();assert.ok(cn.result);assert.match(seen.prompt,/questionReading/);assert.match(seen.prompt,/discovered an archive/);assert.match(seen.system,/不能当作逐字原文/);
for(const scopedInput of [{...chinese.input,spoilerFree:true},{...chinese.input,spoilerFree:undefined,scope:'读到这里 · 第一章'}]){
  const rejected=await(await app.dispatchAssist({...chinese,input:scopedInput},'fixture',chineseConfig)).json();assert.match(rejected.error,/边界/);
}
const chapterResult=await(await app.dispatchAssist({...chinese,input:{...chinese.input,spoilerFree:true,questionReading:{...partial,scope:'当前章节'}}},'fixture',chineseConfig)).json();assert.ok(chapterResult.result);
const largeChinese={...chinese,input:{...chinese.input,questionReading:oversized.questionReading,history:Array.from({length:6},()=>({question:'q'.repeat(500),answer:'a'.repeat(5000)}))},sources:Array.from({length:2},(_,chapter)=>({...chinese.sources[0],id:'s'+chapter,chapter,text:'x'.repeat(30000),end:30000}))};
const oversizedChinese=await(await app.dispatchAssist(largeChinese,'fixture',chineseConfig)).json();assert.equal(oversizedChinese.status,413);
const invented={...chineseConfig,request:async()=>completion({primary:'错误地引用笔记',title:'测试',sections:[],citations:['note1']})};
const rejectedCitation=await(await app.dispatchAssist(chinese,'fixture',invented)).json();assert.match(rejectedCitation.error,/原文范围/);
console.log('PASS optional question-reading schema, complete/targeted semantics, actual English/Chinese prompt integration without preprocessing, raw-only citations, combined budgets and spoiler scopes.');
