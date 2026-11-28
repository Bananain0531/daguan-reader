import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({stdin:{contents:`export {prepareAnalysisMaterial} from './lib/analysis-material'; export {analysisRequestSchema,defaultAnalysisSettings} from './lib/analysis-types'; export {prepareChineseMaterial} from './lib/chinese-retrieval'; export {chineseAnalysisRequestSchema} from './lib/chinese-analysis-types';`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const book={id:'boundary',title:'Boundary fixture',author:'Synthetic',format:'TXT',chapters:[{id:'a',title:'第一章',paragraphs:['已经读完第一章。']},{id:'b',title:'第二章',paragraphs:['已读前半句。隐藏的同段结局。','尚未阅读的另一段。']},{id:'c',title:'第三章',paragraphs:['未来章节秘密。']}]};
const end={chapter:1,paragraph:0,offset:6};
for(const scope of ['book','chapter']){
 const input=api.analysisRequestSchema.parse({task:'summary',bookId:book.id,settings:{...api.defaultAnalysisSettings,spoilerFree:true},summaryScope:scope,chapter:1,summaryBoundary:end});
 const material=api.prepareAnalysisMaterial(book,input);
 assert.ok(material.paragraphs.length>0);
 assert.ok(!JSON.stringify(material).includes('隐藏'));
 assert.ok(!JSON.stringify(material).includes('未来'));
 assert.ok(!JSON.stringify(material).includes('尚未'));
 assert.equal(material.paragraphs.at(-1).text,'已读前半句。');
 if(scope==='chapter')assert.ok(material.paragraphs.every(p=>p.chapter===1));
 const chinese=await api.prepareChineseMaterial(book,api.chineseAnalysisRequestSchema.parse({bookId:book.id,action:'summarize',position:end,scope:'read',summaryScope:scope,summaryReadOnly:true}));
 assert.ok(!JSON.stringify(chinese.sources).includes('隐藏'));
 assert.ok(!JSON.stringify(chinese.sources).includes('未来'));
 assert.deepEqual(chinese.boundary,end);
 assert.equal(chinese.startChapter,scope==='chapter'?1:0);
 const full=await api.prepareChineseMaterial(book,api.chineseAnalysisRequestSchema.parse({bookId:book.id,action:'summarize',position:end,scope:'book',summaryScope:scope}));
 assert.ok(JSON.stringify(full.sources).includes('隐藏'));
 if(scope==='book')assert.ok(JSON.stringify(full.sources).includes('未来'));
}
assert.throws(()=>api.prepareAnalysisMaterial(book,api.analysisRequestSchema.parse({task:'summary',bookId:book.id,settings:api.defaultAnalysisSettings,summaryScope:'book',summaryBoundary:{...end,offset:999}})),/阅读边界/);
console.log('PASS: English and Chinese summaries honor exact paragraph offsets, distinguish current chapter from book, retain unrestricted summaries, and reject invalid boundaries.');
