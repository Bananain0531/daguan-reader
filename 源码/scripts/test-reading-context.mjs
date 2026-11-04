import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';

const output=path.resolve('.sites-runtime/reading-context-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-content','sample-book','analysis-types','word-lexeme','analysis-material','content-index','embedding-client','context-retrieval','deepseek-client','plot-conversation','deepseek-analysis','summary-progress','analysis-evidence','analysis-demo','ai-usage','ai-endpoint','ai-provider-presets']){
  const source=fs.readFileSync(`lib/${name}.ts`,'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './usage-fixture.mjs'");
  fs.writeFileSync(path.join(output,`${name}.mjs`),code);
}
fs.writeFileSync(path.join(output,'usage-fixture.mjs'),'export const env={};');
const load=name=>import(pathToFileURL(path.join(output,`${name}.mjs`)));
const {prepareAnalysisMaterial,readSelection}=await load('analysis-material'),{defaultAnalysisSettings,analysisSettingsSchema}=await load('analysis-types');
const {buildContentIndex,eligibleBlocks,keywordRanking}=await load('content-index'),{retrievePrevious,chooseDepthScope}=await load('context-retrieval');
const {analyzeDeepSeek}=await load('deepseek-analysis'),{embedTexts}=await load('embedding-client');
const config={key:'unit-fixture-not-real',model:'deepseek-flash'},settings=structuredClone(defaultAnalysisSettings);
const book={id:'test',title:'Context test',author:'QA',format:'TXT',chapters:[
  {id:'one',title:'Earlier',paragraphs:['Mara lent Felix the red umbrella. Felix promised to return it.','The station clock struck nine.']},
  {id:'two',title:'Current',paragraphs:['Felix arrived without the umbrella. Mara looked disappointed.','She shook her head.','UNREAD_SENTINEL The umbrella was destroyed in a secret fire.']},
  {id:'three',title:'Future',paragraphs:['UNREAD_SENTINEL Mara later forgave Felix.']},
]};
const anchor={start:{chapter:1,paragraph:1,offset:0},end:{chapter:1,paragraph:1,offset:19}},sentence={task:'sentence',bookId:book.id,mode:'deepseek',settings,anchor};
const selection=readSelection(book,anchor);assert.equal(selection.text,'She shook her head.');assert.match(selection.context,/Felix arrived/);assert.doesNotMatch(selection.context,/UNREAD_SENTINEL/);
const endingAtNext=readSelection(book,{start:anchor.start,end:{chapter:1,paragraph:2,offset:0}});assert.equal(endingAtNext.cutoff.paragraph,1);assert.doesNotMatch(endingAtNext.context,/UNREAD_SENTINEL/);
const {bookLayout,annotateBook,contentParagraphs}=await load('book-content');
const imported={id:'frontmatter',title:'The Journey',author:'A. Reader',format:'EPUB',chapters:[
{id:'title',title:'Title Page',paragraphs:['The Journey']},{id:'author',title:'A. Reader',paragraphs:['A. Reader']},
{id:'copyright',title:'Copyright',paragraphs:['COPYRIGHT_SENTINEL Copyright © 2025. All rights reserved.']},
{id:'dedication',title:'Dedication',paragraphs:['To my family.']},{id:'contents',title:'Contents',paragraphs:['Chapter 1 Chapter 2']},
{id:'heading',title:'Chapter 1',paragraphs:['One']},{id:'body',title:'第 7 节',paragraphs:['Mara promised to wait for Felix.', 'She shook her head.', 'UNREAD_SENTINEL']},
{id:'prologue',title:'Prologue',paragraphs:['A story begins here.']},
{id:'quoted',title:'Chapter 2',paragraphs:['The sign said copyright. Mara ignored it and opened the door.']}]};
const layout=bookLayout(imported);assert.deepEqual(layout.information.map(x=>x.index),[0,1,2,3,4]);assert.deepEqual(layout.sections.map(x=>x.index),[6,7,8]);assert.equal(layout.sections[0].title,'Chapter 1');
assert.deepEqual(bookLayout(annotateBook(imported)).kinds,layout.kinds);assert.deepEqual(bookLayout(annotateBook(imported)).sections,layout.sections);assert.equal(annotateBook(imported).chapters[6].paragraphs[0],imported.chapters[6].paragraphs[0]);
const appendix={...imported,chapters:imported.chapters.concat([{id:'promo',title:'第 10 节',paragraphs:["Keep reading for a chapter of the author's previous series…"]},{id:'excerpt',title:'第 11 节',paragraphs:['OTHER_BOOK_SENTINEL Another story begins.']},{id:'author',title:'第 12 节',paragraphs:['About the author','An author biography.']}])};
assert.doesNotMatch(JSON.stringify(contentParagraphs(appendix)),/OTHER_BOOK_SENTINEL|author biography/);assert.equal(bookLayout(appendix).sections.length,3);
const prefixRequest={task:'summary',bookId:imported.id,settings,cutoff:{chapter:6,paragraph:1}};
const prefix=prepareAnalysisMaterial(imported,prefixRequest);assert.deepEqual(prefix.paragraphs.map(p=>p.chapter),[6,6]);assert.doesNotMatch(JSON.stringify(prefix),/COPYRIGHT_SENTINEL|UNREAD_SENTINEL|family/);
assert.doesNotMatch(JSON.stringify(await buildContentIndex(imported)),/COPYRIGHT_SENTINEL/);
assert.throws(()=>prepareAnalysisMaterial(imported,{...prefixRequest,cutoff:{chapter:2,paragraph:0}}),/只有书籍信息/);
const freeQuestion={...prefixRequest,task:'question',question:'她为什么摇头？'};
assert.throws(()=>prepareAnalysisMaterial(imported,freeQuestion),/先选中/);
const selectedQuestion={...freeQuestion,cutoff:{chapter:8,paragraph:0},anchor:{start:{chapter:6,paragraph:1,offset:0},end:{chapter:6,paragraph:1,offset:19}}};
assert.deepEqual(prepareAnalysisMaterial(imported,selectedQuestion).selection.cutoff,{chapter:6,paragraph:1});
assert.throws(()=>prepareAnalysisMaterial(imported,{...freeQuestion,question:' '}),/填写/);
assert.throws(()=>prepareAnalysisMaterial(imported,{...freeQuestion,anchor:{start:{chapter:2,paragraph:0,offset:0},end:{chapter:2,paragraph:0,offset:10}}}),/正文/);
const {analysisRequestSchema}=await load('analysis-types');
const wholeRequest=analysisRequestSchema.parse({task:'summary',bookId:book.id,settings,summaryScope:'book',cutoff:{chapter:0,paragraph:0}});
const wholeMaterial=prepareAnalysisMaterial(book,wholeRequest);assert.match(JSON.stringify(wholeMaterial),/UNREAD_SENTINEL Mara later forgave/);assert.equal(wholeMaterial.scope,'book');
const chapterRequest=analysisRequestSchema.parse({...wholeRequest,summaryScope:'chapter',chapter:1,anchor:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:10}}});
const chapterMaterial=prepareAnalysisMaterial(book,chapterRequest);assert.deepEqual(chapterMaterial.paragraphs.map(p=>p.chapter),[1,1,1]);assert.doesNotMatch(JSON.stringify(chapterMaterial),/Mara later forgave|The station clock/);assert.match(JSON.stringify(chapterMaterial),/UNREAD_SENTINEL The umbrella/);
assert.throws(()=>prepareAnalysisMaterial(imported,{...wholeRequest,summaryScope:'chapter',chapter:2}),/正文章节/);
assert.throws(()=>prepareAnalysisMaterial(book,{...chapterRequest,chapter:99}),/正文章节/);
assert.equal(analysisRequestSchema.parse(prefixRequest).summaryScope,'read');
const oldSettings=structuredClone(settings);delete oldSettings.sentenceContext;assert.equal(analysisSettingsSchema.parse(oldSettings).sentenceContext,'nearby');
const index=await buildContentIndex(book),eligible=eligibleBlocks(index,selection.cutoff);assert.ok(index.blocks.some(b=>JSON.stringify(b).includes('UNREAD_SENTINEL')));assert.doesNotMatch(JSON.stringify(eligible),/UNREAD_SENTINEL/);
assert.equal(keywordRanking(eligible,'red umbrella')[0].block.parts[0].chapter,0);
function completion(payload){return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(payload)}}]});}
let retrievalCalls=[];
const queryFetch=async(url,init)=>{const body=JSON.parse(init.body);retrievalCalls.push(body);assert.doesNotMatch(JSON.stringify(body),/UNREAD_SENTINEL/);return completion({keywords:['Mara','Felix','umbrella','promise']});};
const retrieved=await retrievePrevious(index,selection,'她为什么摇头？',config,undefined,{fetcher:queryFetch});assert.equal(retrieved.method,'ai-keyword');assert.match(JSON.stringify(retrieved.paragraphs),/red umbrella/);assert.doesNotMatch(JSON.stringify(retrieved),/UNREAD_SENTINEL/);
const early=readSelection(book,{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:10}});const earlyResult=await retrievePrevious(index,early,'结局是什么？',config,undefined,{fetcher:queryFetch});assert.equal(earlyResult.paragraphs.length,0);assert.equal(retrievalCalls.length,1);
const fallback=await retrievePrevious(index,selection,undefined,config,undefined,{fetcher:async()=>{throw new Error('offline');}});assert.equal(fallback.method,'keyword');assert.doesNotMatch(JSON.stringify(fallback),/UNREAD_SENTINEL/);

function fakeChat(calls,alter){return async(url,init)=>{
  const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);calls.push(data);if(data.readerQuestion===undefined)assert.doesNotMatch(JSON.stringify(data),/UNREAD_SENTINEL/);
  const ids=data.requiredModuleIds,refs=data.paragraphs?.map(p=>p.id)||data.allowedReferences||data.relatedPassages?.map(p=>p.id)||[];
  const payload={primary:'结合给定原文的解释',modules:ids.map(id=>({id,items:[{text:'原文可以确认的内容',references:refs.length?[refs[0]]:[]}]}))};
  if(data.relatedPassages){payload.primaryReferences=refs.length?[refs[0]]:[];payload.contextExplanation='仅依据提供的前文理解句子，信息不足时说明。';}
  return completion(alter?alter(payload,data):payload);
};}
const previousRequest={...sentence,task:'question',question:'她为什么摇头？',settings:{...settings,sentenceContext:'previous'}};
let calls=[];const result=await analyzeDeepSeek(prepareAnalysisMaterial(book,previousRequest),previousRequest,config,undefined,fakeChat(calls),{retrieved});assert.match(result.primary,/解释/);assert.ok(result.evidence.some(p=>p.used&&p.chapter===0));assert.match(calls[0].context,/Felix arrived/);assert.equal(calls[0].readerQuestion,'她为什么摇头？');
await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(book,previousRequest),previousRequest,config,undefined,fakeChat([],p=>({...p,primaryReferences:['c3p1']})),{retrieved}),/范围之外/);
const noModules={...previousRequest,settings:{...previousRequest.settings,sentence:{grammar:false,tense:false,clauses:false,expressions:false}}};calls=[];const withoutGrammar=await analyzeDeepSeek(prepareAnalysisMaterial(book,noModules),noModules,config,undefined,fakeChat(calls),{retrieved});assert.deepEqual(withoutGrammar.modules,[]);assert.equal(withoutGrammar.title,'全书剧情问答');
calls=[];await analyzeDeepSeek(prepareAnalysisMaterial(book,previousRequest),previousRequest,config,undefined,fakeChat(calls,p=>{if(calls.length===1)delete p.primaryReferences;return p;}),{retrieved});assert.equal(calls.length,2);assert.deepEqual(calls[0].relatedPassages,calls[1].relatedPassages);

// Book/chapter scopes intentionally include their complete source, including
// unread paragraphs. Global questions are anchored to a selected sentence.
const noSummaryOptions={...settings,summary:{overview:false,characters:false,conflicts:false,questions:false}};
let scopeCalls=[];
const scopeFetch=async(url,init)=>{const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);scopeCalls.push(data);
  const refs=data.paragraphs.map(p=>p.id);assert.doesNotMatch(body.messages[0].content,/\$\{summaryRange\}/);
  return completion({primary:'范围内的内容概述',modules:data.requiredModuleIds.map(id=>({id,items:[{text:id==='characters'?'Mara：在本范围内出现的角色':'本范围的情节',references:[refs.at(-1)]}]}))});};
const wholeOutput=await analyzeDeepSeek(wholeMaterial,{...wholeRequest,settings:noSummaryOptions},config,undefined,scopeFetch);assert.equal(wholeOutput.title,'全局内容总结');assert.deepEqual(wholeOutput.modules.map(m=>m.label),[]);assert.match(JSON.stringify(scopeCalls),/Mara later forgave/);
scopeCalls=[];const chapterOutput=await analyzeDeepSeek(chapterMaterial,{...chapterRequest,settings:noSummaryOptions},config,undefined,scopeFetch);assert.equal(chapterOutput.title,'局部内容总结');assert.deepEqual(chapterOutput.modules.map(m=>m.label),[]);assert.doesNotMatch(JSON.stringify(scopeCalls),/Mara later forgave|The station clock/);
const {sampleBook}=await load('sample-book'),{analyzeDemo}=await load('analysis-demo');
for(const summaryScope of ['book','chapter']){const input=analysisRequestSchema.parse({task:'summary',bookId:sampleBook.id,summaryScope,chapter:1,settings:noSummaryOptions});const demo=analyzeDemo(prepareAnalysisMaterial(sampleBook,input),input);assert.deepEqual(demo.modules.map(m=>m.label),[]);assert.equal(demo.mode,'demo');}


// Global selected questions can retrieve later events, while nearby deep
// interpretation remains bounded to neighbouring paragraphs in this chapter.
const questionInput=analysisRequestSchema.parse({...previousRequest});
const globalMaterial=prepareAnalysisMaterial(book,questionInput);
assert.equal(globalMaterial.scope,'book');assert.match(globalMaterial.selection.context,/UNREAD_SENTINEL The umbrella/);
const allRetrieved=await retrievePrevious(index,globalMaterial.selection,questionInput.question,config,undefined,{scope:'book',fetcher:async()=>{throw new Error('Short books need no query expansion');}});
assert.equal(allRetrieved.method,'full-text');assert.match(JSON.stringify(allRetrieved),/Mara later forgave/);
const distantBook={...book,chapters:[book.chapters[0],{id:'long-middle',title:'Middle',paragraphs:['Other English words. '.repeat(1800)]},book.chapters[2]]},distantIndex=await buildContentIndex(distantBook);
const distant=await retrievePrevious(distantIndex,early,'后来如何？',config,undefined,{scope:'book',fetcher:queryFetch});assert.match(JSON.stringify(distant),/Mara later forgave/);

const depthInput=analysisRequestSchema.parse({...questionInput,task:'depth',question:undefined,depthScope:'nearby'}),depthMaterial=prepareAnalysisMaterial(book,depthInput);
assert.equal(depthMaterial.scope,'nearby');assert.doesNotMatch(JSON.stringify(depthMaterial),/Mara later forgave/);
let depthCalls=[];
const ordinary=await analyzeDeepSeek(depthMaterial,depthInput,config,undefined,async(url,init)=>{const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);depthCalls.push(data);assert.match(body.messages[0].content,/不能凭普通细节编造伏笔/);return completion({primary:'这句话写出她摇头的动作。',primaryReferences:['c2p2'],modules:[]});});
assert.equal(ordinary.title,'深度解读');assert.deepEqual(ordinary.modules,[]);assert.ok(ordinary.evidence.some(p=>p.used&&p.id==='c2p2'));
const literary=await analyzeDeepSeek(depthMaterial,depthInput,config,undefined,async()=>completion({primary:'她的动作表达了不满。',primaryReferences:['c2p1'],modules:[{id:'motivation',items:[{text:'前文写她失望，摇头可理解为不满。',references:['c2p1','c2p2']}]}]}));
assert.deepEqual(literary.modules.map(m=>m.label),['人物情感与动机']);
await assert.rejects(()=>analyzeDeepSeek(depthMaterial,depthInput,config,undefined,async()=>completion({primary:'编造伏笔',primaryReferences:['c3p1'],modules:[]})),/范围之外/);
const withRoles={...wholeRequest,settings:{...noSummaryOptions,summary:{...noSummaryOptions.summary,characters:true}}};
const roleOutput=await analyzeDeepSeek(wholeMaterial,withRoles,config,undefined,scopeFetch);assert.deepEqual(roleOutput.modules.map(m=>m.label),['角色关系']);assert.ok(roleOutput.primary.length<620);
const badLongSummary=async()=>completion({primary:'过长摘要'.repeat(200),modules:[]});await assert.rejects(()=>analyzeDeepSeek(wholeMaterial,{...wholeRequest,settings:noSummaryOptions},config,undefined,badLongSummary),/总结过长/);

// Move a long cutoff forwards: completed source blocks should be reused, while
// the changing tail is re-read. Moving backwards must not reuse the later tail.
const long={...book,id:'long',chapters:[{id:'long',title:'Long',paragraphs:Array.from({length:7},(_,i)=>`READ_${i} `+'English words. '.repeat(600)).concat('UNREAD_SENTINEL')}]};
const summary={task:'summary',bookId:long.id,mode:'deepseek',settings,cutoff:{chapter:0,paragraph:4}},saved=new Map();
const memory={get:async key=>saved.get(key)||null,save:async(key,payload)=>saved.set(key,structuredClone(payload))};
calls=[];const first=await analyzeDeepSeek(prepareAnalysisMaterial(long,summary),summary,config,undefined,fakeChat(calls),{summary:memory});assert.equal(first.summaryMemory.reused,0);assert.ok(first.summaryMemory.total>1);assert.equal(calls.length,first.summaryMemory.total+1);
const next={...summary,cutoff:{chapter:0,paragraph:5}};calls=[];const second=await analyzeDeepSeek(prepareAnalysisMaterial(long,next),next,config,undefined,fakeChat(calls),{summary:memory});assert.ok(second.summaryMemory.reused>=1);assert.ok(calls.length<second.summaryMemory.total+1);
const back={...summary,cutoff:{chapter:0,paragraph:3}};calls=[];await analyzeDeepSeek(prepareAnalysisMaterial(long,back),back,config,undefined,fakeChat(calls),{summary:memory});assert.doesNotMatch(JSON.stringify(calls),/READ_4|READ_5|UNREAD_SENTINEL/);
// A display-option change reuses the neutral notes and changes only the merge.
const changed={...next,settings:{...settings,detail:'detailed',summary:{overview:true,characters:false,conflicts:false,questions:false}}};calls=[];const third=await analyzeDeepSeek(prepareAnalysisMaterial(long,changed),changed,config,undefined,fakeChat(calls),{summary:memory});assert.equal(third.summaryMemory.reused,third.summaryMemory.total);assert.equal(calls.length,1);assert.deepEqual(third.modules.map(m=>m.label),['内容概述']);
saved.clear();calls=[];await analyzeDeepSeek(prepareAnalysisMaterial(long,summary),summary,config,undefined,fakeChat(calls),{summary:{get:async()=>({primary:'Bad cached note',modules:[{id:'overview',items:[{text:'Spoiler',references:['c99p1']}]}]}),save:memory.save}});assert.doesNotMatch(JSON.stringify(calls),/Bad cached note|Spoiler/);

// Full books exceed the old prefix cap. Many compact notes still require
// reduction; every leaf is processed and merge prompts stay bounded.
const large={...book,id:'whole-long',chapters:[{id:'whole',title:'A Long Book',paragraphs:Array.from({length:14},(_,i)=>`WHOLE_BOOK_PART_${i} `+'English words. '.repeat(1500))}]};
const largeRequest=analysisRequestSchema.parse({task:'summary',bookId:large.id,summaryScope:'book',settings:noSummaryOptions}),largeCalls=[],largeMemory=new Map();
const reduceFetch=async(url,init)=>{const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content),stage=body.messages[0].content.match(/阶段=(\w+)/)[1];largeCalls.push({stage,data});
  assert.ok(JSON.stringify(data).length<85000);const refs=data.paragraphs?.map(p=>p.id)||data.allowedReferences;
  const ids=data.requiredModuleIds;return completion({primary:'归纳这一组内容',modules:ids.map(id=>({id,items:Array.from({length:4},()=>({text:'笔记'.repeat(55),references:[refs.at(-1)]}))}))});};
const largeStore={get:async key=>largeMemory.get(key)||null,save:async(key,value)=>largeMemory.set(key,structuredClone(value))};
const largeOutput=await analyzeDeepSeek(prepareAnalysisMaterial(large,largeRequest),largeRequest,config,undefined,reduceFetch,{summary:largeStore});assert.equal(largeOutput.title,'全局内容总结');assert.ok(largeCalls.some(c=>c.stage==='reduce'));assert.match(JSON.stringify(largeCalls.filter(c=>c.stage==='partial')),/WHOLE_BOOK_PART_13/);assert.deepEqual(largeOutput.modules.map(m=>m.label),[]);
largeCalls.length=0;const repeatedLarge=await analyzeDeepSeek(prepareAnalysisMaterial(large,largeRequest),largeRequest,config,undefined,reduceFetch,{summary:largeStore});assert.equal(repeatedLarge.summaryMemory.reused,repeatedLarge.summaryMemory.total);assert.equal(largeCalls.length,1);assert.equal(largeCalls[0].stage,'merge');

// The optional vector backend is exercised with a deterministic mock. No real
// embedding service or credentials are implied by this test.
const vectors={version:1,fingerprint:index.fingerprint,vectors:{}},vectorCalls=[];
const mixedFetch=async(url,init)=>{if(url.includes('deepseek'))return queryFetch(url,init);const body=JSON.parse(init.body);vectorCalls.push(body);assert.doesNotMatch(JSON.stringify(body),/UNREAD_SENTINEL/);return Response.json({data:body.input.map((text,index)=>({index,embedding:text.includes('umbrella')?[1,0,0]:[0,1,0]}))});};
const hybrid=await retrievePrevious(index,selection,'她为什么摇头？',config,undefined,{fetcher:mixedFetch,embedding:{url:'https://embedding.example/embeddings',key:'fixture',model:'fixture'},vectors:{get:async()=>vectors,save:async(_,value)=>Object.assign(vectors,value)}});assert.equal(hybrid.method,'hybrid');assert.ok(vectorCalls.length>=2);assert.doesNotMatch(JSON.stringify(hybrid),/UNREAD_SENTINEL/);
await assert.rejects(()=>embedTexts({url:'https://embedding.example/embeddings',key:'fixture',model:'fixture'},['one','two'],undefined,async()=>Response.json({data:[{index:0,embedding:[1,0]},{index:0,embedding:[0,1]}]})),/向量接口/);
const abort=new AbortController();abort.abort();await assert.rejects(()=>retrievePrevious(index,selection,undefined,config,abort.signal,{fetcher:async()=>{throw new Error('aborted');}}),/取消/);
console.log('PASS: neighbouring source context, exact selection and zero-offset boundaries, whole-book/current-chapter source isolation, compact summaries, optional character relations, nearby/global depth and demo scopes, old settings migration, grouped frontmatter without coordinate changes, body-only summary/index and selection-required global questions, cutoff-cropped retrieval, query fallback, evidence validation, incremental summary reuse/rewind/options, corrupt-note rejection, optional hybrid vectors and cancellation.');

// Automatic depth routing uses the selected sentence and neighbours, preserving
// cancellation and retaining a whole-book fallback if the planner is unavailable.
const autoInput=analysisRequestSchema.parse({...questionInput,task:'depth',question:undefined});
assert.equal(autoInput.depthScope,'auto');assert.equal(prepareAnalysisMaterial(book,autoInput).scope,'auto');
assert.doesNotMatch(prepareAnalysisMaterial(book,autoInput).range,/附近上下文|全书关联/);
for(const needsBook of [false,true]){
  const route=await chooseDepthScope(depthMaterial.selection,config,undefined,async(url,init)=>{
    const request=JSON.parse(init.body),data=JSON.parse(request.messages[1].content);
    assert.equal(data.selection,'She shook her head.');assert.match(data.context,/Felix arrived/);
    assert.doesNotMatch(data.context,/Mara later forgave/);return completion({needsBook});
  });assert.equal(route,needsBook?'book':'nearby');
}
assert.equal(await chooseDepthScope(depthMaterial.selection,config,undefined,async()=>completion({unexpected:true})),'book');
assert.equal(await chooseDepthScope(depthMaterial.selection,config,undefined,async()=>{throw new Error('offline');}),'book');
const depthAbort=new AbortController();depthAbort.abort();await assert.rejects(()=>chooseDepthScope(depthMaterial.selection,config,depthAbort.signal,async()=>{throw new Error('cancelled');}));

// Dictionary records carry one form/word per item. Learners see the lemma
// before an English POS abbreviation, and identical past forms remain separate.
const wordSettings={...settings,word:{form:true,reason:true,inflections:true,synonyms:true,antonyms:true}};
const wordInput=analysisRequestSchema.parse({task:'word',bookId:sampleBook.id,word:'holding',mode:'deepseek',settings:wordSettings});
const wordPayload={primary:'拿着；握着',modules:[
  {id:'antonyms',items:[{text:'release v. 松开',references:[],entry:{headword:'release',pos:'v.',gloss:'松开'}},{text:'let go of v. 放开',references:[],entry:{headword:'let go of',pos:'v.',gloss:'放开'}}]},
  {id:'synonyms',items:[{text:'grasp v. 紧握',references:[],entry:{headword:'grasp',pos:'v.',gloss:'紧握'}}]},
  {id:'inflections',items:[{text:'held 过去式',references:[],entry:{headword:'held',label:'过去式'}},{text:'held 过去分词',references:[],entry:{headword:'held',label:'过去分词'}}]},
  {id:'reason',items:[{text:'没有原文时给出通用释义。',references:[]}]},
  {id:'form',items:[{text:'hold v.',references:[],entry:{headword:'hold',pos:'v.'}}]},
]};
const wordResult=await analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,wordInput),wordInput,config,undefined,async()=>completion(wordPayload));
assert.equal(wordResult.modules[0].label,'原形与词性');assert.deepEqual(wordResult.modules[0].items[0].entry,{headword:'hold',pos:'v.'});
assert.deepEqual(wordResult.modules.find(m=>m.label==='反义词').items.map(i=>i.entry.headword),['release','let go of']);
assert.deepEqual(wordResult.modules.find(m=>m.label==='单词变形').items.map(i=>i.entry.label),['过去式','过去分词']);
for(const badEntry of [{headword:'hold',pos:'动词'},{headword:'release / drop',pos:'v.'},{headword:'hold'}]){
  const bad=structuredClone(wordPayload);bad.modules.find(m=>m.id==='form').items[0].entry=badEntry;
  await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,wordInput),wordInput,config,undefined,async()=>completion(bad)),/格式不完整|条目|原形与词性|headword/);
}
const wrongForm=structuredClone(wordPayload);wrongForm.modules.find(m=>m.id==='inflections').items[0].entry.headword='hold';
await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,wordInput),wordInput,config,undefined,async()=>completion(wrongForm)),/实际拼写/);
const holdingOffset=sampleBook.chapters[0].paragraphs[0].indexOf('holding'),demoWordInput={...wordInput,mode:'demo',anchor:{start:{chapter:0,paragraph:0,offset:holdingOffset},end:{chapter:0,paragraph:0,offset:holdingOffset+7}}};
const demoWords=analyzeDemo(prepareAnalysisMaterial(sampleBook,demoWordInput),demoWordInput);
assert.equal(demoWords.modules[0].items[0].entry.headword,'hold');assert.equal(demoWords.modules[0].items[0].entry.pos,'v.');
assert.equal(demoWords.modules.find(m=>m.label==='反义词').items.length,2);
console.log('PASS: automatic depth scope decisions/fallback/cancellation and structured dictionary entries, English POS validation, separated inflections/antonyms and demo formatting.');

// Phrases share the sentence task while returning their own meaning and only
// enabled, applicable modules. Exact source anchors remain authoritative.
function sampleExpression(text,options=settings){const paragraph=sampleBook.chapters[0].paragraphs[0],offset=paragraph.toLowerCase().indexOf(text.toLowerCase());assert.ok(offset>=0);return analysisRequestSchema.parse({task:'sentence',bookId:sampleBook.id,mode:'deepseek',settings:options,anchor:{start:{chapter:0,paragraph:0,offset},end:{chapter:0,paragraph:0,offset:offset+text.length}}});}
const allExpressionSettings={...settings,sentence:{grammar:true,tense:true,clauses:true,expressions:true}};
const phraseInput=sampleExpression('on the bank of the river',allExpressionSettings),phraseMaterial=prepareAnalysisMaterial(sampleBook,phraseInput);
let phraseCalls=0;
const phraseFetch=async(url,init)=>{const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);phraseCalls++;
 assert.equal(data.selectedText,'on the bank of the river');assert.deepEqual(data.requiredModuleIds,['grammar','tense','clauses','expressions']);assert.equal('optionalModuleIds' in data,false);assert.match(body.messages[0].content,/名词、介词、非谓语短语可 items=\[\]/);
 return completion({selectionKind:'phrase',primary:'在河岸上',modules:[{id:'grammar',items:[{text:'介词短语，在原句中说明站立的位置。',references:[]}]},{id:'tense',items:[]},{id:'clauses',items:[]},{id:'expressions',items:[{text:'on the bank of…：在……岸边。',references:[]}]}]});};
const phraseOutput=await analyzeDeepSeek(phraseMaterial,phraseInput,config,undefined,phraseFetch);
assert.equal(phraseOutput.title,'所选短语的意思');assert.equal(phraseOutput.selectionKind,'phrase');assert.deepEqual(phraseOutput.modules.map(m=>m.label),['语法结构','重点表达']);assert.equal(phraseCalls,1);
const noExpressionInput=sampleExpression('holding a letter',{...settings,sentence:{grammar:false,tense:false,clauses:false,expressions:false}});
const none=await analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,noExpressionInput),noExpressionInput,config,undefined,async()=>completion({selectionKind:'phrase',primary:'手里拿着一封信',modules:[]}));assert.deepEqual(none.modules,[]);
await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,noExpressionInput),noExpressionInput,config,undefined,async()=>completion({selectionKind:'phrase',primary:'拿着信',modules:[{id:'tense',items:[{text:'不应输出未勾选模块',references:[]}]}]})),/输出选项/);
let classificationAttempts=0;const classified=await analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,noExpressionInput),noExpressionInput,config,undefined,async()=>{classificationAttempts++;return completion({...(classificationAttempts>1?{selectionKind:'phrase'}:{}),primary:'在河岸上',modules:[]});});assert.equal(classificationAttempts,2);assert.equal(classified.selectionKind,'phrase');
const completeInput=sampleExpression('Mara stood on the bank of the river, holding a letter she had promised not to open.',allExpressionSettings);
const completePayload={selectionKind:'sentence',primary:'玛拉站在河岸上，拿着一封她答应不拆开的信。',modules:[{id:'grammar',items:[{text:'主干 Mara stood；holding 为伴随动作。',references:[]}]},{id:'tense',items:[{text:'stood 为过去式；had promised 为过去完成时。',references:[]}]},{id:'clauses',items:[{text:'she had promised not to open 为省略关系代词的定语从句，修饰 a letter。',references:[]}]},{id:'expressions',items:[{text:'promise not to do something：答应不做某事。',references:[]}]}]};
const completeMaterial=prepareAnalysisMaterial(sampleBook,completeInput);
const complete=await analyzeDeepSeek(completeMaterial,completeInput,config,undefined,async()=>completion({...completePayload,modules:[...completePayload.modules].reverse()}));assert.equal(complete.selectionKind,'sentence');assert.equal(complete.title,'所选句子的意思');assert.deepEqual(complete.modules.map(m=>m.label),['语法结构','时态','从句关系','重点表达'],'Checked modules display in reading order even when a provider returns them reversed');
// A grammar-only Qwen answer used to pass validation even with every option
// checked. Missing sections now trigger one bounded repair before persistence.
let missingModuleAttempts=0;
const repairedSentence=await analyzeDeepSeek(completeMaterial,completeInput,config,undefined,async(_url,init)=>{
 const data=JSON.parse(JSON.parse(init.body).messages[1].content);missingModuleAttempts++;
 assert.deepEqual(data.requiredModuleIds,['grammar','tense','clauses','expressions']);assert.equal(data.selectedText,completeMaterial.selection.text);
 if(missingModuleAttempts===1){assert.equal(data.formatCorrection,undefined);return completion({...completePayload,modules:completePayload.modules.slice(0,1)});}
 assert.match(data.formatCorrection,/tense|clauses|expressions|模块/);return completion(completePayload);
});
assert.equal(missingModuleAttempts,2);assert.equal(repairedSentence.modules.length,4);
for(const [problem,payload] of [
 ['empty grammar',{...completePayload,modules:completePayload.modules.map(m=>m.id==='grammar'?{...m,items:[]}:m)}],
 ['empty finite-sentence tense',{...completePayload,modules:completePayload.modules.map(m=>m.id==='tense'?{...m,items:[]}:m)}],
 ['missing finite-sentence tense',{...completePayload,modules:completePayload.modules.filter(m=>m.id!=='tense')}],
 ['duplicate checked module',{...completePayload,modules:[...completePayload.modules,completePayload.modules[0]]}],
]){
 let attempts=0;await assert.rejects(()=>analyzeDeepSeek(completeMaterial,completeInput,config,undefined,async()=>{attempts++;return completion(payload);}),error=>error.status===502,problem);assert.equal(attempts,2,`${problem} must repair once and never succeed as an incomplete analysis`);
}
const onlyGrammarInput=sampleExpression('on the bank of the river',{...settings,sentence:{grammar:true,tense:false,clauses:false,expressions:false}});
const onlyGrammar=await analyzeDeepSeek(prepareAnalysisMaterial(sampleBook,onlyGrammarInput),onlyGrammarInput,config,undefined,async(_url,init)=>{
 const data=JSON.parse(JSON.parse(init.body).messages[1].content);assert.deepEqual(data.requiredModuleIds,['grammar']);assert.equal('optionalModuleIds' in data,false);
 return completion({selectionKind:'phrase',primary:'在河岸上',modules:[{id:'grammar',items:[{text:'地点介词短语。',references:[]}]}]});
});assert.deepEqual(onlyGrammar.modules.map(m=>m.label),['语法结构'],'Unchecked modules are neither requested nor displayed');
const paragraphText='“I think I know what happened,” Mara said. “You had already caught him. Why did you let him go?”';
const paragraphBook={id:'selected-dialogue',title:'Dialogue fixture',author:'QA',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:[paragraphText]}]};
const paragraphInput=analysisRequestSchema.parse({task:'sentence',bookId:paragraphBook.id,mode:'deepseek',settings:allExpressionSettings,anchor:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:paragraphText.length}}});
const paragraphTranslation='“我想我知道发生了什么，”玛拉说。“你已经抓住他了。你为什么又放他走？”';let paragraphCalls=0;
const paragraphResult=await analyzeDeepSeek(prepareAnalysisMaterial(paragraphBook,paragraphInput),paragraphInput,config,undefined,async(_url,init)=>{
 paragraphCalls++;const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);assert.equal(data.selectedText,paragraphText,'The selected paragraph reaches the provider in full, including later dialogue and reporting text');
 assert.deepEqual(data.requiredModuleIds,['grammar','tense','clauses','expressions']);assert.match(body.messages[0].content,/完整|全部/);
 return completion({selectionKind:'sentence',primary:paragraphTranslation,modules:[{id:'grammar',items:[{text:'选文包含陈述句、引述语和 why 疑问句。',references:[]}]},{id:'tense',items:[{text:'think 为一般现在时，said 为一般过去时，had caught 为过去完成时。',references:[]}]},{id:'clauses',items:[{text:'what happened 为宾语从句。',references:[]}]},{id:'expressions',items:[{text:'let someone go：让某人离开。',references:[]}]}]});
});assert.equal(paragraphCalls,1);assert.equal(paragraphResult.primary,paragraphTranslation,'Full multi-sentence translation is retained, rather than reduced to the first sentence');assert.equal(paragraphResult.modules.length,4);
for(const text of ['on the bank of the river','holding a letter','the morning light','had promised']){
 const input=sampleExpression(text,allExpressionSettings),demo=analyzeDemo(prepareAnalysisMaterial(sampleBook,input),input);assert.equal(demo.selectionKind,'phrase');assert.equal(demo.source.toLowerCase(),text.toLowerCase());
 if(text==='had promised')assert.ok(demo.modules.some(m=>m.label==='时态'));else assert.ok(demo.modules.every(m=>m.label!=='时态'&&m.label!=='从句关系'));
}
console.log('PASS: phrase/source selection, complete checked-module contract, missing/empty-module bounded repairs, hidden inapplicable phrase sections, unchecked exclusions, complete dialogue source/translation, module ordering, classification retry and authored phrase demos.');
