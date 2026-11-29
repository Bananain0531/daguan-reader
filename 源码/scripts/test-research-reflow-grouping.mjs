import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const root=path.resolve(import.meta.dirname,'..'),output=path.resolve(root,'../.build-cache/research-author-layout-20261127/grouping-test');
fs.mkdirSync(output,{recursive:true});
await build({entryPoints:[path.join(root,'lib/research-reflow-grouping.ts')],outfile:path.join(output,'grouping.mjs'),bundle:true,format:'esm',platform:'node',logLevel:'silent'});
const {groupResearchReflowBlocks:group,composeResearchReflowGroupText:compose}=await import(pathToFileURL(path.join(output,'grouping.mjs')));
const checks=[];
let next=0;
const block=(text,x,y,width=.15,height=.014,extra={})=>({id:'fixture-'+next++,page:1,text,kind:'paragraph',rects:[{x,y,width,height}],...extra});
const leaves=blocks=>blocks.flatMap(block=>block.parts?leaves(block.parts):[block]);
const exactParts=(source,result)=>{
  const original=new Set(source),coverage=new Map(source.map(part=>[part,[]]));
  const record=(part,start,end)=>{assert.ok(original.has(part),'parts must retain original objects');coverage.get(part).push([start,end]);};
  const visit=block=>{if(block.sourceSlices){for(const slice of block.sourceSlices)record(block.parts.find(part=>part.id===slice.blockId),slice.start,slice.end);}else if(block.parts)block.parts.forEach(visit);else record(block,0,block.text.length);};
  result.forEach(visit);for(const part of source){let end=0;for(const range of coverage.get(part).sort((a,b)=>a[0]-b[0])){assert.equal(range[0],end,'each canonical character is covered once, even if a list item shares its cache member');end=range[1];}assert.equal(end,part.text.length);}
};
const title=block('A study of reading',.3,.12,.4,.026,{kind:'heading'}),abstract=block('Abstract',.43,.45,.14,.02);
const one=block('Ada Reader',.15,.2,.12),oneMark=block('∗',.27,.199,.007,.009),oneAff=block('University of Examples',.13,.217,.16),oneEmail=block('ada@example.edu',.12,.234,.18);
const two=block('Noah Author',.57,.2,.12),twoMark=block('†',.69,.199,.007,.009),twoAff=block('Research Institute',.55,.217,.16),twoEmail=block('noah@example.edu',.54,.234,.18);
const source=[title,oneMark,twoMark,one,two,oneAff,twoAff,oneEmail,twoEmail,abstract];
const result=group(source),authors=result.filter(block=>block.metadata);
assert.equal(authors.length,2);assert.equal(authors[0].id,one.id);assert.equal(authors[1].id,two.id);
assert.equal(authors[0].text,'Ada Reader∗ University of Examples ada@example.edu');assert.equal(authors[1].text,'Noah Author† Research Institute noah@example.edu');exactParts(source,result);
assert.deepEqual(leaves(group(result)),leaves(result));checks.push('parallel author lanes group by geometry and preserve exact canonical leaves and primary ids');

const mixed=block('Aidan N. Writer\naidan@example.edu',.4,.3,.15,.014,{rects:[{x:.4,y:.3,width:.15,height:.014},{x:.36,y:.317,width:.23,height:.014}]}),mixedMark=block('∗ ‡',.55,.299,.018,.009);
const mixedSource=[title,mixedMark,mixed,abstract],mixedResult=group(mixedSource),mixedGroup=mixedResult.find(block=>block.metadata);
assert.equal(mixedGroup.text,'Aidan N. Writer∗‡ aidan@example.edu');assert.equal(compose(mixedGroup.parts,part=>part===mixed?'作者姓名 aidan@example.edu':undefined),'作者姓名∗‡ aidan@example.edu');exactParts(mixedSource,mixedResult);checks.push('compound name/email block retains the marker next to the name, including a one-line cached translation');

const noteMark=block('†',.1,.799,.006,.008),note=block('Work performed at the laboratory.\nThe note continues on another line.',.108,.8,.4,.013,{rects:[{x:.108,y:.8,width:.4,height:.013},{x:.1,y:.817,width:.45,height:.013}]}),noteSource=[title,abstract,noteMark,note];
const noteResult=group(noteSource),noteGroup=noteResult.find(b=>b.id===note.id);assert.equal(noteGroup.text,'†Work performed at the laboratory. The note continues on another line.');assert.equal(noteGroup.metadata,undefined);exactParts(noteSource,noteResult);checks.push('footnote marker joins its own prose without becoming author metadata or joining body text');

const far=block('*',.92,.1,.006,.008),math=block('y = ax',.2,.6,.12,.014,{kind:'formula'}),mathMark=block('*',.32,.599,.006,.008),caption=block('Figure 1. Samples',.2,.65,.2),captionMark=block('*',.4,.649,.006,.008),unmapped=block('Unmapped source',.1,.7,.2,.014,{rects:[]});
const uncertain=[title,abstract,far,math,mathMark,caption,captionMark,unmapped],uncertainResult=group(uncertain);
assert.ok(uncertainResult.includes(mathMark),'math operator must remain untouched');assert.ok(uncertainResult.includes(far),'distant marker remains untouched');assert.ok(uncertainResult.includes(captionMark),'caption fragments must remain separate');exactParts(uncertain,uncertainResult);checks.push('formulas, captions, unanchored and distant fragments are not force-merged');

const sameA=block('Alice Read',.2,.3,.12),sameB=block('Other Name',.2,.3,.12),ambiguous=block('*',.32,.299,.006,.009),overlap=group([sameA,sameB,ambiguous]);assert.equal(overlap.length,3);checks.push('ambiguous overlapping geometry does not guess a marker owner');
const laterName=block('Different Author',.2,.6,.15),laterEmail=block('person@example.org',.18,.617,.2),laterSource=[title,abstract,laterName,laterEmail];assert.ok(group(laterSource).every(b=>!b.metadata));checks.push('email addresses after the abstract cannot create a new author region');

const inlineAuthors=block('Ada Reader , Noah Author , June Writer\nKay Tester and Lee Observer',.1,.2,.55,.014,{kind:'heading',rects:[{x:.1,y:.2,width:.55,height:.014},{x:.1,y:.218,width:.4,height:.014}]}),inlineA=block('†',.18,.199,.006,.008),inlineB=block('†',.306,.199,.006,.008);
const inlineSpans=[{text:'Ada Reader',x:.1,y:.2,width:.08,height:.014,source:'native'},{text:', Noah Author',x:.186,y:.2,width:.12,height:.014,source:'native'}],inlineSource=[inlineA,inlineB,inlineAuthors];
const inlineResult=group(inlineSource,inlineSpans),inlineGroup=inlineResult[0];assert.equal(inlineResult.length,1);assert.equal(inlineGroup.id,inlineAuthors.id);assert.equal(inlineGroup.text,'Ada Reader†, Noah Author†, June Writer Kay Tester and Lee Observer');assert.equal(inlineGroup.inlineMarkers.length,2);exactParts(inlineSource,inlineResult);
assert.equal(compose(inlineGroup.parts,p=>p===inlineAuthors?'艾达, 诺亚, 琼恩凯, 李欧':undefined,inlineGroup.inlineMarkers),'艾达†, 诺亚†, 琼恩凯, 李欧');
assert.equal(compose(inlineGroup.parts,p=>p===inlineAuthors?'Ada Reader†, Noah Author†, June Writer Kay Tester and Lee Observer':undefined,inlineGroup.inlineMarkers),inlineGroup.text,'existing markers in a cached author translation are not duplicated');
assert.equal(compose(inlineGroup.parts,p=>p===inlineAuthors?'作者资料另行列出。':undefined,inlineGroup.inlineMarkers),inlineGroup.text,'uncertain translated author order falls back locally to original names');
assert.deepEqual(group(JSON.parse(JSON.stringify(inlineResult))).map(b=>b.text),[inlineGroup.text],'explicit marker positions survive serialization and regrouping');assert.equal(group(inlineSource).length,3,'without measured fragment edges, do not guess internal marker character positions');
checks.push('multiline author headings use exact native fragment boundaries for interior markers, retain explicit offsets and reuse cached translations safely');

const fixture=path.join(root,'../.build-cache/research-author-layout-20261127/attention-page-1-items.json');
if(fs.existsSync(fixture)){
  const actual=JSON.parse(fs.readFileSync(fixture,'utf8')).derived,expected=JSON.parse(fs.readFileSync(path.join(path.dirname(fixture),'expected-author-groups.json'),'utf8'));
  const out=group(actual),metadata=out.filter(block=>block.metadata);assert.equal(metadata.length,8,'Attention paper has eight distinct author lanes');
  for(const [index,author] of metadata.entries()){
    const row=expected[index];assert.equal(author.text,[row.name+row.marker.replace(/\s/g,''),row.affiliation,row.email].filter(Boolean).join(' '));
    assert.deepEqual(author.parts.map(part=>part.id),row.indices.map(index=>actual[index].id));
  }
  assert.ok(metadata.at(-1).text.startsWith('Illia Polosukhin∗‡ illia.polosukhin@gmail.com'));assert.deepEqual(metadata.map(block=>block.parts.filter(part=>/^[*∗⁎†‡\s]+$/u.test(part.text)).length),Array(8).fill(1));
  for(const author of metadata)assert.equal((author.text.match(/@/g)||[]).length,1,'each author retains its own email');
  exactParts(actual,out);assert.ok(out.find(b=>b.text.trim()==='Abstract'));assert.ok(!out.some(b=>/^[*∗⁎†‡\s]+$/u.test(b.text)),'all page-one superscript footnotes have confident owners');
  const groups=metadata.map(block=>({id:block.id,text:block.text,partIds:block.parts.map(part=>part.id)}));fs.writeFileSync(path.join(output,'attention-groups.json'),JSON.stringify(groups,null,2));
  checks.push('exact user-paper fixture: eight author groups, adjacent symbols, complete emails and preserved abstract/footnotes');
  const allPages=JSON.parse(fs.readFileSync(path.join(path.dirname(fixture),'attention-all-pages.json'),'utf8')).pages;
  for(const page of allPages){const source=page.derived,grouped=group(source);exactParts(source,grouped);if(source[0]?.page>1)assert.ok(grouped.every(b=>!b.metadata));}
  checks.push('all fifteen real-paper pages preserve every original block once; later pages never get author metadata');
}
const frontiersFixture=path.join(root,'../.build-cache/research-author-layout-20261127/frontiers-page-1-items.json');
if(fs.existsSync(frontiersFixture)){
  const f=JSON.parse(fs.readFileSync(frontiersFixture,'utf8'));
  const spansOf=f=>f.items.filter(item=>item.str).map(item=>({text:item.str,x:item.transform[4]/f.width,y:(f.height-item.transform[5]-item.height)/f.height,width:item.width/f.width,height:item.height/f.height,source:'native'}));
  const out=group(f.derived,spansOf(f)),author=out.find(b=>b.id==='p1-b14-90f6206ce4573f63');
  assert.equal(author.text,'Xiujie Gao†, Kefeng Ma†, Honglian Yang, Kun Wang, Bo Fu, Yingwen Zhu, Xiaojun She* and Bo Cui*');
  assert.deepEqual(author.parts.map(b=>b.id),['p1-b14-90f6206ce4573f63','p1-b12-42f50174a2aea57a','p1-b13-42f50174a2aea57a']);assert.equal(author.inlineMarkers.length,2);assert.ok(!out.some(b=>/^\s*†\s*$/.test(b.text)));exactParts(f.derived,out);
  const all=JSON.parse(fs.readFileSync(path.join(path.dirname(frontiersFixture),'frontiers-all-pages.json'),'utf8')).pages;
  for(const page of all){const grouped=group(page.derived,spansOf(page));exactParts(page.derived,grouped);for(const formula of page.derived.filter(b=>b.kind==='formula'))assert.ok(grouped.includes(formula),'formula blocks remain original objects');}
  fs.writeFileSync(path.join(output,'frontiers-groups.json'),JSON.stringify(out.filter(b=>b.parts).map(b=>({id:b.id,text:b.text,partIds:b.parts.map(p=>p.id),inlineMarkers:b.inlineMarkers})),null,2));
  checks.push('exact Frontiers PDF: two inline author daggers and the separate equal-contribution footnote are correctly attached; ten pages retain every block and formula');
}
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({status:'PASS',checks,realModelCalls:0},null,2));console.log(JSON.stringify({status:'PASS',checks,realModelCalls:0}));
