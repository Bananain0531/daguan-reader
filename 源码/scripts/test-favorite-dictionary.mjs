import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';

const output=path.resolve('.sites-runtime/favorite-dictionary-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['dictionary-import','analysis-types','word-lexeme','favorite-dictionary','ai-provider-presets']){
  const code=ts.transpileModule(fs.readFileSync('lib/'+name+'.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])(\.\/[^'"]+)\1/g,(_match,_quote,id)=>`from '${id.endsWith('.mjs')?id:id+'.mjs'}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{mdxDefinitionStrings}=await load('dictionary-import'),{lookupFavoriteDictionary,favoriteDictionaryNeedsRefresh,mergeFavoriteDictionaryResponse}=await load('favorite-dictionary');
assert.deepEqual(mdxDefinitionStrings(['direct',[[['linked']]],'** NOT FOUND **',{},null]),['direct','linked']);
const words={
  cartoon:{meaning:'n. 漫画；动画片'},cartoons:{meaning:'cartoons 独立词条：复数形式'},
  use:{meaning:'v. 使用；利用'},used:{meaning:'adj. 二手的；用过的'},
  good:{meaning:'adj. 好的；优良的'},better:{meaning:'better 独立词条：更好的'},
  saw:{meaning:'n. 锯子'},see:{meaning:'v. 看见'},
  stun:{meaning:'v. 使震惊；使昏迷'},stunned:{meaning:'adj. 震惊的；惊愕的'},
  interest:{meaning:'v. 使感兴趣'},interesting:{meaning:'adj. 有趣的'},
  realize:{meaning:'v. 实现；意识到',phonetic:'/ˈriːəlaɪz/'},realized:{meaning:'realized 独立词条：实现了'},
  meaningless:{meaning:'   '},
};
const calls=[],dictionary={name:'QA.mdx',lookup:async word=>{calls.push(word);return words[word]||null;}};
const contextAnalysis=(headword,pos,modules=[])=>({primary:'本句中的词义',mode:'deepseek',lexeme:{headword,pos},modules});
const legacyAnalysis={primary:'文中指实现',mode:'deepseek',modules:[{label:'原形与词性',items:[{text:'realize v.',entry:{headword:'realize',pos:'v.'}}]},{label:'近义词',items:[{text:'achieve v.',entry:{headword:'achieve',pos:'v.'}}]}]};

// Confirmed contextual lemmas take precedence over exact inflected spellings,
// including irregular and homographic forms whose meaning depends on usage.
for(const [word,analysis,expected] of [
  ['cartoons',contextAnalysis('cartoon','n.'),'cartoon'],
  ['used',contextAnalysis('use','v.'),'use'],
  ['used',contextAnalysis('used','adj.'),'used'],
  ['better',contextAnalysis('good','adj.'),'good'],
  ['saw',contextAnalysis('saw','n.'),'saw'],
  ['saw',contextAnalysis('see','v.'),'see'],
  ['realized',legacyAnalysis,'realize'],
  ['realizing',legacyAnalysis,'realize'],
]){
  calls.length=0;const entry=await lookupFavoriteDictionary(dictionary,word,analysis);
  assert.equal(entry.headword,expected);assert.equal(entry.meaning,words[expected].meaning);assert.deepEqual(calls,[expected],`${word} must query only its confirmed contextual headword`);assert.equal(entry.name,'QA.mdx');
}
const pastSnapshot=await lookupFavoriteDictionary(dictionary,'realized',legacyAnalysis);assert.equal(pastSnapshot.phonetic,words.realize.phonetic);
calls.length=0;const explicit=await lookupFavoriteDictionary(dictionary,'used',contextAnalysis('use','v.',[{label:'原形与词性',items:[{text:'used adj.',entry:{headword:'used',pos:'adj.'}}]}]));assert.equal(explicit.headword,'use');assert.deepEqual(calls,['use'],'Explicit validated lexical metadata takes precedence over older display modules');

const adjectivalEntry={headword:'stun',pos:'v.',gloss:'使震惊；stunned 为其过去分词作形容词'},adjectivalLegacy={primary:'震惊的；惊愕的',mode:'deepseek',modules:[{label:'原形与词性',items:[{text:'stun v. 使震惊；stunned 为其过去分词作形容词',entry:adjectivalEntry}]}]},adjectivalWrongMetadata={...adjectivalLegacy,lexeme:{headword:'stun',pos:'v.'}};
for(const analysis of [adjectivalLegacy,adjectivalWrongMetadata,contextAnalysis('stunned','adj.')]){
  calls.length=0;const matched=await lookupFavoriteDictionary(dictionary,'stunned',analysis);assert.equal(matched.headword,'stunned');assert.equal(matched.meaning,words.stunned.meaning);assert.deepEqual(calls,['stunned'],'An explicitly adjectival participle must use its adjective entry even in a legacy contradictory verb snapshot');
}
const passiveEntry={headword:'stun',pos:'v.',gloss:'使震惊；stunned 是过去分词，此处用于被动语态'},passiveAnalysis={...contextAnalysis('stun','v.'),modules:[{label:'原形与词性',items:[{text:'stun v. 使震惊；过去分词用于被动语态',entry:passiveEntry}]}]};
calls.length=0;const passiveMatched=await lookupFavoriteDictionary(dictionary,'stunned',passiveAnalysis);assert.equal(passiveMatched.headword,'stun');assert.equal(passiveMatched.meaning,words.stun.meaning);assert.deepEqual(calls,['stun'],'True passive voice retains the verb lemma');
const ambiguousParticiple={...adjectivalLegacy,modules:[{label:'原形与词性',items:[{text:'stun v. 使震惊；stunned 为过去分词',entry:{headword:'stun',pos:'v.',gloss:'使震惊；stunned 为过去分词'}}]}]};
calls.length=0;assert.equal((await lookupFavoriteDictionary(dictionary,'stunned',ambiguousParticiple)).headword,'stun');assert.deepEqual(calls,['stun'],'A participle mention alone does not invent adjectival usage');
const interestingLegacy={primary:'有趣的',mode:'deepseek',modules:[{label:'原形与词性',items:[{text:'interest v. 使感兴趣；interesting 为现在分词作形容词',entry:{headword:'interest',pos:'v.',gloss:'使感兴趣；interesting 为现在分词作形容词'}}]}]};calls.length=0;assert.equal((await lookupFavoriteDictionary(dictionary,'interesting',interestingLegacy)).headword,'interesting');assert.deepEqual(calls,['interesting']);
for(const [gloss,headword] of [
  ['过去分词；也可作形容词。本句为被动语态。','stun'],
  ['过去分词，有时也可作形容词','stun'],
  ['过去分词；也可作形容词。本句作形容词。','stunned'],
]){
  const generalForm={headword:'stun',pos:'v.',gloss},generalAnalysis={primary:'本句词义',mode:'deepseek',lexeme:{headword:'stun',pos:'v.'},modules:[{label:'原形与词性',items:[{text:'stun v. '+gloss,entry:generalForm}]}]};
  calls.length=0;const snapshot=await lookupFavoriteDictionary(dictionary,'stunned',generalAnalysis);assert.equal(snapshot.headword,headword);assert.equal(snapshot.meaning,words[headword].meaning);assert.deepEqual(calls,[headword],'General adjectival possibilities alone must not replace the actual current verb usage');
  assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,headword:'stun',meaning:words.stun.meaning},dictionary,'stunned',generalAnalysis),headword!=='stun','Refresh follows the confirmed current use, not possible uses elsewhere');
}

calls.length=0;const missingLemmaDictionary={name:'Missing lemma.mdx',lookup:async word=>{calls.push(word);return word==='used'?words.used:null;}};
assert.equal(await lookupFavoriteDictionary(missingLemmaDictionary,'used',contextAnalysis('use','v.')),null);assert.deepEqual(calls,['use'],'A missing confirmed verb lemma must not silently become the homographic adjective entry');
calls.length=0;assert.equal(await lookupFavoriteDictionary(dictionary,'meaningless'),null);assert.deepEqual(calls,['meaningless'],'Blank definitions cannot become saved dictionary snapshots');

// Without a confirmed lemma and POS, preserve the selected spelling. Do not
// truncate suffixes or treat a synonym as the original word's base form.
for(const [word,analysis,expected] of [
  ['used',undefined,'used'],
  ['realized',{primary:'意思',mode:'deepseek',modules:[]},'realized'],
  ['realizing',undefined,null],
  ['realizing',{primary:'意思',mode:'deepseek',modules:[{label:'原形与词性',items:[{text:'realize',entry:{headword:'realize'}}]}]},null],
  ['realizing',{primary:'意思',mode:'deepseek',modules:[{label:'近义词',items:[{text:'realize v.',entry:{headword:'realize',pos:'v.'}}]}]},null],
  ['realized',{...legacyAnalysis,lexeme:null},'realized'],
  ['saw',{primary:'意思',mode:'deepseek',modules:[{label:'原形与词性',items:[{text:'saw n.',entry:{headword:'saw',pos:'n.'}},{text:'see v.',entry:{headword:'see',pos:'v.'}}]}]},'saw'],
]){
  calls.length=0;const entry=await lookupFavoriteDictionary(dictionary,word,analysis);assert.equal(entry?.headword||null,expected);assert.deepEqual(calls,[word]);
}
calls.length=0;const normalized=await lookupFavoriteDictionary(dictionary,'  USED  ');assert.equal(normalized.headword,'used');assert.deepEqual(calls,['used']);

const wrongSnapshot={name:dictionary.name,headword:'cartoons',meaning:words.cartoons.meaning},correctSnapshot={name:dictionary.name,headword:'cartoon',meaning:words.cartoon.meaning},otherSnapshot={...wrongSnapshot,name:'Preserved other dictionary.mdx'},cartoonAnalysis=contextAnalysis('cartoon','n.');
assert.equal(favoriteDictionaryNeedsRefresh(undefined,dictionary,'cartoons',cartoonAnalysis),true,'A missing dictionary snapshot can be filled');
assert.equal(favoriteDictionaryNeedsRefresh(wrongSnapshot,dictionary,'cartoons',cartoonAnalysis),true,'A same-dictionary snapshot from the wrong inflection can be corrected');
assert.equal(favoriteDictionaryNeedsRefresh(correctSnapshot,dictionary,'cartoons',cartoonAnalysis),false,'An already matching headword avoids duplicate lookups');
assert.equal(favoriteDictionaryNeedsRefresh(otherSnapshot,dictionary,'cartoons',cartoonAnalysis),false,'Importing a new wordbook must retain snapshots collected from another wordbook');
assert.equal(favoriteDictionaryNeedsRefresh(wrongSnapshot,dictionary,'cartoons'),false,'No lexical metadata cannot justify reinterpreting an existing snapshot');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,meaning:words.cartoons.meaning},dictionary,'cartoons',cartoonAnalysis),true,'Legacy snapshots without headword were looked up using the original spelling');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,meaning:words.used.meaning},dictionary,'used',contextAnalysis('used','adj.')),false,'An unchanged original headword is already appropriate');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,headword:' CARTOON ',meaning:words.cartoon.meaning},dictionary,'cartoons',cartoonAnalysis),false,'Case and surrounding whitespace do not create needless refreshes');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,headword:'realized',meaning:words.realized.meaning},dictionary,'realized',legacyAnalysis),true,'A confirmed old form/POS module can repair a previous inflected-headword snapshot');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,headword:'stun',meaning:words.stun.meaning},dictionary,'stunned',adjectivalWrongMetadata),true,'A wrong legacy verb snapshot refreshes to the explicitly stated participle adjective');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,headword:'stunned',meaning:words.stunned.meaning},dictionary,'stunned',adjectivalWrongMetadata),false,'An already corrected adjective snapshot does not repeatedly refresh');
assert.equal(favoriteDictionaryNeedsRefresh({name:dictionary.name,headword:'stun',meaning:words.stun.meaning},dictionary,'stunned',passiveAnalysis),false,'A passive verb snapshot stays aligned with its contextual headword');
const longNameDictionary={...dictionary,name:'名'.repeat(305)};assert.equal(favoriteDictionaryNeedsRefresh({...wrongSnapshot,name:longNameDictionary.name.slice(0,300)},longNameDictionary,'cartoons',cartoonAnalysis),true,'Refresh recognizes the bounded name used by saved dictionary snapshots');

const current={id:'favorite-one',bookId:'book-one',kind:'word',bookTitle:'Latest title',chapterTitle:'One',text:'used',meaning:'使用；利用',context:'She used a key.',anchor:{start:{chapter:0,paragraph:0,offset:4},end:{chapter:0,paragraph:0,offset:8}},createdAt:100,available:false,contextHighlight:{start:4,end:8},details:{ai:contextAnalysis('use','v.',[{label:'原形与词性',items:[{text:'use v.',entry:{headword:'use',pos:'v.'}}]}]),dictionary:{name:'QA.mdx',headword:'used',meaning:words.used.meaning}}};
const canonicalDictionary={name:'QA.mdx',headword:'use',meaning:words.use.meaning},lateResponse={...current,bookTitle:'Older title',meaning:'旧响应中的释义',context:'Older paragraph snapshot',anchor:null,available:true,createdAt:1,contextHighlight:undefined,details:{ai:contextAnalysis('used','adj.'),dictionary:canonicalDictionary}};
const currentBefore=structuredClone(current),responseBefore=structuredClone(lateResponse),merged=mergeFavoriteDictionaryResponse(current,lateResponse);
assert.deepEqual(merged,{...current,details:{...current.details,dictionary:canonicalDictionary}},'A delayed dictionary response changes only its dictionary snapshot and preserves newer AI/lexeme/modules, meaning, context, anchor and book availability');
assert.equal(merged.details.ai,current.details.ai,'The latest AI snapshot remains intact');assert.equal(merged.meaning,'使用；利用');assert.deepEqual(current,currentBefore);assert.deepEqual(lateResponse,responseBefore,'Merging does not mutate either response or current record');
assert.equal(mergeFavoriteDictionaryResponse({...current,meaning:''},lateResponse).meaning,lateResponse.meaning,'A blank saved meaning can be filled by the dictionary response');
assert.equal(mergeFavoriteDictionaryResponse({...current,meaning:'   '},lateResponse).meaning,lateResponse.meaning,'Whitespace-only meaning is still empty');
assert.equal(mergeFavoriteDictionaryResponse(current,{...lateResponse,details:{ai:lateResponse.details.ai}}).details.dictionary,current.details.dictionary,'An omitted dictionary field does not remove an existing snapshot');
assert.throws(()=>mergeFavoriteDictionaryResponse(current,{...lateResponse,id:'different-favorite'}),/不匹配/,'A mismatched response cannot annotate another favorite');
console.log(JSON.stringify({passed:true,checks:'nested MDX links, contextual lemma priority, inflected/irregular/homographic words, explicit adjectival-participle correction and passive-verb preservation in legacy metadata, no suffix guessing, missing-lemma isolation, saved headword/source/phonetic, same-wordbook mismatch refresh, different-wordbook snapshot preservation and late dictionary-response isolation'}));
