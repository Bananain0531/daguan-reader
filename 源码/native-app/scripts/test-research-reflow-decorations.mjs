import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
const root=path.resolve(import.meta.dirname,'../..'),out=path.join(root,'native-app/test-results/research-reflow-decorations');
fs.mkdirSync(out,{recursive:true});
const compiled=path.join(out,'decorations.mjs');
fs.writeFileSync(compiled,ts.transpileModule(fs.readFileSync(path.join(root,'lib/research-reflow-decorations.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
const {researchDecorationProfile,researchBlockDecoration,researchPublicationFooter,researchFilteredTranslation}=await import(pathToFileURL(compiled));
const line=(text,y,height=.014,x=.08,width=.7)=>({text,x,y,width,height});
const pages=[1,2,3].map(page=>({page,lines:[
 line('JOURNAL OF DOCUMENT STUDIES',.045,.012),
 line('An important title of this particular paper',.085,.028),
 ...[.2,.22,.24,.45,.47].map(y=>line('A complete body paragraph keeps the relevant experimental evidence.',y)),
 line('A final substantive paragraph must not disappear from the document.',.84),
 line('Continued discussion at the bottom of the original page.',.86),
 line('Demonstration data for layout review only.',.9,.011),
 line('Document Studies / '+page,.96,.011,.08,.3),
]}));
const profile=researchDecorationProfile(pages);
const asBlock=source=>({text:source.text,kind:'paragraph',rects:[{...source}]});
const checks=[];
function check(name,fn){fn();checks.push(name);console.log('PASS '+name);}
check('repeated marginal headers and running footer numbers are omitted without fixed brand words',()=>{
 for(const page of pages){assert.equal(researchBlockDecoration(asBlock(page.lines[0]),page.lines,profile),'header');assert.equal(researchBlockDecoration(asBlock(page.lines.at(-1)),page.lines,profile),'footer');}
});
check('small isolated repeated lower-page notices are decoration while final prose remains',()=>{
 const p=pages[0];assert.equal(researchBlockDecoration(asBlock(p.lines.at(-2)),p.lines,profile),'footer');
 for(const item of p.lines.slice(-4,-2))assert.equal(researchBlockDecoration(asBlock(item),p.lines,profile),undefined);
});
check('standalone Arabic, Roman and Chinese page markers use a narrow edge fallback',()=>{
 for(const text of ['3','— 3 —','Page 12','p. 42','vii','第 9 页','3 / 12'])assert.equal(researchBlockDecoration(asBlock(line(text,.96,.012,.45,.08)),[],[]),'page-number',text);
 assert.equal(researchBlockDecoration(asBlock(line('3',.5,.012,.45,.08)),[],[]),undefined);
 assert.equal(researchBlockDecoration(asBlock(line('(3)',.96,.012,.45,.08)),[],[]),undefined,'equation number remains');
});
check('captions, explicitly numbered footnotes, references and formulas remain available',()=>{
 for(const text of ['Figure 2. Evidence for this result','Table IV. Measurement results','图 2 测量结果','1. Additional explanation of the method','[12] An author reference','Note: An essential qualification','† The sample excludes incomplete responses']){
   const p=[1,2].map(page=>({page,lines:[line('Main paragraph data with enough characters to identify the body font.',.5),line(text,.95,.011)]}));
   assert.equal(researchBlockDecoration(asBlock(p[0].lines[1]),p[0].lines,researchDecorationProfile(p)),undefined,text);
 }
 assert.equal(researchBlockDecoration({text:'x = 3',kind:'formula',rects:[line('',.96,.012,.4,.1)]},[],profile),undefined);
});
check('large article titles, body repetitions, single-page furniture and mixed blocks are not removed',()=>{
 const p=pages[0];assert.equal(researchBlockDecoration(asBlock(p.lines[1]),p.lines,profile),undefined);
 assert.equal(researchBlockDecoration(asBlock(p.lines[2]),p.lines,profile),undefined);
 assert.deepEqual(researchDecorationProfile([p]),[]);
 assert.deepEqual(researchDecorationProfile([1,2].map(page=>({page,lines:[line('A short slide title',.05,.028)]}))),[],'no body-font evidence must not erase titles');
 assert.equal(researchBlockDecoration({text:p.lines[2].text+'\n'+p.lines.at(-1).text,rects:[p.lines[2],p.lines.at(-1)]},p.lines,profile),undefined);
});
check('classification leaves source text, rectangles and cached IDs untouched',()=>{
 const p=pages[0],block={...asBlock(p.lines.at(-1)),id:'canonical-block',translation:'cached translated footer'},before=structuredClone(block);
 researchBlockDecoration(block,p.lines,profile);assert.deepEqual(block,before);
});
check('mixed publication footer suffix is removed only with native geometry and exact suffix evidence',()=>{
 const prose=line('However, the methods retain the experimental evidence.',.79,.014,.08,.4),legal=line('This work is licensed under the Creative Commons BY-NC-ND 4.0 International',.85,.01,.08,.4),rights=line('License. Copyright is held by the author. ISSN 1234-5678. doi:10.1/test',.87,.01,.08,.4);
 const lines=[line('Normal research body text with enough characters for font metrics.',.5,.014),prose,legal,rights],text=prose.text+'\n'+legal.text+'\n'+rights.text,block={id:'original-cache-id',text,rects:[prose,legal,rights]},before=structuredClone(block);
 const trimmed=researchPublicationFooter(block,lines);assert.equal(trimmed.text,prose.text+'\n\n');assert.deepEqual(trimmed.rects,[prose]);assert.deepEqual(block,before);
 assert.equal(researchPublicationFooter({...block,text:text+'\nThe later result must remain.'},lines),undefined,'unmapped substantive suffix cannot be silently dropped');
 assert.equal(researchPublicationFooter(block,lines.map(item=>({...item,height:.014}))),undefined,'body-sized prose is not a copyright band');
});
check('cached translated notice is clipped when recognised and otherwise falls back without changing cache',()=>{
 const target='为了隔离长事务，传统系统在夜间运行。\n然而，本作品采用知识共享 BY-NC-ND 4.0 国际许可协议。版权由作者保留。ISSN 1234。';
 assert.equal(researchFilteredTranslation(true,target),'为了隔离长事务，传统系统在夜间运行。\n然而，');
 const source='Experimental evidence remains. This work is licensed under Creative Commons. doi:10.1/x';assert.equal(researchFilteredTranslation(true,source),'Experimental evidence remains.');
 assert.equal(researchFilteredTranslation(true,'A cached translation whose notice boundary cannot be established.'),undefined);
 assert.equal(researchFilteredTranslation(false,target),target,'ordinary cached paragraph is never rewritten');
});
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,profile},null,2));
