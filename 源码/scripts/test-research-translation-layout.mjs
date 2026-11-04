import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
const directory=path.resolve('.sites-runtime/research-translation-layout-tests');fs.mkdirSync(directory,{recursive:true});
for(const name of ['research-pdf','research-translation-layout','research-translation-types','research-translation-blocks']){let code=ts.transpileModule(fs.readFileSync('lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;code=code.replace("'./research-pdf'","'./research-pdf.mjs'").replace("'./research-translation-types'","'./research-translation-types.mjs'");fs.writeFileSync(path.join(directory,name+'.mjs'),code);}
const {researchTranslationPageText:format,mergeResearchTranslationText:merge,researchTranslationOcrWords:translationWords,researchTranslationOcrSegments:segments,mergeResearchTranslationPage:mergePage}=await import(pathToFileURL(path.join(directory,'research-translation-layout.mjs')));
const {buildResearchTranslationBlocks}=await import(pathToFileURL(path.join(directory,'research-translation-blocks.mjs')));
const {researchPageText}=await import(pathToFileURL(path.join(directory,'research-pdf.mjs')));
const item=(str,x,y,width=200,height=10)=>({str,transform:[height,0,0,height,x,y],width,height});
const native=[item('A normal paragraph line.',50,700),item('Its continuation line.',50,686),item('An indented new paragraph.',62,672)];
assert.equal(format(native,600),'A normal paragraph line.\nIts continuation line.\n\nAn indented new paragraph.');
const header=format([item('Gao et al.',50,780,100),item('10.3389/example',400,780,150)],600);assert.equal(header,'Gao et al.\n\n10.3389/example');
const nativePanelTitles=[item('Accuracy comparison',50,700,100),item('Precision comparison',166,700,110)];assert.equal(format(nativePanelTitles,600),'Accuracy comparison\n\nPrecision comparison','Separate native figure title runs cannot become one translation block');assert.equal(format(nativePanelTitles,600).replace(/\s/g,''),researchPageText(nativePanelTitles,600).replace(/\s/g,''));
const columns=[];for(let i=0;i<12;i++){columns.push(item('Left column line '+i+'.',50,700-i*14,230));columns.push(item('Right column line '+i+'.',320,700-i*14,230));}
const formatted=format(columns,600);assert.match(formatted,/Left column line 11\.\n\nRight column line 0\./);assert.equal(formatted.replace(/\s/g,''),researchPageText(columns,600).replace(/\s/g,''));
const ocr={engine:'qa',page:1,region:{x:0,y:0,width:1,height:1},text:'First OCR paragraph.\ncontinued here.\nNew heading\nA second paragraph.',words:[],confidence:99,createdAt:1};
for(const [index,text]of ocr.text.split('\n').entries())ocr.words.push({text,line:index+1,x:.1,y:[.1,.12,.3,.4][index],width:.4,height:.015,confidence:99});
const recognized=merge('',[ocr]);assert.match(recognized,/First OCR paragraph\.\ncontinued here\.\n\nNew heading\n\nA second paragraph\./);assert.equal(recognized.replace(/\s/g,''),ocr.text.replace(/\s/g,''));
const mixed=merge('Existing native heading',[{...ocr,text:'Existing native heading\n\nA supplementary image paragraph.',words:[]}]);assert.equal(mixed,'Existing native heading\n\nA supplementary image paragraph.');
const labels={...ocr,text:'Control\nTreatment',words:[{text:'Control',line:1,x:.1,y:.2,width:.1,height:.02,confidence:99},{text:'Treatment',line:2,x:.1,y:.3,width:.12,height:.02,confidence:99}]};
const repeatedNative=merge('Control and Treatment are compared in the image.',[labels],{positioned:true});assert.equal((repeatedNative.match(/Control/g)||[]).length,2,'Image labels cannot disappear merely because the same word exists in native prose');assert.equal((repeatedNative.match(/Treatment/g)||[]).length,2);
const overlapLabels={...labels,region:{x:.1,y:.2,width:.4,height:.3},words:labels.words.map(word=>({...word,x:word.x+.0001}))};
const overlapping=merge('Control and Treatment are compared in the image.',[labels,overlapLabels],{positioned:true});assert.equal(overlapping,repeatedNative,'Overlapping OCR crops must not duplicate the same positioned word');
const secondImage={...labels,words:labels.words.map(word=>({...word,x:word.x+.5}))};assert.equal((merge('',[labels,secondImage],{positioned:true}).match(/Control/g)||[]).length,2,'Repeated labels in separate image positions both remain translatable');
const ticks={...labels,words:[{...labels.words[0],text:'12',line:1},{...labels.words[1],text:'A',line:2},{...labels.words[1],text:'±',line:3,y:.4},{...labels.words[1],text:'Fatigue score',line:4,y:.5}]};assert.equal(merge('',[ticks],{positioned:true}),'Fatigue score','Numerical ticks, panel letters and isolated symbols retain their original pixels; prose labels still translate');
assert.equal((merge('',[labels,{...labels,page:2}],{positioned:true}).match(/Control/g)||[]).length,2,'Positions on different physical pages must never deduplicate one another');
assert.deepEqual(translationWords([ticks]).map(word=>word.text),['Fatigue score'],'Ignored numerical/panel glyphs cannot consume source characters in translated labels');
const mixedPage=mergePage(1,' Native body. ',[labels]);assert.equal(mixedPage.imageTextStart,'Native body.'.length+2);assert.equal(mixedPage.text,merge('Native body.',[labels],{positioned:true}));assert.equal(mergePage(1,'',[labels]).imageTextStart,undefined,'Pure scans remain body prose for cross-page continuity');
const panelWord=(text,x,line=1)=>({text,x,y:.2,width:.11,height:.02,line,confidence:95});
for(const words of [[panelWord('Accuracy comparison',.1),panelWord('Precision comparison',.6)],[panelWord('Precision comparison',.6,1),panelWord('Accuracy comparison',.1,2)]]){
  const panels={...ocr,words,text:words.map(word=>word.text).join(' ')};
  assert.deepEqual(segments([panels]).map(segment=>segment.text),words.map(word=>word.text),'A wide same-line gap separates panels in both OCR reading directions');
  assert.deepEqual(translationWords([panels]),words,'Splitting a Tesseract line preserves every exact source box and its original reading order');
  assert.equal(merge('',[panels],{positioned:true}),words.map(word=>word.text).join('\n\n'));
}
const latinWords=Array.from({length:10},(_,index)=>({...panelWord('Label'+index,.1,index+1),y:.1+index*.06}));
const isolatedHan={...panelWord('加',.7,20),y:.35,width:.02,height:.02},englishPlot={...ocr,words:[...latinWords,isolatedHan]},originalPlot=structuredClone(englishPlot);
assert.ok(!translationWords([englishPlot]).includes(isolatedHan),'An unsupported single Han glyph on an English figure must not acquire a translated mask');assert.deepEqual(englishPlot,originalPlot,'Translation eligibility must not edit the selectable OCR or its persisted cache row');
assert.ok(translationWords([englishPlot],{flow:'prose'}).includes(isolatedHan),'Scanned body prose is a separate typed flow from supplementary figure labels');
assert.ok(translationWords([{...englishPlot,words:[...latinWords,{...isolatedHan,text:'增加'}]}]).some(word=>word.text==='增加'),'Chinese phrase labels remain translatable in English figures');
assert.ok(translationWords([{...englishPlot,words:[...latinWords,isolatedHan,{...isolatedHan,text:'低',line:21,x:.73}]}]).includes(isolatedHan),'Nearby single-character Chinese labels provide evidence for one another');
assert.ok(translationWords([{...ocr,words:[isolatedHan]}]).includes(isolatedHan),'A Chinese-only label or page cannot be rejected by an English-figure heuristic');
const actualFigure=JSON.parse(fs.readFileSync('scripts/fixtures/research-translation-figure-ocr.json','utf8')),figureSegments=segments([actualFigure.filtered]);
const titles=figureSegments.filter(segment=>/Comparison for/.test(segment.text));assert.equal(titles.length,4,'Actual page 7 has four independently anchored figure titles');assert.ok(titles.every(segment=>(segment.text.match(/Comparison for/g)||[]).length===1));
assert.equal(titles.find(segment=>segment.text.startsWith('F1')).words[0].x,.5492721164613662);assert.equal(titles.find(segment=>segment.text.startsWith('Recall')).words[0].x,.20492721164613661);
assert.deepEqual(translationWords([actualFigure.filtered]),figureSegments.flatMap(segment=>segment.words),'The real OCR fixture uses the exact same fragment boxes for source text and geometry');
// Actual legacy cache: Tesseract attached a lower axis/plot glyph to each
// title's line ID. The raw/selectable OCR stays intact; only the translation
// lane separates the baselines and excludes standalone ticks/graphic noise.
const offBaseline=structuredClone(actualFigure.filtered);
offBaseline.words=offBaseline.words.flatMap(word=>{
 if(word.text!=='F1'&&word.text!=='Recall')return [word];
 const title={...word,x:word.text==='F1'?.548831:.204952,y:.296613,height:.006334};
 return [{...title,text:word.text==='F1'?'10':'本',x:word.text==='F1'?.522008:.187758,y:.303907,width:word.text==='F1'?.012:.005,height:.005347,confidence:word.text==='F1'?93:23},title];
});
const offBaselineOriginal=structuredClone(offBaseline),cleanSegments=segments([offBaseline]);
const cleanTitles=cleanSegments.filter(segment=>/Comparison for/.test(segment.text));
assert.equal(cleanTitles.length,4);assert.deepEqual(cleanTitles.map(segment=>segment.text),titles.map(segment=>segment.text),'Off-baseline ticks never become wording in the four translated titles');
assert.ok(!translationWords([offBaseline]).some(word=>word.text==='本'||word.text==='10'));
assert.deepEqual(offBaseline,offBaselineOriginal,'Baseline grouping must not rewrite persisted/selectable OCR');
assert.ok(offBaseline.words.some(word=>word.text==='本')&&offBaseline.words.some(word=>word.text==='10'));
const aligned=structuredClone(offBaseline);for(const word of aligned.words)if(word.text==='本'||word.text==='10')word.y=.296613;
assert.ok(segments([aligned]).some(segment=>segment.text.startsWith('本 Recall')),'An aligned Chinese/English label retains its source');
assert.ok(segments([aligned]).some(segment=>segment.text.startsWith('10 F1')),'An aligned numerical prefix remains part of its title');
assert.ok(segments([offBaseline],{flow:'prose'}).some(segment=>segment.text.startsWith('本 Recall')),'Scanned prose keeps its OCR paragraph grouping');
const attached={...ocr,words:[{...panelWord('CO',.1),width:.023,height:.012},{...panelWord('2',.124),y:.2122,width:.004,height:.004},{...panelWord('concentration',.133),width:.1,height:.012}]};
assert.equal(segments([attached])[0].text,'CO 2 concentration','A small attached subscript stays with its adjacent label');
const alignedNumeric={...ocr,words:[{...panelWord('10',.1),width:.018},{...panelWord('trials',.124),width:.05}]};
assert.equal(segments([alignedNumeric])[0].text,'10 trials');
const bilingual={...ocr,words:[{...panelWord('准确率',.1),y:.197,height:.026,width:.05},{...panelWord('Accuracy',.155),width:.08}]};
assert.equal(segments([bilingual])[0].text,'准确率 Accuracy','Different Chinese/Latin glyph extents with vertical overlap share a label');
const interleaved=structuredClone(offBaseline);const at=interleaved.words.findIndex(word=>word.text==='10');interleaved.words.splice(at+1,0,...interleaved.words.splice(at,1));
assert.deepEqual(segments([interleaved]).filter(segment=>/Comparison for/.test(segment.text)).map(segment=>segment.text),titles.map(segment=>segment.text),'An off-baseline tick cannot split one title when it appears between its words');
const oldBlocks=(await buildResearchTranslationBlocks([mergePage(1,'Native prose.',[aligned])],1)).blocks,newBlocks=(await buildResearchTranslationBlocks([mergePage(1,'Native prose.',[offBaseline])],1)).blocks;
assert.equal(new Set(newBlocks.map(block=>block.id)).size,newBlocks.length,'Source block IDs remain unique');
assert.equal(oldBlocks.length,newBlocks.length);
assert.equal(newBlocks.filter((block,index)=>block.id!==oldBlocks[index].id).length,2,'Only the two corrected noisy sources invalidate their former cache identity');
assert.ok(newBlocks.filter(block=>/Comparison for/.test(block.text)).every(block=>!/^\s*(?:本|10)\b/u.test(block.text)));
const legacyOverlap=JSON.parse(fs.readFileSync('scripts/fixtures/research-translation-figure-legacy-overlap-ocr.json','utf8')).raw;
const legacyOriginal=structuredClone(legacyOverlap),legacyRuns=[{...legacyOverlap,words:legacyOverlap.words.filter(word=>word.line<19)},{...legacyOverlap,region:{x:.16,y:.11,width:.69,height:.34},words:legacyOverlap.words.filter(word=>word.line>=19)}];
for(const runs of [[legacyOverlap],legacyRuns,[actualFigure.filtered,...legacyRuns]]){
 const chosen=segments(runs),chosenTitles=chosen.filter(segment=>/Comparison for/.test(segment.text));
 assert.deepEqual(chosenTitles.map(segment=>segment.text),['Accuracy','Precision','Recall','F1'].map(metric=>metric+' Comparison for p300_fatigue_inventory_label'),'Overlapping full/stem/suffix and OCR typo variants yield exactly four coherent titles');
 assert.ok(chosen.filter(segment=>!segment.text.includes('Comparison for')).every(segment=>/^(?:(?:LR|LDA|KNN|CART|NB|SVM|MLP)\s*)+$/.test(segment.text)),'Only original algorithm abbreviations may remain outside the four titles');
 for(const algorithm of ['LR','LDA','KNN','CART','NB','SVM','MLP'])assert.equal(chosen.flatMap(segment=>segment.words).filter(word=>word.text===algorithm).length,4,'Every algorithm has exactly one selected box per panel');
 assert.ok(!chosen.some(segment=>/hceuracy|^label|^p300|本|^10 /.test(segment.text)));
 const selected=translationWords(runs);assert.ok(selected.some(word=>word.text==='Accuracy'&&word.confidence===95));assert.ok(!selected.some(word=>word.text==='p300_fatigue_inventory'||word.text==='label'||word.text==='p300,_fatigue_inventory_label'));
 const built=(await buildResearchTranslationBlocks([mergePage(1,'Native prose.',runs)],1)).blocks;assert.equal(new Set(built.map(block=>block.id)).size,built.length);
}
assert.deepEqual(legacyOverlap,legacyOriginal,'Resolving conflicting legacy OCR never modifies its persisted or selectable words');
const long='Scientific OCR text. '.repeat(6000)+'THE_FINAL_TAIL';assert.ok(long.length>100000);assert.ok(merge('',[{...ocr,text:long,words:[]}]).endsWith('THE_FINAL_TAIL'));assert.equal(merge('',[{...ocr,text:long,words:[]}]).length,long.length);
const unicode=[item('A ligature ﬁ and a variable α = 0.05.',50,700),item('A continuation with 𠮷.',50,686)];assert.equal(format(unicode,600).replace(/\s/g,''),researchPageText(unicode,600).replace(/\s/g,''));
console.log('PASS translation layout: paragraphs/columns/header split, native/OCR word coverage, deduplication, Unicode and no silent 100K tail truncation.');
