import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
const folder=path.resolve('.sites-runtime/local-preprocessing-tests');fs.mkdirSync(folder,{recursive:true});
const file=path.join(folder,'core.mjs');const coreBundle=await build({entryPoints:['lib/local-assist/preprocessing-core.ts'],bundle:true,platform:'node',format:'esm',write:false});fs.writeFileSync(file,coreBundle.outputFiles[0].text);
const {preprocessingBatches,parseSceneRecords,validateSceneRecords,estimatePreprocessCost,compareScenePoint}=await import(pathToFileURL(file));
const book={id:'fixture',title:'Private test',author:'test',format:'TXT',chapters:[{id:'1',title:'One',paragraphs:['Mara waited by the grocery checkout. She checked the time.','Then she remembered the appointment and hurried outside.']},{id:'2',title:'Two',paragraphs:['The unfamiliar surname was explained here.']}]};
const batches=preprocessingBatches(book);assert.equal(batches.length,2);assert.equal(preprocessingBatches(book,[1])[0].id,batches[1].id,'partial chapter batching has stable IDs');
assert.equal(batches[0].sources.map(s=>s.text).join('\n'),book.chapters[0].paragraphs.join('\n'));
const source=batches[0].sources[0],result={scenes:[{summary:'A person waits at checkout.',entities:['Mara'],locations:['grocery checkout'],events:['waits'],keywords:['购物','结账'],sourceIds:[source.id],quotes:[{sourceId:source.id,quote:'Mara waited by the grocery checkout.'}],status:'explicit'}]};
const scene=validateSceneRecords(result,batches[0],'revision')[0];assert.equal(scene.revision,'revision');assert.equal(scene.provenanceMaxAnchor.paragraph,1,'provenance includes all model input, not just cited paragraph');
assert(compareScenePoint(scene.provenanceMaxAnchor,{chapter:0,paragraph:0,offset:source.text.length})>0,'record generated using future context is ineligible at early boundary');
for(const change of [r=>r.scenes[0].sourceIds=['missing'],r=>r.scenes[0].quotes[0].quote='A telephone rang.',r=>r.scenes[0].quotes=[],r=>r.scenes[0].summary='']){const bad=structuredClone(result);change(bad);assert.throws(()=>validateSceneRecords(bad,batches[0],'r'));}
assert.throws(()=>validateSceneRecords({scenes:'not-an-array'},batches[0],'r'));
const row=(sourceIds,quotes,summary='A grounded scene.')=>({summary,sourceIds,quotes,entities:['Mara'],events:['waits'],status:'explicit'});
const typography='“I can’t wait,” Mara said.\r\nShe\u00a0walked\tto the oﬃce and began to co-\r\noperate. A soft hy\u00adphen followed. 😀';
const quoteBook={...book,chapters:[{id:'quote',title:'Quote',paragraphs:[typography,'A second grounded paragraph.','This source is outside the scene declaration.']}]};
const quoteBatch=preprocessingBatches(quoteBook)[0],[quoteSource,secondSource,outsideSource]=quoteBatch.sources;
for(const [given,expected]of [
  ['"I can\'t wait," Mara said.','“I can’t wait,” Mara said.'],
  ['She walked to the office','She\u00a0walked\tto the oﬃce'],
  ['said. She walked','said.\r\nShe\u00a0walked'],
  ['began to cooperate.','began to co-\r\noperate.'],
  ['A soft hyphen followed.','A soft hy\u00adphen followed.'],
]){
  const parsed=parseSceneRecords({scenes:[row([quoteSource.id],[{sourceId:quoteSource.id,quote:given}])]},quoteBatch,'typography');
  assert.equal(parsed.issues.length,0,`typesetting recovery should accept ${given}`);
  assert.equal(parsed.recoveredQuotes,1);
  assert.equal(parsed.scenes[0].quotes[0].quote,expected,'persist the actual original slice, never a normalized invention');
  assert(quoteSource.text.includes(parsed.scenes[0].quotes[0].quote));
  assert.equal(parsed.scenes[0].sources[0].text,typography,'retrieval retains the complete factual source');
  assert.deepEqual(parsed.scenes[0].provenanceMaxAnchor,quoteBatch.maxAnchor,'recovery keeps the full batch spoiler boundary');
}
const corrected=parseSceneRecords({scenes:[row([quoteSource.id,secondSource.id],[{sourceId:quoteSource.id,quote:secondSource.text}])]},quoteBatch,'r');
assert.equal(corrected.scenes[0].quotes[0].sourceId,secondSource.id,'unambiguous misplaced ID is repaired inside declared sources');
assert.equal(corrected.recoveredQuotes,1);
const invalidQuotes=[
  '“I can’t wait,” Mara shouted.', // word substitution
  '“i can’t wait,” Mara said.', // case change
  '“I can’t wait” Mara said.', // ordinary punctuation deletion
  '“I can’t wait,” ... A soft hyphen followed.', // discontinuous snippet
  '“I can’t wait,” A soft hyphen followed.', // silent word omission
  'ﬁ', // part of an expanded ligature cannot become an invented slice
];
for(const quote of invalidQuotes){
  const rejected=parseSceneRecords({scenes:[row([quoteSource.id],[{sourceId:quoteSource.id,quote}])]},quoteBatch,'r');
  assert.equal(rejected.scenes.length,0,`fabricated or discontinuous citation must be rejected: ${quote}`);
  assert.equal(rejected.issues[0].code,'invalid-quote');
  assert.equal(rejected.issues[0].quoteIndex,0);
}
const outside=parseSceneRecords({scenes:[row([quoteSource.id],[{sourceId:outsideSource.id,quote:outsideSource.text}])]},quoteBatch,'r');
assert.equal(outside.scenes.length,0,'matching text elsewhere in the batch cannot expand declared source provenance');
const duplicateBatch={...quoteBatch,sources:[quoteSource,{...secondSource,text:'Same exact quote.'},{...outsideSource,text:'Same exact quote.'}]};
const ambiguous=parseSceneRecords({scenes:[row(duplicateBatch.sources.map(s=>s.id),[{sourceId:quoteSource.id,quote:'Same exact quote.'}])]},duplicateBatch,'r');
assert.equal(ambiguous.scenes.length,0,'a wrong ID with two possible sources is not repairable');
const repeatedTypography={...quoteBatch,sources:[{...quoteSource,text:'“Repeated words.” Then “Repeated words.”'}]};
assert.equal(parseSceneRecords({scenes:[row([quoteSource.id],[{sourceId:quoteSource.id,quote:'"Repeated words."'}])]},repeatedTypography,'r').scenes.length,0,'canonical quote repair requires an unambiguous original span');
const ambiguousWithExactSibling={...quoteBatch,sources:[repeatedTypography.sources[0],{...secondSource,text:'"Repeated words."'}]};
assert.equal(parseSceneRecords({scenes:[row(ambiguousWithExactSibling.sources.map(s=>s.id),[{sourceId:'misplaced',quote:'"Repeated words."'}])]},ambiguousWithExactSibling,'r').scenes.length,0,'an ambiguous canonical source cannot be ignored when repairing an ID toward an exact sibling');
const partial=parseSceneRecords({scenes:[
  row([source.id],[{sourceId:source.id,quote:'A telephone rang.'}]),
  result.scenes[0],
  row(['missing'],[{sourceId:'missing',quote:source.text}]),
  null,
]},batches[0],'partial');
assert.equal(partial.inputCount,4);
assert.equal(partial.scenes.length,1,'a bad quote must not discard valid sibling scenes');
assert.equal(partial.scenes[0].id,`${batches[0].id}:s1`,'partial acceptance retains stable original scene indices');
assert.deepEqual(partial.issues.map(issue=>[issue.sceneIndex,issue.code]),[[0,'invalid-quote'],[2,'invalid-source'],[3,'invalid-scene']]);
assert.deepEqual(partial.issues[0].sourceIds,[source.id]);
assert.deepEqual(partial.issues[1].sourceIds,[],'issues never ask the repair scheduler for an unknown source');
assert.equal(parseSceneRecords({scenes:[]},batches[0],'r').issues[0].code,'empty-scenes','empty output is visible and must not silently finish a batch');
assert.equal(parseSceneRecords({scenes:'bad'},batches[0],'r').issues[0].code,'invalid-response');
const mixedQuotes=parseSceneRecords({scenes:[row([source.id],[{sourceId:source.id,quote:source.text},{sourceId:source.id,quote:'Invented sentence.'}])]},batches[0],'r');
assert.equal(mixedQuotes.scenes.length,0,'an ungrounded quote invalidates its scene even alongside a grounded quote');
const large={...book,chapters:[{id:'long',title:'Long',paragraphs:['x'.repeat(20000),'中文原文。'.repeat(6000)]}]};
const largeBatches=preprocessingBatches(large);assert(largeBatches.length>5);assert(largeBatches.every(b=>b.tokens<4300));
for(let p=0;p<2;p++){const sources=largeBatches.flatMap(b=>b.sources).filter(s=>s.anchor.paragraph===p);assert.equal(sources.map(s=>s.text).join(''),large.chapters[0].paragraphs[p]);for(let i=1;i<sources.length;i++)assert.equal(sources[i-1].anchor.end,sources[i].anchor.start);}
const unicodeText='a'.repeat(5499)+'😀'+'e\u0301 café 中文 '.repeat(14000),unicodeBook={...book,chapters:[{id:'unicode',title:'Unicode',paragraphs:[unicodeText]}]};
const unicodeSources=preprocessingBatches(unicodeBook).flatMap(b=>b.sources);
assert(unicodeSources.length>20);
assert.equal(unicodeSources.map(s=>s.text).join(''),unicodeText,'long Unicode books preserve every input character');
for(let i=0;i<unicodeSources.length;i++){
  const s=unicodeSources[i];assert.equal(s.text,unicodeText.slice(s.anchor.start,s.anchor.end));
  assert(!/^[\uDC00-\uDFFF]/.test(s.text)&&!/[\uD800-\uDBFF]$/.test(s.text),'batch sources never split a surrogate pair');
  if(i)assert.equal(unicodeSources[i-1].anchor.end,s.anchor.start);
}
const tinyBook={...book,chapters:[{id:'tiny',title:'Tiny paragraphs',paragraphs:Array.from({length:1003},(_,i)=>String(i%10))}]};
const tinyBatches=preprocessingBatches(tinyBook);
assert.deepEqual(tinyBatches.map(b=>b.sources.length),[400,400,203],'books with many tiny paragraphs obey the server source count limit');
assert.equal(tinyBatches.flatMap(b=>b.sources).map(s=>s.text).join(''),tinyBook.chapters[0].paragraphs.join(''));
const estimate=estimatePreprocessCost(batches);assert.equal(estimate.total,estimate.input+estimate.output);assert(estimate.total>0);
const estimateBundle = await build({entryPoints:['lib/local-assist/preprocessing-estimate.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {preparationEstimate, researchPreparationEstimate, researchPageTokenEstimates} = await import('data:text/javascript;base64,'+Buffer.from(estimateBundle.outputFiles[0].contents).toString('base64'));
const sample = {input:1_000_000, output:1_000_000};
assert.deepEqual(preparationEstimate(sample), {tokens:2_000_000, low:5, high:10});
assert.deepEqual(preparationEstimate(sample, sample), {tokens:4_000_000, low:10, high:20});
const pageTokens = researchPageTokenEstimates([{page:1,text:'A chart with an axis.'},{page:2,text:''}]);
const paperPlan = researchPreparationEstimate(pageTokens,null);
const summaryOnly = researchPreparationEstimate(pageTokens,{pageEvidence:[{page:1,summary:'one'}, {page:2,summary:'two'}]});
assert(paperPlan.tokens > summaryOnly.tokens && summaryOnly.low > 0);
assert.deepEqual(researchPreparationEstimate(pageTokens,{overviewIncludesPageEvidence:true}), {tokens:0,low:0,high:0});

console.log('PASS preprocessing: exact original quote recovery, partial scene retention, source-ID safeguards, fabricated/discontinuous rejection, full batch provenance, long Unicode coverage, stable batches and cost arithmetic.');
