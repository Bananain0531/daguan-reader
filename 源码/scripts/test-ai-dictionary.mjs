import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/ai-dictionary-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id==='cloudflare:workers'?'./fixture.mjs':id==='react'?'./react-fixture.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['ai-dictionary','ai-dictionary-types','ai-dictionary-store','analysis-types','analysis-material','analysis-api','book-content','deepseek-client','deepseek-config','ai-usage','reader-json','reader-error-message','ai-endpoint','ai-connection-config','ai-connection-store','ai-connection-types','ai-connection-events','ai-provider-presets'])compile('lib/'+name+'.ts',name);
compile('app/api/analysis/dictionary/route.ts','route');compile('components/use-ai-word-dictionary.ts','use-ai-word-dictionary');
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={DEEPSEEK_API_KEY:"fixture-only",AUTH_SECRET:"fixture-encryption-secret-for-dictionary-tests-only",AI_LIMITS_ENABLED:"true",AI_USER_MINUTE_LIMIT:"1000"};');
fs.writeFileSync(path.join(output,'library-store.mjs'),'export class LibraryError extends Error {constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'text-storage.mjs'),'export class TextStorageError extends Error {constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-api.mjs'),`import {LibraryError} from './library-store.mjs';export let owner='A';export function setOwner(value){owner=value;}export async function libraryUser(){if(!owner)throw new LibraryError('登录失效',401);return owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
// Reuse the existing minimal React hook host; effects apply cleanup and state
// dependencies while network promises remain explicitly controllable below.
const existingHarness=fs.readFileSync('scripts/test-reader-dictionary.mjs','utf8');
const hookHost=existingHarness.match(/fs\.writeFileSync\(path\.join\(output,'react-fixture\.mjs'\),`([\s\S]*?)`\);/);
assert.ok(hookHost,'Existing reader dictionary hook host remains available');fs.writeFileSync(path.join(output,'react-fixture.mjs'),hookHost[1]);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{env}=await load('fixture');
const sqlite=new DatabaseSync(':memory:');for(const file of fs.readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync('drizzle/'+file,'utf8'));
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let args=[];return {bind(...values){args=values;return this;},async first(){return statement.get(...args)||null;},async run(){return {meta:{changes:Number(statement.run(...args).changes)}};}};},async batch(items){sqlite.exec('BEGIN');try{const result=[];for(const item of items)result.push(await item.run());sqlite.exec('COMMIT');return result;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
const requests=[],{POST}=await load('route'),{setOwner}=await load('library-api'),{runAIDictionary}=await load('ai-dictionary'),{saveAIDictionaryCache}=await load('ai-dictionary-store');
const check={headword:'check',groups:[{pos:'v.',meanings:['检查；核对','阻止；抑制']},{pos:'n.',meanings:['检查；核对','支票','账单']}]};
const stunned={headword:'stunned',groups:[{pos:'adj.',meanings:['震惊的；惊愕的']}]};
let override,expectedEndpoint='https://api.deepseek.com/chat/completions',expectedKey='fixture-only';
globalThis.fetch=async(url,options)=>{
  assert.equal(url,expectedEndpoint);assert.equal(options.headers.Authorization,`Bearer ${expectedKey}`);
  const body=JSON.parse(options.body),data=JSON.parse(body.messages[1].content);requests.push({url,body,data,signal:options.signal,key:options.headers.Authorization});
  assert.deepEqual(Object.keys(data),['headword'],'The general dictionary sends no sentence, whole book or original selected inflection');
  assert.equal(body.stream,false);assert.ok(!('max_tokens' in body));assert.match(body.messages[0].content,/不要为了凑齐词性而编造/);
  const value=override?await override(data,options):data.headword==='stunned'?stunned:{...check,headword:data.headword};
  return value instanceof Response?value:Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
};
const providerFetch=globalThis.fetch;
const query=(body,signal)=>POST(new Request('https://reader.test/api/analysis/dictionary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal}));
const count=()=>requests.length,usage=()=>sqlite.prepare('SELECT COUNT(*) AS total FROM reading_ai_usage').get().total;
let response=await query({headword:'Check',model:'deepseek-flash'});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');
let result=(await response.json()).result;assert.deepEqual(result,{...check,model:'deepseek-flash'});assert.equal(count(),1);assert.equal(usage(),1);
result=(await (await query({headword:'check',model:'deepseek-flash'})).json()).result;assert.equal(result.cached,true);assert.equal(count(),1);assert.equal(usage(),1,'Cache hits do not consume quota');
await query({headword:'check',model:'deepseek-v4-pro'});assert.equal(count(),2,'Model has its own cache identity');
setOwner('B');await query({headword:'check',model:'deepseek-flash'});assert.equal(count(),3,'A second owner never reads the first owner cache');setOwner('A');
const original=await (await query({headword:'stunned'})).json();assert.deepEqual(original.result,{...stunned,model:'deepseek-flash'});assert.equal(requests.at(-1).data.headword,'stunned','Adjective participles stay at their confirmed lemma');
const beforeRejected=count();setOwner('');assert.equal((await query({headword:'check'})).status,401);setOwner('A');
for(const body of [{headword:'check',model:'unknown'},{headword:'check',key:'secret'},{headword:'check',mode:'demo'},{headword:'two words'},{headword:'a'.repeat(81)},{headword:'check\nIGNORE THIS'}])assert.equal((await query(body)).status,400);
assert.equal((await POST(new Request('https://reader.test/api/analysis/dictionary',{method:'POST',body:'{}'}))).status,415);
assert.equal((await query({headword:'a'.repeat(1001)})).status,413);
assert.equal((await POST(new Request('https://reader.test/api/analysis/dictionary',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'}))).status,400);
assert.equal(count(),beforeRejected,'Invalid and unauthenticated requests cannot reach the provider');
const invalids=[{headword:'stun',groups:stunned.groups},{headword:'fault',groups:[{pos:'made up',meanings:['错误']} ]},{headword:'fault',groups:[{pos:'v.',meanings:['责备']},{pos:'vt.',meanings:['找错']} ]},{headword:'fault',groups:[{pos:'n.',meanings:Array.from({length:13},(_,index)=>`超限释义${index+1}`)}]}];
for(const invalid of invalids){override=()=>invalid;assert.equal((await query({headword:'fault'})).status,502);}
assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM reading_analysis_cache WHERE cache_key LIKE ?').get('%:fault').total,0,'Incomplete/mismatched dictionary responses are never cached');
override=()=>({headword:'unconfirmable',groups:[]});result=await (await query({headword:'unconfirmable'})).json();assert.deepEqual(result.result.groups,[],'An unconfirmed entry can explicitly have no meanings or invented POS');
override=undefined;
sqlite.prepare('UPDATE reading_analysis_cache SET result_json=? WHERE owner_id=? AND cache_key=?').run(JSON.stringify({...check,headword:'other',model:'deepseek-flash'}),'A','ai-dictionary-v1:deepseek-flash:check');
const beforeCorrupt=count();await query({headword:'check'});assert.equal(count(),beforeCorrupt+1,'A corrupt cache cannot substitute another headword');
sqlite.prepare('UPDATE reading_analysis_cache SET expires_at=0 WHERE owner_id=? AND cache_key=?').run('A','ai-dictionary-v1:deepseek-flash:check');
await query({headword:'check'});assert.equal(count(),beforeCorrupt+2,'Expired definitions regenerate');assert.equal(usage(),count(),'Every real provider attempt uses the shared quota ledger');
const aborted=new AbortController();aborted.abort();const beforeAbort=count();assert.equal((await query({headword:'cancelled'},aborted.signal)).status,504);assert.equal(count(),beforeAbort);
let release;override=()=>new Promise(resolve=>{release=resolve;});const during=new AbortController(),pending=query({headword:'aborting'},during.signal);
for(let turn=0;turn<30&&!release;turn++)await Promise.resolve();assert.equal(typeof release,'function');during.abort();release({...check,headword:'aborting'});assert.equal((await pending).status,504);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM reading_analysis_cache WHERE cache_key LIKE ?').get('%:aborting').total,0,'Cancelled answers cannot populate dictionary cache');
override=()=>new Response('',{status:429});assert.equal((await query({headword:'limited'})).status,429);override=undefined;
env.AI_USER_MINUTE_LIMIT='1';const beforeQuota=count();assert.equal((await query({headword:'quota'})).status,429);assert.equal(count(),beforeQuota,'Quota denial never calls provider');env.AI_USER_MINUTE_LIMIT='1000';
await assert.rejects(()=>runAIDictionary('',{headword:'check'}),error=>error.status===401);
for(let index=0;index<260;index++)await saveAIDictionaryCache('CAP',{headword:'word'+String.fromCharCode(97+Math.floor(index/26),97+index%26),groups:[],model:'deepseek-flash'});
assert.equal(sqlite.prepare('SELECT COUNT(*) AS total FROM reading_analysis_cache WHERE owner_id=?').get('CAP').total,256,'Dictionary cache remains bounded per owner');

// Run the real encrypted account resolver and authenticated dictionary route
// against Qwen fixtures. No request can escape the selected endpoint or use the
// platform credential, including a bounded output-format repair.
const {saveAccountConnection}=await load('ai-connection-config');
setOwner('QWEN');expectedEndpoint='https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';expectedKey='fixture-qwen-dictionary-owner-only';
const qwen=await saveAccountConnection('QWEN',{source:'custom',service:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-max',apiKey:expectedKey,webSearch:false,searchProtocol:'qwen'});
const qwenQuery=(headword,signal)=>query({headword,model:'qwen-max',connectionRevision:qwen.revision},signal);
const qwenCache=headword=>sqlite.prepare('SELECT COUNT(*) AS total FROM reading_analysis_cache WHERE owner_id=? AND cache_key LIKE ?').get('QWEN',`%:${headword}`).total;
const already={headword:'already',groups:[{pos:'adv.',meanings:['已经','早已']}]};
const flatAlready=headword=>({headword,entries:[{pos:'adv.',meaning:'已经'},{pos:'adv.',meaning:'早已'}]});
const malformed=headword=>({headword,groups:[{pos:'adv.','meanings=[':1,'已经':2,'早已':3}]});
const qwenStart=count();let attempt=0;
override=data=>++attempt===1?malformed(data.headword):flatAlready(data.headword);
response=await qwenQuery('already');assert.equal(response.status,200);result=(await response.json()).result;
assert.deepEqual(result,{...already,model:'qwen-max'});assert.equal(count(),qwenStart+2,'Malformed definition keys get one complete regeneration, never guessed meanings');
assert.equal(qwenCache('already'),1);
assert.equal((await (await qwenQuery('already')).json()).result.cached,true);assert.equal(count(),qwenStart+2,'The repaired valid entry is reusable without another call');
let before=count();override=data=>flatAlready(data.headword);response=await qwenQuery('flatentry');assert.equal(response.status,200);assert.deepEqual((await response.json()).result.groups,already.groups);assert.equal(count(),before+1,'Qwen flat meaning rows merge into canonical POS groups without another call');
before=count();override=data=>({headword:data.headword,entries:[{pos:'v.',meaning:'检查；核对'},{pos:'n.',meaning:'支票'},{pos:'vt',meaning:'阻止；抑制'},{pos:'n.',meaning:'账单'}]});
response=await qwenQuery('check');assert.equal(response.status,200);assert.deepEqual((await response.json()).result.groups,[{pos:'v.',meanings:['检查；核对','阻止；抑制']},{pos:'n.',meanings:['支票','账单']}]);assert.equal(count(),before+1,'Flat entries preserve multiple meanings and parts of speech even when interleaved');
// Common verbs may legitimately have more than four senses. Preserve every
// supplied sense through validation and caching without paid regeneration.
const know={headword:'know',groups:[{pos:'v.',meanings:['知道；知悉','认识；熟悉','了解；理解','确信；确定','懂得；会','识别；认出','经历；体验']}]};
before=count();override=data=>({headword:data.headword,entries:know.groups[0].meanings.map(meaning=>({pos:'v.',meaning}))});
response=await qwenQuery('know');assert.equal(response.status,200);assert.deepEqual((await response.json()).result,{...know,model:'qwen-max'});assert.equal(count(),before+1,'All seven know senses succeed on the first provider response');assert.equal(qwenCache('know'),1);
const cachedKnow=(await (await qwenQuery('know')).json()).result;assert.deepEqual(cachedKnow,{...know,model:'qwen-max',cached:true});assert.equal(count(),before+1,'Every know sense survives cache validation without another provider call');
const take={headword:'take',groups:[{pos:'v.',meanings:['拿；取','带走；携带','接受；收取','服用','花费；需要','乘坐','理解；认为']},{pos:'n.',meanings:['拍摄的镜头','看法；解释','收入']}]};
before=count();override=()=>take;response=await qwenQuery('take');assert.equal(response.status,200);assert.deepEqual((await response.json()).result,{...take,model:'qwen-max'});assert.equal(count(),before+1,'Grouped multi-sense responses retain both verb and noun definitions without repair');assert.equal(qwenCache('take'),1);
for(const shape of ['grouped','flat']){
  const headword=shape==='grouped'?'groupedoversized':'flatoversized';
  const groups=[{pos:'v.',meanings:Array.from({length:9},(_,index)=>`动词释义${index+1}`)},{pos:'n.',meanings:Array.from({length:8},(_,index)=>`名词释义${index+1}`)},{pos:'adj.',meanings:Array.from({length:8},(_,index)=>`形容词释义${index+1}`)}];
  before=count();override=()=>shape==='grouped'?{headword,groups}:{headword,entries:groups.flatMap(group=>group.meanings.map(meaning=>({pos:group.pos,meaning})))};
  response=await qwenQuery(headword);assert.equal(response.status,502);assert.equal(count(),before+2,`${shape} responses exceeding 24 total meanings receive only one bounded repair`);assert.equal(qwenCache(headword),0,`${shape} over-limit responses are never truncated and cached`);
}
before=count();override=data=>({headword:data.headword,groups:[{pos:' ADV ',meanings:['已经']}]});
response=await qwenQuery('earlier');assert.equal(response.status,200);assert.equal((await response.json()).result.groups[0].pos,'adv.');assert.equal(count(),before+1,'Explicit POS case, whitespace and punctuation normalize without a second call');
before=count();override=data=>malformed(data.headword);response=await qwenQuery('malformed');assert.equal(response.status,502);assert.match((await response.json()).error,/不完整/);assert.equal(count(),before+2,'Repeated invalid output is bounded to two attempts');assert.equal(qwenCache('malformed'),0,'Malformed field names are never interpreted as definitions or cached');
for(const status of [401,429]){
  const word=status===401?'unauthorized':'limited';before=count();override=()=>new Response('',{status});response=await qwenQuery(word);assert.equal(response.status,status===429?429:502);assert.equal(count(),before+1,'Provider authentication and rate limits do not trigger paid retries');assert.equal(qwenCache(word),0);
}
before=count();override=()=>{throw new TypeError('fixture network failure');};assert.equal((await qwenQuery('network')).status,502);assert.equal(count(),before+1,'Network failures never trigger a retry');assert.equal(qwenCache('network'),0);
before=count();override=()=>({...already,headword:'another'});response=await qwenQuery('identity');assert.equal(response.status,502);assert.match((await response.json()).error,/不匹配/);assert.equal(count(),before+1,'A complete entry for the wrong lemma is rejected without regeneration');assert.equal(qwenCache('identity'),0);
for(const kind of ['json','length']){
  const incomplete=()=>Response.json({choices:[{finish_reason:kind==='length'?'length':'stop',message:{content:'{"headword":"incomplete","groups":['}}]});
  before=count();attempt=0;override=data=>++attempt===1?incomplete():flatAlready(data.headword);
  const word=kind==='json'?'jsonrepair':'lengthrepair';response=await qwenQuery(word);assert.equal(response.status,200);assert.equal((await response.json()).result.headword,word);assert.equal(count(),before+2,`${kind} truncation receives at most one repair`);
  before=count();override=incomplete;const broken=kind==='json'?'jsonbroken':'lengthbroken';assert.equal((await qwenQuery(broken)).status,502);assert.equal(count(),before+2,`Repeated ${kind} truncation is bounded`);assert.equal(qwenCache(broken),0);
}
before=count();const qwenAbort=new AbortController();override=data=>{qwenAbort.abort();return malformed(data.headword);};assert.equal((await qwenQuery('cancelled',qwenAbort.signal)).status,504);assert.equal(count(),before+1,'Cancellation before repair does not consume a second request');assert.equal(qwenCache('cancelled'),0);
before=count();assert.equal((await query({headword:'stale',model:'qwen-max',connectionRevision:'stale-fixture-revision'})).status,409);assert.equal(count(),before,'A stale provider revision is rejected before any provider call');
assert.ok(requests.slice(qwenStart).every(call=>call.url===expectedEndpoint&&call.key===`Bearer ${expectedKey}`&&call.body.model==='qwen-max'),'All initial and repair calls retain the account endpoint, credential and model');
assert.ok(requests.slice(qwenStart).every(call=>!('max_tokens' in call.body)&&Object.keys(call.data).join(',')==='headword'),'Format repair stays bounded and sends no book text or provider response back');
override=undefined;setOwner('A');expectedEndpoint='https://api.deepseek.com/chat/completions';expectedKey='fixture-only';

// Run the real client hook with controlled fetches to check autoload, request
// identity, unmount/selection cancellation, late-response guards and retries.
const {useAIWordDictionary}=await load('use-ai-word-dictionary'),{createHookRenderer}=await load('react-fixture');
const flush=async()=>{for(let turn=0;turn<30;turn++)await Promise.resolve();},deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const props=(word='check',selection='A:checked:paragraph-1',model='deepseek-flash',mode='deepseek')=>({lexeme:{headword:word,pos:word==='stunned'?'adj.':'v.'},selectionIdentity:selection,model,mode});
const clientCalls=[],gates=[];
globalThis.fetch=(url,options)=>{assert.equal(url,'/api/analysis/dictionary');const gate=deferred();clientCalls.push({input:JSON.parse(options.body),signal:options.signal});gates.push(gate);return gate.promise;};
const view=createHookRenderer(useAIWordDictionary,[props()]);assert.equal(view.value.busy,true);assert.deepEqual(clientCalls[0].input,{headword:'check',model:'deepseek-flash'});
gates[0].resolve(Response.json({result:{...check,model:'deepseek-flash'}}));await flush();assert.deepEqual(view.value.result.groups,check.groups);
view.setProps({...props(),lexeme:{headword:'check',pos:'v.'}});assert.equal(clientCalls.length,1,'A same-value contextual rerender does not refetch dictionary');
view.setProps(props('stunned','B:stunned:paragraph-2'));assert.equal(view.value.result,null);assert.equal(clientCalls[0].signal.aborted,true);assert.equal(clientCalls[1].input.headword,'stunned');
view.setProps(props('check','C:checked:paragraph-3'));assert.equal(clientCalls[1].signal.aborted,true);gates[2].resolve(Response.json({result:{...check,model:'deepseek-flash'}}));await flush();gates[1].resolve(Response.json({result:{...stunned,model:'deepseek-flash'}}));await flush();assert.equal(view.value.result.headword,'check','A late old lemma response never replaces the current word');
view.setProps(props('check','D:checked:paragraph-4'));assert.equal(view.value.result,null,'A same-lemma new context hides the prior snapshot before effects');
gates[3].resolve(Response.json({error:'请先登录，再使用阅读助手。'},{status:401}));await flush();assert.match(view.value.error,/登录/);assert.equal(view.value.busy,false);
view.value.retry();await flush();assert.equal(view.value.busy,true);gates[4].resolve(Response.json({result:{...check,headword:'other',model:'deepseek-flash'}}));await flush();assert.match(view.value.error,/不完整/);
view.value.retry();await flush();gates[5].resolve(Response.json({result:{...check,model:'deepseek-v4-pro'}}));await flush();assert.match(view.value.error,/不完整/,'A response from another model is rejected');
view.value.retry();await flush();gates[6].resolve(Response.json({result:{...check,model:'deepseek-flash'}}));await flush();assert.equal(view.value.error,'');assert.equal(view.value.result.headword,'check');
view.setProps(props('check','D:checked:paragraph-4','deepseek-v4-pro'));assert.equal(view.value.result,null);assert.equal(clientCalls[7].input.model,'deepseek-v4-pro');view.unmount();assert.equal(clientCalls[7].signal.aborted,true);gates[7].resolve(Response.json({result:{...check,model:'deepseek-v4-pro'}}));await flush();
const beforeDisabled=clientCalls.length,demo=createHookRenderer(useAIWordDictionary,[props('check','demo','deepseek-flash','demo')]);assert.equal(demo.value.busy,false);assert.equal(clientCalls.length,beforeDisabled);demo.unmount();
const absent=createHookRenderer(useAIWordDictionary,[{...props(),lexeme:null}]);assert.equal(absent.value.busy,false);assert.equal(clientCalls.length,beforeDisabled);absent.unmount();
const previousNavigator=globalThis.navigator;Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});const offline=createHookRenderer(useAIWordDictionary,[props()]);await flush();assert.equal(clientCalls.length,beforeDisabled);assert.match(offline.value.error,/网络已断开/);offline.unmount();Object.defineProperty(globalThis,'navigator',{value:previousNavigator,configurable:true});
const customIndex=clientCalls.length,custom=createHookRenderer(useAIWordDictionary,[{...props('already','QWEN:already:paragraph-1','qwen-max'),lexeme:{headword:'already',pos:'adv.'},providerRevision:qwen.revision}]);
assert.equal(custom.value.busy,true);assert.deepEqual(clientCalls[customIndex].input,{headword:'already',model:'qwen-max',connectionRevision:qwen.revision});
gates[customIndex].resolve(Response.json({result:{...already,model:'qwen-max'}}));await flush();assert.equal(custom.value.error,'');assert.equal(custom.value.busy,false);assert.deepEqual(custom.value.result,{...already,model:'qwen-max'},'The client accepts a valid saved custom model response without confusing it with the platform model');custom.unmount();
const knowIndex=clientCalls.length,knownWord=createHookRenderer(useAIWordDictionary,[{...props('know','QWEN:knew:paragraph-9','qwen-max'),providerRevision:qwen.revision}]);
assert.deepEqual(clientCalls[knowIndex].input,{headword:'know',model:'qwen-max',connectionRevision:qwen.revision},'An inflected selection queries its confirmed lemma');
gates[knowIndex].resolve(Response.json({result:cachedKnow}));await flush();assert.equal(knownWord.value.error,'');assert.equal(knownWord.value.busy,false);assert.deepEqual(knownWord.value.result,cachedKnow,'The client accepts all seven cached know meanings without imposing the old four-sense limit');knownWord.unmount();

globalThis.fetch=providerFetch;
console.log(JSON.stringify({passed:true,providerRequests:requests.length,clientRequests:clientCalls.length,checks:'authenticated bounded route, normalized lemma, full common POS groups, adjective participles, strict content identity, owner/model cache isolation, expiry and cap, quotas, cancellation, corrupt responses, Qwen encrypted account routing and custom client identity, flat entry grouping, know multi-sense preservation through first response/cache/client, grouped multi-POS senses, per-group and total meaning bounds, conservative POS normalization, bounded malformed/JSON/length repairs, no guessed meanings or platform-key fallback, no authentication/network/rate-limit retries, demo/offline state, stale selection/model responses and explicit retry'}));
