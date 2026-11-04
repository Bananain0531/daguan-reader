import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

// Real account resolver, encrypted config store, cache stores, analysis planners
// and durable jobs. Only external HTTP is replaced with deterministic answers.
const output=path.resolve('.sites-runtime/byok-routing-tests');fs.mkdirSync(output,{recursive:true});
const compiled=new Set();
function compile(name){
  if(!fs.existsSync(`lib/${name}.ts`)&&fs.existsSync(`lib/${name}/index.ts`))name+='/index';
  if(compiled.has(name))return name;compiled.add(name);
  let code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
  code=code.replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>{if(id==='cloudflare:workers')return `from '${path.posix.relative(path.posix.dirname(name),'fixture')||'fixture'}.mjs'`.replace("from 'fixture","from './fixture");if(id.startsWith('.')){const target=compile(path.posix.normalize(path.posix.join(path.posix.dirname(name),id)));const relative=path.posix.relative(path.posix.dirname(name),target);return `from '${relative.startsWith('.')?relative:'./'+relative}.mjs'`;}return `from '${id}'`;});
  code=code.replace(/import\('(\.\/[^']+)'\)/g,(_match,id)=>{compile(id.slice(2));return `import('${id}.mjs')`;});
  fs.mkdirSync(path.dirname(path.join(output,name+'.mjs')),{recursive:true});fs.writeFileSync(path.join(output,name+'.mjs'),code);return name;
}
for(const name of ['analysis-provider','nearby-source-store','ai-dictionary','reading-jobs','favorite-service','public-book-info','ai-connection-config','ai-dictionary-types'])compile(name);
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={READER_STORAGE:"d1",DEEPSEEK_API_KEY:"fixture-platform",AUTH_SECRET:"fixture-encryption-secret-for-tests-only-12345",EMBEDDING_API_URL:"https://embedding.invalid/v1",EMBEDDING_API_KEY:"fixture-embedding",EMBEDDING_MODEL:"fixture-embedding"};');
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{env}=await load('fixture');
const sqlite=new DatabaseSync(':memory:');for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync('drizzle/'+file,'utf8'));
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let args=[];return {bind(...values){args=values;return this;},async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){return {meta:{changes:Number(statement.run(...args).changes)}};}};},async batch(items){sqlite.exec('BEGIN');try{const values=[];for(const item of items)values.push(await item.run());sqlite.exec('COMMIT');return values;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
const queued=[];env.READING_QUEUE={async send(value){queued.push(value.jobId);}};
const {analysisRequestSchema,defaultAnalysisSettings}=await load('analysis-types');
const config=await load('ai-connection-config'),provider=await load('analysis-provider'),jobs=await load('reading-jobs');
const {ownedNearbyQuery}=await load('nearby-source-store'),{runAIDictionary}=await load('ai-dictionary');
const {saveBookIndex,getBookManifest}=await load('book-index-store'),{nativeBookSearch,findPublicBook,workKey}=await load('public-book-info');
const {completeFavoriteMeaning}=await load('favorite-service');
const text='Mara checked the brass key. She needed it to enter the quiet chamber.';
const book={id:'routing-book',title:'Routing fixture',author:'Fixture Author',format:'TXT',chapters:[{id:'one',title:'Chapter One',kind:'content',paragraphs:[text]}]};
const insertBook=(owner,value)=>sqlite.prepare('INSERT INTO library_books(owner_id,id,title,author,format,chapter_count,object_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,0)').run(owner,value.id,value.title,value.author,value.format,value.chapters.length,'fixture');
for(const owner of ['A','B']){insertBook(owner,book);await saveBookIndex(owner,book);}
const anchor={start:{chapter:0,paragraph:0,offset:5},end:{chapter:0,paragraph:0,offset:12}};
const word=analysisRequestSchema.parse({task:'word',mode:'deepseek',model:'deepseek-flash',bookId:book.id,word:'checked',anchor,nearby:{text:'checked',before:'Mara ',after:' the brass key.'},settings:defaultAnalysisSettings});
const calls=[];let fail=false,embeddingCalls=0;
globalThis.fetch=async(url,options)=>{
  if(url===env.EMBEDDING_API_URL){embeddingCalls++;throw new Error('Platform embeddings must not be requested by a custom account');}
  const body=JSON.parse(options.body),data=JSON.parse(body.messages[1].content),system=body.messages[0].content;
  calls.push({url,key:options.headers.Authorization,model:body.model,data,system});
  assert.ok(String(url).endsWith('/chat/completions'),'No custom request reaches native search, embedding, or another endpoint');
  if(fail)return new Response('',{status:401});
  let result;
  if(system.includes('Decide what evidence'))result={needsBook:false};
  else if(system.includes('search terms'))result={keywords:['Mara','brass key']};
  else if('headword' in data)result={headword:data.headword,groups:[{pos:'v.',meanings:['检查；核对']},{pos:'n.',meanings:['检查；支票']}]};
  else if(system.includes('英语阅读收藏'))result={meaning:'检查；核对',lexeme:{headword:'check',pos:'v.'}};
  else if(data.requiredFields){result={primary:'检查；核对'};for(const field of data.requiredFields)result[field]=field==='form'?[{headword:'check',pos:'v.'}]:field==='lexeme'?{headword:'check',pos:'v.'}:field==='reason'?'根据句中动作判断为 check 的过去式。':[];}
  else result={primary:'玛拉检查钥匙，准备进入房间。',...(system.includes('任务=sentence')?{selectionKind:'sentence'}:{}),primaryReferences:(data.allowedReferenceIds||[]).slice(0,1),modules:(data.requiredModuleIds||[]).map(id=>({id,items:system.includes('任务=sentence')?[{text:id==='tense'?'checked 为一般过去时。':'主语 Mara，谓语 checked，宾语 the key。',references:[]}]:[]}))};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]});
};
const nearby=async(owner,input=word)=>{const query=await ownedNearbyQuery(owner,input);return provider.runNearbyAnalysis(query.material,input,owner,undefined,{preloaded:query.preloaded});};
const before=()=>calls.length;
await nearby('A');assert.equal(calls.at(-1).key,'Bearer fixture-platform');const platformCount=before();assert.equal((await nearby('A')).cached,true);assert.equal(before(),platformCount);
const first=await config.saveAccountConnection('A',{source:'custom',baseUrl:'https://api.openai.com/v1',model:'deepseek-flash',apiKey:'fixture-custom-a'});
const customWord={...word,connectionRevision:first.revision};
await nearby('A',customWord);assert.equal(before(),platformCount+1,'Same model name on custom endpoint cannot reuse platform result');assert.equal(calls.at(-1).url,'https://api.openai.com/v1/chat/completions');assert.equal(calls.at(-1).key,'Bearer fixture-custom-a');
assert.equal((await nearby('A',customWord)).cached,true);assert.equal(before(),platformCount+1);
const second=await config.saveAccountConnection('A',{source:'custom',baseUrl:'https://api.openai.com/v1',model:'deepseek-flash',apiKey:'fixture-custom-b'});
await assert.rejects(()=>nearby('A',customWord),error=>error.status===409);assert.equal(before(),platformCount+1,'Stale browser revision fails before cache or provider use');
await nearby('A',{...word,connectionRevision:second.revision});assert.equal(before(),platformCount+2,'Key/config rotation creates a separate cache identity');assert.equal(calls.at(-1).key,'Bearer fixture-custom-b');
await nearby('B');assert.equal(calls.at(-1).key,'Bearer fixture-platform','Another account retains its own platform selection');
const third=await config.saveAccountConnection('A',{source:'custom',baseUrl:'https://api.deepseek.com',model:'fixture-custom-model',apiKey:'fixture-custom-c'});
await nearby('A',{...word,model:'ignored-client-model',connectionRevision:third.revision});assert.equal(calls.at(-1).model,'fixture-custom-model','Server config controls the actual model');assert.equal(calls.at(-1).key,'Bearer fixture-custom-c');
let dictionary=await runAIDictionary('A',{headword:'check',model:'ignored',connectionRevision:third.revision});assert.equal(dictionary.model,'fixture-custom-model');assert.equal(dictionary.groups.length,2);const dictionaryCalls=before();assert.equal((await runAIDictionary('A',{headword:'check'})).cached,true);assert.equal(before(),dictionaryCalls);
await assert.rejects(()=>runAIDictionary('A',{headword:'check',connectionRevision:first.revision}),error=>error.status===409);assert.equal(before(),dictionaryCalls);
const sentence={...word,task:'sentence',nearby:{text, before:'',after:''},anchor:{start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:text.length}},connectionRevision:third.revision};
await nearby('A',sentence);assert.equal(calls.at(-1).model,'fixture-custom-model');
const summary=analysisRequestSchema.parse({task:'summary',mode:'deepseek',bookId:book.id,summaryScope:'book',settings:defaultAnalysisSettings,connectionRevision:third.revision});
await provider.runReadingAnalysis(book,summary,'A');assert.equal(calls.at(-1).key,'Bearer fixture-custom-c');const summaryCount=before();assert.equal((await provider.runReadingAnalysis(book,summary,'A')).cached,true);assert.equal(before(),summaryCount);
const question=analysisRequestSchema.parse({task:'question',mode:'deepseek',bookId:book.id,anchor:sentence.anchor,question:'Why does Mara need the key?',settings:defaultAnalysisSettings,connectionRevision:third.revision});
const questionStart=before();await provider.runReadingAnalysis(book,question,'A');assert.ok(before()>questionStart);assert.ok(calls.slice(questionStart).every(call=>call.key==='Bearer fixture-custom-c'),'Retrieval and answer share selected user provider');
const depthStart=before();await provider.runReadingAnalysis(book,{...question,task:'depth',depthScope:'auto'},'A');assert.ok(calls.slice(depthStart).every(call=>call.key==='Bearer fixture-custom-c'),'Depth scope planning and response share selected provider');
const manifest=await getBookManifest('A',book.id),activeConfig=await config.resolveAccountAIConfig('A');let searches=0;
assert.equal(await nativeBookSearch(book.title,book.author,activeConfig,0,undefined,async()=>{searches++;throw new Error('must not call');}),null);assert.equal(searches,0);
const searchStart=before();assert.equal(await findPublicBook(manifest,activeConfig),null);assert.equal(before(),searchStart);
const publicInfo={title:book.title,author:book.author,summary:'公开来源缓存的故事概述。',characters:[],sources:[{title:'Reference',url:'https://www.sparknotes.com/lit/example/summary/'}]};
sqlite.prepare("INSERT INTO reading_public_works(work_key,status,payload_json,lease_until,expires_at,updated_at) VALUES(?,'ready',?,0,?,0)").run(await workKey(manifest),JSON.stringify(publicInfo),Date.now()+60000);
assert.deepEqual(await findPublicBook(manifest,activeConfig),publicInfo,'Custom users can reuse already verified public metadata without a platform request');
sqlite.prepare('DELETE FROM reading_public_works').run();
sqlite.prepare('INSERT INTO reading_favorites(owner_id,id,book_id,kind,book_title,chapter_title,text,meaning,context,anchor_json,created_at,details_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run('A','fav-a',book.id,'word',book.title,'Chapter One','checked','',text,JSON.stringify(anchor),Date.now(),'{}');
const favorite=await completeFavoriteMeaning('A','fav-a',undefined,true);assert.equal(favorite.favorite.meaning,'检查；核对');assert.equal(calls.at(-1).key,'Bearer fixture-custom-c');assert.equal(favorite.favorite.details.ai.model,'fixture-custom-model');
// Large-book jobs retain only public connection identity, never credentials.
const longBook={...book,id:'long-routing',chapters:[{...book.chapters[0],paragraphs:Array.from({length:16},()=>text.repeat(40))}]};insertBook('A',longBook);await saveBookIndex('A',longBook);const longManifest=await getBookManifest('A',longBook.id);
const longQuestionStart=before();await provider.runReadingAnalysis(longBook,{...question,bookId:longBook.id},'A');assert.ok(calls.slice(longQuestionStart).some(call=>call.system.includes('search terms')),'Long-book retrieval actually exercises the AI keyword planner');assert.equal(embeddingCalls,0,'Custom account must not spend the separately configured platform embedding key');
const jobInput={...summary,bookId:longBook.id};await provider.runReadingAnalysis(longBook,jobInput,'A');const noteCount=sqlite.prepare('SELECT COUNT(*) AS n FROM reading_summary_blocks WHERE owner_id=? AND book_id=?').get('A',longBook.id).n;assert.ok(noteCount>0,'Long foreground summaries create reusable source notes');
const started=await jobs.startReadingJob('A',longManifest,jobInput),jobId=started.summaryProgress.jobId;
let row=sqlite.prepare('SELECT * FROM reading_analysis_jobs WHERE id=?').get(jobId);assert.doesNotMatch(row.request_json,/fixture-custom-c|Bearer|api\.deepseek\.com/);assert.equal(JSON.parse(row.request_json).connection.revision,third.revision);
const fourth=await config.saveAccountConnection('A',{source:'custom',baseUrl:'https://api.deepseek.com',model:'fixture-custom-model',apiKey:'fixture-custom-d'});const jobCalls=before();await jobs.processReadingJob(jobId);row=sqlite.prepare('SELECT * FROM reading_analysis_jobs WHERE id=?').get(jobId);assert.equal(row.status,'failed');assert.match(row.error,/接口设置已更改/);assert.equal(before(),jobCalls,'Changed connection stops job before another paid request');
const rotatedSummaryStart=before();await provider.runReadingAnalysis(longBook,{...jobInput,connectionRevision:fourth.revision},'A');assert.ok(before()>rotatedSummaryStart,'Changed provider revision regenerates original-summary notes');assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_summary_blocks WHERE owner_id=? AND book_id=?').get('A',longBook.id).n,noteCount*2,'Different provider revisions cannot mix summary block notes');
const restarted=await jobs.startReadingJob('A',longManifest,{...jobInput,connectionRevision:fourth.revision});assert.notEqual(restarted.summaryProgress.jobId,jobId,'New provider revision gets independent job and notes');
const lookupCalls=before();await assert.rejects(()=>jobs.findReadingJob('A',jobInput),error=>error.status===409);assert.equal(before(),lookupCalls,'Stale auto-resume lookup cannot return the current provider job or charge AI');
assert.equal((await jobs.findReadingJob('A',{...jobInput,connectionRevision:fourth.revision})).summaryProgress.jobId,restarted.summaryProgress.jobId);
const savedRequest=sqlite.prepare('SELECT request_json FROM reading_analysis_jobs WHERE id=?').get(restarted.summaryProgress.jobId).request_json;
const mismatchedRequest=JSON.parse(savedRequest);mismatchedRequest.connection.revision=third.revision;sqlite.prepare('UPDATE reading_analysis_jobs SET request_json=? WHERE id=?').run(JSON.stringify(mismatchedRequest),restarted.summaryProgress.jobId);
await assert.rejects(()=>jobs.findReadingJob('A',{...jobInput,connectionRevision:fourth.revision}),error=>error.status===409,'A cached job must also carry the expected connection snapshot');
sqlite.prepare('UPDATE reading_analysis_jobs SET request_json=? WHERE id=?').run(savedRequest,restarted.summaryProgress.jobId);
const newId=restarted.summaryProgress.jobId;await jobs.processReadingJob(newId);sqlite.prepare('UPDATE reading_analysis_jobs SET next_at=0,lease_until=0 WHERE id=?').run(newId);await jobs.processReadingJob(newId);assert.equal(calls.at(-1).key,'Bearer fixture-custom-d');assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_job_notes WHERE job_id=?').get(newId).n,1);
// Resetting restores original platform cache and cannot charge the previous key.
await config.resetAccountConnection('A');const resetCount=before();assert.equal((await nearby('A')).cached,true);assert.equal(before(),resetCount,'Legacy platform result remains reusable');sqlite.prepare('UPDATE reading_analysis_jobs SET next_at=0,lease_until=0 WHERE id=?').run(newId);await jobs.processReadingJob(newId);assert.equal(sqlite.prepare('SELECT status FROM reading_analysis_jobs WHERE id=?').get(newId).status,'failed');assert.equal(before(),resetCount);
await config.saveAccountConnection('A',{source:'custom',baseUrl:'https://api.openai.com/v1',model:'fixture-custom-model',apiKey:'fixture-denied'});fail=true;const failStart=before();await assert.rejects(()=>runAIDictionary('A',{headword:'failure'}),error=>error.status===502||error.status===401);assert.ok(calls.slice(failStart).every(call=>call.key==='Bearer fixture-denied'),'Provider failure never retries using platform key');fail=false;
sqlite.close();console.log(JSON.stringify({passed:true,providerCalls:calls.length,checks:'account routing, context+dictionary+sentence+summary+question+depth+favorites, provider/revision cache isolation, stale revision rejection, no platform search/embedding for custom, durable job snapshots and revision stop, legacy cache reuse, no key fallback'}));
