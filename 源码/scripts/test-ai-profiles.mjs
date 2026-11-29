import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output=path.resolve('.sites-runtime/ai-profile-tests');
fs.mkdirSync(output,{recursive:true});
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
fs.writeFileSync(path.join(output,'library-api.mjs'),`import {LibraryError} from './library-store.mjs';export let owner='A';export function setOwner(value){owner=value;}export async function libraryUser(){if(!owner)throw new LibraryError('登录失效',401);return owner;}export function libraryResponse(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});}`);
fs.writeFileSync(path.join(output,'account-config.mjs'),`export function accountMode(){return 'transight';}export function accountTrustedOrigins(){return ['https://reader.example'];}`);
fs.writeFileSync(path.join(output,'deepseek-client.mjs'),`export const calls=[];export async function testDeepSeekConnection(config){calls.push(config);return {connected:true,model:config.model,message:'连接成功'};}`);
fs.writeFileSync(path.join(output,'ai-web-search.mjs'),`export const calls=[];export async function testAIWebSearch(config){calls.push(config);return {status:config.webSearch?'available':'disabled',message:'fixture search'};}`);
fs.writeFileSync(path.join(output,'research-vision.mjs'),`export const calls=[];export async function testResearchVision(config){calls.push(config);return {status:'available',message:'图片识别通过'};}`);
const load=name=>import(pathToFileURL(path.join(output,name+'.mjs')));
const {env}=await load('fixture');
const sqlite=new DatabaseSync(':memory:');
sqlite.exec(fs.readFileSync('drizzle/0015_ai_connections.sql','utf8'));
sqlite.exec(fs.readFileSync('drizzle/0016_ai_provider_search.sql','utf8'));
let failSql='';
env.DB={
  prepare(sql){
    const statement=sqlite.prepare(sql);let args=[];
    return {
      bind(...values){args=values;return this;},
      async first(){if(failSql&&sql.includes(failSql))throw new Error('fixture storage failure');return statement.get(...args)||null;},
      async all(){if(failSql&&sql.includes(failSql))throw new Error('fixture storage failure');return {results:statement.all(...args)};},
      async run(){if(failSql&&sql.includes(failSql))throw new Error('fixture storage failure');return {meta:{changes:Number(statement.run(...args).changes)}};},
    };
  },
  async batch(statements){
    sqlite.exec('BEGIN');
    try{const results=[];for(const statement of statements)results.push(await statement.run());sqlite.exec('COMMIT');return results;}
    catch(error){sqlite.exec('ROLLBACK');throw error;}
  },
};
const store=await load('ai-connection-store');
const legacyKey='legacy-encrypted-profile-key',legacyEndpoint='https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',legacyCipher=await store.encryptAIKey('legacy',legacyEndpoint,legacyKey),legacyRevision=crypto.randomUUID();
sqlite.prepare('INSERT INTO reading_ai_connections (owner_id,endpoint,model,encrypted_key,revision,updated_at,service,web_search,search_protocol) VALUES (?,?,?,?,?,?,?,?,?)')
  .run('legacy',legacyEndpoint,'qwen-plus',legacyCipher,legacyRevision,123,'qwen',1,'qwen');
sqlite.exec(fs.readFileSync('drizzle/0017_ai_connection_profiles.sql','utf8'));
sqlite.exec(fs.readFileSync('drizzle/0018_ai_vision_model.sql','utf8'));
const routes=await load('route'),config=await load('ai-connection-config'),{setOwner}=await load('library-api'),modelProbe=await load('deepseek-client'),searchProbe=await load('ai-web-search');
const request=(method,body,query='')=>new Request('https://reader.example/api/analysis/provider'+query,{method,headers:{'Content-Type':'application/json',Origin:'https://reader.example'},...(body===undefined?{}:{body:JSON.stringify(body)})});
async function query(method,body,suffix=''){return routes[method](request(method,body,suffix));}
async function success(method,body,suffix=''){const response=await query(method,body,suffix),value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;}
async function get(){const response=await routes.GET();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');return response.json();}
const active=owner=>sqlite.prepare('SELECT * FROM reading_ai_connections WHERE owner_id=?').get(owner);
const profiles=owner=>sqlite.prepare('SELECT * FROM reading_ai_connection_profiles WHERE owner_id=? ORDER BY service').all(owner);
const profile=(owner,service)=>sqlite.prepare('SELECT * FROM reading_ai_connection_profiles WHERE owner_id=? AND service=?').get(owner,service);
function snapshot(owner){return JSON.stringify({active:active(owner),profiles:profiles(owner)});}
const secretFields=['apiKey','key','encrypted_key','encryptedKey','data','iv'];
function assertPublic(value,secrets){
  const serialized=JSON.stringify(value);
  for(const secret of secrets)assert.equal(serialized.includes(secret),false,'Public API must not expose a plaintext or encrypted key');
  function inspect(item){if(!item||typeof item!=='object')return;for(const [name,child] of Object.entries(item)){assert.equal(secretFields.includes(name),false,'Secret field escaped public metadata: '+name);inspect(child);}}
  inspect(value);
}
setOwner('legacy');
let view=await get();assert.equal(view.profiles.length,1);assert.equal(view.profiles[0].service,'qwen');assert.equal(view.profiles[0].hasKey,true);assert.equal(profile('legacy','qwen').encrypted_key,legacyCipher);assert.equal(active('legacy').revision,legacyRevision);assert.equal(profile('legacy','qwen').updated_at,123);assert.equal((await config.resolveAccountAIConfig('legacy')).key,legacyKey);assertPublic(view,[legacyKey,legacyCipher]);
await success('DELETE');assert.equal((await get()).connection.source,'platform');assert.equal(profiles('legacy').length,1,'Resetting an active legacy connection keeps its migrated profile');

setOwner('A');view=await get();assert.equal(view.connection.source,'platform');assert.deepEqual(view.profiles,[]);
const qwen={source:'custom',service:'qwen',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-plus',apiKey:'qwen-profile-A-only-key',webSearch:true,searchProtocol:'qwen'};
const doubao={source:'custom',service:'doubao',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'doubao-seed-2-1-pro-260915',apiKey:'doubao-profile-A-only-key',webSearch:false,searchProtocol:'doubao'};
let result=await success('PATCH',qwen);assert.equal(result.profile.service,'qwen');assert.equal(result.profile.model,qwen.model);assert.equal(result.profile.webSearch,true);assert.equal(result.profile.hasKey,true);assert.equal(active('A'),undefined,'Autosave must not activate an interface');
const qwenDraftRevision=result.profile.revision,qwenDraftCipher=profile('A','qwen').encrypted_key;
assert.notEqual(qwenDraftCipher,qwen.apiKey);assert.ok(JSON.parse(qwenDraftCipher).iv);
await success('PATCH',doubao);view=await get();assert.equal(view.profiles.length,2);assert.equal(view.connection.source,'platform');assert.equal(profile('A','qwen').encrypted_key,qwenDraftCipher);assert.equal(profile('A','doubao').model,doubao.model);assert.equal(profile('A','doubao').web_search,0);assertPublic(view,[qwen.apiKey,doubao.apiKey,qwenDraftCipher,profile('A','doubao').encrypted_key]);

result=await success('PUT',{...qwen,apiKey:''});let qwenActive=result.connection;
assert.equal(qwenActive.service,'qwen');assert.equal(qwenActive.webSearch,true);assert.notEqual(qwenActive.revision,'platform');
let resolved=await config.resolveAccountAIConfig('A');assert.equal(resolved.key,qwen.apiKey);assert.equal(resolved.url,legacyEndpoint);assert.equal(resolved.model,qwen.model);assert.equal(resolved.provider,'custom');
const firstIdentity=resolved.cacheIdentity,firstActiveRevision=qwenActive.revision,firstActiveCipher=active('A').encrypted_key;
await success('PATCH',{...doubao,model:'doubao-second-model',apiKey:'',webSearch:true});assert.equal(active('A').revision,firstActiveRevision);assert.equal(active('A').encrypted_key,firstActiveCipher);assert.equal((await config.resolveAccountAIConfig('A')).key,qwen.apiKey);
const beforeProbes=snapshot('A');
result=await success('POST',{...doubao,model:'doubao-second-model',apiKey:'',webSearch:true,test:'search'});assert.equal(result.search.status,'available');assert.equal(searchProbe.calls.at(-1).key,doubao.apiKey);assert.equal(searchProbe.calls.at(-1).owner,'A');assert.equal(searchProbe.calls.at(-1).url,'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
await success('POST',{...doubao,apiKey:'',test:'connection'});assert.equal(modelProbe.calls.at(-1).key,doubao.apiKey);assert.equal(snapshot('A'),beforeProbes,'Testing a saved inactive vendor must not alter any profile or active revision');
result=await success('PUT',{...doubao,model:'doubao-second-model',apiKey:'',webSearch:true});assert.equal(result.connection.service,'doubao');assert.notEqual(result.connection.revision,firstActiveRevision);resolved=await config.resolveAccountAIConfig('A');assert.equal(resolved.key,doubao.apiKey);assert.notEqual(resolved.cacheIdentity,firstIdentity);assert.equal(resolved.model,'doubao-second-model');assert.equal(resolved.webSearch,true);
result=await success('PUT',{...qwen,apiKey:''});qwenActive=result.connection;assert.notEqual(qwenActive.revision,firstActiveRevision,'Each activation invalidates the old active revision');assert.equal((await config.resolveAccountAIConfig('A')).key,qwen.apiKey);
await success('PATCH',{...qwen,model:'qwen-max',apiKey:''});assert.equal(active('A').model,'qwen-plus');assert.equal(active('A').revision,qwenActive.revision);assert.equal(profile('A','qwen').model,'qwen-max');assert.notEqual(profile('A','qwen').revision,qwenDraftRevision);
view=await get();assert.equal(view.profiles.find(value=>value.service==='qwen').model,'qwen-max','Rereading the same account restores its last saved vendor draft');

const aBeforeForeign=snapshot('A');setOwner('B');view=await get();assert.equal(view.connection.source,'platform');assert.deepEqual(view.profiles,[]);assert.equal((await query('PUT',{...qwen,apiKey:''})).status,400);assert.equal((await query('PATCH',{...qwen,apiKey:''})).status,400);assert.equal((await query('POST',{...qwen,apiKey:'',test:'connection'})).status,400);
await success('DELETE',undefined,'?scope=all');assert.equal(snapshot('A'),aBeforeForeign,'Another account cannot delete these profiles');
await success('PATCH',{...qwen,apiKey:'qwen-profile-B-only-key',model:'qwen-flash'});await success('PUT',{...qwen,apiKey:'',model:'qwen-flash'});assert.equal((await config.resolveAccountAIConfig('B')).key,'qwen-profile-B-only-key');assert.equal(profile('B','qwen').model,'qwen-flash');assert.equal(snapshot('A'),aBeforeForeign,'Another account cannot activate or modify these profiles');
const bSaved=snapshot('B');setOwner('A');

let saved=snapshot('A');
for(const method of ['PATCH','PUT','POST']){
  assert.equal((await query(method,{...qwen,baseUrl:'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',apiKey:''})).status,400,'Changed endpoints cannot receive a retained key');
  assert.equal((await query(method,{...qwen,service:'generic',searchProtocol:'none',webSearch:false,apiKey:''})).status,400,'An unrelated provider slot cannot reuse a key even at the same destination');
}
assert.equal(snapshot('A'),saved);
for(const body of [{...qwen,apiKey:'bad\nkey'},{...qwen,owner:'B'},{...qwen,model:''},{source:'platform'},{...qwen,baseUrl:'https://dashscope.aliyuncs.com.attacker.example/compatible-mode/v1'}]){
  assert.equal((await query('PATCH',body)).status,400);assert.equal(snapshot('A'),saved,'Invalid autosave cannot mutate any account settings');
}
for(const method of ['PATCH','DELETE']){
  for(const origin of ['https://attacker.example','null','']){
    const response=await routes[method](new Request('https://reader.example/api/analysis/provider?scope=all',{method,headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},...(method==='PATCH'?{body:JSON.stringify(qwen)}:{})}));
    assert.equal(response.status,403);assert.equal(snapshot('A'),saved);
  }
}
assert.equal((await query('PATCH',{...qwen,apiKey:'x'.repeat(9000)})).status,413);assert.equal(snapshot('A'),saved);
failSql='INSERT INTO reading_ai_connection_profiles';assert.equal((await query('PATCH',{...qwen,model:'qwen-flash',apiKey:''})).status,503);failSql='';assert.equal(snapshot('A'),saved,'Failed storage autosave cannot overwrite a saved configuration');
failSql='INSERT INTO reading_ai_connections';assert.equal((await query('PUT',{...doubao,apiKey:''})).status,503);failSql='';assert.equal(snapshot('A'),saved,'Activation must roll back a profile write if the active connection cannot be saved');
failSql='DELETE FROM reading_ai_connection_profiles';assert.equal((await query('DELETE',undefined,'?scope=all')).status,503);failSql='';assert.equal(snapshot('A'),saved,'Clear-all must restore the active connection if profile deletion fails');
const modelProbeCount=modelProbe.calls.length,searchProbeCount=searchProbe.calls.length;
for(const method of ['PATCH','PUT','POST','DELETE']){
  const response=await routes[method](new Request('https://reader.example/api/analysis/provider?scope=all',{method,headers:{'Content-Type':'application/json',Origin:'https://reader.example','X-Reading-Owner':'B'},...(method==='DELETE'?{}:{body:JSON.stringify(qwen)})}));
  assert.equal(response.status,409,'A late request from a previously signed-in owner must not modify the current account');
  assert.equal(snapshot('A'),saved);assert.equal(snapshot('B'),bSaved);
}
assert.equal(modelProbe.calls.length,modelProbeCount);assert.equal(searchProbe.calls.length,searchProbeCount);
assert.equal((await query('DELETE',undefined,'?scope=unknown')).status,400);assert.equal(snapshot('A'),saved);

await success('DELETE');view=await get();assert.equal(view.connection.source,'platform');assert.equal(view.profiles.length,2);assert.equal((await config.resolveAccountAIConfig('A')).provider,'platform');
await success('PUT',{...qwen,apiKey:'',model:'qwen-max'});assert.equal((await config.resolveAccountAIConfig('A')).key,qwen.apiKey,'Vendor keys survive switching to platform default');
await success('PUT',{source:'platform'});assert.equal(profiles('A').length,2);await success('PUT',{...doubao,apiKey:'',model:'doubao-second-model',webSearch:true});
const response=await success('DELETE',undefined,'?scope=all');assert.equal(response.connection.source,'platform');assert.deepEqual(response.profiles,[]);view=await get();assert.deepEqual(view.profiles,[]);assert.equal(active('A'),undefined);assert.equal(profiles('A').length,0);assert.equal(snapshot('B'),bSaved,'Clear-all only deletes the signed-in account');
assert.equal((await query('PUT',{...qwen,apiKey:''})).status,400,'A cleared key cannot be reused');assert.equal((await query('POST',{...doubao,apiKey:'',test:'search'})).status,400);
// Adding an image model is an opt-in account/provider setting, independent of
// active text model selection, and old clients must not silently clear it.
setOwner('vision-owner');const withVision={...qwen,model:'qwen-plus',visionModel:'qwen3.8-flash',apiKey:'vision-owner-fixture-key'};
await success('PUT',withVision);assert.equal(active('vision-owner').model,'qwen-plus');assert.equal(active('vision-owner').vision_model,'qwen3.8-flash');
let visualConfig=await config.resolveAccountVisionConfig('vision-owner');assert.equal(visualConfig.model,'qwen3.8-flash');assert.equal(visualConfig.key,withVision.apiKey);assert.equal(visualConfig.webSearch,false);assert.match(visualConfig.cacheIdentity,/:vision:qwen3.8-flash$/);
assert.equal((await config.resolveAccountAIConfig('vision-owner')).model,'qwen-plus','Image selection cannot replace the text model');
await success('PATCH',{...qwen,apiKey:'',model:'qwen-max'});assert.equal(profile('vision-owner','qwen').vision_model,'qwen3.8-flash','Old clients preserve same-profile image setting');assert.equal(active('vision-owner').model,'qwen-plus');
const beforeVisionProbe=snapshot('vision-owner');const visionProbe=await load('research-vision');
result=await success('POST',{...qwen,apiKey:'',test:'vision'});assert.equal(result.vision.status,'available');assert.equal(visionProbe.calls.at(-1).visionModel,'qwen3.8-flash');assert.equal(visionProbe.calls.at(-1).key,withVision.apiKey);assert.equal(visionProbe.calls.at(-1).owner,'vision-owner');assert.equal(snapshot('vision-owner'),beforeVisionProbe);
await success('PUT',{...qwen,apiKey:'',visionModel:''});assert.equal(active('vision-owner').vision_model,null);await assert.rejects(()=>config.resolveAccountVisionConfig('vision-owner'),error=>error.status===400);
for(const visionModel of ['bad\nmodel','x'.repeat(121),99])assert.equal((await query('PATCH',{...qwen,apiKey:'',visionModel})).status,400);
await success('PUT',{...qwen,apiKey:'',visionModel:'qwen3.8-flash'});await success('PATCH',doubao);assert.equal(profile('vision-owner','doubao').vision_model,null,'Other vendors never inherit an image model');
await success('DELETE');const restoredPlatformVision=await config.resolveAccountVisionConfig('vision-owner');assert.equal(restoredPlatformVision.provider,'platform');assert.equal(restoredPlatformVision.model,'deepseek-flash');assert.equal(restoredPlatformVision.key,'platform-fixture-only','Explicitly selecting platform default uses its own key, not the retained Qwen profile');
assert.equal(profile('vision-owner','qwen').vision_model,'qwen3.8-flash');await success('DELETE',undefined,'?scope=all');assert.equal(profiles('vision-owner').length,0);assert.equal(snapshot('B'),bSaved);
setOwner('');for(const method of ['GET','PATCH','PUT','POST','DELETE'])assert.equal((await (method==='GET'?routes.GET():query(method,qwen))).status,401);
console.log(JSON.stringify({passed:true,checks:'encrypted independent vendor slots; legacy active migration; account isolation and stale owner-header protection; autosave without activation; inactive vendor blank-key probes and activation; revision/cache rotation; normalized destination and service-bound key reuse; strict bounded authenticated mutations; no secret in public metadata; activation/clear-all storage rollback; platform reset preserves profiles; owner-only clear-all; independent opt-in image model, old-client preservation, shared encrypted credentials, actual image probe routing, explicit image disable, no image inheritance/fallback',modelProbes:modelProbe.calls.length,searchProbes:searchProbe.calls.length}));
