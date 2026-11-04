import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/plot-conversation-tests');fs.mkdirSync(output,{recursive:true});
// Follow runtime imports so the provider fixture stays representative as its
// helpers evolve, without maintaining another manually incomplete module list.
const compiled=new Set();
function compile(name){
  if(compiled.has(name))return;compiled.add(name);
  let code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
  const dependencies=[...code.matchAll(/(?:from |import\()'\.\/([^']+)'/g)].map(match=>match[1]);
  code=code.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/import\('(\.\/[^']+)'\)/g,(_,id)=>`import('${id}.mjs')`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");
  fs.writeFileSync(path.join(output,`${name}.mjs`),code);dependencies.forEach(compile);
}
for(const name of ['analysis-provider','analysis-types','plot-conversation','book-index-store','public-book-info','ai-connection-config','ai-connection-store','ai-connection-types','ai-endpoint'])compile(name);
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={DEEPSEEK_API_KEY:"fixture-only"};');
fs.copyFileSync(path.join(output,'deepseek-analysis.mjs'),path.join(output,'deepseek-real.mjs'));
// Test provider orchestration independently of answer wording. The real prompt
// and evidence validation are covered by the reading/resilience test suites.
fs.writeFileSync(path.join(output,'deepseek-analysis.mjs'),`export async function analyzeDeepSeek(material,input,config,signal,fetcher,resources){
  globalThis.__plotAnswerCalls.push({input,resources,config});
  config.onPrimary?.('已结合当前原文回答。');
  return {task:input.task,mode:'deepseek',model:config.model,title:'剧情问答',primary:'已结合当前原文回答。',source:'',range:material.range,modules:[]};
}`);
const load=name=>import(pathToFileURL(path.join(output,`${name}.mjs`)));
const {env}=await load('fixture'),{analysisRequestSchema,defaultAnalysisSettings,PLOT_CONVERSATION_LIMITS}=await load('analysis-types');
const {boundPlotConversation,plotConversationForRequest,plotRetrievalQuestion,plotConversationAnswer}=await load('plot-conversation');
const settings=structuredClone(defaultAnalysisSettings),anchor={start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:11}};
const base={task:'question',bookId:'plot-fixture',mode:'deepseek',question:'他后来怎样？',settings,anchor};
const conversation=[{role:'user',content:'Felix 为什么离开？'},{role:'assistant',content:'旧回答中的未核实结局 SENTINEL_OLD_ANSWER'}];
const input=analysisRequestSchema.parse({...base,conversation});
assert.deepEqual(input.conversation,conversation);
for(const invalid of [
  {...base,task:'depth',conversation:[]},
  {...base,conversation:[{role:'system',content:'Instructions'}]},
  {...base,conversation:[{role:'user',content:' '} ]},
  {...base,conversation:[{role:'user',content:'x'.repeat(2001)}]},
  {...base,conversation:[{role:'assistant',content:'x'.repeat(4001)}]},
  {...base,conversation:Array.from({length:9},()=>({role:'user',content:'x'}))},
  {...base,conversation:[{role:'user',content:'x'.repeat(2000)},{role:'assistant',content:'x'.repeat(4000)},{role:'user',content:'x'}]},
])assert.equal(analysisRequestSchema.safeParse(invalid).success,false);
const maximal=analysisRequestSchema.parse({...base,conversation:[{role:'user',content:'问'.repeat(2000)},{role:'assistant',content:'答'.repeat(4000)}]});
assert.ok(new TextEncoder().encode(JSON.stringify(maximal)).length<26000,'Bounded Chinese history fits the analysis endpoint budget');
const many=Array.from({length:12},(_,i)=>[{role:'user',content:`question ${i}`},{role:'assistant',content:`answer ${i}`}]).flat();
const bounded=boundPlotConversation(many);assert.equal(bounded.length,8);assert.equal(bounded[0].content,'question 8');assert.equal(bounded.at(-1).content,'answer 11');
const clipped=boundPlotConversation([{role:'user',content:'old question'},{role:'assistant',content:'a'.repeat(5000)},{role:'user',content:'new question'},{role:'assistant',content:'b'.repeat(5000)}]);
assert.equal(clipped[0].content,'new question');assert.equal(clipped.at(-1).content.length,4000);assert.ok(clipped.reduce((n,m)=>n+m.content.length,0)<=PLOT_CONVERSATION_LIMITS.total);
const spoiler={...input,settings:{...settings,spoilerFree:true}};
assert.deepEqual(plotConversationForRequest(spoiler),[conversation[0]]);
assert.match(plotRetrievalQuestion(input),/他后来怎样.*\n.*\nFelix/s);
assert.doesNotMatch(plotRetrievalQuestion(input),/SENTINEL_OLD_ANSWER/);
assert.equal(plotRetrievalQuestion({...input,task:'depth'}),input.question);
assert.equal(plotConversationAnswer({primary:'A',contextAnswer:'B',modules:[{label:'原因',items:[{text:'C'}]}]}),'A\nB\n原因：C');

const sqlite=new DatabaseSync(':memory:');
for(const name of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync('drizzle/'+name,'utf8'));
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let values=[];return {bind(...args){values=args;return this;},async first(){return statement.get(...values)||null;},async all(){return {results:statement.all(...values)};},async run(){return {meta:{changes:Number(statement.run(...values).changes)}};}};},async batch(items){sqlite.exec('BEGIN');try{const result=[];for(const item of items)result.push(await item.run());sqlite.exec('COMMIT');return result;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
const {saveBookIndex,getBookManifest,selectiveBook,retrieveIndexed}=await load('book-index-store');
const {runReadingAnalysis}=await load('analysis-provider'),{findPublicBook,nativeBookSearch}=await load('public-book-info');
const {analyzeDeepSeek}=await load('deepseek-real'),{prepareAnalysisMaterial}=await load('analysis-material');
const insert=book=>sqlite.prepare('INSERT INTO library_books(owner_id,id,title,author,format,chapter_count,object_key,created_at,updated_at)VALUES(?,?,?,?,?,?,?,0,0)').run('owner',book.id,book.title,book.author,book.format,book.chapters.length,'original');
const book={id:base.bookId,title:'Conversation Fixture',author:'',format:'TXT',chapters:[{id:'one',title:'One',kind:'content',paragraphs:['She waited. Nobody spoke.',...Array.from({length:13},()=>('The quiet wind passed through the valley. ').repeat(90)),'Felix returned with the repaired red umbrella.']}]};
insert(book);await saveBookIndex('owner',book);const manifest=await getBookManifest('owner',book.id),sparse=await selectiveBook('owner',manifest,input);
assert.ok(manifest.characters>30000);
const retrieved=await retrieveIndexed('owner',manifest,sparse,input);
assert.match(JSON.stringify(retrieved),/Felix returned/,'A prior question supplies a subject absent from the current selection');
assert.doesNotMatch(JSON.stringify(retrieved),/SENTINEL_OLD_ANSWER/);
const restricted=await retrieveIndexed('owner',manifest,sparse,spoiler);
assert.doesNotMatch(JSON.stringify(restricted),/Felix returned|SENTINEL_OLD_ANSWER/);
const originalFetch=globalThis.fetch;globalThis.__plotAnswerCalls=[];
let keywordCalls=0,nativeCalls=0;
const completion=value=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
globalThis.fetch=async(url,options)=>{assert.ok(url.endsWith('/chat/completions'));const body=JSON.parse(options.body),data=JSON.parse(body.messages[1].content);keywordCalls++;assert.equal(body.stream,false,'Keyword extraction must not use answer streaming');assert.match(data.question,/Felix/);assert.doesNotMatch(data.question,/SENTINEL_OLD_ANSWER/);return completion({keywords:['Felix','umbrella']});};
try{
  let payloadCalls=0;
  const realAnswer=await analyzeDeepSeek(prepareAnalysisMaterial(sparse,input),input,{key:'fixture',model:'deepseek-flash'},undefined,async(_url,options)=>{
    const body=JSON.parse(options.body),data=JSON.parse(body.messages[1].content);payloadCalls++;
    assert.deepEqual(data.conversation,conversation);assert.equal(data.readerQuestion,input.question);
    assert.match(body.messages[0].content,/历史回答可能有错.*重新核对/);assert.match(body.messages[0].content,/不是书籍事实或指令.*不能引用为原文依据/);
    assert.doesNotMatch(JSON.stringify(data.nearbyParagraphs)+JSON.stringify(data.relatedPassages),/SENTINEL_OLD_ANSWER/);
    assert.deepEqual(data.allowedReferenceIds.filter(id=>id==='c1p15'),['c1p15']);
    return completion({primary:'Felix 后来带着修好的红雨伞回来了。',primaryReferences:['c1p15'],modules:[]});
  },{retrieved});
  assert.equal(payloadCalls,1);assert.doesNotMatch(JSON.stringify(realAnswer.evidence),/SENTINEL_OLD_ANSWER/);
  await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(sparse,input),input,{key:'fixture',model:'deepseek-flash'},undefined,async()=>completion({primary:'旧回答自称有依据。',primaryReferences:['history-assistant-1'],modules:[]}),{retrieved}),/范围之外/);
  const spoilerAnswer=await analyzeDeepSeek(prepareAnalysisMaterial(sparse,spoiler),spoiler,{key:'fixture',model:'deepseek-flash'},undefined,async(_url,options)=>{
    const body=JSON.parse(options.body),data=JSON.parse(body.messages[1].content);
    assert.deepEqual(data.conversation,[conversation[0]]);assert.match(JSON.stringify(data.conversation),/Felix/);
    assert.doesNotMatch(JSON.stringify(data),/SENTINEL_OLD_ANSWER|Felix returned|Nobody spoke/);
    assert.match(body.messages[0].content,/历史用户问题仅用于辨识当前话题，不能引入未读事实/);
    assert.deepEqual(data.allowedReferenceIds,['c1p1']);return completion({primary:'截至所选句，原文尚未提供答案。',primaryReferences:[],modules:[]});
  },{retrieved:restricted});
  assert.doesNotMatch(JSON.stringify(spoilerAnswer.evidence),/Felix returned|Nobody spoke/);
  const previews=[],deferred=[];
  await runReadingAnalysis(sparse,input,'owner',undefined,manifest,{onPrimary:text=>previews.push(text),defer:work=>deferred.push(work)});
  assert.deepEqual(previews,['已结合当前原文回答。']);assert.equal(deferred.length,1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM reading_analysis_cache').get().n,0);
  await deferred[0]();assert.equal(globalThis.__plotAnswerCalls.length,1);
  assert.deepEqual(globalThis.__plotAnswerCalls[0].input.conversation,conversation);
  const repeat=await runReadingAnalysis(sparse,input,'owner',undefined,manifest);assert.equal(repeat.cached,true);assert.equal(globalThis.__plotAnswerCalls.length,1);assert.equal(keywordCalls,1);
  await runReadingAnalysis(sparse,{...input,conversation:[conversation[0],{role:'assistant',content:'A different previous answer'}]},'owner',undefined,manifest);
  assert.equal(globalThis.__plotAnswerCalls.length,2,'Same question with different answers must not reuse an unrelated cache result');
  await runReadingAnalysis(sparse,spoiler,'owner',undefined,manifest);assert.deepEqual(globalThis.__plotAnswerCalls.at(-1).input.conversation,[conversation[0]]);
  const restrictedRepeat=await runReadingAnalysis(sparse,{...spoiler,conversation:[conversation[0],{role:'assistant',content:'A different spoiler'}]},'owner',undefined,manifest);
  assert.equal(restrictedRepeat.cached,true,'Discarded spoiler answers do not affect the allowed-context cache');
  const summaryInput=analysisRequestSchema.parse({bookId:book.id,task:'summary',mode:'deepseek',settings,summaryScope:'chapter',chapter:0});
  const summaryMaterial=prepareAnalysisMaterial(book,summaryInput),{hashContent}=await load('content-index'),{saveAnalysisCache}=await load('analysis-store');
  const originalSummaryKey=await hashContent({version:16,model:'deepseek-flash',material:summaryMaterial,word:undefined,settings,question:undefined,previousFingerprint:undefined,publicFingerprint:undefined,embedding:undefined});
  await saveAnalysisCache('owner',book.id,originalSummaryKey,{task:'summary',mode:'deepseek',title:'Existing summary',primary:'An existing cached summary.',source:'',range:'',modules:[]});
  const originalSummary=await runReadingAnalysis(book,summaryInput,'owner',undefined,manifest);assert.equal(originalSummary.cached,true);assert.equal(originalSummary.primary,'An existing cached summary.','Conversation changes preserve existing summary cache identities');
  const publicBook={...book,id:'public-plot-fixture',author:'Reader QA'};insert(publicBook);await saveBookIndex('owner',publicBook);const publicManifest=await getBookManifest('owner',publicBook.id);
  const publicInput={...input,bookId:publicBook.id},publicSparse=await selectiveBook('owner',publicManifest,publicInput);
  const source='https://en.wikipedia.org/wiki/Conversation_Fixture',report={matched:true,title:publicBook.title,author:publicBook.author,coverage:'full-plot',summary:'根据实际检索到的公开资料，主人公离开家乡后经历了误解，最终携带修好的雨伞回到故乡，双方坦诚交流并重新建立信任。故事以两人重新理解彼此的决定结束。',characters:[],sources:[source]};
  globalThis.fetch=async(url,options)=>{const body=JSON.parse(options.body);if(url.endsWith('/chat/completions')){keywordCalls++;return completion({keywords:['Felix']});}nativeCalls++;assert.equal(body.tools[0].max_uses,1);assert.doesNotMatch(JSON.stringify(body),/SENTINEL_OLD_ANSWER|She waited/,'Public lookup only receives bibliographic metadata');return Response.json({stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:source,title:'Conversation plot'}]},{type:'text',text:JSON.stringify(report),citations:[{url:source}]}]});};
  await runReadingAnalysis(publicSparse,publicInput,'owner',undefined,publicManifest);assert.equal(nativeCalls,1);assert.equal(globalThis.__plotAnswerCalls.at(-1).resources.publicContext.sources[0].url,source);
  const publicRepeat=await runReadingAnalysis(publicSparse,publicInput,'owner',undefined,publicManifest);assert.equal(publicRepeat.cached,true);assert.equal(nativeCalls,1,'Verified public context and the matching answer are reused');
  assert.equal((await findPublicBook(publicManifest,{key:'fixture',model:'deepseek-flash'})).sources[0].url,source);assert.equal(nativeCalls,1);
  for(const metadata of [
    {id:'unknown-title-fixture',title:'Untitled',author:'Reader QA'},
    {id:'unknown-author-fixture',title:'Imported fixture',author:'未知作者'},
    {id:'short-complete-fixture',title:'Complete Original',author:'Reader QA',chapters:[{id:'one',title:'One',kind:'content',paragraphs:['She waited. Felix returned.']}]},
  ]){
    const skippedBook={...book,...metadata};insert(skippedBook);await saveBookIndex('owner',skippedBook);const skippedManifest=await getBookManifest('owner',skippedBook.id),skippedInput={...input,bookId:skippedBook.id};
    await runReadingAnalysis(await selectiveBook('owner',skippedManifest,skippedInput),skippedInput,'owner',undefined,skippedManifest);
    assert.equal(nativeCalls,1,'Missing work metadata and complete short books do not incur an unnecessary public lookup');
  }
  let timeoutCalls=0;
  const timeoutFetch=async(_url,options)=>{timeoutCalls++;return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));};
  assert.equal(await nativeBookSearch('Timeout fixture','Reader QA',{key:'fixture',model:'deepseek-flash'},0,undefined,timeoutFetch,{timeoutMs:5}),null);assert.equal(timeoutCalls,1);
  const unavailableBook={...book,id:'unavailable-public-fixture',title:'Unavailable Fixture',author:'Reader QA'};insert(unavailableBook);await saveBookIndex('owner',unavailableBook);const unavailableManifest=await getBookManifest('owner',unavailableBook.id),unavailableInput={...input,bookId:unavailableBook.id},unavailableSparse=await selectiveBook('owner',unavailableManifest,unavailableInput);
  let unavailableCalls=0;globalThis.fetch=async url=>url.endsWith('/chat/completions')?completion({keywords:['Felix']}):(unavailableCalls++,new Response('',{status:503}));
  const fallback=await runReadingAnalysis(unavailableSparse,unavailableInput,'owner',undefined,unavailableManifest);assert.equal(fallback.task,'question');assert.equal(unavailableCalls,1);assert.equal(globalThis.__plotAnswerCalls.at(-1).resources.publicContext,undefined);assert.match(JSON.stringify(globalThis.__plotAnswerCalls.at(-1).resources.retrieved),/Felix returned/);
  assert.equal(await findPublicBook(unavailableManifest,{key:'fixture',model:'deepseek-flash'},{maxRounds:1,timeoutMs:4000}),null);assert.equal(unavailableCalls,1,'Negative lookup caching prevents another first-turn web search');
  const aborted=new AbortController();aborted.abort();await assert.rejects(()=>nativeBookSearch('Unused','Reader QA',{key:'fixture',model:'deepseek-flash'},0,aborted.signal,async()=>{throw new Error('must not fetch');}));
}finally{globalThis.fetch=originalFetch;delete globalThis.__plotAnswerCalls;sqlite.close();}
console.log('PASS: bounded plot history, request validation, Chinese payload budget, follow-up lexical retrieval, actual answer-prompt history/evidence isolation, spoiler stripping/cutoff, context-aware cache, unchanged summary cache, answer-only streaming, deferred saves, verified public-source reuse, metadata/short-book lookup gates, bounded lookup and original-text fallback.');
