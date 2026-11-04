import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {createReaderGateway} from '../netlify/reader-gateway.mjs';

const output=path.resolve('.sites-runtime/chinese-analysis-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from (['"])([^'"]+)\1/g,(_m,_q,id)=>`from '${id==='cloudflare:workers'?'./workers.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);fs.writeFileSync(path.join(output,name+'.mjs'),code);}
for(const name of ['chinese-types','chinese-analysis-types','chinese-retrieval','chinese-analysis','chinese-analysis-client','reader-json','analysis-api'])compile('lib/'+name+'.ts',name);
compile('app/api/chinese-analysis/route.ts','route');
fs.writeFileSync(path.join(output,'workers.mjs'),'export function waitUntil(work){work.catch(()=>{});}');
fs.writeFileSync(path.join(output,'analysis-material.mjs'),'export class AnalysisError extends Error {constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'text-storage.mjs'),'export class TextStorageError extends Error {constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-store.mjs'),`export class LibraryError extends Error{constructor(message,status=400){super(message);this.status=status;}};export let storedBook;export function setBook(value){storedBook=value;}export async function getBook(owner,id){if(!owner||id!==storedBook.id)throw new LibraryError('不是当前账号书籍',404);return {book:storedBook};}`);
fs.writeFileSync(path.join(output,'library-api.mjs'),`export let owner='owner-a';export function setOwner(value){owner=value;}export async function libraryUser(){if(!owner){const e=new Error('请先登录');e.status=401;throw e;}return owner;}export function libraryResponse(value,status=200){return Response.json(value,{status});}`);
fs.writeFileSync(path.join(output,'ai-connection-config.mjs'),`export let config={key:'fixture',model:'fixture-model',provider:'custom',cacheIdentity:'fixture:custom',revision:'revision-1'};export function setConfig(value){config=value;}export async function resolveAccountAIConfig(){return config;}export function assertAIConnectionRevision(config,revision){if(revision&&revision!==config.revision){const error=new Error('接口设置已更新');error.status=409;throw error;}}`);
fs.writeFileSync(path.join(output,'analysis-store.mjs'),`export const cache=new Map();export async function getSummaryBlock(owner,id,key){return cache.get(owner+'|'+id+'|'+key)||null;}export async function saveSummaryBlock(owner,id,key,value){cache.set(owner+'|'+id+'|'+key,value);}`);
fs.writeFileSync(path.join(output,'deepseek-client.mjs'),`export const calls=[];let handler=async(config,system,data)=>{const ids=data.allowedCitationIds.slice(0,2);const answer={primary:'测试解读核心',title:'测试解读',sections:[{heading:'原文分析',content:'依据本轮原文整理。',citations:ids}],citations:ids};config.onPrimary?.(answer.primary);return answer;};export function setHandler(next){handler=next;}export async function deepSeekJSON(...args){calls.push(args);return handler(...args);}`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs')));
const {chineseAnalysisRequestSchema,chineseStreamType}=await load('chinese-analysis-types');
const {chineseTerms,utf8Length,utf8Prefix,prepareChineseMaterial,retrieveChineseSources,chineseHistoryWithinScope}=await load('chinese-retrieval');
const {runChineseAnalysis,validateChineseAnswer}=await load('chinese-analysis');
const {calls}=await load('deepseek-client');
const {cache}=await load('analysis-store');
const {setBook}=await load('library-store');
const {setConfig}=await load('ai-connection-config');
const {readChineseAnalysisResponse,runChineseAnalysis:client,prepareChineseAnalysisInput}=await load('chinese-analysis-client');
const {POST}=await load('route');
const book={id:'chinese-fixture',title:'山城来信',author:'测试样本',format:'TXT',chapters:[
  {id:'one',title:'第一章 来信',paragraphs:['春天的山城下了一场雨。林舟收到一封旧信。','林舟决定去找夏洛克。未读秘密：凶手是小赵。']},
  {id:'two',title:'第二章 后续',paragraphs:['后文秘密：夏洛克最后去了北方。']},
]};
setBook(book);
const valid=input=>chineseAnalysisRequestSchema.parse({bookId:book.id,action:'question',position:{chapter:0,paragraph:1,offset:11},question:'林舟为什么寻找夏洛克？',...input});
let checks=0;function check(name,fn){fn();checks++;console.log('PASS '+name);}
check('strict schema rejects missing question, missing selection, credential injection',()=>{for(const value of [{...valid({}),question:undefined},{...valid({}),action:'explain'},{...valid({}),apiKey:'not-allowed'}])assert.equal(chineseAnalysisRequestSchema.safeParse(value).success,false);});
check('long UI answer histories are bounded before transport without changing current input',()=>{
  const input=valid({selection:undefined,history:[]});
  const history=Array.from({length:8},(_,i)=>({question:'追问'+i+'𠀀'.repeat(1000),answer:'长解读'.repeat(20000),scopeKey:'fixture-scope'}));
  const prepared=prepareChineseAnalysisInput({...input,history});
  assert.equal(prepared.question,input.question);assert.equal(prepared.position,input.position);assert.ok(prepared.history.length<=6);
  assert.ok(prepared.history.reduce((sum,turn)=>sum+utf8Length(turn.question+turn.answer),0)<=12000);
  assert.ok(prepared.history.every(turn=>turn.answer.length<=12000&&!/[\uD800-\uDBFF]$/.test(turn.question)));
  assert.equal(chineseAnalysisRequestSchema.safeParse(prepared).success,true);assert.equal(history[0].answer.length,60000);
});
check('Chinese, Latin, digits, astral terms and UTF8 budgets',()=>{const terms=chineseTerms('夏洛克使用 GPT4 与数据集2026，𠀀山');assert.ok(terms.includes('夏洛'));assert.ok(terms.includes('gpt4'));assert.ok(terms.includes('2026'));assert.ok(terms.includes('𠀀山'));assert.equal(utf8Prefix('甲𠀀乙',6),'甲');assert.ok(utf8Length(utf8Prefix('汉字'.repeat(50),81))<=81);});
const bounded=await prepareChineseMaterial(book,valid({}));
check('same-paragraph boundary is applied before source generation',()=>{assert.ok(bounded.sources.some(s=>s.text.includes('夏洛克')));assert.ok(!bounded.sources.some(s=>s.text.includes('凶手')));assert.ok(!bounded.sources.some(s=>s.text.includes('后文秘密')));assert.equal(bounded.sources.at(-1).end,11);});
const chapter=await prepareChineseMaterial(book,valid({scope:'chapter'})),whole=await prepareChineseMaterial(book,valid({scope:'book'}));
check('explicit chapter/book scope and cache scope identities differ',()=>{assert.ok(chapter.sources.some(s=>s.text.includes('凶手')));assert.ok(!chapter.sources.some(s=>s.text.includes('后文秘密')));assert.ok(whole.sources.some(s=>s.text.includes('后文秘密')));assert.notEqual(bounded.scopeKey,whole.scopeKey);});
check('advancing retains safe earlier history, narrowing excludes wider history',()=>{assert.equal(chineseHistoryWithinScope(bounded.scopeKey,chapter),true);assert.equal(chineseHistoryWithinScope(whole.scopeKey,bounded),false);assert.equal(chineseHistoryWithinScope('made-up',bounded),false);});
const selection={start:{chapter:0,paragraph:1,offset:0},end:{chapter:0,paragraph:1,offset:11},text:book.chapters[0].paragraphs[1].slice(0,11)};
const explain=await prepareChineseMaterial(book,valid({action:'explain',selection,position:{chapter:1,paragraph:0,offset:book.chapters[1].paragraphs[0].length}}));
check('explanation uses selection end even when viewport is later',()=>{assert.ok(!explain.sources.some(s=>s.text.includes('凶手')));});
await assert.rejects(()=>prepareChineseMaterial(book,valid({contentRevision:'old'})),error=>error.status===409);checks++;
await assert.rejects(()=>prepareChineseMaterial(book,valid({action:'explain',selection:{...selection,text:'伪造选文'}})),error=>error.status===400);checks++;
const long={...book,id:'long-chinese',chapters:[{id:'one',title:'长章',paragraphs:[...Array.from({length:90},(_,i)=>`第${i}段记录风景与旅行。`.repeat(20)),'重要证据：小岚发明了青铜记忆仪。', '未读结局：青铜记忆仪毁坏。']}]};
const query=valid({bookId:long.id,position:{chapter:0,paragraph:90,offset:long.chapters[0].paragraphs[90].length},question:'谁发明青铜记忆仪？'}),all=await prepareChineseMaterial(long,query),retrieved=retrieveChineseSources(all,query,3000);
check('Chinese entity retrieval reaches late evidence and excludes future text',()=>{assert.ok(retrieved.sources.some(s=>s.paragraph===90));assert.ok(!retrieved.sources.some(s=>s.text.includes('毁坏')));assert.ok(retrieved.sources.reduce((n,s)=>n+utf8Length(s.text),0)<=3000);for(const source of retrieved.sources)assert.equal(long.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end),source.text);});
const answer={primary:'回答',title:'说明',sections:[],citations:[bounded.sources[0].id]};
check('invented or out-of-scope citations are rejected',()=>{assert.throws(()=>validateChineseAnswer({...answer,citations:['made-up']},bounded.sources));assert.equal(validateChineseAnswer(answer,bounded.sources).primary,'回答');});
await assert.rejects(()=>runChineseAnalysis('',valid({})),error=>error.status===401);checks++;
const before=calls.length,result=await runChineseAnalysis('owner-a',valid({history:[{question:'后续呢？',answer:'后文秘密答案',scopeKey:whole.scopeKey}]}));
check('account config, core preview and scope-safe history',()=>{assert.ok(result.result.primary);const [config,system,data]=calls.at(-1);assert.equal(config.provider,'custom');assert.equal(config.owner,'owner-a');assert.equal(config.webSearch,false);assert.deepEqual(data.history,[]);assert.ok(system.includes('唯一可引用'));assert.ok(!JSON.stringify(data).includes('后文秘密答案'));});
const same=await runChineseAnalysis('owner-a',valid({history:[{question:'后续呢？',answer:'后文秘密答案',scopeKey:whole.scopeKey}]}));
check('identical valid result reuses cache without another model call',()=>{assert.equal(same.result.cached,true);assert.equal(calls.length,before+1);});
await runChineseAnalysis('owner-b',valid({}));check('other account cannot reuse first account cache',()=>assert.equal(calls.at(-1)[0].owner,'owner-b'));
setConfig({key:'fixture',model:'other-model',provider:'custom',cacheIdentity:'fixture:other',revision:'revision-2'});
await runChineseAnalysis('owner-a',valid({}));check('model/config revision creates separate cache identity',()=>assert.equal(calls.at(-1)[0].model,'other-model'));
await assert.rejects(()=>runChineseAnalysis('owner-a',valid({bookId:'not-owned'})),error=>error.status===404);checks++;

setBook(long);cache.clear();const summary=valid({bookId:long.id,action:'summarize',scope:'book',position:query.position,question:undefined});let value,requests=0;const summaryStart=calls.length;
do{const count=calls.length;value=await runChineseAnalysis('owner-a',summary);assert.ok(calls.length-count<=3);requests++;assert.ok(requests<30);}while(value.continuation);
check('long summary uses bounded persisted batches and hierarchical merges',()=>{assert.ok(requests>1);assert.ok(value.result.primary);assert.ok(calls.length>summaryStart+3);assert.ok([...cache.keys()].some(key=>key.includes(':merge:')));});
const cachedCount=calls.length;await runChineseAnalysis('owner-a',summary);check('completed long summary avoids repeated provider work',()=>assert.equal(calls.length,cachedCount));
cache.clear();const interrupted=new AbortController();let interruptedCalls=0;
const noteModel=async(config,_system,data)=>{interruptedCalls++;if(interruptedCalls===2)interrupted.abort();return {primary:'部分笔记',title:'分块笔记',sections:[],citations:data.allowedCitationIds.slice(0,1)};};
await assert.rejects(()=>runChineseAnalysis('owner-a',summary,interrupted.signal,{}, {model:noteModel}),error=>error.status===504);
check('cancellation retains only fully committed blocks',()=>assert.equal([...cache.keys()].filter(key=>key.includes(':source:')).length,1));
const reuseEvents=[];await runChineseAnalysis('owner-a',summary,undefined,{onProgress:value=>reuseEvents.push(value)},{model:noteModel});
check('retry resumes committed summary work',()=>assert.ok(reuseEvents.some(value=>value.reused>=1)));
cache.clear();
const earlierSummary=valid({bookId:long.id,action:'summarize',scope:'read',position:{chapter:0,paragraph:60,offset:long.chapters[0].paragraphs[60].length},question:undefined});
let earlierValue,laterValue;
do{earlierValue=await runChineseAnalysis('owner-a',earlierSummary);}while(earlierValue.continuation);
const laterSummary={...earlierSummary,position:query.position},advanceEvents=[],advanceStart=calls.length;
do{laterValue=await runChineseAnalysis('owner-a',laterSummary,undefined,{onProgress:value=>advanceEvents.push(value)});}while(laterValue.continuation);
check('advancing read scope reuses identical prefix blocks and preserves future boundary',()=>{
  assert.ok(advanceEvents.some(value=>value.reused>=1));
  assert.ok(calls.slice(advanceStart).every(([, ,data])=>!JSON.stringify(data).includes('毁坏')));
  assert.ok(laterValue.result.citations.every(source=>source.paragraph<=90));
  assert.ok(earlierValue.result.citations.every(source=>source.paragraph<=60));
});
const narrowCallCount=calls.length,narrowAgain=await runChineseAnalysis('owner-a',earlierSummary);
check('returning to narrow scope never imports a broader cached summary',()=>{assert.equal(calls.length,narrowCallCount);assert.equal(narrowAgain.result.cached,true);assert.ok(narrowAgain.result.citations.every(source=>source.paragraph<=60));assert.notEqual(narrowAgain.result.scopeKey,laterValue.result.scopeKey);});

const encode=new TextEncoder(),stream=frames=>new Response(new ReadableStream({start(controller){for(const frame of frames)controller.enqueue(encode.encode(JSON.stringify(frame)+'\n'));controller.close();}}),{headers:{'Content-Type':chineseStreamType}});
const previews=[];const decoded=await readChineseAnalysisResponse(stream([{pending:true},{primary:'核心'},{result:value.result}]),{onPrimary:text=>previews.push(text)});
check('client streams real primary before validated final envelope',()=>{assert.deepEqual(previews,['核心']);assert.equal(decoded.result.primary,value.result.primary);});
await assert.rejects(()=>readChineseAnalysisResponse(stream([{primary:'未完成'}]),{onPrimary:text=>previews.push(text)}));check('truncated streams clear provisional output',()=>assert.equal(previews.at(-1),null));
const fetchOriginal=globalThis.fetch;let clientCalls=0;globalThis.fetch=async()=>++clientCalls===1?stream([{continuation:true,progress:{completed:3,total:8,phase:'reading'}}]):stream([{result:value.result}]);
try{assert.ok((await client(summary)).primary);assert.equal(clientCalls,2);checks++;}finally{globalThis.fetch=fetchOriginal;}

setBook(book);const response=await POST(new Request('https://fixture.invalid/api/chinese-analysis',{method:'POST',headers:{'Content-Type':'application/json','x-transight-chinese-stream':'1','x-reading-owner':'owner-a'},body:JSON.stringify(valid({}))}));
assert.match(response.headers.get('content-type'),/chinese\+ndjson/);assert.ok((await readChineseAnalysisResponse(response)).result);checks++;
const wrong=await POST(new Request('https://fixture.invalid/api/chinese-analysis',{method:'POST',headers:{'Content-Type':'application/json','x-reading-owner':'other'},body:JSON.stringify(valid({}))}));check('route rejects stale account owner before calling model',()=>assert.equal(wrong.status,409));
const origin='https://fixture.netlify.app',gateway=createReaderGateway({frontendOrigin:origin,backendOrigin:'https://backend.invalid',proxySecret:'fixture-proxy-secret-longer-than-32-characters'},async incoming=>{assert.equal(incoming.headers.get('x-transight-chinese-stream'),'1');return stream([{primary:'网关核心'},{result:value.result}]);});
const relayed=await gateway(new Request(origin+'/api/chinese-analysis',{method:'POST',headers:{origin,'Content-Type':'application/json','x-transight-chinese-stream':'1'},body:'{}'}),{ip:'127.0.0.1'});
check('gateway relays native Chinese NDJSON without JSON wrapping',()=>assert.match(relayed.headers.get('content-type'),/chinese\+ndjson/));assert.ok((await readChineseAnalysisResponse(relayed)).result);
console.log(`Chinese analysis checks passed: ${checks}. All provider responses are mocked; no paid model calls.`);
