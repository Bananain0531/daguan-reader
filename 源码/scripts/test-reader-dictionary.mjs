import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';

const output=path.resolve('.sites-runtime/reader-dictionary-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id==='react'?'./react-fixture.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['reader-dictionary','favorite-dictionary','word-lexeme','analysis-types','sample-book','ai-provider-presets'])compile('lib/'+name+'.ts',name);
compile('components/use-reader-dictionary.ts','use-reader-dictionary');
// A minimal hook host applies React's state/effect dependency and cleanup
// contracts to the real transpiled hook. Async dictionary responses are gated
// independently, including responses arriving after unmount or prop changes.
fs.writeFileSync(path.join(output,'react-fixture.mjs'),`
let host;
export function useState(initial){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot){slot=current.slots[index]={kind:'state',value:typeof initial==='function'?initial():initial};slot.set=next=>{if(!current.mounted)return;const value=typeof next==='function'?next(slot.value):next;if(!Object.is(value,slot.value)){slot.value=value;current.schedule();}};}return [slot.value,slot.set];}
export function useMemo(factory,deps){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot)slot=current.slots[index]={kind:'memo'};if(!slot.deps||deps.length!==slot.deps.length||deps.some((value,i)=>!Object.is(value,slot.deps[i]))){slot.deps=deps;slot.value=factory();}return slot.value;}
export function useEffect(effect,deps){const current=host,index=current.cursor++;let slot=current.slots[index];if(!slot)slot=current.slots[index]={kind:'effect'};const changed=!slot.deps||deps.length!==slot.deps.length||deps.some((value,i)=>!Object.is(value,slot.deps[i]));if(changed){slot.deps=deps;current.effects.push(()=>{slot.cleanup?.();slot.cleanup=effect();});}}
export function createHookRenderer(fn,args){const current={fn,args,slots:[],effects:[],cursor:0,mounted:true,queued:false,renders:0,value:null,
  schedule(){if(this.queued||!this.mounted)return;this.queued=true;queueMicrotask(()=>{this.queued=false;if(this.mounted)this.render();});},
  render(){if(++this.renders>200)throw new Error('Unexpected hook render loop');this.cursor=0;this.effects=[];const previous=host;host=this;try{this.value=this.fn(...this.args);}finally{host=previous;}for(const effect of this.effects)effect();},
  setProps(...next){this.args=next;this.render();},
  unmount(){this.mounted=false;for(const slot of this.slots)if(slot.kind==='effect')slot.cleanup?.();}
};current.render();return current;}
`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{useReaderDictionary}=await load('use-reader-dictionary'),{createHookRenderer}=await load('react-fixture'),{readerDictionaryTarget,builtInReaderDictionary}=await load('reader-dictionary');
const flush=async()=>{for(let turn=0;turn<12;turn++)await Promise.resolve();},deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
const analysis=(headword,pos,modules=[])=>({primary:'文中词义',mode:'deepseek',lexeme:{headword,pos},modules});
const identity=(book,paragraph,word)=>JSON.stringify({book,paragraph,word});
const entries={cartoons:{meaning:'cartoons 原词条'},cartoon:{meaning:'n. 漫画；动画片'},used:{meaning:'adj. 二手的；用过的'},use:{meaning:'v. 使用；利用'},stunned:{meaning:'adj. 震惊的'},stun:{meaning:'v. 使震惊'},bank:{meaning:'n. 河岸'},letter:{meaning:'n. 信'}};
let providerCalls=0;globalThis.fetch=async()=>{providerCalls++;throw new Error('Reader dictionary must never call an AI or network provider');};
const calls=[],dictionary={name:'QA.mdx',async lookup(word){calls.push(word);return entries[word]||null;}};

const current=createHookRenderer(useReaderDictionary,[dictionary,'cartoons',identity('A',0,'cartoons')]);
assert.equal(current.value.busy,true);assert.equal(current.value.confirmed,false);await flush();assert.equal(current.value.definition.headword,'cartoons');assert.equal(current.value.definition.meaning,entries.cartoons.meaning);assert.deepEqual(calls,['cartoons']);
current.setProps(dictionary,'cartoons',identity('A',0,'cartoons'),analysis('cartoon','n.'));
assert.equal(current.value.definition,null,'The old inflected definition disappears immediately when AI establishes a different headword');assert.equal(current.value.busy,true);assert.equal(current.value.headword,'cartoon');assert.equal(current.value.pos,'n.');assert.equal(current.value.confirmed,true);await flush();assert.equal(current.value.definition.meaning,entries.cartoon.meaning);assert.deepEqual(calls,['cartoons','cartoon']);
current.setProps(dictionary,'cartoons',identity('A',0,'cartoons'),{...analysis('cartoon','n.'),primary:'更新后的中文解释'});await flush();assert.deepEqual(calls,['cartoons','cartoon'],'Unrelated AI explanation changes do not repeat the same dictionary lookup');
current.setProps(dictionary,'cartoons',identity('A',1,'cartoons'),analysis('cartoon','n.'));assert.equal(current.value.definition,null,'The same spelling in a different paragraph cannot show the previous source snapshot');await flush();assert.equal(calls.length,3);
current.setProps(dictionary,'cartoons',identity('B',1,'cartoons'),analysis('cartoon','n.'));assert.equal(current.value.definition,null,'Changing books invalidates a same-spelling dictionary snapshot');await flush();assert.equal(calls.length,4);

for(const [word,metadata,expected,pos] of [
  ['used',analysis('use','v.'),'use','v.'],['used',analysis('used','adj.'),'used','adj.'],
  ['stunned',{primary:'惊愕的',mode:'deepseek',lexeme:{headword:'stun',pos:'v.'},modules:[{label:'原形与词性',items:[{text:'stun v.',entry:{headword:'stun',pos:'v.',gloss:'stunned 为过去分词作形容词'}}]}]},'stunned','adj.'],
  ['stunned',{primary:'受到震动',mode:'deepseek',lexeme:{headword:'stun',pos:'v.'},modules:[{label:'原形与词性',items:[{text:'stun v.',entry:{headword:'stun',pos:'v.',gloss:'过去分词；也可作形容词。本句为被动语态。'}}]}]},'stun','v.'],
]){
  const before=calls.length;current.setProps(dictionary,word,identity('A',before,word),metadata);assert.equal(current.value.definition,null);assert.equal(current.value.headword,expected);assert.equal(current.value.pos,pos);await flush();assert.equal(current.value.definition.headword,expected);assert.equal(current.value.definition.meaning,entries[expected].meaning);assert.deepEqual(calls.slice(before),[expected]);
}
current.unmount();

const missingCalls=[],missing={name:'Missing lemma.mdx',async lookup(word){missingCalls.push(word);return word==='cartoons'?entries.cartoons:null;}},missingView=createHookRenderer(useReaderDictionary,[missing,'cartoons',identity('A',0,'cartoons')]);await flush();assert.equal(missingView.value.definition.headword,'cartoons');
missingView.setProps(missing,'cartoons',identity('A',0,'cartoons'),analysis('cartoon','n.'));await flush();assert.equal(missingView.value.definition,null);assert.equal(missingView.value.headword,'cartoon');assert.equal(missingView.value.confirmed,true);assert.equal(missingView.value.busy,false);assert.deepEqual(missingCalls,['cartoons','cartoon'],'A missing confirmed lemma never falls back to the unrelated exact inflection');missingView.unmount();

const exactGate=deferred(),lemmaGate=deferred(),raceCalls=[],slow={name:'Slow.mdx',async lookup(word){raceCalls.push(word);return word==='cartoons'?exactGate.promise:lemmaGate.promise;}},race=createHookRenderer(useReaderDictionary,[slow,'cartoons',identity('A',0,'cartoons')]);
race.setProps(slow,'cartoons',identity('A',0,'cartoons'),analysis('cartoon','n.'));exactGate.resolve(entries.cartoons);await flush();assert.equal(race.value.definition,null);assert.equal(race.value.busy,true,'An obsolete exact-spelling response cannot finish a canonical lookup');assert.equal(race.value.headword,'cartoon');lemmaGate.resolve(entries.cartoon);await flush();assert.equal(race.value.definition.headword,'cartoon');assert.deepEqual(raceCalls,['cartoons','cartoon']);race.unmount();

const bankGate=deferred(),selectionCalls=[],selectionDictionary={name:'Selections.mdx',async lookup(word){selectionCalls.push(word);return word==='bank'?bankGate.promise:entries[word];}},selection=createHookRenderer(useReaderDictionary,[selectionDictionary,'bank',identity('A',0,'bank')]);
selection.setProps(selectionDictionary,'letter',identity('A',1,'letter'));assert.equal(selection.value.definition,null);await flush();assert.equal(selection.value.definition.headword,'letter');bankGate.resolve(entries.bank);await flush();assert.equal(selection.value.definition.headword,'letter','A slow old word response cannot replace the new selection');assert.deepEqual(selectionCalls,['bank','letter']);selection.unmount();

const oldPositionGate=deferred(),newPositionGate=deferred(),positionCalls=[],positionDictionary={name:'Positions.mdx',async lookup(word){positionCalls.push(word);return positionCalls.length===1?oldPositionGate.promise:newPositionGate.promise;}},position=createHookRenderer(useReaderDictionary,[positionDictionary,'used',identity('A',0,'used'),analysis('use','v.')]);
position.setProps(positionDictionary,'used',identity('B',2,'used'),analysis('use','v.'));newPositionGate.resolve({meaning:'Latest position dictionary result'});await flush();assert.equal(position.value.definition.meaning,'Latest position dictionary result');oldPositionGate.resolve({meaning:'Obsolete position dictionary result'});await flush();assert.equal(position.value.definition.meaning,'Latest position dictionary result','A same-word/same-lemma response from an old book or anchor cannot overwrite the new position');assert.deepEqual(positionCalls,['use','use']);position.unmount();

const oldDictionaryGate=deferred(),importCalls=[],firstDictionary={name:'Same name.mdx',async lookup(word){importCalls.push('old:'+word);return oldDictionaryGate.promise;}},secondDictionary={name:'Same name.mdx',async lookup(word){importCalls.push('new:'+word);return {meaning:'New imported edition'};}},reimport=createHookRenderer(useReaderDictionary,[firstDictionary,'bank',identity('A',0,'bank')]);
reimport.setProps(secondDictionary,'bank',identity('A',0,'bank'));assert.equal(reimport.value.definition,null);await flush();assert.equal(reimport.value.definition.meaning,'New imported edition');oldDictionaryGate.resolve({meaning:'Old imported edition'});await flush();assert.equal(reimport.value.definition.meaning,'New imported edition','Same filename does not make different dictionary objects interchangeable');assert.deepEqual(importCalls,['old:bank','new:bank']);reimport.unmount();

const closedGate=deferred(),closed=createHookRenderer(useReaderDictionary,[{name:'Closing.mdx',lookup:async()=>closedGate.promise},'bank',identity('A',0,'bank')]);closed.unmount();const beforeClose=closed.renders;closedGate.resolve(entries.bank);await flush();assert.equal(closed.renders,beforeClose,'Unmount cleanup prevents a late response from updating a closed reader');
const failures={name:'Errors.mdx',async lookup(word){if(word==='bank')throw new Error('词典读取失败');return entries[word]||null;}},errorView=createHookRenderer(useReaderDictionary,[failures,'letter',identity('A',0,'letter')]);await flush();assert.equal(errorView.value.definition.headword,'letter');errorView.setProps(failures,'bank',identity('A',1,'bank'));assert.equal(errorView.value.definition,null);await flush();assert.equal(errorView.value.error,'词典读取失败');assert.equal(errorView.value.definition,null);assert.equal(errorView.value.busy,false);errorView.setProps(failures,'letter',identity('A',2,'letter'));assert.equal(errorView.value.error,'');await flush();assert.equal(errorView.value.definition.headword,'letter');assert.equal(errorView.value.error,'','A new successful query clears the prior lookup error');errorView.unmount();

const emptyCalls=[],emptyDictionary={name:'Empty.mdx',async lookup(word){emptyCalls.push(word);return entries[word];}},empty=createHookRenderer(useReaderDictionary,[emptyDictionary,'',identity('A',0,''),analysis('bank','n.')]);await flush();assert.equal(empty.value.definition,null);assert.equal(empty.value.headword,'');assert.equal(empty.value.busy,false);assert.equal(empty.value.confirmed,false);empty.setProps(emptyDictionary,'   ',identity('B',1,''));await flush();assert.deepEqual(emptyCalls,[],'An empty selection never queries the dictionary even if old AI metadata exists');
empty.setProps(emptyDictionary,'bank',identity('A',0,'bank'));await flush();assert.equal(empty.value.definition.headword,'bank');empty.setProps(emptyDictionary,'',identity('A',0,''));assert.equal(empty.value.definition,null);assert.equal(empty.value.busy,false);empty.setProps(emptyDictionary,'bank',identity('A',0,'bank'));assert.equal(empty.value.definition,null);assert.equal(empty.value.busy,true,'Returning to an old key after clearing the selection starts a fresh lookup rather than exposing its prior snapshot');await flush();assert.equal(empty.value.definition.headword,'bank');assert.deepEqual(emptyCalls,['bank','bank']);empty.unmount();
assert.equal(readerDictionaryTarget(null,'bank','sample-A').dictionary,builtInReaderDictionary);assert.equal(readerDictionaryTarget(null,'letter','sample-B').dictionary,builtInReaderDictionary,'Built-in dictionary identity is stable across renders');
const builtIn=createHookRenderer(useReaderDictionary,[null,'bank','sample-bank']);await flush();assert.equal(builtIn.value.definition.name,'内置示例词典');assert.equal(builtIn.value.definition.headword,'bank');assert.match(builtIn.value.definition.meaning,/河岸/);builtIn.unmount();
assert.equal(providerCalls,0,'All original/canonical and retry-free dictionary queries are local, without additional AI requests');
console.log(JSON.stringify({passed:true,providerCalls,checks:'immediate exact lookup, AI-confirmed canonical matching, contextual adjective/passive distinction, missing-lemma no-fallback, dictionary/selection identity, same-name reimport, delayed-response/unmount cleanup, visible lookup errors, empty words and stable built-in dictionary'}));
