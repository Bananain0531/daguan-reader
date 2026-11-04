import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/ai-connection-tests');fs.mkdirSync(output,{recursive:true});
function compile(source,name){
  const code=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
    .replace(/from (['"])([^'"]+)\1/g,(_match,_quote,id)=>`from '${id==='cloudflare:workers'?'./fixture.mjs':id.startsWith('@/lib/')?'./'+id.slice(6)+'.mjs':id.startsWith('./')?id+'.mjs':id}'`);
  fs.writeFileSync(path.join(output,name+'.mjs'),code);
}
for(const name of ['ai-connection-types','ai-connection-store','ai-connection-config','ai-provider-presets','ai-endpoint','analysis-api'])compile('lib/'+name+'.ts',name);
compile('app/api/analysis/provider/route.ts','route');
fs.writeFileSync(path.join(output,'fixture.mjs'),'export const env={DEEPSEEK_API_KEY:"platform-fixture-only",AUTH_SECRET:"fixture-encryption-secret-of-at-least-32-characters"};');
fs.writeFileSync(path.join(output,'analysis-material.mjs'),'export class AnalysisError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-store.mjs'),'export class LibraryError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'text-storage.mjs'),'export class TextStorageError extends Error{constructor(message,status=400){super(message);this.status=status;}}');
fs.writeFileSync(path.join(output,'library-api.mjs'),`import {LibraryError} from './library-store.mjs';export let owner='A';export let trusted=true;export function setOwner(value){owner=value;}export function setTrusted(value){trusted=value;}export async function libraryUser(){if(!owner)throw new LibraryError('登录失效',401);if(!trusted)throw new LibraryError('请求来源无效',403);return owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
fs.writeFileSync(path.join(output,'account-config.mjs'),`export function accountMode(){return 'transight';}export function accountTrustedOrigins(){return ['https://reader.example','https://proxy-reader.example'];}`);
fs.writeFileSync(path.join(output,'deepseek-client.mjs'),`export const calls=[];export async function testDeepSeekConnection(config,signal){calls.push({config,signal});return {connected:true,model:config.model,message:'连接成功'};}`);
fs.writeFileSync(path.join(output,'ai-web-search.mjs'),`export const searchCalls=[];export async function testAIWebSearch(config,signal){searchCalls.push({config,signal});return config.webSearch?{status:'available',message:'联网搜索可用',sources:[{title:'Fixture source',url:'https://example.org/source'}]}:{status:'disabled',message:'联网搜索已关闭'};}`);
fs.writeFileSync(path.join(output,'research-vision.mjs'),`export const calls=[];export async function testResearchVision(config){calls.push(config);return {status:'available',message:'图片识别通过'};}`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs'))),{env}=await load('fixture');
const sqlite=new DatabaseSync(':memory:');sqlite.exec(fs.readFileSync('drizzle/0015_ai_connections.sql','utf8'));
// Upgrade keeps an existing legacy row intact and starts with no extra billed search.
sqlite.prepare('INSERT INTO reading_ai_connections (owner_id,endpoint,model,encrypted_key,revision,updated_at) VALUES (?,?,?,?,?,?)').run('legacy','https://api.deepseek.com/chat/completions','deepseek-flash','legacy-ciphertext','legacy-revision',123);
sqlite.exec(fs.readFileSync('drizzle/0016_ai_provider_search.sql','utf8'));
sqlite.exec(fs.readFileSync('drizzle/0017_ai_connection_profiles.sql','utf8'));
sqlite.exec(fs.readFileSync('drizzle/0018_ai_vision_model.sql','utf8'));
const migrated=sqlite.prepare('SELECT * FROM reading_ai_connections WHERE owner_id=?').get('legacy');assert.equal(migrated.encrypted_key,'legacy-ciphertext');assert.equal(migrated.updated_at,123);assert.equal(migrated.service,'generic');assert.equal(migrated.web_search,0);assert.equal(migrated.search_protocol,'none');sqlite.prepare('DELETE FROM reading_ai_connections WHERE owner_id=?').run('legacy');
env.DB={prepare(sql){const statement=sqlite.prepare(sql);let args=[];return {bind(...values){args=values;return this;},async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){return {meta:{changes:Number(statement.run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());sqlite.exec('COMMIT');return results;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
const routes=await load('route'),config=await load('ai-connection-config'),{setOwner,setTrusted}=await load('library-api'),{calls}=await load('deepseek-client'),{searchCalls}=await load('ai-web-search');
const endpoint='https://api.provider-one.com/v1/chat/completions',key='sk-fixture-private-alpha',model='vendor/model-1.2',form={source:'custom',baseUrl:endpoint,model,apiKey:key};
const request=(method,body)=>new Request('https://reader.example/api/analysis/provider',{method,headers:{'Content-Type':'application/json','Origin':'https://reader.example'},...(body===undefined?{}:{body:JSON.stringify(body)})});
const query=(method,body)=>routes[method](request(method,body));
const row=owner=>sqlite.prepare('SELECT * FROM reading_ai_connections WHERE owner_id=?').get(owner);
const rowCount=()=>sqlite.prepare('SELECT COUNT(*) AS count FROM reading_ai_connections').get().count;
const fails=(callback,status,pattern)=>assert.rejects(callback,error=>error.status===status&&(!pattern||pattern.test(error.message)));
let result=await routes.GET();assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'private, no-store');
assert.deepEqual((await result.json()).connection,{source:'platform',configured:true,model:'deepseek-flash',visionModel:'deepseek-flash',hasKey:true,revision:'platform',platformConfigured:true,service:'deepseek',webSearch:true,searchProtocol:'deepseek'});
assert.equal((await config.resolveAccountAIConfig('A')).model,'deepseek-flash');
let platformVision=await config.resolveAccountVisionConfig('A');assert.equal(platformVision.provider,'platform');assert.equal(platformVision.key,'platform-fixture-only');assert.equal(platformVision.model,'deepseek-flash');assert.equal(platformVision.visionModel,'deepseek-flash');assert.equal(platformVision.url,'https://api.deepseek.com/chat/completions');assert.equal(platformVision.webSearch,false);assert.equal(platformVision.cacheIdentity,'platform:vision:deepseek-flash');
env.DEEPSEEK_MODEL='deepseek-v4-pro';assert.equal((await config.getAccountConnection('A')).model,'deepseek-v4-pro');assert.equal((await config.getAccountConnection('A')).visionModel,'deepseek-flash');assert.equal((await config.resolveAccountAIConfig('A')).model,'deepseek-v4-pro');assert.equal((await config.resolveAccountVisionConfig('A')).model,'deepseek-flash','The platform text model cannot select unsupported Pro for image input');delete env.DEEPSEEK_MODEL;
await fails(()=>config.resolveAccountAIConfig('A','foreign-model'),400);
result=await query('PUT',form);assert.equal(result.status,200);let view=(await result.json()).connection;
assert.equal(view.source,'custom');assert.equal(view.baseUrl,endpoint);assert.equal(view.model,model);assert.equal(view.configured,true);assert.equal(view.hasKey,true);assert.equal(view.platformConfigured,true);assert.equal(view.service,'generic');assert.equal(view.webSearch,false);assert.equal(view.searchProtocol,'none');
assert.equal('apiKey' in view,false);assert.equal('key' in view,false);assert.equal(JSON.stringify(view).includes(key),false);
const firstRow={...row('A')},firstCipher=firstRow.encrypted_key,firstRevision=view.revision;
assert.equal(firstCipher.includes(key),false);assert.ok(JSON.parse(firstCipher).iv);assert.equal(rowCount(),1);
let resolved=await config.resolveAccountAIConfig('A','ignored-client-model');assert.equal(resolved.key,key);assert.equal(resolved.model,model);assert.equal(resolved.provider,'custom');assert.equal(resolved.url,endpoint);assert.match(resolved.cacheIdentity,/^custom:[a-f\d]{32}:/);assert.equal(resolved.cacheIdentity.includes(key),false);assert.equal(resolved.service,'generic');assert.equal(resolved.webSearch,false);assert.equal(resolved.searchProtocol,'none');
setOwner('B');assert.equal((await (await routes.GET()).json()).connection.source,'platform');assert.equal((await config.resolveAccountAIConfig('B')).provider,'platform');platformVision=await config.resolveAccountVisionConfig('B');assert.equal(platformVision.key,'platform-fixture-only');assert.equal(platformVision.model,'deepseek-flash');assert.notEqual(platformVision.key,key,'A new account uses the platform key, never another owner’s custom key');assert.equal((await query('PUT',{...form,apiKey:''})).status,400);assert.equal(rowCount(),1);setOwner('A');
await fails(()=>config.resolveAccountVisionConfig('A'),400,/图像理解模型/);
const platformProbeBefore=rowCount();result=await query('POST',{source:'platform',test:'vision'});assert.equal(result.status,200);assert.equal((await result.json()).vision.status,'available');const {calls:visionProbeCalls}=await load('research-vision');assert.equal(visionProbeCalls.at(-1).provider,'platform');assert.equal(visionProbeCalls.at(-1).key,'platform-fixture-only');assert.equal(visionProbeCalls.at(-1).visionModel,'deepseek-flash');assert.equal(rowCount(),platformProbeBefore,'Unsaved platform image testing cannot activate a different interface');
result=await query('PUT',{...form,model:'vendor/model-2',apiKey:''});assert.equal(result.status,200);view=(await result.json()).connection;
assert.notEqual(view.revision,firstRevision);assert.notEqual(row('A').encrypted_key,firstCipher,'Saving uses a new random AES-GCM nonce');assert.equal((await config.resolveAccountAIConfig('A')).key,key,'Blank key only retains saved key for same endpoint');
const secondRevision=view.revision,secondRow={...row('A')};
assert.equal((await config.resolveTestAIConfig('A',{...form,baseUrl:'https://api.provider-one.com/v1/',apiKey:''})).key,key,'Equivalent normalized endpoint can retain its saved key');
assert.doesNotThrow(()=>config.assertAIConnectionRevision({revision:secondRevision},secondRevision));
assert.throws(()=>config.assertAIConnectionRevision({revision:secondRevision},firstRevision),error=>error.status===409);
const changedEndpoint='https://api.provider-two.com/v1/chat/completions';
assert.equal((await query('PUT',{...form,baseUrl:changedEndpoint,apiKey:''})).status,400);assert.equal(row('A').revision,secondRevision,'An unconfirmed destination cannot receive the stored key');
result=await query('POST',{...form,model:'test-model',apiKey:''});assert.equal(result.status,200);assert.equal((await result.json()).connected,true);assert.equal(calls.at(-1).config.key,key);assert.equal(calls.at(-1).config.model,'test-model');assert.equal(calls.at(-1).config.url,endpoint);assert.equal(calls.at(-1).config.owner,'A');assert.deepEqual({...row('A')},secondRow,'Testing unsaved settings cannot change a stored account');
assert.equal((await query('POST',{...form,baseUrl:changedEndpoint,apiKey:''})).status,400);assert.equal(calls.length,1);
result=await query('POST',{...form,baseUrl:changedEndpoint,apiKey:'new-fixture-key'});assert.equal(result.status,200);assert.equal(calls.at(-1).config.key,'new-fixture-key');assert.equal(calls.at(-1).config.url,changedEndpoint);assert.deepEqual({...row('A')},secondRow);
setOwner('');for(const action of [()=>routes.GET(),()=>query('PUT',form),()=>query('POST',form),()=>routes.DELETE(request('DELETE'))])assert.equal((await action()).status,401);setOwner('A');
for(const method of ['PUT','POST','DELETE']){
  for(const headers of [{Origin:'https://attacker.example'},{Origin:'https://reader.example','sec-fetch-site':'cross-site'},{Origin:'null'},{}]){
    const response=await routes[method](new Request('https://reader.example/api/analysis/provider',{method,headers:{'Content-Type':'application/json',...headers},...(method==='DELETE'?{}:{body:JSON.stringify(form)})}));
    assert.equal(response.status,403,'Provider mutations reject missing/untrusted origins and cross-site requests');
  }
}
setTrusted(false);assert.equal((await query('PUT',form)).status,403);assert.equal((await routes.DELETE(request('DELETE'))).status,403);setTrusted(true);
const beforeInvalidCalls=calls.length;
for(const value of [{...form,model:'bad\nmodel'},{...form,model:'a'.repeat(121)},{...form,apiKey:'bad\nkey'},{...form,apiKey:'x'.repeat(4097)},{...form,owner:'B'},{source:'platform',apiKey:key},{source:'custom',model},{...form,source:'third-party'},{...form,service:'unregistered'},{...form,webSearch:1},{...form,searchProtocol:'custom-search'},{...form,webSearch:true},{...form,service:'qwen',searchProtocol:'qwen'},{...form,service:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',searchProtocol:'glm'},{...form,service:'qwen',baseUrl:'https://dashscope.aliyuncs.com/unrecognized',searchProtocol:'qwen'}])assert.equal((await query('PUT',value)).status,400);
assert.equal((await query('PUT',{...form,apiKey:'x'.repeat(9000)})).status,413);
assert.equal((await routes.PUT(new Request('https://reader.example/api/analysis/provider',{method:'PUT',headers:{Origin:'https://reader.example'},body:'{}'}))).status,415);
assert.equal((await routes.PUT(new Request('https://reader.example/api/analysis/provider',{method:'PUT',headers:{'Content-Type':'application/json',Origin:'https://reader.example'},body:'{'}))).status,400);
assert.equal(calls.length,beforeInvalidCalls);assert.deepEqual({...row('A')},secondRow);
// Ciphertext copied to another owner or destination is rejected by authenticated encryption.
sqlite.prepare('INSERT INTO reading_ai_connections (owner_id,endpoint,model,encrypted_key,revision,updated_at) VALUES (?,?,?,?,?,?)').run('B',secondRow.endpoint,secondRow.model,secondRow.encrypted_key,secondRow.revision,secondRow.updated_at);
await fails(()=>config.resolveAccountAIConfig('B'),503,/密钥无法读取/);
sqlite.prepare('DELETE FROM reading_ai_connections WHERE owner_id=?').run('B');
sqlite.prepare('UPDATE reading_ai_connections SET endpoint=? WHERE owner_id=?').run(changedEndpoint,'A');await fails(()=>config.resolveAccountAIConfig('A'),503,/密钥无法读取/);
sqlite.prepare('UPDATE reading_ai_connections SET endpoint=?,encrypted_key=? WHERE owner_id=?').run(endpoint,'{malformed-ciphertext','A');await fails(()=>config.resolveAccountAIConfig('A'),503,/密钥无法读取/);
const tampered=JSON.parse(secondRow.encrypted_key);tampered.data=(tampered.data[0]==='A'?'B':'A')+tampered.data.slice(1);
sqlite.prepare('UPDATE reading_ai_connections SET encrypted_key=? WHERE owner_id=?').run(JSON.stringify(tampered),'A');await fails(()=>config.resolveAccountAIConfig('A'),503,/密钥无法读取/);
sqlite.prepare('UPDATE reading_ai_connections SET encrypted_key=? WHERE owner_id=?').run(secondRow.encrypted_key,'A');assert.equal((await config.resolveAccountAIConfig('A')).key,key);
const originalSecret=env.AUTH_SECRET;delete env.AUTH_SECRET;assert.equal((await config.getAccountConnection('A')).configured,false);await fails(()=>config.resolveAccountAIConfig('A'),503,/加密保存/);await fails(()=>config.saveAccountConnection('A',form),503,/加密保存/);env.AUTH_SECRET=originalSecret;
env.AI_CONFIG_SECRET='short';await fails(()=>config.saveAccountConnection('A',form),503,/加密保存/);delete env.AI_CONFIG_SECRET;
env.AI_CONFIG_SECRET='another-secret-at-least-32-characters-for-isolation';await fails(()=>config.resolveAccountAIConfig('A'),503,/密钥无法读取/);delete env.AI_CONFIG_SECRET;
// Read/write exceptions must never propagate SQL parameters or submitted secrets to API logs/responses.
const originalDB=env.DB;env.DB={prepare(){throw new Error('unsafe provider key '+key);}};
result=await routes.GET();assert.equal(result.status,503);assert.equal((await result.text()).includes(key),false);env.DB=originalDB;
result=await routes.DELETE(request('DELETE'));assert.equal(result.status,200);assert.equal((await result.json()).connection.source,'platform');assert.equal(rowCount(),0);
await config.saveAccountConnection('A',form);await query('PUT',{source:'platform'});assert.equal(rowCount(),0);assert.equal((await config.resolveAccountAIConfig('A')).provider,'platform');

// Each custom account owns its selected native search settings and credentials.
setOwner('C');
const qwenForm={source:'custom',service:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-plus',apiKey:'qwen-account-C-key',webSearch:true,searchProtocol:'qwen'};
result=await query('PUT',qwenForm);assert.equal(result.status,200);const qwenView=(await result.json()).connection;
assert.equal(qwenView.service,'qwen');assert.equal(qwenView.webSearch,true);assert.equal(qwenView.searchProtocol,'qwen');assert.equal(row('C').web_search,1);assert.equal(row('C').search_protocol,'qwen');
const qwenConfig=await config.resolveAccountAIConfig('C');assert.equal(qwenConfig.provider,'custom');assert.equal(qwenConfig.service,'qwen');assert.equal(qwenConfig.key,qwenForm.apiKey);assert.equal(qwenConfig.webSearch,true);
const qwenSaved={...row('C')},connectionCallCount=calls.length;
result=await query('POST',{...qwenForm,apiKey:'',test:'search'});assert.equal(result.status,200);assert.equal((await result.json()).search.status,'available');assert.equal(calls.length,connectionCallCount);assert.equal(searchCalls.at(-1).config.key,qwenForm.apiKey);assert.equal(searchCalls.at(-1).config.owner,'C');assert.equal(searchCalls.at(-1).config.provider,'custom');assert.equal(searchCalls.at(-1).config.searchProtocol,'qwen');assert.deepEqual({...row('C')},qwenSaved);
result=await query('POST',{...qwenForm,apiKey:'',webSearch:false,test:'search'});assert.equal((await result.json()).search.status,'disabled');assert.deepEqual({...row('C')},qwenSaved,'Testing disabled search must not alter the saved enabled setting');
result=await query('POST',{...qwenForm,apiKey:'',test:'connection'});assert.equal((await result.json()).connected,true);assert.equal(calls.at(-1).config.key,qwenForm.apiKey);assert.deepEqual({...row('C')},qwenSaved);
const beforeBadSearch=searchCalls.length;assert.equal((await query('POST',{...qwenForm,test:'everything'})).status,400);assert.equal((await query('PUT',{...qwenForm,test:'search'})).status,400);assert.equal((await query('POST',{...qwenForm,test:'search',unknown:true})).status,400);assert.equal(searchCalls.length,beforeBadSearch);
assert.equal((await query('POST',{...qwenForm,baseUrl:'https://api.deepseek.com',service:'deepseek',searchProtocol:'deepseek',apiKey:'',test:'search'})).status,400,'A search test cannot reuse the saved key at another vendor');
result=await query('PUT',{...qwenForm,apiKey:'',webSearch:false});assert.equal(result.status,200);const disabledView=(await result.json()).connection;assert.equal(disabledView.webSearch,false);assert.equal(disabledView.searchProtocol,'qwen');assert.notEqual(disabledView.revision,qwenView.revision);assert.notEqual((await config.resolveAccountAIConfig('C')).cacheIdentity,qwenConfig.cacheIdentity);assert.equal((await config.resolveAccountAIConfig('C')).key,qwenForm.apiKey);
// A generic relay uses an explicitly selected protocol at its own address, never an inferred model/vendor destination.
result=await query('PUT',{source:'custom',service:'generic',baseUrl:'https://relay.provider-three.com/v1',model:'qwen-plus',apiKey:'relay-account-C-key',webSearch:true,searchProtocol:'glm'});assert.equal(result.status,200);const relayView=(await result.json()).connection;assert.equal(relayView.service,'generic');assert.equal(relayView.searchProtocol,'glm');const relayConfig=await config.resolveAccountAIConfig('C');assert.equal(relayConfig.url,'https://relay.provider-three.com/v1/chat/completions');assert.equal(relayConfig.key,'relay-account-C-key');
result=await query('PUT',{source:'custom',service:'generic',baseUrl:relayView.baseUrl,model:'qwen-plus',apiKey:'',webSearch:true,searchProtocol:'qwen'});assert.equal(result.status,200);assert.notEqual((await result.json()).connection.revision,relayView.revision,'Search protocol changes rotate the connection revision');
for(const invalid of [
 {...qwenForm,baseUrl:'https://dashscope.aliyuncs.com.attacker.com/compatible-mode/v1'},
 {...qwenForm,baseUrl:'https://relay.provider-three.com/compatible-mode/v1'},
 {...qwenForm,service:'kimi',baseUrl:'https://api.moonshot.cn/v1',searchProtocol:'none'},
 {...qwenForm,service:'deepseek',baseUrl:'https://platform.deepseek.com/v1',searchProtocol:'deepseek'},
])assert.equal((await query('PUT',invalid)).status,400);
await routes.DELETE(request('DELETE'));setOwner('A');

delete env.DEEPSEEK_API_KEY;assert.equal((await config.getAccountConnection('A')).configured,false);await fails(()=>config.resolveAccountAIConfig('A'),503,/尚未配置/);await fails(()=>config.resolveAccountVisionConfig('A'),503,/尚未配置/);await config.saveAccountConnection('A',form);assert.equal((await config.resolveAccountAIConfig('A')).key,key,'Custom accounts remain usable with no platform key');await fails(()=>config.resolveAccountVisionConfig('A'),400,/图像理解模型/);await config.saveAccountConnection('A',{...form,visionModel:'custom-image-model'});assert.equal((await config.resolveAccountVisionConfig('A')).key,key,'Configured custom image models remain usable with no platform key');assert.equal((await config.resolveAccountVisionConfig('A')).model,'custom-image-model');
await fails(()=>config.getAccountConnection(''),401);await fails(()=>config.saveAccountConnection('',form),401);await fails(()=>config.resolveTestAIConfig('',form),401);
console.log(JSON.stringify({passed:true,checks:'authenticated/same-origin bounded CRUD, no secret in public metadata, isolated owners, encrypted database keys, random nonces, owner+endpoint authenticated encryption, ciphertext tamper/secret rotation, destination changes require a new key, blank-key reuse, unsaved test isolation, revision/cache identity, deletion/platform reset, encryption config failure and sanitized storage errors; migrated legacy defaults, explicit provider/path validation, search credential/account isolation, search disabled/protocol persistence and revision rotation, separate unsaved connection/search probes'}));
