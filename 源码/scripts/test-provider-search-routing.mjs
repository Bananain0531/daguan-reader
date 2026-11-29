import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

// Run real account encryption, D1 stores, source validation, analysis and durable
// jobs together. All paid provider HTTP is deterministic and uses fixture keys.
const output=path.resolve('.sites-runtime/provider-search-routing-tests');fs.mkdirSync(output,{recursive:true});
const compiled=new Set();
function compile(name){
  if(compiled.has(name))return;compiled.add(name);
  let code=ts.transpileModule(fs.readFileSync(`lib/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
  code=code.replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>{if(id==='cloudflare:workers')return "from './fixture.mjs'";if(id.startsWith('./')){compile(id.slice(2));return `from '${id}.mjs'`;}return `from '${id}'`;});
  code=code.replace(/import\('(\.\/[^']+)'\)/g,(_match,id)=>{compile(id.slice(2));return `import('${id}.mjs')`;});
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['analysis-provider','nearby-source-store','reading-jobs','public-book-info','ai-connection-config'])compile(name);
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={READER_STORAGE:"d1",DEEPSEEK_API_KEY:"fixture-platform-NEVER",AUTH_SECRET:"fixture-search-encryption-secret-123456789",AI_LIMITS_ENABLED:"true"};');
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{env}=await load('fixture');
const sqlite=new DatabaseSync(':memory:');for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync('drizzle/'+file,'utf8'));
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let args=[];return {bind(...values){args=values;return this;},async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){return {meta:{changes:Number(statement.run(...args).changes)}};}};},async batch(items){sqlite.exec('BEGIN');try{const values=[];for(const item of items)values.push(await item.run());sqlite.exec('COMMIT');return values;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
env.READING_QUEUE={async send(){}};
const {analysisRequestSchema,defaultAnalysisSettings}=await load('analysis-types');
const config=await load('ai-connection-config'),provider=await load('analysis-provider'),jobs=await load('reading-jobs');
const {ownedNearbyQuery}=await load('nearby-source-store');
const {saveBookIndex,getBookManifest}=await load('book-index-store');
const {findPublicBook,publicSummary}=await load('public-book-info');
const text='Mara checked the brass key. She needed it to enter the quiet chamber.';
const newBook=(id,long=false)=>({id,title:'Routing Valley '+id,author:'Fixture Author',format:'TXT',chapters:[{id:'one',title:'Chapter One',kind:'content',paragraphs:long?Array.from({length:16},()=>text.repeat(40)):[text]}]});
async function addBook(owner,book){sqlite.prepare('INSERT INTO library_books(owner_id,id,title,author,format,chapter_count,object_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,0)').run(owner,book.id,book.title,book.author,book.format,book.chapters.length,'fixture');await saveBookIndex(owner,book);return getBookManifest(owner,book.id);}
const custom=(key,extra={})=>({source:'custom',service:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',apiKey:key,webSearch:true,searchProtocol:'deepseek',...extra});
const save=(owner,key,extra={})=>config.saveAccountConnection(owner,custom(key,extra));
const resolved=async owner=>({...await config.resolveAccountAIConfig(owner),owner});
const calls=[],failures=new Map();let searchMode='valid';
const source='https://www.sparknotes.com/lit/fixture/summary/';
const summaryText='玛拉带着一把钥匙回到山谷，起初只想查明失踪信件的来历。她逐渐发现旧宅与家人的秘密有关，在朋友帮助下确认了真实的身份。经历误解与冲突之后，她打开房间找到证据，解开误会并与伙伴和解，最终决定留在山谷重新开始生活。';
globalThis.fetch=async(url,options)=>{
  const body=JSON.parse(options.body),key=options.headers.Authorization?.replace('Bearer ',''),native=String(url).endsWith('/anthropic/v1/messages');
  calls.push({url,key,body,native});assert.notEqual(key,'fixture-platform-NEVER','A custom route must never spend platform credentials');assert.equal(new URL(url).hostname,'api.deepseek.com');
  if(native){
    assert.equal(options.headers['x-api-key'],key);assert.equal(options.redirect,'manual');
    if(failures.has(key))return new Response('private upstream detail',{status:failures.get(key)});
    const query=body.messages[0].content,identity=JSON.parse(query.match(/\{"title":.*?\}/)[0]);
    assert.equal(query.includes(text),false,'Public lookup sends bibliographic metadata, never uploaded body text');
    const report={matched:true,title:searchMode==='wrong-work'?'Entirely Different Novel':identity.title,author:searchMode==='wrong-work'?'Unrelated Writer':identity.author,coverage:'full-plot',summary:summaryText,characters:[],sources:[source]};
    return Response.json({stop_reason:'end_turn',content:[...(searchMode==='no-sources'?[]:[{type:'web_search_tool_result',content:[{type:'web_search_result',url:source,title:'Verified plot'}]}]),{type:'text',text:JSON.stringify(report)}]});
  }
  assert.ok(String(url).endsWith('/chat/completions'),'Words/answers use normal inference');
  const data=JSON.parse(body.messages[1].content),system=body.messages[0].content;let result;
  if(system.includes('Decide what evidence'))result={needsBook:false};
  else if(system.includes('search terms'))result={keywords:['Mara','brass key']};
  else if(data.requiredFields){result={primary:'检查；核对'};for(const field of data.requiredFields)result[field]=field==='form'?[{headword:'check',pos:'v.'}]:field==='lexeme'?{headword:'check',pos:'v.'}:field==='reason'?'这里表示 check 的过去式。':[];}
  else result={primary:'玛拉检查钥匙，准备进入房间。',...(system.includes('任务=sentence')?{selectionKind:'sentence'}:{}),primaryReferences:(data.allowedReferenceIds||[]).slice(0,1),modules:(data.requiredModuleIds||[]).map(id=>({id,items:system.includes('任务=sentence')?[{text:id==='tense'?'checked 为一般过去时。':'主语 Mara，谓语 checked，宾语 the key。',references:[]}]:[]}))};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]});
};
const nativeCount=()=>calls.filter(call=>call.native).length;
const anchor={start:{chapter:0,paragraph:0,offset:0},end:{chapter:0,paragraph:0,offset:text.length}};
const question=(book,revision,spoilerFree=false)=>analysisRequestSchema.parse({task:'question',mode:'deepseek',bookId:book.id,anchor,question:'Why does Mara need the key?',settings:{...defaultAnalysisSettings,spoilerFree},connectionRevision:revision});
const summary=(book,revision)=>analysisRequestSchema.parse({task:'summary',mode:'deepseek',bookId:book.id,summaryScope:'book',settings:defaultAnalysisSettings,connectionRevision:revision});
const lookup=async(manifest,owner)=>{const statuses=[];const info=await findPublicBook(manifest,await resolved(owner),{onStatus:status=>statuses.push(status)});return {info,status:statuses.at(-1)};};

// Real encrypted settings select the user's key; custom source caches stay private to the account/configuration.
const a=await save('A','fixture-user-a'),fresh=newBook('fresh');const manifest=await addBook('A',fresh);
const live=await lookup(manifest,'A');assert.equal(live.status.status,'searched');assert.equal(live.info.summary,summaryText);assert.equal(calls.at(-1).key,'fixture-user-a');
assert.equal(sqlite.prepare('SELECT owner_id FROM reading_ai_usage ORDER BY created_at DESC LIMIT 1').get().owner_id,'A','Search quota is charged against the requesting reader');
const count=calls.length,cached=await lookup(manifest,'A');assert.equal(cached.status.status,'cached');assert.equal(calls.length,count);
await save('B','fixture-user-b');await addBook('B',fresh);assert.equal((await lookup(manifest,'B')).status.status,'searched');assert.equal(calls.length,count+1,'A custom endpoint cannot populate another account’s trusted cache');
assert.match(publicSummary(live.info,summary(fresh,a.revision),'deepseek-flash',live.status).range,/本次检索/);assert.match(publicSummary(cached.info,summary(fresh,a.revision),'deepseek-flash',cached.status).range,/已缓存/);

// Permission failures and cooldowns must be scoped by account and connection.
const isolated=newBook('isolated'),im=await addBook('A',isolated);await addBook('B',isolated);failures.set('fixture-user-a',403);
const denied=await lookup(im,'A');assert.equal(denied.info,null);assert.equal(denied.status.status,'unavailable');const deniedCount=nativeCount();await lookup(im,'A');assert.equal(nativeCount(),deniedCount,'Repeated failures respect short cooldown');
assert.equal((await lookup(im,'B')).status.status,'searched','A denied account cannot poison another account search');failures.delete('fixture-user-a');
const rotated=newBook('rotated'),rm=await addBook('A',rotated);failures.set('fixture-user-a',401);assert.equal((await lookup(rm,'A')).info,null);await save('A','fixture-user-rotated');assert.equal((await lookup(rm,'A')).status.status,'searched','Changing key/settings does not inherit previous permission failure');

// The global summary worker resolves the same user settings, not platform state.
const jobBook=newBook('job'),jm=await addBook('A',jobBook),jobSettings=await config.getAccountConnection('A');
const started=await jobs.startReadingJob('A',jm,summary(jobBook,jobSettings.revision)),jobId=started.summaryProgress.jobId;
await jobs.processReadingJob(jobId);const completed=await jobs.getReadingJob('A',jobId);assert.equal(completed.result.provenance,'public');assert.equal(completed.result.webSearch.status,'searched');assert.equal(calls.at(-1).key,'fixture-user-rotated');
const persisted=sqlite.prepare('SELECT request_json FROM reading_analysis_jobs WHERE id=?').get(jobId).request_json;assert.doesNotMatch(persisted,/fixture-user|Bearer|api\.deepseek/);

// Disabled search, unsupported protocol, HTTP failure and absent evidence all fall back to original text.
for(const scenario of ['disabled','unsupported','401','429','no-sources','wrong-work']){
  const owner='case-'+scenario,book=newBook(scenario,true),bookManifest=await addBook(owner,book),key='fixture-'+scenario;
  const saved=await save(owner,key,scenario==='disabled'?{webSearch:false}:{});let settings=await resolved(owner);
  if(scenario==='unsupported')settings={...settings,service:'generic',searchProtocol:'kimi'};
  if(scenario==='401'||scenario==='429')failures.set(key,Number(scenario));
  searchMode=scenario==='no-sources'||scenario==='wrong-work'?scenario:'valid';
  const n=nativeCount();
  if(scenario==='unsupported'){
    const statuses=[];assert.equal(await findPublicBook(bookManifest,settings,{onStatus:s=>statuses.push(s)}),null);assert.equal(statuses.at(-1).status,'unavailable');assert.equal(nativeCount(),n);continue;
  }
  const answer=await provider.runReadingAnalysis(book,question(book,saved.revision),owner,undefined,bookManifest);
  assert.equal(answer.provenance,'original');assert.equal(answer.webSearch.status,scenario==='disabled'?'disabled':'unavailable');
  assert.equal(nativeCount(),n+(scenario==='disabled'?0:1));assert.ok(calls.slice(-1).every(call=>call.key===key));
  assert.equal(answer.publicSources?.length||0,0,'Failed/unmatched metadata cannot enter the answer as trusted sources');
}
searchMode='valid';

// Spoiler protection bypasses even cached public context; enabled search never changes word/sentence paths.
const spoilerBook=newBook('spoiler',true),sp=await addBook('S',spoilerBook),ss=await save('S','fixture-spoiler');
await lookup(sp,'S');const sn=nativeCount();
const spoilerAnswer=await provider.runReadingAnalysis(spoilerBook,question(spoilerBook,ss.revision,true),'S',undefined,sp);assert.equal(nativeCount(),sn);assert.equal(spoilerAnswer.webSearch,undefined);assert.equal(spoilerAnswer.publicSources?.length||0,0);
for(const task of ['word','sentence']){
  const isWord=task==='word',input=analysisRequestSchema.parse({task,mode:'deepseek',bookId:spoilerBook.id,word:isWord?'checked':undefined,anchor:isWord?{start:{chapter:0,paragraph:0,offset:5},end:{chapter:0,paragraph:0,offset:12}}:anchor,nearby:isWord?{text:'checked',before:'Mara ',after:' the brass key.'}:{text,before:'',after:''},settings:defaultAnalysisSettings,connectionRevision:ss.revision});
  const query=await ownedNearbyQuery('S',input),before=calls.length;const answer=await provider.runNearbyAnalysis(query.material,input,'S',undefined,{preloaded:query.preloaded});
  assert.equal(answer.task,task);assert.equal(nativeCount(),sn);assert.equal(calls.length,before+1);assert.equal(calls.at(-1).key,'fixture-spoiler');
}
// A permission failure in a background global job preserves original-text continuation status.
const fallbackBook=newBook('job-fallback'),fm=await addBook('F',fallbackBook),fsaved=await save('F','fixture-job-fail');failures.set('fixture-job-fail',401);
const fj=await jobs.startReadingJob('F',fm,summary(fallbackBook,fsaved.revision)),fid=fj.summaryProgress.jobId;await jobs.processReadingJob(fid);
let row=sqlite.prepare('SELECT * FROM reading_analysis_jobs WHERE id=?').get(fid);assert.equal(row.phase,'reading');assert.equal(JSON.parse(row.request_json).webSearch.status,'unavailable');
for(let step=0;step<12&&row.status!=='done';step++){
  sqlite.prepare('UPDATE reading_analysis_jobs SET next_at=0,lease_until=0 WHERE id=?').run(fid);await jobs.processReadingJob(fid);row=sqlite.prepare('SELECT * FROM reading_analysis_jobs WHERE id=?').get(fid);
}
assert.equal(row.status,'done');const final=JSON.parse(row.result_json);assert.equal(final.provenance,'original');assert.equal(final.webSearch.status,'unavailable');
assert.ok(calls.every(call=>call.key!=='fixture-platform-NEVER'));sqlite.close();
console.log(JSON.stringify({passed:true,requests:calls.length,nativeSearches:nativeCount(),checks:'encrypted user-key routing, real source validation, scoped success cache, account/connection failure isolation, disabled/unsupported/error fallback, spoofed work rejection, spoiler protection, unchanged words/sentences, global worker routing and fallback'}));
