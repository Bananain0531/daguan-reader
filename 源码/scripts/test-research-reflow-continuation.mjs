import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const root=path.resolve(import.meta.dirname,'..'),out=path.resolve(root,'../.build-cache/research-author-layout-20261127/continuation-test');fs.mkdirSync(out,{recursive:true});
await build({stdin:{contents:"export{groupResearchReflowBlocks}from'./lib/research-reflow-grouping.ts';export{resolveResearchReflowTranslation,researchReflowContainsBlock}from'./lib/research-reflow.ts';export{researchSentenceLinks}from'./lib/research-sentence-links.ts';",resolveDir:root},outfile:path.join(out,'test-module.mjs'),bundle:true,format:'esm',platform:'node',logLevel:'silent'});
const {groupResearchReflowBlocks:group,resolveResearchReflowTranslation:resolve,researchReflowContainsBlock:contains,researchSentenceLinks:links}=await import(pathToFileURL(path.join(out,'test-module.mjs')));
const checks=[];let sequence=0;
const block=(text,y,extra={})=>({id:'continuation-'+sequence++,page:2,text,kind:'paragraph',rects:text.trim().split('\n').map((line,index)=>({x:/^• /.test(line)?.2:.215,y:y+index*.017,width:.6,height:.014})),...extra});
const first=block('• The first item has keys, values\n\n',.2),mixed=block('and queries in the same layer.\n• The second item supplies values\n\n',.217),last=block('and queries from the decoder.\n\n',.251),original=[first,mixed,last];
const items=group(original);assert.equal(items.length,2);assert.equal(items[0].text,'• The first item has keys, values and queries in the same layer.');assert.equal(items[1].text,'• The second item supplies values and queries from the decoder.');
assert.ok(items.every(item=>item.sourceSlices));assert.ok(items[0].rects.every(rect=>rect.y<.234));assert.ok(items[1].rects.every(rect=>rect.y>=.234-1e-8));assert.equal(items.filter(item=>contains(item,mixed.id)).length,1);assert.equal(items.find(item=>contains(item,items[1].id)),items[1]);assert.deepEqual(group(JSON.parse(JSON.stringify(items))).map(item=>[item.id,item.text]),items.map(item=>[item.id,item.text]));checks.push('mixed canonical list blocks project into independent stable items and disjoint original rows; aliases are unambiguous');

const cached=new Map([[first.id,{translation:'• 第一项中的键、值'}],[mixed.id,{translation:'和查询在同一层中。\n• 第二项提供值'}],[last.id,{translation:'和来自解码器的查询。'}]]),before=JSON.stringify([...cached]);
const translated=items.map(item=>resolve(item,cached));assert.equal(translated[0].translation,'• 第一项中的键、值和查询在同一层中。');assert.equal(translated[1].translation,'• 第二项提供值和来自解码器的查询。');assert.equal(JSON.stringify([...cached]),before);assert.ok(translated.every(item=>!item.translationAlignmentPending));checks.push('existing Chinese fragments join within each item while every cached entry remains unchanged');
const withoutBullets=new Map(cached);withoutBullets.set(mixed.id,{translation:'和查询在同一层中。第二项提供值'});const projected=items.map(item=>resolve(item,withoutBullets));assert.deepEqual(projected.map(item=>item.translation),translated.map(item=>item.translation));checks.push('omitted legacy bullets recover only through equal sentence counts and source sentence boundaries');
for(const separator of ['。•','。 • ','。\n•']){
  const inlineCache=new Map(cached);inlineCache.set(first.id,{translation:'•第一项中的键、值'});inlineCache.set(mixed.id,{translation:'和查询在同一层中'+separator+'第二项提供值'});const before=JSON.stringify([...inlineCache]),result=items.map(item=>resolve(item,inlineCache));
  assert.deepEqual(result.map(item=>item.translation),translated.map(item=>item.translation));assert.ok(result.every(item=>!item.translationAlignmentPending));assert.equal(JSON.stringify([...inlineCache]),before);
}
for(const separator of [' · ',' - ',' * ']){
  const notABullet=new Map(cached);notABullet.set(mixed.id,{translation:'和查询在同一层中'+separator+'第二项提供值'});assert.ok(items.map(item=>resolve(item,notABullet)).every(item=>item.translationAlignmentPending));
}
const extraBullet=new Map(cached);extraBullet.set(mixed.id,{translation:'• 和查询在同一层中 • 第二项提供值'});assert.ok(items.map(item=>resolve(item,extraBullet)).every(item=>item.translationAlignmentPending),'unexpected leading/extra target bullets cannot change source membership');
checks.push('proven source lists accept flattened Chinese round bullets with or without spaces; inline middots/hyphens/asterisks and mismatched counts remain excluded');
const unclear=new Map(cached);unclear.set(mixed.id,{translation:'原段译文被改成无法精确分项的一句话。'});const fallback=items.map(item=>resolve(item,unclear));assert.ok(fallback.every(item=>item.translation===undefined&&item.translationAlignmentPending));assert.equal(unclear.get(mixed.id).translation,'原段译文被改成无法精确分项的一句话。');checks.push('uncertain legacy translation alignment is explicitly marked; no words or cached translations are guessed or deleted');

const independentlyComplete=block('• This is a complete item.\n\n',.4),nextItem=block('• This is another complete item.\n\n',.42);assert.deepEqual(group([independentlyComplete,nextItem]),[independentlyComplete,nextItem]);
const unfinished=block('The analysis uses keys and values\n\n',.2),equation=block('x · y = z',.217,{kind:'formula'}),tail=block('and queries from another layer.\n\n',.234);assert.deepEqual(group([unfinished,equation,tail]),[unfinished,equation,tail]);
const caption=block('Figure 2. Attention mechanism.',.217);assert.deepEqual(group([unfinished,caption,tail]),[unfinished,caption,tail]);
const reference=block('[12] A. Reader. A prior study.',.217);assert.deepEqual(group([unfinished,reference,tail]),[unfinished,reference,tail]);
const far=block('and queries in another column.\n\n',.7,{rects:[{x:.7,y:.7,width:.25,height:.014}]});assert.deepEqual(group([unfinished,far]),[unfinished,far]);assert.deepEqual(group([unfinished,block('and the next page resumes.\n\n',.1,{page:3})]).map(b=>b.id),[unfinished.id,'continuation-'+(sequence-1)]);checks.push('complete list boundaries, captions, references, equations, columns and pages are not merged');

const fixture=path.resolve(root,'../.build-cache/research-author-layout-20261127/attention-all-pages.json');
if(fs.existsSync(fixture)){
  const pages=JSON.parse(fs.readFileSync(fixture,'utf8')).pages,source=pages[4].derived,projected=group(source),items=projected.filter(block=>block.sourceSlices);
  assert.equal(items.length,3);assert.ok(items[1].text.includes('keys, values and queries come from the same place'));assert.ok(items[0].text.includes('[38, 2, 9].'));assert.ok(items[2].text.endsWith('See Figure 2.'));
  assert.ok(items[0].rects.every(rect=>rect.y<.47));assert.ok(items[1].rects.every(rect=>rect.y>.47&&rect.y<.53));assert.ok(items[2].rects.every(rect=>rect.y>.53));
  const fragments=source.filter(block=>/^p5-b(?:27|28|29|30)-/.test(block.id));assert.equal(fragments.length,4);
  const cache=new Map(fragments.map((block,index)=>[block.id,{translation:[
    '• 在“编码器—解码器注意力”层中，查询来自上一解码器层，',
    '而记忆键和值来自编码器的输出。这使解码器中的每个位置都能关注输入序列中的所有位置。这类似于序列到序列模型中的典型机制[38, 2, 9]。\n• 编码器包含自注意力层。在自注意力层中，所有的键、值',
    '和查询都来自同一处，即编码器中上一层的输出。编码器中的每个位置都能关注上一层中的所有位置。\n• 类似地，解码器中的自注意力层允许每个位置关注',
    '解码器中截至该位置（包括该位置）的所有位置。需要阻止向左的信息流来保持自回归性质。在缩放点积注意力内部，将非法连接的值屏蔽为负无穷。见图2。',
  ][index]}]));const snapshot=JSON.stringify([...cache]),resolved=items.map(item=>resolve(item,cache));
  assert.ok(resolved[1].translation.includes('所有的键、值和查询都来自同一处'));assert.ok(!resolved[1].translation.includes('类似地'));assert.ok(resolved[2].translation.startsWith('• 类似地'));assert.equal(JSON.stringify([...cache]),snapshot);
  for(const item of resolved){const sentenceLinks=links(item);assert.ok(sentenceLinks.every(link=>!link.source.includes('• The encoder')||!link.source.includes('• Similarly')));}
  const coverage=new Map(fragments.map(part=>[part.id,[]]));for(const item of items)for(const slice of item.sourceSlices)coverage.get(slice.blockId).push([slice.start,slice.end]);
  for(const part of fragments){let end=0;for(const [start,next]of coverage.get(part.id).sort((a,b)=>a[0]-b[0])){assert.equal(start,end);end=next;}assert.equal(end,part.text.length);assert.equal(projected.filter(item=>contains(item,part.id)).length,1);}
  fs.writeFileSync(path.join(out,'attention-list-items.json'),JSON.stringify(resolved,null,2));checks.push('actual Attention physical page 5: three independently focusable items, complete Chinese second item, exact cache-range coverage and retained mathematical prose');
  const references=pages[9].derived,referenceResult=group(references);for(const block of references.filter(block=>/^p10-b(?:9|10|11|12)-/.test(block.id)))assert.ok(referenceResult.includes(block),'context links between reference fragments must not become display groups');
  const frontiers=path.resolve(root,'../.build-cache/research-author-layout-20261127/frontiers-page-1-items.json');
  if(fs.existsSync(frontiers)){
    const source=JSON.parse(fs.readFileSync(frontiers,'utf8')).derived,displayed=group(source),abstract=source.find(block=>block.id==='p1-b16-35c4a7845e592425'),tail=source.find(block=>block.id==='p1-b17-994ca4e804beb0d6');
    assert.equal(abstract.rects.at(-1).y,tail.rects[0].y,'the cached split is inside one actual PDF line');assert.ok(Math.abs(abstract.rects.at(-1).x+abstract.rects.at(-1).width-tail.rects[0].x)<1e-8);assert.ok(displayed.includes(abstract)&&displayed.includes(tail),'ordinary prose focus remains unchanged by this list-only repair');
    assert.ok(displayed.filter(block=>block.rects.length&&block.rects.every(rect=>rect.x>.35)&&block.text.length>100).length>=3);
  }
  checks.push('list-only repair preserves Frontiers existing prose focus and Attention reference-fragment boundaries');
}
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({status:'PASS',checks,realModelCalls:0},null,2));console.log(JSON.stringify({status:'PASS',checks,realModelCalls:0}));

