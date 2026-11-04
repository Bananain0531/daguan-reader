import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/research-translation-batching-tests');
fs.mkdirSync(output,{recursive:true});
for(const name of ['research-translation-types','research-translation-batching']){
  const code=ts.transpileModule(fs.readFileSync('lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from (['"])(\.\/[^'"]+)\1/g,(_match,_quote,id)=>`from '${id}.mjs'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
const {selectResearchTranslationBatch:select}=await import(pathToFileURL(path.join(output,'research-translation-batching.mjs')));
const {researchTranslationLimits:limits,researchTranslationRequestSchema:requestSchema,researchTranslationAnswerSchema:answerSchema}=await import(pathToFileURL(path.join(output,'research-translation-types.mjs')));
const checks=[];
function block(index,text,continuation){
  const sourceHash=index.toString(16).padStart(64,'0');
  return {id:`p1-b${index}-${sourceHash.slice(-16)}`,page:1,index,text,sourceHash,...(continuation?{continuation}:{})};
}
function context(index,text='Context preserves 80% probability, \u03b2, \ud83d\ude00 and every original space. '){
  return {previous:[{id:block(1000+index,'').id,page:1,text:text.repeat(900).slice(0,900)}],next:[{id:block(2000+index,'').id,page:1,text:text.repeat(900).slice(0,900)}]};
}
const bytes=blocks=>new TextEncoder().encode(JSON.stringify(blocks)).byteLength;
const outputEstimate=blocks=>blocks.reduce((sum,item)=>sum+70+Array.from(item.text,character=>character.charCodeAt(0)<=127?.9:character.length*1.8).reduce((a,b)=>a+b,0),0);
function drain(candidates,options){
  const remaining=[...candidates],result=[];
  while(remaining.length){
    const batch=select(remaining,options);
    assert.ok(batch.length,'Every valid first block must fit, including maximum source and continuation');
    assert.ok(batch.length<=12&&batch.reduce((sum,item)=>sum+item.text.length,0)<=5400);
    assert.ok(bytes(batch)<=80_000&&outputEstimate(batch)<=6000.000001);
    batch.forEach((item,index)=>assert.strictEqual(item,remaining[index],'Selection keeps exact objects in prefix order'));
    result.push(...batch);remaining.splice(0,batch.length);
  }
  assert.deepEqual(result,candidates,'Draining batches must omit, repeat and modify no source block');
  return result;
}

const short=Array.from({length:31},(_unused,index)=>block(index,`Original paragraph ${index}: 12 mg, p < 0.05.\n\n`));
assert.equal(limits.batchBlocks,12);assert.equal(select(short).length,12);
assert.equal(select(short,{maxBlocks:3}).length,3);
assert.deepEqual(select([]),[]);
for(const [maxBlocks,expected] of [[0,1],[-4,1],[1,1],[3.9,3],[99,12],[Infinity,12],[-Infinity,1],[NaN,12]])assert.equal(select(short,{maxBlocks}).length,expected);
drain(short);checks.push('short paragraphs batch up to twelve, warmup remains configurable, and every exact block survives repeated selection');

const long=Array.from({length:7},(_unused,index)=>block(index,'A'.repeat(1800)));
assert.equal(select(long).length,3);assert.equal(select(long).reduce((sum,item)=>sum+item.text.length,0),5400);
const head=[block(99,'A'.repeat(1799)),block(100,'B'.repeat(1800)),block(101,'C'.repeat(1800)),block(102,'tail')];
assert.equal(select(head).length,3,'Do not skip a block or take a slice to fill the source cap');
drain(long);drain(head);checks.push('long blocks stop at the 5400-source-character ceiling without splitting or skipping the next candidate');

const isolateIds=new Set([short[2].id,short[8].id]);
assert.deepEqual(select(short,{isolateIds}),short.slice(0,2));
assert.deepEqual(select(short.slice(2),{isolateIds}),[short[2]]);
assert.deepEqual(select(short.slice(3),{isolateIds}),short.slice(3,8));
const isolated=drain(short,{isolateIds});assert.equal(isolated.length,short.length);
assert.deepEqual([...isolateIds],[short[2].id,short[8].id]);checks.push('incomplete retry IDs run alone and later isolated candidates remain queued in original order');

const cjk=Array.from({length:12},(_unused,index)=>block(index,'\u4e2d'.repeat(450)));
assert.equal(select(cjk).length,6,'Conservative output budgeting must constrain non-ASCII source before 7500 output tokens');
const maximum=block(44,'\u4e2d'.repeat(1800),context(44,'\u4e2d'));
assert.equal(select([maximum,...cjk]).length,4);
assert.strictEqual(select([maximum])[0],maximum);
drain(cjk);drain([maximum,...cjk]);checks.push('non-ASCII output estimates leave token headroom and a maximum-sized source with full context always fits');

const wire=Array.from({length:12},(_unused,index)=>block(index,'\u0000'.repeat(450),context(index,'\u4e2d')));
const wireBatch=select(wire);
assert.ok(wireBatch.length>0&&wireBatch.length<12);
assert.ok(bytes(wireBatch)<=80_000&&bytes(wire.slice(0,wireBatch.length+1))>80_000);
drain(wire);checks.push('UTF-8 serialization includes Unicode context and escaped source characters within the 80000-byte block envelope');

const mixed=Array.from({length:83},(_unused,index)=>{
  const seed=['Scientific 12 mg and p < 0.05. ','\u4e2d\u6587\u03b2','\ud83d\ude00\ud842\udfb7','\u0000\n\t'][index%4],text=seed.repeat(1+(index*43)%90).slice(0,1800);
  return block(index,text,index%3?context(index):undefined);
});
const before=structuredClone(mixed);
for(const item of mixed){if(item.continuation){for(const side of [item.continuation.previous,item.continuation.next]){side.forEach(Object.freeze);Object.freeze(side);}Object.freeze(item.continuation);}Object.freeze(item);}
Object.freeze(mixed);
drain(mixed,{isolateIds:new Set([mixed[7].id,mixed[50].id])});assert.deepEqual(mixed,before);
assert.equal(drain(mixed).map(item=>item.text).join(''),mixed.map(item=>item.text).join(''));
checks.push('mixed ASCII, CJK, astral Unicode, control escapes and frozen continuations remain character-exact through bounded batches');

const request={documentId:'pdf-'+'a'.repeat(64),title:'Batch bounds',targetLanguage:'zh-CN',providerRevision:'test',blocks:short.slice(0,12)};
assert.equal(requestSchema.safeParse(request).success,true);
assert.equal(requestSchema.safeParse({...request,blocks:short.slice(0,13)}).success,false);
assert.equal(requestSchema.safeParse({...request,blocks:[...long.slice(0,3),block(15,'A')]}).success,false);
assert.equal(answerSchema.safeParse({translations:short.slice(0,12).map(item=>({id:item.id,translation:'Complete translation'}))}).success,true);
assert.equal(answerSchema.safeParse({translations:short.slice(0,13).map(item=>({id:item.id,translation:'Complete translation'}))}).success,false);
checks.push('request and response schemas accept twelve complete entries and still enforce source and count limits');

const report={passed:true,checks,realModelCalls:0,errors:[]};
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
console.log('PASS '+checks.length+' translation batching checks; no model calls.');
