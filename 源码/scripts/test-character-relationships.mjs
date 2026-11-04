import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement} from 'react';

const output=path.resolve('.sites-runtime/character-relationship-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['analysis-types','character-relationships','book-content','sample-book','word-lexeme','analysis-material','content-index','deepseek-client','plot-conversation','deepseek-analysis','summary-progress','analysis-evidence','ai-usage','analysis-demo','public-book-info','ai-endpoint','ai-provider-presets','ai-web-search']){
 const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");fs.writeFileSync(path.join(output,`${name}.mjs`),code);
}
const component=ts.transpileModule(fs.readFileSync('components/character-relationships.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/from '@\/lib\/([^']+)'/g,(_,id)=>`from './${id}.mjs'`);fs.writeFileSync(path.join(output,'character-card-component.mjs'),component);
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={};');
const load=name=>import(pathToFileURL(path.join(output,`${name}.mjs`)));
const {characterRelationshipCards}=await load('character-relationships'),{default:CharacterRelationships}=await load('character-card-component');
const legacy=[
 {text:'Edmond Dantès：年轻水手，与 Mercédès 相爱，受人陷害。',citation:'第 1 章 · 第 2 段'},
 {text:'Dantès：后来以伯爵身份展开复仇。',citation:'第 4 章 · 第 8 段'},
 {text:'Caderousse：唐泰斯的邻居，曾目睹密谋。',citation:'第 1 章 · 第 3 段'},
 {text:'Caderousse：受贪念驱使卷入纠葛。',citation:'第 5 章 · 第 9 段'},
 {text:'老 Dantès（父亲）：深爱儿子，后来贫困而亡。',citation:'第 3 章 · 第 2 段'},
];
const cards=characterRelationshipCards(legacy);assert.equal(cards.length,3);
const edmond=cards.find(card=>card.name==='Edmond Dantès'),caderousse=cards.find(card=>card.name==='Caderousse'),father=cards.find(card=>card.name==='老 Dantès（父亲）');
assert.deepEqual(edmond.aliases,['Dantès']);assert.equal(edmond.descriptions.length,2);assert.deepEqual(edmond.citations,[legacy[0].citation,legacy[1].citation]);assert.equal(caderousse.descriptions.length,2);assert.equal(father.descriptions.length,1);
const duplicate=characterRelationshipCards([...legacy,legacy[2]]);assert.equal(duplicate.find(card=>card.name==='Caderousse').descriptions.length,2);assert.equal(duplicate.find(card=>card.name==='Caderousse').citations.length,2);
const partner=characterRelationshipCards([...legacy,{text:'Mercédès：Dantès 的恋人。'},{text:'Dantès 与 Mercédès：旧日恋人。'}]);assert.equal(partner.length,4);assert.ok(partner.find(card=>card.name==='Mercédès'));assert.ok(partner.find(card=>card.name==='Edmond Dantès').descriptions.some(text=>text.includes('旧日恋人')));
const ambiguous=characterRelationshipCards([{text:'Edmond Dantès：年轻水手。'},{text:'Louis Dantès：另一位人物。'},{text:'Dantès：所指尚不明确。'}]);assert.equal(ambiguous.length,3,'A shared surname does not identify one of two unqualified full names');
const noColon=characterRelationshipCards([{text:'Edmond Dantès 是年轻水手。'},{text:'Dantès 后来改变身份。'},{text:'老 Dantès 是他的父亲。'}]);assert.equal(noColon.length,2);assert.ok(noColon.find(card=>card.name==='老 Dantès'));
const structured=characterRelationshipCards([
 {text:'与梅尔塞苔丝相爱；后来展开复仇。',character:{name:'Edmond Dantès',aliases:['Dantès','基督山伯爵']}},
 {text:'基督山伯爵：在巴黎追索旧日仇人。'},
 {text:'深爱儿子。',character:{name:'老 Dantès（父亲）',aliases:['Dantès']}},
 {text:'Caderousse 是他的邻居。',character:{name:'Caderousse'}},
]);assert.equal(structured.length,3);assert.equal(structured.find(card=>card.name==='Edmond Dantès').descriptions.length,2);assert.equal(structured.find(card=>card.name==='老 Dantès（父亲）').descriptions.length,1);
const markup=renderToStaticMarkup(createElement(CharacterRelationships,{items:legacy}));assert.equal((markup.match(/class="character-card"/g)||[]).length,3);assert.match(markup,/Edmond Dantès/);assert.match(markup,/老 Dantès/);assert.doesNotMatch(markup,/第\s*\d+\s*章|第\s*\d+\s*段/,'Evidence is retained in card data but is not displayed as paragraph coordinates');

const {defaultAnalysisSettings,analysisRequestSchema,analysisResultSchema}=await load('analysis-types'),{prepareAnalysisMaterial}=await load('analysis-material'),{analyzeDeepSeek,finishSummaryNotes}=await load('deepseek-analysis');
const settings={...defaultAnalysisSettings,summary:{...defaultAnalysisSettings.summary,characters:true}},book={id:'character-fixture',title:'A short story',author:'QA',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:['Edmond Dantès was a young sailor. Caderousse was his neighbour. His father waited at home.']}]};
const input=analysisRequestSchema.parse({task:'summary',bookId:book.id,mode:'deepseek',settings,summaryScope:'book'}),identity={name:'Edmond Dantès',aliases:['Dantès']};
const payload={primary:'年轻水手的遭遇改变了他与身边人的关系。',modules:[{id:'characters',items:[{text:'年轻水手；与邻居和父亲存在重要联系。',character:identity,references:['c1p1']}]}]};
let calls=0;const fetcher=async(_url,init)=>{calls++;assert.match(JSON.parse(init.body).messages[0].content,/characters 一人一条/);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(payload)}}]});};
const direct=await analyzeDeepSeek(prepareAnalysisMaterial(book,input),input,{key:'fixture-only',model:'deepseek-flash'},undefined,fetcher);assert.equal(calls,1);assert.deepEqual(direct.modules[0].items[0].character,identity);assert.match(direct.modules[0].items[0].citation,/第 1 章/);assert.deepEqual(analysisResultSchema.parse(direct).modules[0].items[0].character,identity);
const oldResult={...direct,modules:[{label:'角色关系',items:[legacy[0]]}]};assert.equal(analysisResultSchema.parse(oldResult).modules[0].items[0].text,legacy[0].text,'Cached text-only summaries remain valid without a repair call');
const originalFetch=globalThis.fetch;
globalThis.fetch=fetcher;
try{const final=await finishSummaryNotes(input,{key:'fixture-only',model:'deepseek-flash'},[payload],'全书正文');assert.deepEqual(final.modules[0].items[0].character,identity);assert.match(final.modules[0].items[0].citation,/第 1 章/);}finally{globalThis.fetch=originalFetch;}
assert.equal(calls,2,'Each requested summary uses one provider request, without metadata regeneration');

const {parsePublicSearch,publicSummary}=await load('public-book-info'),source='https://www.sparknotes.com/lit/montecristo/summary/';
const report={matched:true,title:'The Count of Monte Cristo',author:'Alexandre Dumas',coverage:'full-plot',summary:'这是一份经过公开来源核对的剧情总结，描述年轻水手的遭遇、变化与复仇结果。'.repeat(3),characters:[{name:identity.name,aliases:identity.aliases,text:'与昔日恋人及旧敌的关系发生变化。'},'Caderousse：唐泰斯的邻居。'],sources:[source]};
const info=parsePublicSearch({stop_reason:'end_turn',content:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:source,title:'Plot summary'}]},{type:'text',text:JSON.stringify(report),citations:[{url:source}]}]});assert.ok(info);const publicResult=publicSummary(info,input,'deepseek-flash');assert.deepEqual(publicResult.modules[0].items[0].character,identity);assert.equal(publicResult.modules[0].items[1].text,report.characters[1]);assert.ok(analysisResultSchema.safeParse(publicResult).success);
const {sampleBook}=await load('sample-book'),{analyzeDemo}=await load('analysis-demo'),demoInput={...input,bookId:sampleBook.id,mode:'demo'};const demo=analyzeDemo(prepareAnalysisMaterial(sampleBook,demoInput),demoInput);assert.ok(demo.modules[0].items.every(item=>item.character?.name));assert.equal(characterRelationshipCards(demo.modules[0].items).length,demo.modules[0].items.length);
console.log('PASS: one character per card, legacy full/short names and duplicate relationships, qualified father separation, no partner-name merging, hidden retained citations, structured identities through direct/tree/public/demo summaries, and old cached schema compatibility without extra AI.');
