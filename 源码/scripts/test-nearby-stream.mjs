import fs from 'node:fs';import path from 'node:path';import ts from 'typescript';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';
const output=path.resolve('.sites-runtime/nearby-stream-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-content','sample-book','analysis-types','word-lexeme','analysis-material','nearby-analysis','content-index','embedding-client','context-retrieval','deepseek-client','plot-conversation','deepseek-analysis','summary-progress','analysis-evidence','ai-usage','reader-json','nearby-response','ai-endpoint','ai-provider-presets']){
  const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/from 'cloudflare:workers'/g,"from './fixture.mjs'");fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={};');
fs.writeFileSync(path.join(output,'billed-provider-fetch.mjs'),ts.transpileModule(fs.readFileSync('lib/billed-provider-fetch.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("'cloudflare:workers'","'./fixture.mjs'").replace("'./billing'","'./billing.mjs'").replace("'./analysis-material'","'./analysis-material.mjs'"));
fs.writeFileSync(path.join(output,'billing.mjs'),"export async function reservePlatformAI(){return null}export async function settlePlatformAI(){}export async function failPlatformAI(){}");
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{completedPrimary,deepSeekJSON,readDeepSeekStream}=await load('deepseek-client'),{readNearbyResponse,nearbyResponseType}=await load('nearby-response');
const encoder=new TextEncoder(),chunk=(content,finish_reason=null,extra={})=>'data: '+JSON.stringify({choices:[{delta:{content,...extra},finish_reason}]})+'\r\n\r\n';
const sse=(text,finish='stop')=>new Response(chunk(text,finish)+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
const usageOnlyWire=chunk('{"primary":"usage-only metadata","modules":[]}','stop')+'data: '+JSON.stringify({usage:{prompt_tokens:2,completion_tokens:3}})+'\n\ndata: [DONE]\n\n';
assert.equal(await readDeepSeekStream(new Response(usageOnlyWire),()=>{}),'{"primary":"usage-only metadata","modules":[]}');
assert.equal(await readDeepSeekStream(new Response(chunk('{"ok":true}','stop')),()=>{},true),'{"ok":true}');
assert.equal(completedPrimary('{"primary":"还没结束'),null);assert.equal(completedPrimary('{"nested":{"primary":"不能显示"}}'),null);
const escaped=JSON.stringify('河岸 "你好" 😀\n换行');assert.equal(completedPrimary('{"primary":'+escaped+','),'河岸 "你好" 😀\n换行');assert.equal(completedPrimary('{"primary":"\\x"}'),null);
let release,previewResolve,calls=0,settled=false;const gate=new Promise(resolve=>release=resolve),previewSeen=new Promise(resolve=>previewResolve=resolve),previews=[];
const config={key:'fixture-only',model:'deepseek-flash',onPrimary:text=>{previews.push(text);previewResolve();}};
const pending=deepSeekJSON(config,'JSON primary first',{selectedText:'bank'},undefined,async(_url,init)=>{
  calls++;const body=JSON.parse(init.body);assert.equal(body.stream,true);assert.deepEqual(body.thinking,{type:'disabled'});
  return new Response(new ReadableStream({async start(controller){
    // Split UTF-8, SSE records, escaped quotes and JSON fields across bytes.
    const bytes=encoder.encode(': keepalive\n\n'+chunk('{"pri',null,{reasoning_content:'HIDDEN_REASONING'})+chunk('mary":"河岸"'));
    for(let offset=0;offset<bytes.length;offset+=7)controller.enqueue(bytes.subarray(offset,offset+7));
    await gate;controller.enqueue(encoder.encode(chunk(',"modules":[]}', 'stop')+'data: [DONE]\n\n'));controller.close();
  }}),{headers:{'Content-Type':'text/event-stream'}});
}).then(value=>{settled=true;return value;});
await previewSeen;assert.deepEqual(previews,['河岸']);assert.equal(settled,false,'Meaning is delivered before the rest of the JSON exists');release();assert.deepEqual(await pending,{primary:'河岸',modules:[]});assert.equal(calls,1,'Preview and modules use one provider request');
let ordinary=0;await deepSeekJSON({key:'fixture-only',model:'deepseek-flash'},'JSON',{},undefined,async(_url,init)=>{ordinary++;assert.equal(JSON.parse(init.body).stream,false);return Response.json({choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]});});assert.equal(ordinary,1);
await assert.rejects(()=>readDeepSeekStream(sse('{"primary":"河岸"}','length'),()=>{}),error=>error.kind==='length');
await assert.rejects(()=>readDeepSeekStream(new Response(chunk('{"primary":"河岸"}','stop')),()=>{}),/未完成/);
await assert.rejects(()=>readDeepSeekStream(sse('{"primary":"河岸"}','content_filter'),()=>{}),/未完成/);
const {analyzeDeepSeek}=await load('deepseek-analysis'),{defaultAnalysisSettings}=await load('analysis-types');
const input={task:'word',mode:'deepseek',bookId:'fixture',word:'bank',settings:defaultAnalysisSettings},material={task:'word',selection:null};
const compactDefault={primary:'河岸；银行（未提供原文）',form:[{headword:'bank',pos:'n.'}],reason:'没有原文，无法确定具体用法。'};
const {nearbyIdentity}=await load('nearby-analysis'),longBefore='OUTSIDE_LEFT'+'L'.repeat(1000)+'SENTENCE_LEFT'+'L'.repeat(1700)+'WORD_LEFT'+'L'.repeat(100),longAfter='R'.repeat(100)+'WORD_RIGHT'+'R'.repeat(1700)+'SENTENCE_RIGHT'+'R'.repeat(1000)+'OUTSIDE_RIGHT';
for(const task of ['word','sentence']){
  // The provider also accepts original untrimmed material; it must enforce the
  // same context bound independently of the frontend excerpt helper.
  const rawInput={...input,task},rawMaterial={task,selection:{text:'bank',context:longBefore+'bank'+longAfter,contextStart:longBefore.length,contextEnd:longBefore.length+4,paragraphs:[],cutoff:{chapter:0,paragraph:0},range:'第 1 章 · 第 1 段'}},radius=task==='word'?1200:2400,expected=longBefore.slice(-radius)+'bank'+longAfter.slice(0,radius),identity=nearbyIdentity(rawMaterial,rawInput);
  let sourceCalls=0;const rawResult=await analyzeDeepSeek(rawMaterial,rawInput,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async(_url,init)=>{
    sourceCalls++;const data=JSON.parse(JSON.parse(init.body).messages[1].content);assert.equal(data.context,expected);assert.equal(data.context,identity.before+identity.text+identity.after,'The actual streamed provider input must exactly match the context included in the cache identity');return sse(JSON.stringify(task==='word'?{...compactDefault,primary:'河岸'}:{primary:'河岸',selectionKind:'phrase',modules:data.requiredModuleIds.map(id=>({id,items:id==='grammar'?[{text:'bank 是名词短语的中心词。',references:[]}]:[]}))}));
  });
  assert.equal(sourceCalls,1);assert.equal(rawResult.source,expected);assert.equal(expected.length,radius*2+4);assert.match(expected,/WORD_LEFT/);assert.match(expected,/WORD_RIGHT/);assert.doesNotMatch(expected,/OUTSIDE_LEFT|OUTSIDE_RIGHT/);
  if(task==='word')assert.doesNotMatch(expected,/SENTENCE_LEFT|SENTENCE_RIGHT/);else{assert.match(expected,/SENTENCE_LEFT/);assert.match(expected,/SENTENCE_RIGHT/);}
}
let compactCalls=0;
const compact=await analyzeDeepSeek(material,input,{key:'fixture-only',model:'deepseek-flash'},undefined,async(_url,init)=>{
  compactCalls++;const data=JSON.parse(JSON.parse(init.body).messages[1].content);
  assert.deepEqual(data.requiredFields,['form','reason']);assert.equal('requiredModuleIds' in data,false,'Word output requests compact fields rather than model-generated module formatting');
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(compactDefault)}}]});
});
assert.equal(compactCalls,1,'A compact dictionary answer does not need a second request to generate display text/references');
assert.equal(compact.primary,compactDefault.primary);assert.deepEqual(compact.modules.map(module=>module.label),['原形与词性','判断依据']);
assert.deepEqual(compact.modules[0].items.map(item=>item.entry),[{headword:'bank',pos:'n.'}]);assert.match(compact.modules[0].items[0].text,/^bank\s+n\./);assert.deepEqual(compact.lexeme,{headword:'bank',pos:'n.'});
const multiSense=await analyzeDeepSeek(material,input,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async()=>sse(JSON.stringify({...compactDefault,form:[{headword:'bank',pos:'N',gloss:'河岸或银行'},{headword:'bank',pos:'v',gloss:'倾斜或存入银行'}]})));
assert.deepEqual(multiSense.modules[0].items.map(item=>item.entry.pos),['n.','v.'],'Explicit English abbreviations can normalize punctuation without inventing a part of speech');assert.equal(multiSense.modules[0].items.length,2,'No-context ambiguity can keep multiple lexical uses as separate rows');assert.equal(multiSense.lexeme,null,'An ambiguous general query cannot choose a dictionary headword/POS from multiple possible uses');
const primaryOnlyInput={...input,settings:{...defaultAnalysisSettings,word:{form:false,reason:false,inflections:false,synonyms:false,antonyms:false}}};
let primaryOnlyCalls=0;const primaryOnly=await analyzeDeepSeek(material,primaryOnlyInput,{key:'fixture-only',model:'deepseek-flash'},undefined,async(_url,init)=>{primaryOnlyCalls++;assert.deepEqual(JSON.parse(JSON.parse(init.body).messages[1].content).requiredFields,['lexeme']);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({primary:'河岸（通用释义）',lexeme:{headword:'bank',pos:'n.'}})}}]});});assert.equal(primaryOnlyCalls,1);assert.deepEqual(primaryOnly.modules,[],'Unchecked display modules stay hidden');assert.deepEqual(primaryOnly.lexeme,{headword:'bank',pos:'n.'},'A lightweight dictionary headword is retained even when the form display is disabled');
const unresolved=await analyzeDeepSeek(material,primaryOnlyInput,{key:'fixture-only',model:'deepseek-flash'},undefined,async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({primary:'河岸或银行，缺少原文无法确定',lexeme:null})}}]}));assert.equal(unresolved.lexeme,null);assert.deepEqual(unresolved.modules,[],'An explicitly unresolved headword does not invent a dictionary match');
for(const [selected,context,lexeme] of [
  ['cartoons','The child watches cartoons on Saturday.',{headword:'cartoon',pos:'n.'}],
  ['used','She used a key to open the door.',{headword:'use',pos:'v.'}],
  ['used','He bought a used car.',{headword:'used',pos:'adj.'}],
]){
  const start=context.indexOf(selected),wordMaterial={task:'word',selection:{text:selected,context,contextStart:start,contextEnd:start+selected.length,paragraphs:[],cutoff:{chapter:0,paragraph:0},range:'本句'}},wordInput={...input,word:selected};let lexicalCalls=0;
  const lexicalResult=await analyzeDeepSeek(wordMaterial,wordInput,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async(_url,init)=>{lexicalCalls++;const data=JSON.parse(JSON.parse(init.body).messages[1].content);assert.equal(data.selectedText,selected);assert.equal(data.context,context);return sse(JSON.stringify({primary:'本句词义',form:[lexeme],reason:'根据附近原句确定词头与词性。'}));});
  assert.equal(lexicalCalls,1);assert.deepEqual(lexicalResult.lexeme,lexeme,'The contextual inflected or independent form is carried in the result for dictionary and favorites matching');
  const hiddenInput={...primaryOnlyInput,word:selected},hiddenResult=await analyzeDeepSeek(wordMaterial,hiddenInput,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async()=>sse(JSON.stringify({primary:'本句词义',lexeme})));assert.deepEqual(hiddenResult.lexeme,lexeme);assert.deepEqual(hiddenResult.modules,[]);
}
// Provider output may correctly describe an adjectival participle in gloss but
// still use the verb base/POS. Resolve that explicit contradiction locally;
// do not spend another provider request or confuse it with true passive usage.
for(const [selected,context,entry,expected] of [
  ['stunned','Neville was looking stunned and hurt.',{headword:'stun',pos:'v.',gloss:'使震惊；stunned 为其过去分词作形容词'},{headword:'stunned',pos:'adj.'}],
  ['stunned','Neville was looking stunned and hurt.',{headword:'stunned',pos:'adj.',gloss:'震惊的；惊愕的'},{headword:'stunned',pos:'adj.'}],
  ['stunned','He was stunned by the blow.',{headword:'stun',pos:'v.',gloss:'使震惊；stunned 是过去分词，此处用于被动语态'},{headword:'stun',pos:'v.'}],
  ['stunned','He was stunned by the blow.',{headword:'stun',pos:'v.',gloss:'过去分词；也可作形容词。本句为被动语态。'},{headword:'stun',pos:'v.'}],
  ['stunned','He was stunned by the blow.',{headword:'stun',pos:'v.',gloss:'过去分词，有时也可作形容词'},{headword:'stun',pos:'v.'}],
  ['stunned','Neville was looking stunned and hurt.',{headword:'stun',pos:'v.',gloss:'过去分词；也可作形容词。本句作形容词。'},{headword:'stunned',pos:'adj.'}],
  ['better','This is a better plan.',{headword:'good',pos:'adj.',gloss:'好的；better 为其比较级'},{headword:'good',pos:'adj.'}],
  ['interesting','The story is interesting.',{headword:'interest',pos:'v.',gloss:'使感兴趣；interesting 为现在分词作形容词'},{headword:'interesting',pos:'adj.'}],
  ['stunned','Neville was looking stunned and hurt.',{headword:'stun',pos:'v.',gloss:'使震惊；stunned 为过去分词'},{headword:'stun',pos:'v.'}],
]){
  const start=context.indexOf(selected),selectedMaterial={task:'word',selection:{text:selected,context,contextStart:start,contextEnd:start+selected.length,paragraphs:[],cutoff:{chapter:0,paragraph:0},range:'本句'}},selectedInput={...input,word:selected};let semanticCalls=0;
  const semanticResult=await analyzeDeepSeek(selectedMaterial,selectedInput,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async(_url,init)=>{
    semanticCalls++;const data=JSON.parse(JSON.parse(init.body).messages[1].content);assert.equal(data.selectedText,selected);assert.equal(data.context,context);assert.equal(data.formatCorrection,undefined);return sse(JSON.stringify({primary:'本句中的词义',form:[entry],reason:'依据原句所描述的状态或动作。'}));
  });
  assert.equal(semanticCalls,1,'Explicit part-of-speech contradictions are corrected without a second provider call');assert.deepEqual(semanticResult.lexeme,expected);
  const displayed=semanticResult.modules[0].items[0];assert.equal(displayed.entry.headword,expected.headword);assert.equal(displayed.entry.pos,expected.pos);assert.ok(displayed.text.startsWith(expected.headword+' '+expected.pos),'Display text and saved lexical identity agree');assert.equal(semanticResult.primary,'本句中的词义');
}
const allInput={...input,word:'holding',settings:{...defaultAnalysisSettings,word:{form:true,reason:true,inflections:true,synonyms:true,antonyms:true}}};
const allPayload={primary:'握着（未提供原文）',form:[{headword:'hold',pos:'v.',gloss:'holding 为现在分词'}],reason:'没有原文，此处只能提供通用释义。',inflections:[{headword:'held',label:'过去式'},{headword:'held',label:'过去分词'},{headword:'holding',label:'现在分词'}],synonyms:[{headword:'grip',pos:'v.',gloss:'紧握'},{headword:'carry',pos:'v.',gloss:'携带'}],antonyms:[{headword:'release',pos:'v.',gloss:'松开'},{headword:'drop',pos:'v.',gloss:'放下'}]};
let allCalls=0;const allResult=await analyzeDeepSeek(material,allInput,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async()=>{allCalls++;return sse(JSON.stringify(allPayload));});
assert.equal(allCalls,1);assert.deepEqual(allResult.modules.map(module=>module.label),['原形与词性','判断依据','单词变形','近义词','反义词']);
for(const [moduleIndex,entries] of [[0,allPayload.form],[2,allPayload.inflections],[3,allPayload.synonyms],[4,allPayload.antonyms]]){
  assert.deepEqual(allResult.modules[moduleIndex].items.map(item=>item.entry),entries,'Each dictionary form remains its own row with lemma/POS or inflection label intact');
  for(const item of allResult.modules[moduleIndex].items){assert.ok(item.text.startsWith(item.entry.headword));assert.doesNotMatch(item.text,/\n/);}
}
assert.equal(allResult.modules[2].items.length,3,'Identical spellings for past tense and participle keep distinct labels');
const noAlternatives={...allPayload,inflections:['此词没有适合列出的变形。'],synonyms:['没有准确对应此处意思的近义词。'],antonyms:['没有合适的反义词。']};
const explained=await analyzeDeepSeek(material,allInput,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async()=>sse(JSON.stringify(noAlternatives)));
for(const module of explained.modules.slice(2)){assert.equal(module.items.length,1);assert.equal(module.items[0].entry,undefined);assert.match(module.items[0].text,/没有/);}
const legacy={primary:compactDefault.primary,modules:[{id:'form',items:[{text:'bank n.',references:['c999p999'],entry:{headword:'bank',pos:'n.'}}]},{id:'reason',items:[{text:compactDefault.reason,references:[]}]}]};
let legacyCalls=0;const oldResult=await analyzeDeepSeek(material,input,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async()=>{legacyCalls++;return sse(JSON.stringify(legacy));});assert.equal(legacyCalls,1);assert.equal(oldResult.modules[0].items[0].entry.headword,'bank','Valid legacy modules remain compatible');
let repairCalls=0,releaseRepair,repairStarted;const repairedPreviews=[],repairGate=new Promise(resolve=>releaseRepair=resolve),repairSeen=new Promise(resolve=>repairStarted=resolve);
const repairedPending=analyzeDeepSeek(material,input,{key:'fixture-only',model:'deepseek-flash',onPrimary:text=>repairedPreviews.push(text)},undefined,async()=>{
  repairCalls++;if(repairCalls===2){repairStarted();await repairGate;}return sse(JSON.stringify(repairCalls===1?{primary:'通用意思',form:[{headword:'bank',pos:'n.'}]}:compactDefault));
});
await repairSeen;assert.equal(repairedPreviews.at(-1),'通用意思','A semantic repair keeps the existing meaning visible while requesting missing fields');assert.equal(repairedPreviews.filter(value=>value===null).length,1,'Word retries only reset the initial request, not each repair');releaseRepair();
const repaired=await repairedPending;assert.equal(repairCalls,2);assert.deepEqual(repairedPreviews,[null,'通用意思',compactDefault.primary]);assert.equal(repaired.modules.length,2);
for(const invalid of [
  {...compactDefault,form:[{headword:'bank'}]},
  {...compactDefault,form:[{headword:'bank',pos:'动词'}]},
  {...allPayload,inflections:[{headword:'held'}]},
  {...allPayload,synonyms:[{headword:'grip'}]},
  {...allPayload,antonyms:[{headword:'release'}]},
  {...allPayload,inflections:['held']},
  {...allPayload,synonyms:['grip']},
  {...allPayload,antonyms:['release']},
  {...compactDefault,primary:'   '},
  {...legacy,modules:legacy.modules.map(module=>module.id==='form'?{...module,items:[{text:'bank n.',references:[]}]}:module)},
  {...legacy,modules:legacy.modules.map(module=>module.id==='form'?{...module,items:[{text:'banking n.',references:[],entry:{headword:'bank',pos:'n.'}}]}:module)},
]){
  let invalidCalls=0;const selected='inflections' in invalid?allInput:input;
  await assert.rejects(()=>analyzeDeepSeek(material,selected,{key:'fixture-only',model:'deepseek-flash',onPrimary:()=>{}},undefined,async()=>{invalidCalls++;return sse(JSON.stringify(invalid));}));
  assert.equal(invalidCalls,2,'Missing lexical information still requires repair, then fails instead of accepting malformed details');
}
let abortCalls=0;const abort=new AbortController();abort.abort();await assert.rejects(()=>deepSeekJSON(config,'JSON',{},abort.signal,async()=>{abortCalls++;return sse('{}');}),/已取消/);assert.equal(abortCalls,0);
const ndjson=(frames)=>new Response(frames.map(frame=>JSON.stringify(frame)+'\n').join(''),{headers:{'Content-Type':nearbyResponseType}});
const ui=[];const final={result:{task:'word',primary:'河岸'}};assert.deepEqual(await readNearbyResponse(ndjson([{pending:true},{primary:'河岸'},final]),text=>ui.push(text)),final);assert.deepEqual(ui,['河岸']);
assert.deepEqual(await readNearbyResponse(Response.json(final),()=>assert.fail('JSON fallback must not preview')),final);
assert.deepEqual(await readNearbyResponse(new Response(JSON.stringify({status:200,data:final}),{headers:{'Content-Type':'application/vnd.transight.stream+json'}}),()=>{}),final);
for(const frames of [[{primary:'河岸'}],[{primary:'河岸'},{error:'每日额度已用完',status:429}],[{primary:'河岸'},final,{primary:'不应显示'}]]){
  const values=[];let saved=0;await assert.rejects(()=>readNearbyResponse(ndjson(frames),text=>values.push(text)).then(value=>{saved++;return value;}));assert.equal(values.at(-1),null,'Failures clear the unvalidated preview');assert.equal(saved,0,'An incomplete/failed stream cannot reach result persistence or favorites');
}
console.log(JSON.stringify({passed:true,oneCallEarlyMeaning:true,compactWordOneCall:true,wordContextRadius:1200,sentenceContextRadius:2400,checks:'SSE/UTF-8 boundaries, hidden reasoning, complete JSON string only, raw material provider/cache source parity, compact dictionary rows, contextual lexical metadata, one-call adjectival-participle correction without changing passive verbs or comparative lemmas, strict semantic validation, legacy compatibility, repair preview retention, terminal error clearing, cancellation, ordinary JSON and gateway fallbacks'}));
