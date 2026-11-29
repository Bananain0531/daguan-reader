import assert from 'node:assert/strict';
import {build} from 'esbuild';

globalThis.fixture={model:'before-picker',captures:[],queued:[],local:[],failure:null,localFailure:null};
globalThis.fetch=()=>{throw new Error('Real network forbidden');};
const result=await build({entryPoints:['lib/local-assist/preprocessing-import-intent.ts'],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'import-intent-fixture',setup(builder){
  builder.onResolve({filter:/^\.\/connection$/},()=>({path:'connection',namespace:'fixture'}));
  builder.onResolve({filter:/^\.\/preprocessing$/},()=>({path:'preprocessing',namespace:'fixture'}));
  builder.onResolve({filter:/^\.\/book-local-index$/},()=>({path:'local-index',namespace:'fixture'}));
  builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='connection'
    ? `export async function captureAssistModelSnapshot(workspace,scope){const model=fixture.model;fixture.captures.push({workspace,scope});await Promise.resolve();if(fixture.failure)throw fixture.failure;return {workspace,scope,connection:{model,reasoningEffort:'high'}};}`
    : path==='local-index'?`export async function ensureBookLocalIndex(owner,book,shelf){fixture.local.push({owner,book,shelf});if(fixture.localFailure)throw fixture.localFailure;}`
    : `export async function enqueueImportedPreprocessing(owner,book,shelf,snapshot){fixture.queued.push({owner,book,shelf,snapshot});}`}));
}}]});
const app=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const direct=app.createTextImportIntent('library','english',false);
assert.equal(await app.queueImportedTextBook(direct,{id:'direct'}),false);
assert.equal(fixture.captures.length,0);assert.equal(fixture.queued.length,0);
assert.deepEqual(fixture.local.map(item=>[item.owner,item.shelf,item.book.id]),[['library','english','direct']]);
const processed=app.createTextImportIntent('library','chinese',true);
fixture.model='after-picker';await Promise.resolve();
for(const id of ['parsed-epub','txt-after-preview-confirmation'])assert.equal(await app.queueImportedTextBook(processed,{id}),true);
assert.equal(fixture.captures.length,1);
assert.ok(fixture.queued.every(item=>item.shelf==='chinese'&&item.snapshot.scope==='chinese-preprocess'&&item.snapshot.connection.model==='before-picker'));
fixture.failure=new Error('synthetic settings read failure');
const failed=app.createTextImportIntent('library','english',true);await Promise.resolve();
await assert.rejects(app.queueImportedTextBook(failed,{id:'already-saved-book'}),/settings read failure/);
assert.equal(fixture.queued.length,2);
assert.equal(fixture.local.at(-1).book.id,'already-saved-book');
fixture.failure=null;fixture.localFailure=new Error('synthetic local storage failure');
const localFailed=app.createTextImportIntent('another-library','chinese',true);
await assert.rejects(app.queueImportedTextBook(localFailed,{id:'ai-independent'}),/local storage failure/);
assert.equal(fixture.queued.at(-1).book.id,'ai-independent');
assert.equal(fixture.queued.at(-1).owner,'another-library');
assert.equal(fixture.local.length,5);
console.log('PASS ordinary/TXT/AI imports queue local indexes by owner and shelf; model snapshots stay fixed; local and AI queues remain independent when either enqueue fails.');
