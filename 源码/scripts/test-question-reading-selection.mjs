import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.fetch=()=>{throw Error('Real network forbidden');};
const result=await build({stdin:{resolveDir:process.cwd(),contents:`export * from './lib/local-assist/question-reading-selection';export * from './lib/local-assist/reading-question-plan';`},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const app=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const checks=[];
const makeBook=(chapters)=>({id:'synthetic-only',title:'The journey',author:'Synthetic author',format:'EPUB',chapters:chapters.map((part,index)=>({id:String(index),...part}))});
const select=(book,extra={})=>app.selectQuestionEvidence({passages:app.getQuestionPassages(book),initialSources:[],question:'这本书讲了什么？',chapterTitles:book.chapters.map(c=>c.title),chapterKinds:book.chapters.map(c=>c.kind),kind:'overview',...extra});
function verify(book,selected){
  const tokens=selected.sources.reduce((sum,s)=>sum+app.estimateQuestionTokens(s.text)+20,0);
  assert.ok(selected.sources.length<=250);assert.ok(tokens<=8000);assert.ok(selected.sources.reduce((sum,s)=>sum+s.text.length,0)<=24000);
  assert.ok(selected.chapterMap.length<=80);assert.ok(JSON.stringify(selected.chapterMap).length<=6000);
  assert.ok(selected.chapterMap.every(entry=>entry.chapter>=1&&entry.title.length<=80&&!/[\uD800-\uDBFF]$/.test(entry.title)));
  assert.equal(new Set(selected.sources.map(s=>s.id)).size,selected.sources.length);
  for(const source of selected.sources){
    assert.equal(book.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end),source.text);
    assert.equal(source.end-source.start,source.text.length);assert.ok(!/^[\uDC00-\uDFFF]/.test(source.text)&&!/[\uD800-\uDBFF]$/.test(source.text));
  }
  for(let i=0;i<selected.sources.length;i++)for(let j=i+1;j<selected.sources.length;j++){const a=selected.sources[i],b=selected.sources[j];if(a.chapter===b.chapter&&a.paragraph===b.paragraph)assert.ok(a.end<=b.start||b.end<=a.start);}
}
const story=makeBook([
 {title:'Cover',kind:'information',paragraphs:['THE JOURNEY']},
 {title:'Copyright',kind:'information',paragraphs:['Copyright 2026, all rights reserved. '.repeat(50)]},
 {title:'Beginning',kind:'content',paragraphs:['OPENING_EVENT Mara receives the brass key. '+'The travellers walk along the old river and discuss the lost archive. '.repeat(80)]},
 ...Array.from({length:18},(_,i)=>({title:`Chapter ${i+2}`,kind:'content',paragraphs:[`Chapter marker ${i}. `+'They make a difficult choice and seek another route to the archive. '.repeat(70)]})),
 {title:'Epilogue',kind:'content',paragraphs:['The family reunites after the old promise is fulfilled. '.repeat(70)+' ENDING_EVENT They preserve the letters together.']},
 {title:'Also by this author',kind:'information',paragraphs:['ADVERTISEMENT_NEXT_BOOK another unrelated plot. '.repeat(30)]},
]);
const first=select(story,{initialSources:app.getQuestionPassages(story).slice(0,1)});verify(story,first);
assert.ok(first.sources.some(s=>s.text.includes('OPENING_EVENT')));assert.ok(first.sources.some(s=>s.text.includes('ENDING_EVENT')));
assert.ok(!first.sources.some(s=>[0,1,22].includes(s.chapter)));assert.ok(!JSON.stringify(first.sources).includes('ADVERTISEMENT_NEXT_BOOK'));
assert.ok(first.sources.some(s=>s.chapter>=8&&s.chapter<=14));checks.push('Title-only initial retrieval is replaced with coherent real opening, middle and ending; metadata and advertisement chapters do not consume overview budget');
const withSynopsis=structuredClone(story);withSynopsis.chapters.splice(2,0,{id:'description',title:'内容简介',kind:'information',paragraphs:['BOOK_SYNOPSIS Two siblings recover their mother’s letters and reconcile an old promise.']});
const described=select(withSynopsis);verify(withSynopsis,described);assert.ok(described.sources.some(s=>s.text.includes('BOOK_SYNOPSIS')));assert.ok(described.sources.some(s=>s.text.includes('OPENING_EVENT')));checks.push('An original book synopsis is useful evidence even when classified as information, while retaining the first real story scene');

const huge=makeBook(Array.from({length:300},(_,i)=>({title:'章节标题'.repeat(50)+i,kind:'content',paragraphs:[`SOURCE_${i} `+'The explorer remembers the river, the promise and the old archive. '.repeat(160)+` FINISH_${i}`]})));
const broad=select(huge);verify(huge,broad);assert.ok(broad.sources.some(s=>s.text.includes('SOURCE_0')));assert.ok(broad.sources.some(s=>s.text.includes('FINISH_299')));assert.equal(broad.availableChapters,300);assert.equal(broad.chapterMap[0].chapter,1);assert.equal(broad.chapterMap.at(-1).chapter,300);checks.push('A multi-million-character, 300-chapter book produces a fixed-budget cross-book packet and bounded 1-based chapter map with no model/network call');

const shortParts=makeBook(Array.from({length:5},(_,c)=>({title:`Chapter ${c+1}`,kind:'content',paragraphs:Array.from({length:120},(_,p)=>`Chapter ${c}, paragraph ${p}: she reads another letter from the archive.`)})));
const paragraphs=select(shortParts);verify(shortParts,paragraphs);assert.ok(paragraphs.sources.filter(s=>s.chapter===0).length>=15);assert.ok(paragraphs.sources.some((s,i,a)=>i&&s.chapter===a[i-1].chapter&&s.paragraph===a[i-1].paragraph+1));checks.push('Short paragraphs form adjacent context windows rather than one isolated sentence per chapter');
const tinyParts=makeBook([{title:'Tiny paragraphs',kind:'content',paragraphs:Array.from({length:703},(_,i)=>`雨停了${i}。`)}]);
const tiny=select(tinyParts,{kind:'focused',question:'雨什么时候停？',initialSources:app.getQuestionPassages(tinyParts).slice(-100)});verify(tinyParts,tiny);assert.ok(tiny.sources.some(s=>s.paragraph===0));assert.ok(tiny.sources.some(s=>s.paragraph===702));checks.push('Hundreds of tiny paragraphs cannot exhaust the source-count budget before the true ending');

const single=makeBook([{title:'😀'.repeat(100)+'A single long chapter',kind:'content',paragraphs:['FIRST_PLOT. '+'😀 The archive keeps a promise. '.repeat(10000)+' LAST_PLOT.']}]);
const long=select(single);verify(single,long);assert.ok(long.sources.some(s=>s.text.includes('FIRST_PLOT')));assert.ok(long.sources.some(s=>s.text.includes('LAST_PLOT')));assert.ok(long.sources.length>3);checks.push('A single huge paragraph retains distant beginning/middle/end windows with exact UTF-16 offsets and unique IDs');

const chinese=makeBook(Array.from({length:30},(_,i)=>({title:`第${i+1}章`,kind:'content',paragraphs:[`开篇${i}。`+'旅人穿过旧街，发现信封里藏着一段过去的约定。'.repeat(150)+`结尾${i}。`]})));
const zh=select(chinese);verify(chinese,zh);assert.ok(zh.sources.some(s=>s.text.includes('开篇0')));assert.ok(zh.sources.some(s=>s.text.includes('结尾29')));checks.push('Chinese text obeys the conservative token budget while keeping the opening and ending');

const precise=structuredClone(huge);precise.chapters[257].paragraphs[0]='The reason was QUARTZ_SIGNAL, an uncommon warning code. '+precise.chapters[257].paragraphs[0];
const targeted=select(precise,{kind:'focused',question:'为什么会出现 QUARTZ_SIGNAL 这个警告？'});verify(precise,targeted);assert.ok(targeted.sources.some(s=>s.chapter===257&&s.text.includes('QUARTZ_SIGNAL')));checks.push('A rare exact query in a late chapter takes priority without discarding broad context');

const allowed=app.getQuestionPassages(story,{chapter:4,paragraph:0,offset:300}),forbidden=app.getQuestionPassages(story).at(-1),stale={...allowed[2],text:'FORGED_TEXT',end:allowed[2].start+11};
const scoped=select(story,{passages:allowed,preferredSources:[forbidden,stale],initialSources:[forbidden]});verify(story,scoped);assert.ok(scoped.sources.every(s=>s.chapter<4||s.chapter===4&&s.end<=300));assert.ok(!JSON.stringify(scoped).includes('FORGED_TEXT'));checks.push('Initial and cached candidates are clipped to actual allowed source ranges and cannot widen spoilers or inject stale text');

const frozen={passages:app.getQuestionPassages(story),initialSources:[],question:'介绍这本书',kind:'overview',chapterTitles:story.chapters.map(c=>c.title),chapterKinds:story.chapters.map(c=>c.kind)};
const before=JSON.stringify(frozen);for(const p of frozen.passages)Object.freeze(p);Object.freeze(frozen.passages);Object.freeze(frozen);const stable=app.selectQuestionEvidence(frozen);assert.equal(JSON.stringify(frozen),before);assert.deepEqual(app.selectQuestionEvidence(frozen),stable);checks.push('Selection is deterministic and does not mutate input passages or metadata');
assert.deepEqual(app.selectQuestionEvidence({passages:[],initialSources:[],question:'概览',kind:'overview'}),{sources:[],chapterMap:[],availableChapters:0});
const cover=makeBook([{title:'Cover',kind:'information',paragraphs:['Title only']}]);assert.equal(select(cover).sources[0].text,'Title only');checks.push('Empty or information-only ranges remain honest and do not invent body text');
console.log(`PASS ${checks.length} progressive local evidence selection checks`);for(const check of checks)console.log('  '+check);
