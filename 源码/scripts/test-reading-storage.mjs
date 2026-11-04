import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
const output=path.resolve('.sites-runtime/reading-storage-tests');fs.mkdirSync(output,{recursive:true});
for(const name of ['book-index-store','plot-conversation','book-content','sample-book','analysis-types','analysis-material','content-index','library-types','context-store','analysis-store','book-preparation','book-preparation-types','book-images','library-store','favorite-types','favorite-context','favorite-store','favorite-translation','favorite-service','word-lexeme','deepseek-config','deepseek-client','ai-usage','text-storage','ai-endpoint','ai-connection-config','ai-connection-store','ai-connection-types','ai-provider-presets']){
  const code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '(\.\/[^']+)'/g,(_,id)=>`from '${id}.mjs'`).replace(/import \{ env \} from 'cloudflare:workers';/,"import {env} from './storage-fixture.mjs';");
  fs.writeFileSync(path.join(output,`${name}.mjs`),code);
}
fs.writeFileSync(path.join(output,'storage-fixture.mjs'),'export const env={};');
const load=name=>import(pathToFileURL(path.join(output,`${name}.mjs`))),{env}=await load('storage-fixture'),sqlite=new DatabaseSync(':memory:');
for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync(path.join('drizzle',file),'utf8'));
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let values=[];return {bind(...input){values=input;return this;},async first(){return statement.get(...values)||null;},async all(){return {results:statement.all(...values)};},async run(){return {meta:{changes:Number(statement.run(...values).changes)}};}};}};
env.DB.batch=async items=>{sqlite.exec('BEGIN');try{const values=[];for(const item of items)values.push(await item.run());sqlite.exec('COMMIT');return values;}catch(error){sqlite.exec('ROLLBACK');throw error;}};
const objects=new Map();env.BUCKET={async put(key,value){objects.set(key,value);},async get(key){return objects.has(key)?{json:async()=>JSON.parse(objects.get(key))}:null;},async delete(keys){for(const key of typeof keys==='string'?[keys]:keys)objects.delete(key);},async list({prefix}){return {objects:[...objects.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key})),truncated:false};}};
const store=await load('analysis-store'),context=await load('context-store'),library=await load('library-store'),{sampleBook}=await load('sample-book');
const book={id:'same-id',title:'Owner A original',author:'QA',format:'TXT',chapters:[{id:'one',title:'One',paragraphs:['Owner A passage.']} ]},other={...book,title:'Owner B original',chapters:[{id:'one',title:'One',paragraphs:['Owner B passage.']} ]};
for(const [owner,value] of [['A',book],['B',other]]){const key=`original-${owner}`;objects.set(key,JSON.stringify(value));sqlite.prepare('INSERT INTO library_books (owner_id,id,title,author,format,chapter_count,object_key,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(owner,value.id,value.title,value.author,value.format,1,key,1,1);}
await store.saveSummaryBlock('A',book.id,'same-key',{primary:'A summary'});await store.saveSummaryBlock('B',book.id,'same-key',{primary:'B summary'});assert.equal((await store.getSummaryBlock('A',book.id,'same-key')).primary,'A summary');assert.equal((await store.getSummaryBlock('B',book.id,'same-key')).primary,'B summary');assert.equal(await store.getSummaryBlock('C',book.id,'same-key'),null);
await context.saveContentIndex('A',book);await context.saveContentIndex('B',other);const aIndex=await context.getContentIndex('A',book),bIndex=await context.getContentIndex('B',other);assert.notEqual(aIndex.fingerprint,bIndex.fingerprint);assert.match(JSON.stringify(aIndex),/Owner A passage/);assert.doesNotMatch(JSON.stringify(aIndex),/Owner B passage/);
await context.saveVectors('A',book.id,'provider',{version:1,fingerprint:'same-source',vectors:{key:[1,0]}});await context.saveVectors('B',book.id,'provider',{version:1,fingerprint:'same-source',vectors:{key:[0,1]}});assert.deepEqual((await context.getVectors('A',book.id,'provider','same-source')).vectors.key,[1,0]);assert.deepEqual((await context.getVectors('B',book.id,'provider','same-source')).vectors.key,[0,1]);
await store.saveReadingCutoff('A',book.id,{chapter:0,paragraph:0});await store.saveReadingCutoff('B',book.id,{chapter:0,paragraph:0});

const favorites=await load('favorite-store');
const favoriteAnchor={start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:5}};
const favoriteInput={bookId:book.id,kind:'word',anchor:favoriteAnchor,word:'Owner',meaning:'所有者'};
const savedFavorite=await favorites.saveFavorite('A',favoriteInput);await favorites.saveFavorite('A',favoriteInput);
assert.equal((await favorites.listFavorites('A')).length,1);assert.equal((await favorites.listFavorites('B')).length,0);
await favorites.removeFavorite('B',savedFavorite.id);assert.equal((await favorites.listFavorites('A')).length,1);
await assert.rejects(()=>favorites.saveFavorite('C',favoriteInput),/不在你的书架/);
await assert.rejects(()=>favorites.saveFavorite('A',{...favoriteInput,anchor:{...favoriteAnchor,end:{chapter:0,paragraph:0,offset:999}}}),/无效/);
const sentenceSaved=await favorites.saveFavorite('A',{bookId:book.id,kind:'sentence',anchor:{start:favoriteAnchor.start,end:{chapter:0,paragraph:0,offset:book.chapters[0].paragraphs[0].length}},meaning:''});
assert.equal(sentenceSaved.text,book.chapters[0].paragraphs[0]);assert.equal(sentenceSaved.context,book.chapters[0].paragraphs[0]);
assert.equal((await favorites.listFavorites('A')).length,2);
const phraseSaved=await favorites.saveFavorite('A',{bookId:book.id,kind:'sentence',anchor:{start:favoriteAnchor.start,end:{chapter:0,paragraph:0,offset:7}},meaning:'所有者 A'});
assert.equal(phraseSaved.text,'Owner A');assert.equal(phraseSaved.kind,'sentence');assert.equal(phraseSaved.meaning,'所有者 A');assert.equal(phraseSaved.context,book.chapters[0].paragraphs[0]);assert.equal((await favorites.listFavorites('A')).length,3);
await favorites.saveFavorite('A',{bookId:book.id,kind:'sentence',anchor:phraseSaved.anchor,meaning:'所有者 A'});assert.equal((await favorites.listFavorites('A')).length,3);
await assert.rejects(()=>favorites.saveFavorite('A',{bookId:book.id,kind:'word',anchor:phraseSaved.anchor,word:'Owner A',meaning:''}),/英文单词/);
await favorites.removeFavorite('A',phraseSaved.id);assert.equal((await favorites.listFavorites('A')).length,2);

// Real persistence around a mocked provider: resolved meanings cost no request,
// failures retain originals, retries are idempotent, and late cancellation wins.
const service=await load('favorite-service'),originalFetch=globalThis.fetch;
env.DEEPSEEK_API_KEY='test-fixture-only';let translationCalls=0,translationMode='ok';
globalThis.fetch=async(_url,init)=>{translationCalls++;const sent=JSON.parse(init.body),data=JSON.parse(sent.messages[1].content);assert.equal(data.selectedText,'unlisted');assert.equal(data.nearbyContext,'');
  if(translationMode==='fail')return new Response('',{status:402});
  if(translationMode==='cancel'){const all=await favorites.listFavorites('A');await favorites.removeFavorite('A',all.find(f=>f.text==='unlisted').id);}
  const meaning=translationMode==='invalid'?'English only':'未列出的';return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({meaning,lexeme:{headword:'unlisted',pos:'adj.'}})}}]});};
try{
 const supplied=await service.saveFavoriteWithMeaning('A',{...favoriteInput,details:{ai:{primary:'所有者',mode:'deepseek',modules:[{label:'原形与词性',items:[{text:'owner n.',entry:{headword:'owner',pos:'n.'}}]}]}}});assert.equal(supplied.favorite.meaning,'所有者');assert.equal(translationCalls,0,'A single explicit legacy form needs no extra identity request');
 const pending={bookId:book.id,kind:'word',word:'unlisted',meaning:''};
 const translated=await service.saveFavoriteWithMeaning('A',pending);assert.equal(translated.favorite.meaning,'未列出的');assert.equal(translationCalls,1);
 await service.completeFavoriteMeaning('A',translated.favorite.id);assert.equal(translationCalls,1);
 await assert.rejects(()=>service.completeFavoriteMeaning('B',translated.favorite.id),/当前账号/);assert.equal(translationCalls,1);
 await favorites.updateFavoriteMeaning('A',translated.favorite.id,'不应覆盖');assert.equal((await favorites.getFavorite('A',translated.favorite.id)).meaning,'未列出的');
 await favorites.removeFavorite('A',translated.favorite.id);
 translationMode='fail';const failed=await service.saveFavoriteWithMeaning('A',pending);assert.match(failed.translationError,/余额/);assert.equal((await favorites.getFavorite('A',failed.favorite.id)).meaning,'');
 translationMode='invalid';const invalid=await service.completeFavoriteMeaning('A',failed.favorite.id);assert.match(invalid.translationError,/有效中文/);assert.equal((await favorites.getFavorite('A',failed.favorite.id)).meaning,'');
 translationMode='ok';const retry=await service.completeFavoriteMeaning('A',failed.favorite.id);assert.equal(retry.favorite.meaning,'未列出的');assert.equal(retry.favorite.id,failed.favorite.id);
 await favorites.removeFavorite('A',retry.favorite.id);
 translationMode='cancel';await assert.rejects(()=>service.saveFavoriteWithMeaning('A',pending),/已移除/);assert.ok(!(await favorites.listFavorites('A')).some(f=>f.text==='unlisted'));
 // A quota rejection preserves the original favorite and makes no provider call.
 translationMode='ok';Object.assign(env,{AI_LIMITS_ENABLED:'true',AI_USER_DAILY_LIMIT:'1',AI_SITE_DAILY_LIMIT:'1',AI_USER_MINUTE_LIMIT:'1'});
 const quotaFirst=await service.saveFavoriteWithMeaning('A',pending);assert.equal(quotaFirst.favorite.meaning,'未列出的');
 await favorites.removeFavorite('A',quotaFirst.favorite.id);const beforeQuota=translationCalls;
 const quotaBlocked=await service.saveFavoriteWithMeaning('A',pending);assert.match(quotaBlocked.translationError,/站点今日/);assert.equal(translationCalls,beforeQuota);
 assert.equal((await favorites.getFavorite('A',quotaBlocked.favorite.id)).meaning,'');
 const quotaRetry=await service.completeFavoriteMeaning('A',quotaBlocked.favorite.id);assert.match(quotaRetry.translationError,/站点今日/);assert.equal(translationCalls,beforeQuota);
 await favorites.removeFavorite('A',quotaBlocked.favorite.id);delete env.AI_LIMITS_ENABLED;
}finally{globalThis.fetch=originalFetch;}

// Dictionary and AI snapshots are independent and survive later enrichments.
const aiSnapshot={primary:'文中指拥有者。',mode:'deepseek',model:'fixture',modules:[{label:'原形与词性',items:[{text:'owner n. 所有者',entry:{headword:'owner',pos:'n.',gloss:'所有者'}}]}]};
const dictionarySnapshot={name:'QA dictionary',meaning:'owner\n1. 所有者\n2. 主人\n'+('详细词条。'.repeat(650)),phonetic:'/ˈəʊnə/'};
const detailed=await favorites.saveFavorite('A',{...favoriteInput,details:{dictionary:dictionarySnapshot,ai:aiSnapshot}});
assert.equal(detailed.id,savedFavorite.id);assert.deepEqual(detailed.details,{dictionary:dictionarySnapshot,ai:aiSnapshot});assert.equal(detailed.meaning,aiSnapshot.primary);
assert.equal(detailed.createdAt,savedFavorite.createdAt);
const newDictionary={name:'New dictionary',meaning:'n. 主人；物主'};
const refreshedDictionary=await favorites.saveFavorite('A',{...favoriteInput,meaning:'词典中的主人',details:{dictionary:newDictionary}});
assert.deepEqual(refreshedDictionary.details.dictionary,newDictionary);assert.deepEqual(refreshedDictionary.details.ai,aiSnapshot);assert.equal(refreshedDictionary.meaning,aiSnapshot.primary);
const newAI={primary:'当前句中是拥有者。',mode:'deepseek',modules:[]};
const refreshedAI=await favorites.saveFavorite('A',{...favoriteInput,details:{ai:newAI}});
assert.deepEqual(refreshedAI.details,{dictionary:newDictionary,ai:newAI});assert.equal(refreshedAI.meaning,newAI.primary);
await favorites.updateFavoriteAI('A',savedFavorite.id,{primary:'较早的自动请求',mode:'deepseek',modules:[]});
assert.deepEqual((await favorites.getFavorite('A',savedFavorite.id)).details.ai,newAI);
await assert.rejects(()=>favorites.updateFavoriteAI('B',savedFavorite.id,newAI),/当前账号/);
const linkedDictionary={name:'Linked QA.mdx',meaning:'v. 实现；意识到',headword:'realize'};
await favorites.updateFavoriteDictionary('A',savedFavorite.id,linkedDictionary);
assert.deepEqual((await favorites.getFavorite('A',savedFavorite.id)).details.dictionary,linkedDictionary);assert.deepEqual((await favorites.getFavorite('A',savedFavorite.id)).details.ai,newAI);
await assert.rejects(()=>favorites.updateFavoriteDictionary('B',savedFavorite.id,linkedDictionary),/当前账号/);
await assert.rejects(()=>favorites.updateFavoriteDictionary('A',sentenceSaved.id,linkedDictionary),/单词收藏/);
// Even with a dictionary meaning, new clients request one brief AI translation.
let autoCalls=0;
globalThis.fetch=async()=>{autoCalls++;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({meaning:'未列出的词',lexeme:{headword:'unlisted',pos:'adj.'}})}}]});};
try{
 const autoInput={bookId:book.id,kind:'word',word:'unlisted',meaning:'词典释义',details:{dictionary:{name:'QA',meaning:'词典释义'}}};
 const autoSaved=await service.saveFavoriteWithMeaning('A',autoInput);assert.equal(autoCalls,1);assert.equal(autoSaved.favorite.details.ai.primary,'未列出的词');assert.equal(autoSaved.favorite.details.dictionary.meaning,'词典释义');
 assert.deepEqual(autoSaved.favorite.details.ai.lexeme,{headword:'unlisted',pos:'adj.'},'Dictionary meanings cannot skip the contextual lexical identity');
 await service.saveFavoriteWithMeaning('A',autoInput);assert.equal(autoCalls,1);
 await favorites.removeFavorite('A',autoSaved.favorite.id);
 await assert.rejects(()=>favorites.updateFavoriteAI('A',autoSaved.favorite.id,newAI),/已移除/);
}finally{globalThis.fetch=originalFetch;}

// Identity enrichment adds metadata to old snapshots; it does not rewrite an
// explicit explanation, a dictionary snapshot, the selected spelling or review meaning.
const lexicalCases=[
 {word:'cartoons',context:'The children watched cartoons after lunch.',lexeme:{headword:'cartoon',pos:'n.'}},
 {word:'used',context:'She used the pencil to draw.',lexeme:{headword:'use',pos:'v.'}},
 {word:'used',context:'He bought a used car yesterday.',lexeme:{headword:'used',pos:'adj.'}},
 {word:'better',context:'This plan is better than the last one.',lexeme:{headword:'good',pos:'adj.'}},
];
let lexicalCalls=0,expectedLexical;
globalThis.fetch=async(_url,init)=>{lexicalCalls++;const body=JSON.parse(init.body),data=JSON.parse(body.messages[1].content);assert.equal(data.selectedText,expectedLexical.word);assert.equal(data.nearbyContext,expectedLexical.context);assert.match(body.messages[0].content,/不能机械去除/);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({meaning:'新的自动释义',lexeme:expectedLexical.lexeme})}}]});};
try{
 for(const [index,current] of lexicalCases.entries()){
  expectedLexical=current;const existingAI={primary:'原有精确词义',mode:'deepseek',model:'original-fixture',modules:index===0?[]:[{label:'判断依据',items:[{text:'原有上下文解释'}]}]},existingDictionary={name:'Old dictionary',meaning:'原有词典快照'};
  const legacyFavorite=await favorites.saveFavorite('A',{bookId:book.id,kind:'word',word:current.word,details:{ai:existingAI,dictionary:existingDictionary}});
  sqlite.prepare('UPDATE reading_favorites SET context=? WHERE owner_id=? AND id=?').run(current.context,'A',legacyFavorite.id);
  const before=lexicalCalls,enriched=await service.completeFavoriteMeaning('A',legacyFavorite.id,undefined,true);
  assert.equal(lexicalCalls,before+1);assert.equal(enriched.favorite.text,current.word);assert.equal(enriched.favorite.meaning,existingAI.primary);
  assert.deepEqual(enriched.favorite.details.ai,{...existingAI,lexeme:current.lexeme});assert.deepEqual(enriched.favorite.details.dictionary,existingDictionary);
  await service.completeFavoriteMeaning('A',legacyFavorite.id,undefined,true);assert.equal(lexicalCalls,before+1,'A completed identity does not trigger another provider request');
  await favorites.updateFavoriteAI('A',legacyFavorite.id,{primary:'较晚自动结果',mode:'deepseek',modules:[],lexeme:{headword:'wrong',pos:'n.'}});
  assert.deepEqual((await favorites.getFavorite('A',legacyFavorite.id)).details.ai,{...existingAI,lexeme:current.lexeme},'Late requests cannot replace an existing identity or explanation');
  await assert.rejects(()=>service.completeFavoriteMeaning('B',legacyFavorite.id,undefined,true),/当前账号/);assert.equal(lexicalCalls,before+1);
  await favorites.removeFavorite('A',legacyFavorite.id);
 }
 expectedLexical={word:'ambiguous',context:'',lexeme:null};
 const unresolved=await favorites.saveFavorite('A',{bookId:book.id,kind:'word',word:'ambiguous',details:{ai:{primary:'原有通用释义',mode:'deepseek',modules:[]}}});
 const beforeNull=lexicalCalls,attempted=await service.completeFavoriteMeaning('A',unresolved.id,undefined,true);assert.equal(attempted.favorite.details.ai.lexeme,null);assert.equal(attempted.favorite.meaning,'原有通用释义');
 await service.completeFavoriteMeaning('A',unresolved.id,undefined,true);assert.equal(lexicalCalls,beforeNull+1,'Explicit null remembers an uncertain identity without repeated calls');
 await favorites.updateFavoriteAI('A',unresolved.id,{primary:'不应覆盖',mode:'deepseek',modules:[],lexeme:{headword:'guess',pos:'n.'}});assert.equal((await favorites.getFavorite('A',unresolved.id)).details.ai.lexeme,null);
 await favorites.removeFavorite('A',unresolved.id);await assert.rejects(()=>favorites.updateFavoriteAI('A',unresolved.id,{primary:'较晚结果',mode:'deepseek',modules:[],lexeme:null}),/已移除/);
 // A sentence still requests and accepts only the original meaning field.
 globalThis.fetch=async(_url,init)=>{const body=JSON.parse(init.body);assert.doesNotMatch(body.messages[0].content,/lexeme/);return Response.json({choices:[{finish_reason:'stop',message:{content:'{"meaning":"她离开了。"}'}}]});};
 const {translateFavoriteContent}=await load('favorite-translation');assert.deepEqual(await translateFavoriteContent({kind:'sentence',text:'She left.',context:'She left.'},{key:'fixture-only',model:'deepseek-flash'}),{meaning:'她离开了。'});
}finally{globalThis.fetch=originalFetch;}

// Old snapshots could contain a verbal lemma while their own form gloss
// explicitly identified the selected participle as an adjective. Read-time
// correction repairs both display and dictionary identity without another AI
// request or rewriting unrelated saved content.
const stunnedContext='because Neville was looking stunned and hurt.';
const stunnedAI={primary:'惊愕的；震惊的',mode:'deepseek',model:'legacy-fixture',lexeme:{headword:'stun',pos:'v.'},modules:[
 {label:'原形与词性',items:[{text:'stun v. 使震惊；stunned 为其过去分词作形容词',entry:{headword:'stun',pos:'v.',gloss:'使震惊；stunned 为其过去分词作形容词'}}]},
 {label:'判断依据',items:[{text:'Neville 看起来惊愕且受伤，描述他的情绪状态。'}]},
 {label:'近义词',items:[{text:'shocked adj. 震惊的',entry:{headword:'shocked',pos:'adj.',gloss:'震惊的'}}]},
]};
const stunnedDictionary={name:'Legacy QA.mdx',headword:'stun',meaning:'stun v. 使震惊；使失去知觉',phonetic:'/stʌn/'};
const stunnedSaved=await favorites.saveFavorite('A',{bookId:book.id,kind:'word',word:'stunned',meaning:'原有复习释义',details:{ai:stunnedAI,dictionary:stunnedDictionary}});
sqlite.prepare('UPDATE reading_favorites SET context=?,meaning=?,details_json=? WHERE owner_id=? AND id=?').run(stunnedContext,'原有复习释义',JSON.stringify({ai:stunnedAI,dictionary:stunnedDictionary}),'A',stunnedSaved.id);
const stunnedStored=sqlite.prepare('SELECT details_json FROM reading_favorites WHERE owner_id=? AND id=?').get('A',stunnedSaved.id);
assert.deepEqual(JSON.parse(stunnedStored.details_json).ai.lexeme,{headword:'stun',pos:'v.'},'Fixture is genuinely the incorrect persisted legacy identity');
let stunnedCalls=0;
globalThis.fetch=async()=>{stunnedCalls++;throw new Error('Resolved legacy adjective must not request AI');};
try{
 const corrected=await favorites.getFavorite('A',stunnedSaved.id),listed=(await favorites.listFavorites('A')).find(item=>item.id===stunnedSaved.id);
 for(const item of [corrected,listed]){
  assert.equal(item.text,'stunned');assert.equal(item.meaning,'原有复习释义');assert.equal(item.context,stunnedContext);
  assert.deepEqual(item.details.ai.lexeme,{headword:'stunned',pos:'adj.'});
  const form=item.details.ai.modules[0].items[0];assert.equal(form.entry.headword,'stunned');assert.equal(form.entry.pos,'adj.');assert.match(form.text,/^stunned adj\./);
  assert.equal(item.details.ai.primary,stunnedAI.primary);assert.equal(item.details.ai.model,stunnedAI.model);assert.equal(item.details.ai.mode,stunnedAI.mode);
  assert.deepEqual(item.details.ai.modules.slice(1),stunnedAI.modules.slice(1));assert.deepEqual(item.details.dictionary,stunnedDictionary);
 }
 const completed=await service.completeFavoriteMeaning('A',stunnedSaved.id,undefined,true);assert.deepEqual(completed.favorite,corrected);assert.equal(stunnedCalls,0);
 assert.deepEqual(JSON.parse(sqlite.prepare('SELECT details_json FROM reading_favorites WHERE owner_id=? AND id=?').get('A',stunnedSaved.id).details_json),{ai:stunnedAI,dictionary:stunnedDictionary},'Reading and completion preserve the original persisted snapshot');
 await assert.rejects(()=>favorites.getFavorite('B',stunnedSaved.id),/当前账号/);await assert.rejects(()=>service.completeFavoriteMeaning('B',stunnedSaved.id,undefined,true),/当前账号/);
 await favorites.removeFavorite('B',stunnedSaved.id);assert.deepEqual((await favorites.getFavorite('A',stunnedSaved.id)).details.ai,corrected.details.ai);assert.equal(stunnedCalls,0);
 const matchedDictionary={name:stunnedDictionary.name,headword:'stunned',meaning:'adj. 惊愕的；震惊的',phonetic:'/stʌnd/'};
 const rematched=await favorites.updateFavoriteDictionary('A',stunnedSaved.id,matchedDictionary);assert.deepEqual(rematched.details.dictionary,matchedDictionary);assert.deepEqual(rematched.details.ai,corrected.details.ai);assert.equal(rematched.meaning,'原有复习释义');assert.equal(stunnedCalls,0);
 await assert.rejects(()=>favorites.updateFavoriteDictionary('B',stunnedSaved.id,stunnedDictionary),/当前账号/);assert.deepEqual((await favorites.getFavorite('A',stunnedSaved.id)).details.dictionary,matchedDictionary);
 await favorites.removeFavorite('A',stunnedSaved.id);
 await assert.rejects(()=>service.completeFavoriteMeaning('A',stunnedSaved.id,undefined,true),/已移除/);await assert.rejects(()=>favorites.updateFavoriteDictionary('A',stunnedSaved.id,matchedDictionary),/已移除/);await assert.rejects(()=>favorites.updateFavoriteAI('A',stunnedSaved.id,stunnedAI),/已移除/);
 assert.ok(!(await favorites.listFavorites('A')).some(item=>item.id===stunnedSaved.id));assert.equal(stunnedCalls,0,'Correction and rejected owner/cancellation operations never call the provider');
}finally{globalThis.fetch=originalFetch;}

// Sentence excerpts preserve the exact selected occurrence, including legacy
// paragraph snapshots, repeated words, quotation attribution and Unicode.
const views=await load('favorite-context');
const paragraph='Mara waited. The letter had a silver seal, and the letter felt heavy. She left.';
const secondLetter=paragraph.lastIndexOf('letter'),excerpt=views.wordSentenceContext(paragraph,secondLetter,6);
assert.equal(excerpt.text,'The letter had a silver seal, and the letter felt heavy.');assert.equal(excerpt.text.slice(excerpt.highlight.start,excerpt.highlight.end),'letter');assert.equal(excerpt.highlight.start,excerpt.text.lastIndexOf('letter'));
const repeatedAnchor={start:{chapter:0,paragraph:0,offset:secondLetter},end:{chapter:0,paragraph:0,offset:secondLetter+6}};
assert.deepEqual(views.decodeWordContext(paragraph,'letter',repeatedAnchor),excerpt);
assert.deepEqual(views.decodeWordContext(views.encodeWordContext(paragraph,secondLetter,6),'letter',repeatedAnchor),excerpt);
for(const [source,word,expected] of [
 ['Dr. Smith read the letter. He left.','letter','Dr. Smith read the letter.'],
 ['“Did you see the letter?” she asked. Mara left.','letter','“Did you see the letter?” she asked.'],
 ['The bird 🕊️ flew away. She kept the letter.','letter','She kept the letter.'],
 ['The price was 3.14 dollars. He paid.','dollars','The price was 3.14 dollars.']
]){const value=views.wordSentenceContext(source,source.indexOf(word),word.length);assert.equal(value.text,expected);assert.equal(value.text.slice(value.highlight.start,value.highlight.end),word);}
const longSource=Array.from({length:50},(_,i)=>'She kept the letter '+i+'.').join(' '),lastLetter=longSource.lastIndexOf('letter');
const longAnchor={start:{chapter:0,paragraph:0,offset:lastLetter},end:{chapter:0,paragraph:0,offset:lastLetter+6}};
const oldWindow=longSource.slice(lastLetter-500,lastLetter-500+2000),oldView=views.decodeWordContext(oldWindow,'letter',longAnchor);
assert.equal(oldView.text,'She kept the letter 49.');assert.equal(oldView.text.slice(oldView.highlight.start,oldView.highlight.end),'letter');
const sameTitleGroups=views.groupFavoritesByBook([{...savedFavorite,bookId:'book-one',bookTitle:'Same title',createdAt:1},{...sentenceSaved,bookId:'book-one',bookTitle:'Same title',createdAt:2},{...savedFavorite,id:'different',bookId:'book-two',bookTitle:'Same title',available:false,createdAt:3}]);
assert.equal(sameTitleGroups.length,2);assert.equal(sameTitleGroups[0].bookId,'book-two');assert.equal(sameTitleGroups[0].available,false);assert.equal(sameTitleGroups[1].words,1);assert.equal(sameTitleGroups[1].sentences,1);
// Read the old format without rewriting the stored source, including when the
// source book is gone. New records persist the excerpt and relative highlight.
const newContext=views.encodeWordContext('Owner A passage. Later she left.',0,5);
sqlite.prepare('UPDATE reading_favorites SET context = ? WHERE owner_id = ? AND id = ?').run(newContext,'A',savedFavorite.id);
const newRead=await favorites.getFavorite('A',savedFavorite.id);assert.equal(newRead.context,'Owner A passage.');assert.deepEqual(newRead.contextHighlight,{start:0,end:5});
sqlite.prepare('UPDATE reading_favorites SET context = ? WHERE owner_id = ? AND id = ?').run('Owner A passage. Later she left.','A',savedFavorite.id);
const oldRead=await favorites.getFavorite('A',savedFavorite.id);assert.equal(oldRead.context,'Owner A passage.');assert.deepEqual(oldRead.contextHighlight,{start:0,end:5});

const plan=sqlite.prepare('EXPLAIN QUERY PLAN SELECT * FROM reading_favorites WHERE owner_id = ? ORDER BY created_at DESC').all('A');assert.match(JSON.stringify(plan),/idx_reading_favorites_owner_created/);

// Chinese source anchors are removed only after source deletion succeeds.
const chineseRow=(owner,id)=>sqlite.prepare('INSERT INTO chinese_reading_books(owner_id,book_id,content_revision,state_json,version,updated_at) VALUES(?,?,?,?,?,?)').run(owner,id,'fixture-revision',JSON.stringify({note:owner}),1,1);
chineseRow('A',book.id);chineseRow('B',book.id);chineseRow('A',sampleBook.id);chineseRow('B',sampleBook.id);
sqlite.prepare('INSERT INTO chinese_reading_preferences(owner_id,preferences_json,updated_at) VALUES(?,?,?)').run('A','{}',1);
const deleteSource=env.BUCKET.delete;env.BUCKET.delete=async()=>{throw new Error('QA source deletion interrupted');};
await assert.rejects(()=>library.removeBook('A',book.id),/deletion interrupted/);env.BUCKET.delete=deleteSource;
assert.equal(sqlite.prepare('SELECT deleted FROM library_books WHERE owner_id=? AND id=?').get('A',book.id).deleted,0);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_books WHERE owner_id=? AND book_id=?').get('A',book.id).n,1);

await library.removeBook('A',book.id);assert.equal((await favorites.getFavorite('A',savedFavorite.id)).context,'Owner A passage.');assert.deepEqual((await favorites.getFavorite('A',savedFavorite.id)).contextHighlight,{start:0,end:5});await favorites.updateFavoriteMeaning('A',sentenceSaved.id,'所有者 A 的段落。');assert.equal((await favorites.getFavorite('A',sentenceSaved.id)).meaning,'所有者 A 的段落。');assert.equal((await favorites.listFavorites('A')).length,2);assert.ok((await favorites.listFavorites('A')).every(f=>!f.available));await assert.rejects(()=>favorites.saveFavorite('A',favoriteInput),/不在你的书架/);await favorites.removeFavorite('A',savedFavorite.id);assert.equal((await favorites.listFavorites('A')).length,1);assert.equal(await store.getSummaryBlock('A',book.id,'same-key'),null);assert.equal((await store.getSummaryBlock('B',book.id,'same-key')).primary,'B summary');assert.equal(await store.getReadingCutoff('A',book.id),null);assert.ok(await store.getReadingCutoff('B',book.id));assert.ok(![...objects.keys()].some(key=>key.startsWith(context.contextPrefix('A',book.id))));assert.ok([...objects.keys()].some(key=>key.startsWith(context.contextPrefix('B',book.id))));assert.equal((await library.getBook('B',book.id)).book.title,'Owner B original');
await store.saveSummaryBlock('A',book.id,'late',{primary:'Late summary'});assert.equal(await store.getSummaryBlock('A',book.id,'late'),null);await assert.rejects(()=>context.saveContentIndex('A',book),/已经移除/);await assert.rejects(()=>store.saveReadingCutoff('A',book.id,{chapter:0,paragraph:0}),/已经移除/);
await store.saveSummaryBlock('A',sampleBook.id,'sample-key',{primary:'A sample'});await store.saveSummaryBlock('B',sampleBook.id,'sample-key',{primary:'B sample'});await library.removeBook('A',sampleBook.id);assert.equal(await store.getSummaryBlock('A',sampleBook.id,'sample-key'),null);assert.equal((await store.getSummaryBlock('B',sampleBook.id,'sample-key')).primary,'B sample');await store.saveSummaryBlock('A',sampleBook.id,'late',{primary:'Late sample'});assert.equal(await store.getSummaryBlock('A',sampleBook.id,'late'),null);await assert.rejects(()=>context.saveContentIndex('A',sampleBook),/已经移除/);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_books WHERE owner_id=?').get('A').n,0);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_books WHERE owner_id=?').get('B').n,2);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_preferences WHERE owner_id=?').get('A').n,1,'Deleting a book preserves account reading preferences');
await library.restoreSample('A',sampleBook.id);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM chinese_reading_books WHERE owner_id=? AND book_id=?').get('A',sampleBook.id).n,0,'Restoring an example does not resurrect deleted annotations');
sqlite.close();console.log('PASS: real SQLite migrations/queries, account-isolated favorites, deduplication, book grouping, sentence-only word excerpts/exact highlights and legacy retention, automatic translation/retry and cancellation, summary and text/vector storage, imported/sample deletion cleanup, Chinese notes cleanup and source-failure retention, and late-write rejection.');
