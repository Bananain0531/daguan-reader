import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
const output=path.resolve('.sites-runtime/spoiler-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-content','sample-book','analysis-types','word-lexeme','analysis-material','content-index','embedding-client','context-retrieval','deepseek-client','plot-conversation','deepseek-analysis','summary-progress','analysis-evidence','ai-usage','ai-endpoint','ai-provider-presets']){
  const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");
  fs.writeFileSync(path.join(output,`${name}.mjs`),code);
}
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={};');
const load=name=>import(pathToFileURL(path.join(output,`${name}.mjs`)));
const {defaultAnalysisSettings,analysisSettingsSchema,analysisRequestSchema}=await load('analysis-types');
const {bookThroughSelection,prepareAnalysisMaterial}=await load('analysis-material');
const {buildContentIndex}=await load('content-index'),{retrievePrevious}=await load('context-retrieval'),{analyzeDeepSeek}=await load('deepseek-analysis');
const book={id:'spoiler-test',title:'The Promise',author:'QA',format:'TXT',chapters:[
 {id:'one',title:'One',paragraphs:['Mara gave Felix a red umbrella and he promised to return it.']},
 {id:'two',title:'Two',paragraphs:['Felix returned empty-handed.','She shook her head. SAME_PARAGRAPH_FUTURE Mara revealed that Felix was her brother.','NEXT_PARAGRAPH_FUTURE The umbrella burned.']},
 {id:'three',title:'Three',paragraphs:['NEXT_CHAPTER_FUTURE Felix returned the repaired umbrella.']},
]};
const anchor={start:{chapter:1,paragraph:1,offset:0},end:{chapter:1,paragraph:1,offset:19}};
const settings={...defaultAnalysisSettings,spoilerFree:true},config={key:'fixture-only',model:'deepseek-flash'};
assert.equal(analysisSettingsSchema.parse({...defaultAnalysisSettings,spoilerFree:undefined}).spoilerFree,false,'Old settings remain compatible');
const completion=payload=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(payload)}}]});
for(const task of ['question','depth']){
 const input=analysisRequestSchema.parse({bookId:book.id,task,mode:'deepseek',settings,anchor,question:task==='question'?'她是不是他的姐姐？':undefined});
 const bounded=bookThroughSelection(book,anchor),material=prepareAnalysisMaterial(book,input);
 assert.equal(material.scope,'read');assert.doesNotMatch(JSON.stringify(bounded),/FUTURE/);assert.doesNotMatch(JSON.stringify(material),/FUTURE/);assert.equal(material.selection.text,'She shook her head.');
 const index=await buildContentIndex(bounded);assert.doesNotMatch(JSON.stringify(index),/FUTURE/);
 const retrieved=await retrievePrevious(index,material.selection,input.question,config,undefined,{scope:'read',fetcher:async(url,init)=>{
   assert.doesNotMatch(init.body,/FUTURE/);return completion({keywords:['Mara','Felix','umbrella']});}});
 assert.doesNotMatch(JSON.stringify(retrieved),/FUTURE/);
 const result=await analyzeDeepSeek(material,input,config,undefined,async(url,init)=>{
   const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);assert.doesNotMatch(JSON.stringify(data),/FUTURE/);assert.equal(data.spoilerFree,true);assert.match(body.messages[0].content,/防剧透模式已开启/);assert.match(body.messages[0].content,/截至所选句/);
   return completion({primary:'截至所选句，原文尚未提供答案。她摇头可能表示失望。',primaryReferences:['c2p2'],modules:[]});
 },{retrieved});assert.doesNotMatch(JSON.stringify(result.evidence),/FUTURE/);
 await assert.rejects(()=>analyzeDeepSeek(material,input,config,undefined,async()=>completion({primary:'不能引用未来',primaryReferences:['c3p1'],modules:[]}),{retrieved}),/范围之外/);
}
const nextZero={start:anchor.start,end:{chapter:1,paragraph:2,offset:0}},zeroInput=analysisRequestSchema.parse({bookId:book.id,task:'depth',settings,anchor:nextZero});
assert.doesNotMatch(JSON.stringify(prepareAnalysisMaterial(book,zeroInput)),/NEXT_PARAGRAPH_FUTURE|NEXT_CHAPTER_FUTURE/);
const cross={start:{chapter:1,paragraph:0,offset:0},end:anchor.end};assert.doesNotMatch(JSON.stringify(bookThroughSelection(book,cross)),/FUTURE/);
const global=prepareAnalysisMaterial(book,analysisRequestSchema.parse({bookId:book.id,task:'question',question:'结局？',settings:{...settings,spoilerFree:false},anchor}));assert.equal(global.scope,'book');assert.match(global.selection.context,/FUTURE/);
const full=await retrievePrevious(await buildContentIndex(book),global.selection,'结局？',config,undefined,{scope:'book'});assert.match(JSON.stringify(full),/NEXT_CHAPTER_FUTURE/);
const summary=prepareAnalysisMaterial(book,analysisRequestSchema.parse({bookId:book.id,task:'summary',summaryScope:'book',settings}));assert.match(JSON.stringify(summary),/NEXT_CHAPTER_FUTURE/,'Global summary remains whole-book');
console.log('Spoiler boundary: selected offsets, same paragraph, later paragraphs/chapters, query expansion, references, zero-offset selections and unrestricted modes passed.');
