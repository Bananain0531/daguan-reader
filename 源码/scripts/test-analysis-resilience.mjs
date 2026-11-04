import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
const output=path.resolve('.sites-runtime/analysis-resilience-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-content','sample-book','analysis-types','word-lexeme','analysis-material','content-index','embedding-client','context-retrieval','deepseek-client','plot-conversation','deepseek-analysis','summary-progress','analysis-evidence','ai-usage','ai-endpoint','ai-provider-presets']){
 const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");fs.writeFileSync(path.join(output,`${name}.mjs`),code);
}
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={};');
const load=name=>import(pathToFileURL(path.join(output,`${name}.mjs`)));
const {defaultAnalysisSettings,analysisRequestSchema,analysisResultSchema}=await load('analysis-types');
const {prepareAnalysisMaterial}=await load('analysis-material'),{analyzeDeepSeek,finishSummaryNotes}=await load('deepseek-analysis');
const {displayEvidence,evidenceExcerpt,strongestDepthEvidence}=await load('analysis-evidence');
const config={key:'fixture-only',model:'deepseek-flash'},settings={...defaultAnalysisSettings,detail:'detailed'};
const book={id:'resilience',title:'The Promise',author:'QA',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:['Mara lent Felix the red umbrella.','Felix arrived without it.','She shook her head.','Felix finally returned the repaired umbrella.']}]};
const anchor={start:{chapter:0,paragraph:2,offset:0},end:{chapter:0,paragraph:2,offset:19}};
const depth=analysisRequestSchema.parse({task:'depth',bookId:book.id,mode:'deepseek',settings,anchor,depthScope:'nearby'}),material=prepareAnalysisMaterial(book,depth);
const completion=(value,finish='stop')=>Response.json({choices:[{finish_reason:finish,message:{content:typeof value==='string'?value:JSON.stringify(value)}}]});
const valid={primary:'她摇头表达否定，具体原因不能确定。',primaryReferences:['c1p3'],modules:[]};
// A full regeneration repairs both truncated and malformed inner JSON; it
// never joins partial text and increases the token budget only for truncation.
for(const kind of ['length','json','schema']){
 let calls=0,firstTokens;
 const result=await analyzeDeepSeek(material,depth,config,undefined,async(url,init)=>{
  const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);calls++;
  if(calls===1){firstTokens=body.max_tokens;return kind==='length'?completion('{"primary":"unfinished','length'):kind==='json'?completion('{"primary":'):completion({primary:'她摇头。',modules:[]});}
  assert.ok(data.formatCorrection);assert.match(data.formatCorrection,/primaryReferences/);
  assert.equal(body.max_tokens,kind==='length'?8000:firstTokens);
  return completion({...valid,title:'harmless model metadata',modules:[]});
 });assert.equal(calls,2);assert.equal(result.primary,valid.primary);assert.ok(analysisResultSchema.safeParse(result).success);
}
// Ignore harmless redundant metadata, while still validating IDs and facts'
// source boundaries. A wrong ID gets one correction, never a wider range.
let outsideCalls=0;
await assert.rejects(()=>analyzeDeepSeek(material,depth,config,undefined,async()=>{outsideCalls++;return completion({...valid,primaryReferences:['c99p1']});}),/范围之外/);assert.equal(outsideCalls,2);
let correctionCalls=0,firstAllowed;
const corrected=await analyzeDeepSeek(material,depth,config,undefined,async(url,init)=>{
 const data=JSON.parse(JSON.parse(init.body).messages[1].content);correctionCalls++;
 if(correctionCalls===1){firstAllowed=data.allowedReferenceIds;return completion({...valid,primaryReferences:['c99p1']});}
 assert.deepEqual(data.allowedReferenceIds,firstAllowed);assert.ok(data.formatCorrection);
 return completion({...valid,primaryReferences:[' [C1P3] ','c1p3']});
});assert.equal(correctionCalls,2);assert.equal(corrected.evidence.filter(x=>x.used).length,1);
const wordSettings={...settings,word:{form:true,inflections:false,synonyms:false,antonyms:false,reason:false}};
const wordOffset=book.chapters[0].paragraphs[0].indexOf('umbrella');
const word=analysisRequestSchema.parse({task:'word',bookId:book.id,mode:'deepseek',settings:wordSettings,word:'umbrella',anchor:{start:{chapter:0,paragraph:0,offset:wordOffset},end:{chapter:0,paragraph:0,offset:wordOffset+8}}});
let wordCalls=0;
const wordResult=await analyzeDeepSeek(prepareAnalysisMaterial(book,word),word,config,undefined,async(url,init)=>{
 wordCalls++;const data=JSON.parse(JSON.parse(init.body).messages[1].content);
 assert.equal(data.allowedReferenceIds,undefined);
 return completion({primary:'雨伞',primaryReferences:['c99p99'],modules:[{id:'form',items:[{text:'umbrella n. 雨伞',entry:{headword:'umbrella',pos:'n.',gloss:'雨伞'},references:['c88p77']}]}]});
});assert.equal(wordCalls,1);assert.equal(wordResult.primary,'雨伞');assert.equal(wordResult.modules[0].items[0].citation,undefined);assert.equal(wordResult.evidence,undefined);
const shortSummary=analysisRequestSchema.parse({task:'summary',bookId:book.id,mode:'deepseek',settings:{...settings,summary:{overview:false,characters:false,conflicts:false,questions:false}},summaryScope:'book'});
let summaryCorrections=0,summaryAllowed;
const fixedSummary=await analyzeDeepSeek(prepareAnalysisMaterial(book,shortSummary),shortSummary,config,undefined,async(url,init)=>{
 const data=JSON.parse(JSON.parse(init.body).messages[1].content);summaryCorrections++;
 if(summaryCorrections===1){summaryAllowed=data.allowedReferenceIds;return completion({primary:'Mara 与 Felix 围绕雨伞的归还经历等待与回应。',primaryReferences:['c99p1'],modules:[]});}
 assert.deepEqual(data.allowedReferenceIds,summaryAllowed);assert.ok(data.formatCorrection);
 return completion({primary:'Mara 与 Felix 围绕雨伞的归还经历等待与回应。',primaryReferences:['[C1P4]'],modules:[]});
});assert.equal(summaryCorrections,2);assert.equal(fixedSummary.task,'summary');
// A final summary with no optional modules must not fail just because the
// model repeats an intermediate note. Required character content still needs
// a bounded correction, and retained citations stay inside the actual range.
let echoedCalls=0;
const echoedSummary=await analyzeDeepSeek(prepareAnalysisMaterial(book,shortSummary),shortSummary,config,undefined,async(url,init)=>{
 echoedCalls++;const body=JSON.parse(init.body);assert.match(body.messages[0].content,/"modules":\[\]/);
 return completion({primary:'两人因雨伞的归还恢复信任。',modules:[{id:'overview',items:[{text:'中间事件笔记。',references:['c99p1']}]}]});
});assert.equal(echoedCalls,1);assert.deepEqual(echoedSummary.modules,[]);
const rolesSummary={...shortSummary,settings:{...shortSummary.settings,summary:{...shortSummary.settings.summary,characters:true}}};let roleCalls=0;
const roleResult=await analyzeDeepSeek(prepareAnalysisMaterial(book,rolesSummary),rolesSummary,config,undefined,async(url,init)=>{
 const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);roleCalls++;assert.deepEqual(data.requiredModuleIds,['characters']);
 if(roleCalls===1)return completion({primary:'两人恢复信任。',modules:[]});
 assert.match(data.formatCorrection,/characters/);assert.match(data.formatCorrection,/items=\[\]/);
 return completion({primary:'两人恢复信任。',modules:[{id:'characters',items:[{text:'Mara 与 Felix 由等待转向信任。',references:['c1p4']}]}]});
});assert.equal(roleCalls,2);assert.equal(roleResult.modules[0].label,'角色关系');
let missingRoleCalls=0;await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(book,rolesSummary),rolesSummary,config,undefined,async()=>{missingRoleCalls++;return completion({primary:'故事结束。',modules:[]});}),/缺少模块 characters/);assert.equal(missingRoleCalls,2);
// Valid overlong drafts are condensed without rereading a whole chapter. A
// second verbose draft receives one last bounded edit, preserving the ending.
const chapterSummary={...shortSummary,summaryScope:'chapter',chapter:0};let condensedCalls=0;
const verbose={primary:'Mara 等待 Felix 归还雨伞。'.repeat(60)+'最后 Felix 归还了修好的雨伞。',primaryReferences:['c1p1','c1p4'],modules:[]};
const concise=await analyzeDeepSeek(prepareAnalysisMaterial(book,chapterSummary),chapterSummary,config,undefined,async(_url,init)=>{
 const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);condensedCalls++;
 if(condensedCalls===1){assert.ok(data.paragraphs);return completion(verbose);}
 assert.ok(data.summaryToCondense);assert.equal(data.paragraphs,undefined);assert.equal(data.orderedNotes,undefined);assert.deepEqual(data.allowedReferenceIds,['c1p1','c1p4']);assert.equal(body.max_tokens,1500);assert.match(body.messages[0].content,/不机械截断/);
 assert.equal(data.summaryLimits.previousPrimaryCharacters,verbose.primary.length);assert.equal(data.summaryLimits.countEnglishSpacesAndPunctuation,true);assert.equal(data.summaryLimits.primaryTargetCharacters,condensedCalls===2?160:100);assert.match(body.messages[0].content,/英文字母、空格、标点/);
 assert.match(body.messages[0].content,/中文摘要编辑/);assert.doesNotMatch(body.messages[0].content,/英文词语保留/);
 return completion(condensedCalls===2?verbose:{primary:'Mara 等待 Felix 履行承诺，最终收到了他归还的修好雨伞。',primaryReferences:['c1p4'],modules:[]});
});assert.equal(condensedCalls,3);assert.match(concise.primary,/最终.*归还/);assert.ok(concise.primary.length<360);
let foreverVerbose=0;await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(book,chapterSummary),chapterSummary,config,undefined,async()=>{foreverVerbose++;return completion(verbose);}),/总结过长/);assert.equal(foreverVerbose,3,'Condensation remains bounded');
let verboseRoleCalls=0;const editedRoles=await analyzeDeepSeek(prepareAnalysisMaterial(book,{...chapterSummary,settings:rolesSummary.settings}),{...chapterSummary,settings:rolesSummary.settings},config,undefined,async(_url,init)=>{
 verboseRoleCalls++;if(verboseRoleCalls===1)return completion({primary:'两人恢复信任。',modules:[{id:'characters',items:Array.from({length:8},()=>({text:'Mara 与 Felix 因归还雨伞而恢复信任。',references:['c1p4']}))}]});const data=JSON.parse(JSON.parse(init.body).messages[1].content);assert.deepEqual(data.requiredModuleIds,['characters']);assert.ok(data.summaryToCondense);return completion({primary:'两人恢复信任。',modules:[{id:'characters',items:[{text:'Mara 与 Felix：履行承诺后恢复信任。',references:['c1p4']}]}]});
});assert.equal(verboseRoleCalls,2);assert.equal(editedRoles.modules[0].items.length,1);
let condensedOutside=0;await assert.rejects(()=>analyzeDeepSeek(prepareAnalysisMaterial(book,chapterSummary),chapterSummary,config,undefined,async()=>{condensedOutside++;return completion(condensedOutside===1?verbose:{primary:'这是另一段的事情。',primaryReferences:['c1p2'],modules:[]});}),/范围之外/);assert.equal(condensedOutside,3);
let compactTokens=0;await analyzeDeepSeek(prepareAnalysisMaterial(book,chapterSummary),chapterSummary,config,undefined,async(_url,init)=>{compactTokens++;const body=JSON.parse(init.body);if(compactTokens===1)return completion(verbose);if(compactTokens===2){assert.equal(body.max_tokens,1500);return completion('{','length');}assert.equal(body.max_tokens,3000);return completion({primary:'Mara 最终收到了 Felix 归还的修好雨伞。',primaryReferences:['c1p4'],modules:[]});});assert.equal(compactTokens,3);
const previousFetch=globalThis.fetch;let finalNoteCalls=0;globalThis.fetch=async(_url,init)=>{finalNoteCalls++;const data=JSON.parse(JSON.parse(init.body).messages[1].content);if(finalNoteCalls===1){assert.ok(data.orderedNotes);return completion(verbose);}assert.equal(data.orderedNotes,undefined);assert.ok(data.summaryToCondense);return completion({primary:'Mara 最终收到了修好的雨伞，两人恢复信任。',primaryReferences:['c1p4'],modules:[]});};
try{const merged=await finishSummaryNotes(chapterSummary,config,[{primary:'等待承诺兑现，最终雨伞归还。',primaryReferences:['c1p1','c1p4'],modules:[]}],'当前章节 · One');assert.match(merged.primary,/最终/);assert.equal(finalNoteCalls,2);}finally{globalThis.fetch=previousFetch;}
for(const status of [401,402,429]){
 let calls=0;await assert.rejects(()=>analyzeDeepSeek(material,depth,config,undefined,async()=>{calls++;return new Response('',{status});}));assert.equal(calls,1);
}
let brokenCalls=0;await assert.rejects(()=>analyzeDeepSeek(material,depth,config,undefined,async()=>{brokenCalls++;return completion('{','length');}));assert.equal(brokenCalls,2,'Retry is bounded');
let networkCalls=0;await assert.rejects(()=>analyzeDeepSeek(material,depth,config,undefined,async()=>{networkCalls++;throw new Error('network unavailable');}));assert.equal(networkCalls,1);
const cancelled=new AbortController();cancelled.abort();let cancelledCalls=0;await assert.rejects(()=>analyzeDeepSeek(material,depth,config,cancelled.signal,async()=>{cancelledCalls++;return completion(valid);}));assert.equal(cancelledCalls,0);

// Whole-book summaries exercise multiple independent leaves plus the merge,
// including a truncated leaf, a truncated merge, concise notes and reuse.
const long={...book,chapters:[{id:'long',title:'One',paragraphs:Array.from({length:10},(_,i)=>`${i}: Mara waited for Felix. `.repeat(250))}]};
const summary=analysisRequestSchema.parse({task:'summary',bookId:book.id,mode:'deepseek',settings,summaryScope:'book'}),summaryMaterial=prepareAnalysisMaterial(long,summary);
const memory=new Map(),attempts=new Map();let leafCount=0,mergeCount=0;
const fetcher=async(url,init)=>{
 const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content),isLeaf=!!data.paragraphs;
 const key=isLeaf?data.paragraphs[0].id:'merge',attempt=(attempts.get(key)||0)+1;attempts.set(key,attempt);
 if(isLeaf){leafCount++;assert.match(body.messages[0].content,/1600/);assert.match(body.messages[0].content,/解释应简洁/);if(attempt===1&&key==='c1p1')return completion('{','length');
  return completion({primary:'Mara 等待 Felix，随后两人围绕承诺产生变化。',modules:data.requiredModuleIds.map(id=>({id,items:id==='overview'?[{text:'Mara 等待承诺兑现。',references:[data.paragraphs[0].id]}]:[]}))});}
 mergeCount++;if(mergeCount===1)return completion('{','length');
 assert.ok(data.orderedNotes.every(note=>note.primary.length<=600));
 return completion({primary:'Mara 等待 Felix，故事围绕承诺与回应展开。',modules:[]});
};
const resources={summary:{get:async key=>memory.get(key)||null,save:async(key,value)=>memory.set(key,value)}};
const summarized=await analyzeDeepSeek(summaryMaterial,summary,config,undefined,fetcher,resources);assert.ok(summarized.summaryMemory.total>1);assert.equal(summarized.modules.length,0);assert.equal(summarized.summaryMemory.reused,0);assert.equal(mergeCount,2);
const leaves=leafCount;const reused=await analyzeDeepSeek(summaryMaterial,summary,config,undefined,fetcher,resources);assert.equal(leafCount,leaves);assert.equal(reused.summaryMemory.reused,reused.summaryMemory.total);

const entries=Array.from({length:8},(_,i)=>({id:`c1p${i+1}`,chapter:0,paragraph:i,text:`Original ${i}`,used:i<5}));
const ranked=strongestDepthEvidence(entries,['c1p4','c1p4'],['c1p1','c1p1','c1p3','c1p3','c1p3']);assert.deepEqual(ranked.map(x=>x.id),['c1p4','c1p3','c1p1']);
assert.equal(displayEvidence({task:'depth',evidence:entries}).length,3);assert.ok(displayEvidence({task:'depth',evidence:entries}).every(x=>x.used));
const longQuote='ordinary '.repeat(150)+'distinctive umbrella promise '+'ordinary '.repeat(150),excerpt=evidenceExcerpt(longQuote,'umbrella promise');assert.ok(excerpt.length<=702);assert.match(excerpt,/umbrella promise/);assert.ok(longQuote.includes(excerpt.replace(/^…|…$/g,'')),'Displayed quote is an exact source substring');
console.log('PASS: truncated/schema/malformed JSON recovery, retry bounds, quota/network/source safeguards, long-book note limits/cache, and top-three original evidence.');
