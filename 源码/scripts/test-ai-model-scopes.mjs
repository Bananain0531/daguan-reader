import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({stdin:{contents:[
  'export * from "./lib/local-assist/connections";',
  'export * from "./lib/local-assist/connection";',
  'export * from "./lib/local-assist/selection-scope";',
  'export * from "./lib/local-assist/transport";',
  'export * from "./lib/local-assist/settings";',
].join('\n'),resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'isolated-model-scope-fixture',setup(b){
  b.onResolve({filter:/local-data\/database$/},()=>({path:'database',namespace:'fixture'}));
  b.onResolve({filter:/native-app\/src\/provider-ipc$/},()=>({path:'ipc',namespace:'fixture'}));
  b.onResolve({filter:/^\.\/provider$/},args=>args.importer.endsWith('connection.ts')?{path:'provider',namespace:'fixture'}:undefined);
  b.onResolve({filter:/^\.\/dispatch$/},args=>args.importer.endsWith('transport.ts')?{path:'dispatch',namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:{
    database:`export const activeLocalWorkspace=()=> 'isolated';export const localGet=async(owner,key)=>globalThis.fixture.database.get(owner+'|'+key);export const localSet=async(owner,key,value)=>globalThis.fixture.database.set(owner+'|'+key,structuredClone(value));`,
    ipc:`export const providerKeyStatus=async(id)=>{globalThis.fixture.statusIds.push(id);return true;};export const providerAgentStatus=async(kind,model)=>{globalThis.fixture.statusModels.push({kind,model});return {installed:true,authenticated:true,models:[{id:model,name:model,vision:true,efforts:['low','medium','high']}]};};`,
    provider:`export const providerError=code=>new Error(String(code));export const nativeCompletion=async(body,signal,options)=>{globalThis.fixture.native.push({body,options});return Response.json({ok:true});};`,
    dispatch:`export const dispatchAssist=async(payload,owner,config,signal,visualConfiguration)=>{globalThis.fixture.routed.push({payload,model:config.model,revision:config.revision,thinking:config.thinking,visualModel:visualConfiguration?.model});await config.request({model:config.model,system:'test',prompt:'fixture only'},undefined);return Response.json({model:config.model});};`,
  }[path]}));
}}]});
const storage=new Map(),events=[],channels=[];
globalThis.fixture={database:new Map(),native:[],routed:[],statusIds:[],statusModels:[]};
globalThis.localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
globalThis.window=new EventTarget();window.addEventListener('transight-ai-connection-changed',event=>events.push({type:'changed',detail:event.detail}));window.addEventListener('transight-ai-connection-refresh',event=>events.push({type:'refresh',detail:event.detail}));
globalThis.BroadcastChannel=class {constructor(name){this.name=name;}postMessage(value){channels.push({name:this.name,value});}close(){}};
globalThis.fetch=()=>{throw new Error('No real AI/network requests allowed');};
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const key='daguan:device-ai-connections:v2',tick=()=>new Promise(resolve=>setTimeout(resolve,0)),checks=[];
const codex={...app.connectionPresets.find(c=>c.id==='codex'),model:'legacy-model',vision:true,reasoningEffort:'medium'},api={id:'custom-api',kind:'openai',name:'Isolated API',endpoint:'https://example.invalid/v1/chat/completions',model:'api-small',vision:false,jsonMode:true,reasoningEffort:'default'};
const oldChoices=Object.fromEntries(['translation','english-chat','chinese-chat','research-chat'].map((scope,index)=>[scope,{active:'codex',choices:{codex:{model:'old-'+scope,vision:true,jsonMode:false,reasoningEffort:['default','low','medium','high'][index]}}}]));
const doubao=app.connectionPresets.find(c=>c.id==='doubao');
storage.set(key,JSON.stringify({active:'codex',connections:[codex,doubao],selections:oldChoices}));
for(const shelf of ['english','chinese','research'])assert.deepEqual(app.activeConnection(shelf+'-preprocess'),app.activeConnection(shelf+'-chat'));
app.saveConnection({...app.activeConnection('english-chat'),model:'changed-chat'},'english-chat');
assert.equal(app.activeConnection('english-preprocess').model,'old-english-chat');
assert.equal(app.activeConnection('chinese-preprocess').model,'old-chinese-chat');
assert.equal(app.activeConnection('research-preprocess').model,'old-research-chat');
assert.deepEqual(app.readConnections().connections.find(c=>c.id==='doubao'),doubao);
checks.push('existing four-scope libraries migrate independent preprocessing choices from each matching chat and preserve Doubao');
storage.set(key,JSON.stringify({active:'codex',connections:[codex,app.connectionPresets[0]]}));
for(const scope of app.aiSelectionScopes)assert.deepEqual(app.activeConnection(scope),codex);
app.saveConnection({...codex,model:'research-model',reasoningEffort:'high'},'research-chat');await tick();
assert.equal(app.activeConnection().model,'legacy-model');assert.equal(app.activeConnection('english-chat').model,'legacy-model');assert.equal(app.activeConnection('chinese-chat').model,'legacy-model');assert.equal(app.activeConnection('research-chat').model,'research-model');assert.equal(events.filter(e=>e.type==='changed').length,0);assert.equal(channels.length,0);
checks.push('first chat save migrates all seven legacy choices without changing translation or broadcasting its revision');
const initialRevision=(await app.cachedLocalConnection('isolated')).revision;
app.saveConnection({...codex,model:'english-model',reasoningEffort:'low'},'english-chat');app.saveConnection({...codex,model:'chinese-model',reasoningEffort:'medium'},'chinese-chat');await tick();assert.equal((await app.cachedLocalConnection('isolated')).revision,initialRevision);
app.saveConnection(api,'translation');await tick();assert.equal(app.activeConnection().model,'api-small');assert.equal(app.activeConnection('research-chat').model,'research-model');assert.equal(app.activeConnection('english-chat').model,'english-model');assert.equal(app.activeConnection('chinese-chat').model,'chinese-model');
checks.push('translation provider/model changes preserve each bookshelf chat provider, model and reasoning effort');
app.saveConnection({...api,model:'api-large',vision:true,reasoningEffort:'high'},'research-chat');await tick();assert.equal(app.activeConnection().model,'api-small');assert.equal(app.savedConnection('custom-api','english-chat').model,'api-small');assert.equal(app.savedConnection('codex','research-chat').model,'research-model');assert.deepEqual(new Set(app.savedModelChoices('custom-api').map(c=>c.model)),new Set(['api-small','api-large']));
app.saveConnection(app.savedConnection('codex','research-chat'),'research-chat');await tick();assert.equal(app.activeConnection('research-chat').model,'research-model');assert.equal(app.activeConnection('research-chat').reasoningEffort,'high');
checks.push('provider switches retain per-shelf model choices while sharing only connection IDs/endpoints and exposing remembered API models');
app.rememberAgentModels('codex',[{id:'research-model',name:'Research model',vision:true,efforts:['low','high']}]);app.setReasoningEffort('low','research-chat');app.setReasoningEffort('ultra','research-chat');assert.equal(app.activeConnection('research-chat').reasoningEffort,'low');assert.equal(app.activeConnection('english-chat').reasoningEffort,'low');assert.equal(app.activeConnection('chinese-chat').reasoningEffort,'medium');assert.equal(app.activeConnection().reasoningEffort,'default');
app.rememberAgentModels('openai',[{id:'api-small',name:'API small',vision:false,efforts:['none','medium']}]);assert.deepEqual(app.getReasoningOptions(app.activeConnection()).map(o=>o.value),['default','none','medium']);
checks.push('reasoning changes stay scoped and choices use provider-reported model capabilities without inventing effort levels');
await app.agentConnectionStatus('codex','research-model');assert.ok(fixture.statusModels.some(c=>c.kind==='codex'&&c.model==='research-model'));
const cases=[
  [{task:'reading',input:{task:'word'}},'translation'],[{task:'reading',input:{task:'sentence'}},'translation'],[{task:'dictionary'},'translation'],[{task:'favorite'},'translation'],[{task:'chinese-lexical'},'translation'],
  [{task:'reading',input:{task:'question'}},'english-chat'],[{task:'reading',input:{task:'depth'}},'english-chat'],[{task:'reading',input:{task:'summary'}},'english-chat'],[{task:'reading-summary-merge'},'english-chat'],
  [{task:'chinese',input:{action:'question'}},'chinese-chat'],[{task:'chinese',input:{action:'explain'}},'chinese-chat'],[{task:'chinese',input:{action:'summarize'}},'chinese-chat'],
  [{task:'research',input:{action:'translate'}},'translation'],[{task:'research',input:{action:'explain'}},'translation'],[{task:'research',input:{action:'question'}},'research-chat'],[{task:'research',input:{action:'overview'}},'research-chat'],[{task:'research-vision'},'research-chat'],
  [{task:'research-translation'},'research-preprocess'],[{task:'research-document'},'research-preprocess'],[{task:'research-figure-detection'},'research-preprocess'],[{task:'research-identity',kind:'translation'},'research-preprocess'],[{task:'research-identity',kind:'vision'},'research-preprocess'],[{task:'preprocess'},'english-preprocess'],[{task:'preprocess',shelf:'english'},'english-preprocess'],[{task:'preprocess',shelf:'chinese'},'chinese-preprocess'],
];
for(const [payload,scope] of cases){assert.equal(app.assistSelectionScope(payload),scope);const response=await app.assistFetch(payload);await response.text();const routed=fixture.routed.at(-1),native=fixture.native.at(-1),selected=app.activeConnection(scope);assert.equal(routed.model,selected.model);assert.equal(native.options.connection.model,selected.model);assert.equal(native.options.connection.reasoningEffort,selected.reasoningEffort);assert.equal(native.options.connection.id,selected.id);}
checks.push(cases.length+' operations route through the real assist transport to the correct scoped model and effort, including research translation identity and image questions');
const translationConfig=await app.localProviderConfig('isolated','research-translation',undefined,undefined,undefined,'translation'),revision=translationConfig.revision;
const queued=await app.localProviderConfig('isolated','research',undefined,undefined,undefined,'research-chat');app.saveConnection({...app.activeConnection('research-chat'),model:'later-model',reasoningEffort:'high'},'research-chat');await tick();await queued.request({model:queued.model,system:'snapshot',prompt:'test'},undefined);assert.equal(fixture.native.at(-1).options.connection.model,'research-model');assert.equal(fixture.native.at(-1).options.connection.reasoningEffort,'low');assert.equal((await app.localProviderConfig('isolated','research-translation')).revision,revision);
checks.push('in-flight request retains its model snapshot and chat edits leave the translation cache identity unchanged');
for(const [shelf,effort] of [['english','low'],['chinese','medium'],['research','high']])app.saveConnection({...codex,model:shelf+'-preparation',reasoningEffort:effort},shelf+'-preprocess');
const captured=await app.captureAssistModelSnapshot('isolated','chinese-preprocess');
app.saveConnection({...app.activeConnection('chinese-preprocess'),model:'next-preparation',reasoningEffort:'high'},'chinese-preprocess');
app.saveConnection({...app.activeConnection('chinese-chat'),model:'next-chat'},'chinese-chat');
app.saveConnection({...app.activeConnection('translation'),model:'next-translation'},'translation');
await (await app.assistFetch({task:'preprocess',shelf:'chinese'}, {}, 'isolated',undefined,{snapshot:captured,background:true})).text();
assert.equal(fixture.native.at(-1).options.connection.model,'chinese-preparation');assert.equal(fixture.native.at(-1).options.connection.reasoningEffort,'medium');
assert.equal(app.activeConnection('english-preprocess').model,'english-preparation');assert.equal(app.activeConnection('research-preprocess').model,'research-preparation');
await assert.rejects(app.assistFetch({task:'preprocess'}, {}, 'other-library',undefined,{snapshot:captured}),/资料库/);
await assert.rejects(app.assistFetch({task:'preprocess'}, {}, 'isolated',undefined,{snapshot:captured,scope:'translation'}),/范围/);
checks.push('background batches retain the captured model/effort across later preprocessing, chat and translation edits and reject cross-library snapshots');
await (await app.assistFetch({task:'research',visualCacheKey:'fixture',input:{action:'question',visualPages:[{page:1}]}})).text();
assert.equal(fixture.routed.at(-1).model,app.activeConnection('research-chat').model);
assert.equal(fixture.routed.at(-1).visualModel,'research-preparation');
checks.push('research chat validates visual evidence with the independent preprocessing model identity');
for(const scope of app.aiSelectionScopes){const data=await app.localAssistSettingsRequest('isolated',undefined,undefined,scope);assert.equal(data.connection.model,app.activeConnection(scope).model);assert.equal(data.connection.revision,(await app.cachedLocalConnection('isolated',scope)).revision);}
checks.push('analysis settings readiness and connection identities resolve the requested scope instead of global translation');
const saved=JSON.parse(storage.get(key));assert.deepEqual(Object.keys(saved).sort(),['active','connections','selections']);assert.ok(!JSON.stringify(saved).includes('apiKey'));for(const scope of app.aiSelectionScopes)for(const choice of Object.values(saved.selections[scope].choices))assert.deepEqual(Object.keys(choice).sort(),['jsonMode','model','reasoningEffort','vision']);
storage.set(key,JSON.stringify({...saved,selections:{'translation':{broken:true}}}));assert.equal(app.activeConnection().id,saved.active);assert.equal(app.readConnections().connections.length,saved.connections.length);
checks.push('selection records never duplicate credentials and corrupt optional scope data does not erase legacy connection definitions');
console.log('PASS '+checks.length+' AI model scope checks\n'+checks.map(value=>' - '+value).join('\n'));
