import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

// Run the normal local dispatcher, provider bridge, and ledger against an
// in-memory database and synthetic Tauri channel. Network access fails closed.
const output = await build({
  stdin: {
    contents: [
      'export * from "./lib/local-assist/transport";',
      'export {providerError} from "./lib/local-assist/provider";',
      'export * from "./lib/local-assist/connection";',
      'export * from "./lib/local-assist/connections";',
      'export * from "./lib/local-assist/ledger";',
      'export * from "./lib/local-assist/settings";',
      'export * from "./lib/deepseek-client";',
      'export * from "./lib/analysis-types";',
      'export {localReadingFetch,runLocalSummary} from "./lib/local-assist/reading";',
      'export {readNearbyResponse} from "./lib/nearby-response";',
      'export {runChineseAnalysis} from "./lib/chinese-analysis-client";',
      'export {lookupChineseLexical} from "./lib/chinese-lexical-client";',
      'export {localFavoriteRequest} from "./lib/local-data/favorites";',
      'export {nearbyContext} from "./lib/nearby-analysis";',
      'export * from "./lib/research-translation-types";',
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{
    name: 'synthetic-provider-and-store',
    setup(builder) {
      builder.onResolve({filter: /\?worker$/}, () => ({path: 'worker', namespace: 'fake'}));
      builder.onLoad({filter: /^worker$/,namespace: 'fake'}, () => ({contents:'export default class UnusedWorker {}'}));
      builder.onResolve({filter: /local-data\/chinese$/}, () => ({path: 'chinese-books', namespace: 'fake'}));
      builder.onLoad({filter: /^chinese-books$/,namespace: 'fake'}, () => ({contents:'export async function loadLocalChineseBook(owner,id){await globalThis.fixture.beforeChineseLoad?.();return {book:globalThis.fixture.books.get(owner+"/"+id)}}'}));
      builder.onResolve({filter: /^\.\/(library|database)$/},args=>{
        if(args.importer.endsWith('favorites.ts'))return {path:args.path==='./library'?'english-books':'database',namespace:'fake'};
      });
      builder.onLoad({filter: /^english-books$/,namespace: 'fake'},()=>({contents:'export async function getLocalBook(owner,id){return globalThis.fixture.books.get(owner+"/"+id)}'}));
      builder.onResolve({filter: /native-app\/src\/provider-ipc$/}, () => ({path: 'provider', namespace: 'fake'}));
      builder.onResolve({filter: /local-data\/database$/}, () => ({path: 'database', namespace: 'fake'}));
      builder.onResolve({filter: /book-local-index$/}, () => ({path: 'local-index', namespace: 'fake'}));
      builder.onLoad({filter: /^local-index$/, namespace: 'fake'}, () => ({contents: `
        export async function retrieveBookLocalEvidence(input) {
          (globalThis.fixture.localIndexCalls ??= []).push(input);
          input.signal?.throwIfAborted();
          return globalThis.fixture.localIndexEvidence
            ? await globalThis.fixture.localIndexEvidence(input)
            : {sources:[],semanticUsed:false,lexicalReady:false,indexReady:false,elapsedMs:0};
        }
      `}));
      builder.onLoad({filter: /^provider$/, namespace: 'fake'}, () => ({contents: `
        export const providerKeyStatus = async () => globalThis.fixture.configured;
        export const providerAgentStatus = async () => ({installed:true,authenticated:globalThis.fixture.configured,models:[]});
        export const startProviderRequest = async (...args) => globalThis.fixture.start(...args);
        export const cancelProviderRequest = async id => globalThis.fixture.cancel(id);
      `}));
      builder.onLoad({filter: /^database$/, namespace: 'fake'}, () => ({contents: `
        export const localSetGuarded=()=>{throw Error('Unrequested preprocessing write');};
        const key = (owner, id) => owner + '\\n' + id;
        export const activeLocalWorkspace = () => 'synthetic';
        export const localGet = async (owner, id) => globalThis.fixture.store.get(key(owner, id));
        export const localSet = async (owner, id, value) => { globalThis.fixture.store.set(key(owner, id), structuredClone(value)); };
        export const localMutate = async (owner, id, update) => {
          const value = update(await localGet(owner, id));
          if (value === undefined) globalThis.fixture.store.delete(key(owner, id));
          else await localSet(owner, id, value);
          return value;
        };
        export const localList = async (owner, prefix) => [...globalThis.fixture.store].filter(([id]) =>
          id.startsWith(key(owner, prefix))).map(([id, value]) => ({key: id.slice(owner.length + 1), value}));
      `}));
    },
  }],
});
const source = Buffer.from(output.outputFiles[0].text).toString('base64');
const app = await import('data:text/javascript;base64,' + source);
for(const [code,status,message] of [
  ['agent-failed',502,/未完成本次请求/],
  ['agent-signed-out',401,/登录已失效/],
  ['rate-limited',429,/请求过于频繁/],
  ['usage-limit-exceeded',429,/用量已达上限/],
  ['request-budget-exceeded',429,/处理预算已达上限/],
  ['context-too-long',413,/上下文上限/],
  ['service-busy',503,/服务暂时繁忙/],
]){
  const error=app.providerError(code);assert.equal(error.code,code);assert.equal(error.status,status);assert.match(error.message,message);
  if(code!=='agent-signed-out')assert.doesNotMatch(error.message,/登录|更新.*客户端/,'A generic or typed non-authentication failure must not invent a login diagnosis');
}
for(const code of ['PRIVATE_RAW_PROVIDER_ERROR bearer=synthetic-secret',{message:'PRIVATE_RAW_PROVIDER_ERROR bearer=synthetic-secret'},null]){
  const error=app.providerError(code);assert.equal(error.code,'unavailable');assert.equal(error.status,502);assert.doesNotMatch(error.message,/PRIVATE_RAW_PROVIDER_ERROR|synthetic-secret|登录/);
}
console.log('PASS: typed provider failures retain safe status/codes; generic failures do not claim expired login and unknown errors never reveal raw provider details.');

const settings = {...app.defaultAISettings, maxTokens: 256, priceMode: 'off-peak'};
const initialUsage = {
  prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 30,
  prompt_cache_miss_tokens: 70, completion_tokens_details: {reasoning_tokens: 5},
};
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)},
});
globalThis.fetch = () => { throw new Error('Synthetic test must never fetch'); };

const encoder = new TextEncoder();
let requests = 0;
let finishPending;
function sendJSON(receive, value, usage = initialUsage, model = 'deepseek-flash') {
  receive({type: 'started'});
  receive({type: 'headers', status: 200, contentType: 'application/json', requestId: 'fixture-request', retryAfter: null});
  receive({type: 'chunk', bytes: [...encoder.encode(JSON.stringify({
    model, choices: [{finish_reason: 'stop', message: {content: JSON.stringify(value)}}], usage,
  }))]});
  receive({type: 'finished', error: null});
}
globalThis.fixture = {
  configured: true,
  store: new Map([['synthetic\nai:settings', settings]]),
  start(_id, body, receive) {
    requests++;
    assert.equal(body.model, 'deepseek-flash');
    sendJSON(receive, {headword: 'book', groups: [{pos: 'n.', meanings: ['书籍']}]});
  },
  cancel() { finishPending?.(); },
};

const dictionary = {task: 'dictionary', input: {headword: 'book'}};
const word = await (await app.assistFetch(dictionary)).json();
assert.deepEqual(word.result.groups, [{pos: 'n.', meanings: ['书籍']}]);
assert.equal(requests, 1);

fixture.configured = false;
const cached = await (await app.assistFetch(dictionary)).json();
assert.equal(cached.result.cached, true);
assert.equal(requests, 1, 'Cached answers must precede native key checks');
const unconfigured = await app.assistFetch({task: 'dictionary', input: {headword: 'page'}});
assert.equal(unconfigured.status, 401);
assert.equal((await app.listLedger('synthetic')).length, 1, 'Missing keys must not create usage records');
fixture.configured = true;

let entries = await app.listLedger('synthetic');
assert.deepEqual(entries[0].usage, {input: 100, output: 20, cacheHit: 30, cacheMiss: 70});
assert.equal(entries[0].estimate, (30 * 0.003 + 70 * 0.15 + 20 * 0.6) / 1_000_000);
assert.equal(entries[0].requestId, 'fixture-request');
assert.equal(entries[0].price.tier, 'off-peak');
assert.match(app.ledgerCSV(entries), /estimated_fee/);
assert.doesNotMatch(JSON.stringify(entries), /"apiKey"|书籍/);

const config = await app.localProviderConfig('synthetic', 'reading');
const text = '{"primary":"逐帧中文","details":[]}';
const streamed = [
  'data: ' + JSON.stringify({choices: [{delta: {content: text}, finish_reason: null}], usage: null}),
  'data: ' + JSON.stringify({id: 'sse-fixture', model: 'deepseek-flash', choices: [{delta: {}, finish_reason: 'stop'}], usage: initialUsage}),
  'data: [DONE]',
].join('\r\n\r\n') + '\r\n\r\n';
fixture.start = (_id, body, receive) => {
  assert(body.stream);
  receive({type: 'started'});
  receive({type: 'headers', status: 200, contentType: 'text/event-stream', requestId: null, retryAfter: null});
  for (const byte of encoder.encode(streamed)) receive({type: 'chunk', bytes: [byte]});
  receive({type: 'finished', error: null});
};
let primary;
const result = await app.deepSeekJSON({...config, onPrimary: value => { primary = value; }}, 'Return JSON.', {});
assert.equal(primary, '逐帧中文');
assert.deepEqual(result, JSON.parse(text));
entries = await app.listLedger('synthetic');
assert.equal(entries.length, 2);
const streamedEntry = entries.find(entry => entry.requestId === 'sse-fixture');
assert.equal(streamedEntry?.usage.output, 20, 'Final usage must not sum cumulative frames');
assert.equal(streamedEntry.status, 'completed');

// Real task consumers release their reader on [DONE], before the native/agent
// channel's later terminal event. That release is not a generation cancel and
// must still settle the ledger, without closing the cancelled ReadableStream.
{
  const workspace = 'synthetic-late-terminal';
  const lateConfig = await app.localProviderConfig(workspace, 'reading');
  const previousCancel = fixture.cancel;
  const unhandled = [];
  const observeUnhandled = reason => { unhandled.push(reason); };
  let receiveLater, resolveNative;
  let consumerCancels = 0;
  const providerCancels = [];
  process.on('unhandledRejection', observeUnhandled);
  fixture.cancel = id => { providerCancels.push(id); };
  fixture.start = (_id, body, receive) => {
    assert.equal(body.stream, true);
    receiveLater = receive;
    receive({type: 'started'});
    receive({type: 'headers', status: 200, contentType: 'text/event-stream', requestId: 'late-terminal-fixture', retryAfter: null});
    receive({type: 'chunk', bytes: [...encoder.encode(streamed)]});
    return new Promise(resolve => { resolveNative = resolve; });
  };
  try {
    const delayed = await app.deepSeekJSON({
      ...lateConfig,
      onPrimary() {},
      async request(body, signal) {
        const response = await lateConfig.request(body, signal);
        const getReader = response.body.getReader.bind(response.body);
        response.body.getReader = (...args) => {
          const reader = getReader(...args);
          const cancel = reader.cancel.bind(reader);
          reader.cancel = reason => { consumerCancels++; return cancel(reason); };
          return reader;
        };
        return response;
      },
    }, 'Return JSON.', {synthetic: true});
    assert.deepEqual(delayed, JSON.parse(text));
    assert.equal(consumerCancels, 1, 'The actual SSE task parser must release its reader at [DONE]');
    assert.deepEqual(providerCancels, [], '[DONE] cleanup must not cancel the completed model request');
    assert.equal((await app.listLedger(workspace))[0].status, 'pending', 'Transport terminal must still be outstanding');

    // A trailing wire chunk must not enqueue into the released consumer either.
    receiveLater({type: 'chunk', bytes: [...encoder.encode('\n')]});
    receiveLater({type: 'finished', error: null});
    resolveNative();
    // finish() settles storage asynchronously; allow Node to report any rejected
    // controller.close() promise before checking the ledger and error observer.
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    const [entry] = await app.listLedger(workspace);
    assert.equal(entry.status, 'completed');
    assert.equal(entry.requestId, 'late-terminal-fixture');
    assert.deepEqual(entry.usage, {input: 100, output: 20, cacheHit: 30, cacheMiss: 70});
    assert.notEqual(entry.finishedAt, null);
    assert.deepEqual(providerCancels, [], 'The late terminal must not send a spurious cancel');
    assert.deepEqual(unhandled, [], 'A late terminal after reader.cancel() must not reject controller.close()');
  } finally {
    resolveNative?.();
    fixture.cancel = previousCancel;
    process.off('unhandledRejection', observeUnhandled);
  }
  console.log('PASS: consumer cancellation after [DONE] accepts a late native terminal, completes the ledger, and emits neither provider cancellation nor unhandled rejection.');
}

// Completing one background provider stream must not cancel its concurrent
// sibling, including the interval between [DONE] and the late native terminal.
{
  const workspace='synthetic-concurrent-preprocess',previousCancel=fixture.cancel;
  const channels=[],providerCancels=[],controllers=[new AbortController(),new AbortController()];
  fixture.cancel=id=>{providerCancels.push(id);};
  fixture.start=(id,body,receive)=>{
    assert.equal(body.task,'preprocess');
    receive({type:'started'});
    receive({type:'headers',status:200,contentType:'text/event-stream',requestId:id,retryAfter:null});
    return new Promise(resolve=>{channels.push({id,receive,resolve});});
  };
  let secondSettled=false;
  try{
    const configs=await Promise.all([0,1].map(()=>app.localProviderConfig(workspace,'preprocess')));
    const first=app.deepSeekJSON({...configs[0],onPrimary(){}},'Return JSON.',{batch:1},controllers[0].signal);
    const second=app.deepSeekJSON({...configs[1],onPrimary(){}},'Return JSON.',{batch:2},controllers[1].signal);
    void second.then(()=>{secondSettled=true;},()=>{secondSettled=true;});
    const until=Date.now()+2000;
    while(channels.length<2){assert.ok(Date.now()<until,'Both synthetic provider attempts must start');await new Promise(resolve=>setImmediate(resolve));}
    assert.notEqual(channels[0].id,channels[1].id);
    channels[0].receive({type:'chunk',bytes:[...encoder.encode(streamed)]});
    assert.deepEqual(await first,JSON.parse(text));
    assert.equal(secondSettled,false);assert.equal(controllers[1].signal.aborted,false);assert.deepEqual(providerCancels,[]);
    assert.ok((await app.listLedger(workspace)).every(entry=>entry.status==='pending'));
    channels[0].receive({type:'finished',error:null});channels[0].resolve();
    await new Promise(resolve=>setImmediate(resolve));
    controllers[0].abort();
    await new Promise(resolve=>setImmediate(resolve));
    const ledger=await app.listLedger(workspace);
    assert.equal(ledger.filter(entry=>entry.status==='completed').length,1);
    assert.equal(ledger.filter(entry=>entry.status==='pending').length,1);
    assert.equal(secondSettled,false);assert.equal(controllers[1].signal.aborted,false);assert.deepEqual(providerCancels,[]);
    channels[1].receive({type:'chunk',bytes:[...encoder.encode(streamed)]});
    channels[1].receive({type:'finished',error:null});channels[1].resolve();
    assert.deepEqual(await second,JSON.parse(text));await new Promise(resolve=>setImmediate(resolve));
    assert.ok((await app.listLedger(workspace)).every(entry=>entry.status==='completed'));
    assert.deepEqual(providerCancels,[]);
  }finally{for(const channel of channels)channel.resolve();fixture.cancel=previousCancel;}
  console.log('PASS: one preprocessing stream completing, releasing its reader, settling its ledger and aborting its finished signal never cancels a concurrent provider attempt.');
}

for (const status of [401, 402, 403, 429, 500]) {
  fixture.start = (_id, _body, receive) => {
    receive({type: 'started'});
    receive({type: 'headers', status, contentType: 'application/json', requestId: null, retryAfter: '12'});
    receive({type: 'finished', error: null});
  };
  await assert.rejects(app.deepSeekJSON(config, 'Return JSON.', {}), error => {
    assert.equal(error.status, status === 429 ? 429 : 502);
    if (status !== 500) assert.equal(error.providerStatus, status);
    if (status === 429) assert.equal(error.retryAfterMs, 12_000);
    return true;
  });
}
entries = await app.listLedger('synthetic');
assert.equal(entries.filter(entry => entry.status === 'rejected').length, 5);
assert(entries.filter(entry => entry.status === 'rejected').every(entry => entry.estimate === null));

// A native channel may drop its final event after delivering the HTTP headers.
fixture.start = (_id, _body, receive) => {
  receive({type: 'started'});
  receive({type: 'headers', status: 429, contentType: 'application/json', requestId: null, retryAfter: '2'});
  throw 'interrupted';
};
let channelTimeout;
try {
  const deadline = new Promise((_resolve, reject) => {
    channelTimeout = setTimeout(() => reject(new Error('HTTP response remained pending after IPC closed')), 1000);
  });
  await assert.rejects(Promise.race([app.deepSeekJSON(config, 'Return JSON.', {}), deadline]), error => {
    assert.equal(error.providerStatus, 429, error.message);
    assert.equal(error.retryAfterMs, 2000);
    return true;
  });
  assert.equal((await app.listLedger('synthetic')).filter(entry => entry.status === 'rejected').length, 6);
} finally {
  clearTimeout(channelTimeout);
}

fixture.start = (_id, _body, receive) => {
  receive({type: 'started'});
  receive({type: 'headers', status: 200, contentType: 'text/event-stream', requestId: null, retryAfter: null});
  receive({type: 'chunk', bytes: [...encoder.encode('data: {"choices":[]}\n\n')]});
  receive({type: 'finished', error: 'interrupted'});
};
await assert.rejects(app.deepSeekJSON({...config, onPrimary: () => {}}, 'Return JSON.', {}), /响应中断/);
assert((await app.listLedger('synthetic')).some(entry => entry.status === 'unknown' && entry.estimate === null));

const abort = new AbortController();
fixture.start = (_id, _body, receive) => {
  receive({type: 'started'});
  receive({type: 'headers', status: 200, contentType: 'text/event-stream', requestId: null, retryAfter: null});
  finishPending = () => receive({type: 'finished', error: 'cancelled'});
  queueMicrotask(() => abort.abort());
};
await assert.rejects(app.deepSeekJSON(config, 'Return JSON.', {}, abort.signal), /请求已取消/);
assert((await app.listLedger('synthetic')).some(entry => entry.status === 'cancelled' && entry.usage === null));

const orphan = crypto.randomUUID();
await app.beginLedgerAttempt('synthetic', settings, orphan, crypto.randomUUID(), 'reading');
const orphanKey = 'synthetic\nai:ledger:' + orphan;
fixture.store.get(orphanKey).startedAt -= 121_000;
assert.equal((await app.listLedger('synthetic')).find(entry => entry.entryId === orphan)?.status, 'unknown');
assert.equal(fixture.store.get(orphanKey).estimate, null);

const longAttempt=crypto.randomUUID(),longKey='synthetic\nai:ledger:'+longAttempt;
await app.beginLedgerAttempt('synthetic',settings,longAttempt,crypto.randomUUID(),'preprocess');
fixture.store.get(longKey).startedAt=Date.now()-121_000;
assert.equal((await app.listLedger('synthetic')).find(entry=>entry.entryId===longAttempt).status,'pending');
fixture.store.get(longKey).startedAt=Date.now()-369_000;
assert.equal((await app.listLedger('synthetic')).find(entry=>entry.entryId===longAttempt).status,'pending');
fixture.store.get(longKey).startedAt=Date.now()-371_000;
assert.equal((await app.listLedger('synthetic')).find(entry=>entry.entryId===longAttempt).status,'unknown');
await app.finishLedgerAttempt('synthetic',longAttempt,{status:'completed',returnedModel:'deepseek-flash',requestId:null,usage:null});
assert.equal(fixture.store.get(longKey).status,'completed','a reliable late terminal corrects only its same recovered attempt');
await app.finishLedgerAttempt('synthetic',longAttempt,{status:'unknown',returnedModel:null,requestId:null,usage:null});
assert.equal(fixture.store.get(longKey).status,'completed','a completed attempt is immutable');

console.log('PASS: local dictionary cache, split UTF-8 SSE, final usage, 401/402/403/429/500, interrupted and cancelled requests, and pending recovery.');


// Exercise each existing task's public contract through the local dispatcher.
async function contract(payload, output, check, expectedImages = 0, expectedModel = 'deepseek-flash') {
  fixture.start = (_id, body, receive) => {
    assert.equal(body.task,payload.task==='preprocess'?'preprocess':undefined,'only explicit preprocessing extends the native request deadline');
    assert.ok(!('maxTokens' in body), 'User tasks must ignore historical output limits');
    assert.equal(body.model, expectedModel);
    assert.equal(body.images.length, expectedImages);
    if (expectedImages) assert(body.images.every(image => image.dataUrl.startsWith('data:image/png;base64,')));
    sendJSON(receive, output, initialUsage, body.model);
  };
  const response = await app.assistFetch(payload);
  const value = await response.json();
  assert(response.ok, payload.task + ': ' + JSON.stringify(value));
  check(value);
}

const bookId = 'synthetic-book';
await contract({
  task: 'reading',
  input: {task: 'word', bookId, word: 'book', mode: 'deepseek', settings: app.defaultAnalysisSettings},
  material: {task: 'word', selection: null}, sources: [],
}, {primary: '书籍（通用词义）', form: [{headword: 'book', pos: 'n.'}], reason: '未提供原文。'},
value => assert.equal(value.result.lexeme.headword, 'book'));

await contract({task: 'favorite', input: {kind: 'word', text: 'book', context: 'The book was open.'}},
  {meaning: '书籍', lexeme: {headword: 'book', pos: 'n.'}},
  value => assert.equal(value.lexeme.headword, 'book'));

const original = 'The fixture marks a blue rectangle.';
await contract({task: 'preprocess', bookId, sources: [{id: 's1', text: original}]},
  {scenes: [{summary: '图中有蓝色长方形。', sourceIds: ['s1'], quotes: [{sourceId: 's1', quote: original}]}]},
  value => assert.equal(value.scenes[0].quotes[0].quote, original));

await contract({
  task: 'chinese',
  input: {action: 'explain', title: '合成材料', scope: '选段', scopeKey: 'scope', contentRevision: 'fixture', selection: '雨停了。'},
  sources: [{id: 's1', text: '雨停了。', chapter: 0, paragraph: 0, start: 0, end: 4, chapterTitle: '第一章'}],
}, {title: '天气变化', primary: '雨已停。', sections: [], citations: ['s1']},
value => assert.equal(value.result.citations[0].id, 's1'));

await contract({task: 'chinese-lexical', input: {bookId, title: '合成材料', term: '豁然开朗', context: '初极狭，才通人。复行数十步，豁然开朗。'}},
  {primary: '眼前变得开阔明亮。', term: '豁然开朗', kind: 'idiom', pinyin: 'huò rán kāi lǎng',
    senses: [{meaning: '由狭窄幽暗转为开阔明亮，也比喻突然领悟。', pinyin: 'huò rán kāi lǎng'}],
    contextMeaning: '这里描述离开狭窄通道后的景象。', origin: {status: 'known', source: '陶渊明《桃花源记》', explanation: '出处线索需以原典核对。'}},
  value => assert.equal(value.result.pinyin, 'huò rán kāi lǎng'));
const lexicalLedger=(await app.listLedger('synthetic')).filter(entry=>entry.task==='chinese-lexical');
assert.equal(lexicalLedger.length,1);
assert.equal(lexicalLedger[0].bookId,bookId);
assert.equal(lexicalLedger[0].status,'completed');
assert.equal(lexicalLedger[0].usageSource,'provider');
assert.deepEqual(lexicalLedger[0].usage,{input:100,output:20,cacheHit:30,cacheMiss:70});
assert.equal(lexicalLedger[0].estimate,(30*0.003+70*0.15+20*0.6)/1_000_000);
assert.doesNotMatch(JSON.stringify(lexicalLedger),/豁然开朗|初极狭|apiKey/);

await contract({
  task: 'reading-summary-merge',
  input: {task: 'summary', range: '第一章', notes: [{primary: '蓝色长方形。', modules: []}]},
}, {primary: '蓝色长方形。', modules: []}, value => assert.equal(value.result.task, 'summary'));

const researchAnswer = {title: '图形', answer: '图中标示了蓝色长方形。', sections: [], citedPages: [1]};
await contract({
  task: 'research',
  input: {action: 'overview', title: 'Synthetic paper', pages: [{page: 1, text: original}]},
}, researchAnswer, value => assert.deepEqual(value.result.citedPages, [1]));

const image = {
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAUElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAAcuOzw4j9XSHcAAAAASUVORK5CYII=',
  width: 64, height: 64, region: {x: 0, y: 0, width: 1, height: 1},
};
await contract({task: 'research-vision', input: {title: 'Synthetic paper', page: 1, image}},
  researchAnswer, value => assert.deepEqual(value.result.citedPages, [1]), 1);
await contract({task: 'research-document', input: {title: 'Synthetic paper', sources: [{page: 1, image}]}},
  {pages: [{page: 1, summary: '图中有蓝色长方形。', hasVisuals: true}]},
  value => assert.equal(value.pages[0].hasVisuals, true), 1);

fixture.start = () => { throw new Error('Cache identity must not send a model request'); };
const identity = await (await app.assistFetch({task: 'research-identity', kind: 'translation'})).json();
assert.equal(identity.model, 'deepseek-flash');
const visionIdentity = await (await app.assistFetch({task: 'research-identity', kind: 'vision'})).json();
assert.match(visionIdentity.cacheKey, /^document-vision-v1:/);
const sourceHash = await app.researchTranslationHash(original);
const block = {id: app.researchTranslationBlockId(1, 0, sourceHash), page: 1, index: 0, text: original, sourceHash};
await contract({
  task: 'research-translation', translationCacheKey: identity.cacheKey,
  input: {documentId: 'pdf-' + '0'.repeat(64), title: 'Synthetic paper', targetLanguage: 'zh-CN',
    providerRevision: identity.providerRevision, blocks: [block]},
}, {translations: [{id: block.id, translation: '合成图中标有一个蓝色长方形。'}]},
value => assert.equal(value.translations[0].id, block.id));

const oldFlashKey = 'document-vision-v1:' + createHash('sha256').update(JSON.stringify([
  'document-vision-v1', 'custom', 'deepseek', app.DEEPSEEK_ENDPOINT, 'deepseek-flash', 'deepseek-flash', app.settingsRevision(settings),
])).digest('hex');
const visualPage = {page: 1, summary: '图中有蓝色长方形。', hasVisuals: true};
for (const savedModel of ['deepseek-flash', 'deepseek-v4-pro']) {
  fixture.store.set('synthetic\nai:settings', {...settings, model: savedModel});
  const model = 'deepseek-flash';
  const saved = await app.readAISettings('synthetic');
  assert.equal(saved.model, model);
  assert.equal(saved.maxTokens, settings.maxTokens);
  assert.equal(saved.priceMode, settings.priceMode);
  const info = await app.localConnectionInfo('synthetic');
  assert.equal(info.model, model);
  assert.equal(info.visionModel, 'deepseek-flash');
  const {cacheKey} = await (await app.assistFetch({task: 'research-identity', kind: 'vision'})).json();
  assert.equal(cacheKey, oldFlashKey, 'Reuse existing Flash page evidence with a migrated model preference');
  const previousIds = new Set((await app.listLedger('synthetic')).map(entry => entry.entryId));
  await contract({task: 'research-vision', input: {title: 'Scan', page: 2, image, previousImages: [{page: 1, image}]}},
    researchAnswer, value => assert.deepEqual(value.result.citedPages, [1]), 2);
  await contract({task: 'research-figure-detection', input: {title: 'Scan', page: 1, image}},
    {...visualPage, figures: []}, value => assert.equal(value.page, 1), 1);
  await contract({task: 'research-document', input: {title: 'Scan', sources: [{page: 1, image}]}},
    {pages: [visualPage]}, value => assert.equal(value.cacheKey, cacheKey), 1);
  await contract({task: 'research', visualCacheKey: cacheKey, input: {
    action: 'question', title: 'Scan', pages: [{page: 1, text: ''}], visualPages: [visualPage], question: '图形是什么？',
  }}, researchAnswer, value => assert.deepEqual(value.result.citedPages, [1]), 0, model);
  const attempts = (await app.listLedger('synthetic')).filter(entry => !previousIds.has(entry.entryId));
  assert.equal(attempts.length, 4);
  for (const entry of attempts) {
    const requested = 'deepseek-flash';
    assert.equal(entry.requestedModel, requested);
    assert.equal(entry.returnedModel, requested);
    assert.deepEqual(entry.price.rates, settings.prices[requested].offPeak);
  }
}
const historicalId = crypto.randomUUID();
const previousEntry = (await app.listLedger('synthetic')).find(entry => entry.status === 'completed');
const historical = {...previousEntry, entryId: historicalId, attemptId: historicalId, requestedModel:'deepseek-v4-pro',
  returnedModel:'deepseek-v4-pro', price:{...previousEntry.price, rates:settings.prices['deepseek-v4-pro'].offPeak},
  estimate:0.000123};
fixture.store.set('synthetic\nai:ledger:' + historicalId, historical);
assert.deepEqual((await app.listLedger('synthetic')).find(entry => entry.entryId === historicalId), historical);
console.log('PASS: current and historical model preferences use Flash for text and images; cached page evidence and historical Pro ledger entries are preserved.');

// Start in the reader clients and traverse the production dispatcher and provider.
// This exercises paragraph counts as well as character budgets of imported books.
globalThis.window=new EventTarget();
fixture.books=new Map();
const transferred=[];
const questionStages=[];
// These are synthetic model responses to the production assessment/read/merge
// protocols. Do not bypass prepareQuestionReading: its actual source ranges,
// cache writes, validation and final dispatcher remain in this test path.
const compactNote=text=>text.length<=180?text:text.slice(0,60)+' … '+text.slice(-110);
fixture.start=(_id,body,receive)=>{
  assert.equal(body.model,'deepseek-flash');
  assert.ok(!('maxTokens' in body));
  const input=JSON.parse(body.prompt);
  transferred.push(input);
  const refs=input.allowedReferenceIds?.slice(0,1)||[];
  let value;
  if(Array.isArray(input.sources)&&typeof input.purpose==='string'){
    assert.match(body.system,/evidence/);
    assert.ok(input.sources.length>0&&input.sources.length<=200);
    assert.ok(input.sources.reduce((sum,source)=>sum+source.text.length,0)<=24000);
    const indexes=[...new Set(Array.from({length:Math.min(12,input.sources.length)},(_,i)=>Math.round(i*(input.sources.length-1)/Math.max(1,Math.min(12,input.sources.length)-1))))];
    value={summary:input.sources.map(source=>compactNote(source.text)).join('\n').slice(0,2600),
      evidence:indexes.map(index=>({id:input.sources[index].id,quote:input.sources[index].text.slice(-200)}))};
    questionStages.push({stage:'read',input,value});
  }else if(Array.isArray(input.sources)&&typeof input.question==='string'){
    assert.match(body.system,/sufficient/);
    // Deliberately report incomplete local evidence. Ordinary questions may
    // expand once, but must not escalate this result into a hidden full scan.
    value={sufficient:false,searchTerms:['book','rain','雨']};
    questionStages.push({stage:'check',input,value});
  }else if(Array.isArray(input.notes)&&typeof input.purpose==='string'){
    assert.match(body.system,/summary/);
    assert.ok(input.notes.every(note=>typeof note==='string'));
    value={summary:input.notes.map(compactNote).join('\n').slice(0,2600)};
    questionStages.push({stage:'merge',input,value});
  }else if(input.sourceExcerpts){
    value={title:'合成例文',primary:'雨停了。',sections:[],citations:input.allowedCitationIds.slice(0,100)};
  }else if(input.kind==='word'||input.kind==='sentence'){
    value={meaning:'这是收藏的中文释义。',...(input.kind==='word'?{lexeme:{headword:'book',pos:'n.'}}:{})};
  }else if(input.term){
    value={term:input.term,kind:'character',primary:'降水。',pinyin:'yǔ',senses:[{pinyin:'yǔ',meaning:'降水。'}],contextMeaning:'雨水停了。',origin:{status:'not-applicable',source:'',explanation:''}};
  }else if(input.requiredFields){
    value={primary:'书籍',form:[{headword:'book',pos:'n.'}],reason:'原文中的名词。'};
  }else if(input.notes){
    value={primary:'合成总结。',modules:[]};
  }else{
    value={primary:'合成解析。',selectionKind:'sentence',primaryReferences:refs,
      modules:(input.requiredModuleIds||[]).map(id=>({id,items:[{text:'有原文依据的说明。',references:refs}]}))};
  }
  sendJSON(receive,value,initialUsage,body.model);
};
const makeBook=(id,paragraphs)=>({id,title:id,format:'TXT',author:'Fixture',chapters:[{id:'first',kind:'content',title:'Chapter one',paragraphs}]});
const enLong=makeBook('en-many-paragraphs',Array.from({length:1205},(_,i)=>'Line '+i+'.'));
const englishBase={mode:'deepseek',settings:{...app.defaultAnalysisSettings,spoilerFree:true}};
const boundary={chapter:0,paragraph:1204,offset:enLong.chapters[0].paragraphs.at(-1).length};
async function reading(book,input){
  const response=await app.localReadingFetch(book,{bookId:book.id,...englishBase,...input},{},'reader-audit');
  const envelope=await app.readNearbyResponse(response,()=>{});
  assert.equal(envelope.result.task,input.task);
  return envelope.result;
}
await reading(enLong,{task:'question',question:'Which line comes last?',readingBoundary:boundary});
const sources=transferred.at(-1).relatedPassages;
assert.ok(sources.length<=300&&sources.some(s=>s.text==='Line 1204.'));
const progress=[];
const summary=await app.runLocalSummary(enLong,{...englishBase,bookId:enLong.id,task:'summary',summaryScope:'chapter',chapter:0},{owner:'reader-audit',onProgress:p=>progress.push(p.completed)});
assert.equal(summary.result.task,'summary');
assert.deepEqual(progress,[1,2]);
const beforeRepeat=transferred.length;
await app.runLocalSummary(enLong,{...englishBase,bookId:enLong.id,task:'summary',summaryScope:'chapter',chapter:0},{owner:'reader-audit'});
assert.equal(transferred.length,beforeRepeat);

const preceding='Plain background. '.repeat(3300),selected='She opened the book.',unread='UNREAD_MARKER';
const enWide=makeBook('en-long-paragraph',[preceding+selected+unread.repeat(700)]);
const start={chapter:0,paragraph:0,offset:preceding.length};
const anchor={start,end:{...start,offset:start.offset+selected.length}};
for(const task of ['question','depth','sentence']){
  await reading(enWide,{task,anchor,...(task==='question'?{question:'What did she open?'}:{})});
  const request=transferred.at(-1);
  assert.equal(request.selectedText,selected);
  if(task!=='sentence')assert.ok(!JSON.stringify(request).includes(unread));
}
const wordStart={...start,offset:start.offset+selected.indexOf('book')};
const wordAnchor={start:wordStart,end:{...wordStart,offset:wordStart.offset+4}};
await reading(enWide,{task:'word',word:'book',anchor:wordAnchor,nearby:app.nearbyContext(enWide,wordAnchor,'word')});
await reading(enWide,{task:'sentence',anchor,nearby:app.nearbyContext(enWide,anchor,'sentence')});
fixture.books.set('reader-audit/'+enWide.id,enWide);
for(const [kind,range] of [['word',wordAnchor],['sentence',anchor]]){
  const {favorite}=await app.localFavoriteRequest('/api/favorites',{method:'PUT',body:JSON.stringify({bookId:enWide.id,kind,anchor:range})},'reader-audit');
  const saved=await app.localFavoriteRequest('/api/favorites/'+favorite.id+'/translate',{},'reader-audit');
  assert.equal(saved.favorite.meaning,'这是收藏的中文释义。');
  if(kind==='word')assert.equal(saved.favorite.details.ai.lexeme.headword,'book');
}
const zhLong=makeBook('zh-many-paragraphs',Array.from({length:703},(_,i)=>'雨停了'+i+'。'));
fixture.books.set('reader-audit/'+zhLong.id,zhLong);
const position={chapter:0,paragraph:702,offset:zhLong.chapters[0].paragraphs.at(-1).length};
await app.runChineseAnalysis({bookId:zhLong.id,action:'question',question:'雨什么时候停？',position},{},'reader-audit');
const zhMany=transferred.at(-1);
assert.ok(zhMany.sourceExcerpts.length>0&&zhMany.sourceExcerpts.length<=250);
assert.equal(zhMany.questionReading.coverage,'targeted');
assert.equal(zhMany.questionReading.availablePassages,703);
assert.equal(zhMany.questionReading.passages,zhMany.sourceExcerpts.length);
assert.ok(zhMany.sourceExcerpts.some(source=>source.text===zhLong.chapters[0].paragraphs.at(-1)),JSON.stringify({sources:zhMany.sourceExcerpts.length,last:zhMany.sourceExcerpts.at(-1),expectedParagraph:702}));
for(const source of zhMany.sourceExcerpts){
  assert.equal(source.text,zhLong.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end));
  assert.ok(zhMany.allowedCitationIds.includes(source.id));
}
const selectedZh={start:{...position,offset:0},end:position,text:zhLong.chapters[0].paragraphs.at(-1)};
const lexical=await app.lookupChineseLexical('reader-audit',zhLong,'雨',selectedZh);
assert.equal(lexical.pinyin,'yǔ');
assert.equal((await app.lookupChineseLexical('reader-audit',zhLong,'雨',selectedZh)).cached,true);
await app.runChineseAnalysis({bookId:zhLong.id,action:'explain',selection:selectedZh,position},{},'reader-audit');
assert.ok(transferred.at(-1).sourceExcerpts.some(s=>s.text===selectedZh.text));
const zhWide=makeBook('zh-complete-book',Array.from({length:100},(_,i)=>'这是合成原文。'.repeat(141)+i));
fixture.books.set('reader-audit/'+zhWide.id,zhWide);
const zhSummary=await app.runChineseAnalysis({bookId:zhWide.id,action:'summarize',summaryScope:'book',position:{chapter:0,paragraph:0,offset:1}},{},'reader-audit');
assert.ok(zhSummary.primary);
const merged=transferred.filter(p=>p.summaryNotes);
assert.ok(merged.length&&merged.every(p=>p.sourceExcerpts.reduce((sum,s)=>sum+s.text.length,0)<=70000));
console.log('PASS: reader clients to Flash IPC for long-paragraph English word, sentence, selected Q&A and depth, many-paragraph English Q&A and cached summary, Chinese Q&A, depth and whole-book summary.');

// A title-only opening is not the whole book. With no preprocessing, short
// books must reach the final provider with every permitted original passage.
for(const language of ['english','chinese']){
  const paragraphs=language==='english'
    ? ['The Lantern Crossing','Mira found a broken bridge and promised to repair it.','At dawn Mira and her neighbours rebuilt the bridge and returned the lost lantern.']
    : ['渡口的灯','小岚发现桥断了，答应村民修桥。','天亮时，小岚与村民一起修好了桥，把遗失的灯送还给船夫。'];
  const book=makeBook('no-preprocessing-title-opening-'+language,[]);
  book.chapters=paragraphs.map((text,index)=>({id:'part-'+index,title:'Part '+index,kind:'content',paragraphs:[text]}));
  fixture.books.set('reader-audit/'+book.id,book);
  assert.ok(!fixture.store.has('reader-audit\npreprocess:task:'+book.id));
  const before=transferred.length;
  let answer;
  if(language==='english')answer=await reading(book,{task:'question',question:'What is this book about?',readingBoundary:{chapter:0,paragraph:0,offset:paragraphs[0].length},settings:{...app.defaultAnalysisSettings,spoilerFree:false}});
  else answer=await app.runChineseAnalysis({bookId:book.id,action:'question',question:'这本书讲了什么？',scope:'book',position:{chapter:0,paragraph:0,offset:paragraphs[0].length}},{},'reader-audit');
  const requests=transferred.slice(before),final=requests.at(-1),evidence=language==='english'?final.relatedPassages:final.sourceExcerpts;
  assert.equal(requests.length,1,'A complete short book needs only the final answer request');
  assert.deepEqual(evidence.map(source=>source.text),paragraphs);
  for(const [key,value] of Object.entries({scope:'全书',coverage:'complete',method:'original',passages:3,characters:paragraphs.join('').length,notes:[]}))assert.deepEqual(final.questionReading[key],value);
  assert.equal(final.preparedReading,undefined);
  if(language==='chinese'){
    assert.equal(answer.citations.length,3);
    for(const [index,citation] of answer.citations.entries()){
      assert.equal(citation.id,`c${index}-p0-s0-e${paragraphs[index].length}`);
      assert.equal(citation.text,book.chapters[citation.chapter].paragraphs[citation.paragraph].slice(citation.start,citation.end));
      assert.ok(final.allowedCitationIds.includes(citation.id));
    }
  }else assert.ok(answer.evidence.some(source=>source.chapter===2&&source.text===paragraphs[2]));
}

// A saved position from a previous book revision is normalized before both
// retrieval and complete reading. A whole-book question never disables the
// spoiler fence; disabling the fence explicitly does allow the complete book.
{
  const book=makeBook('stale-question-position',[]),read='A traveller reached the gate.',secret='AFTER_BOUNDARY_SECRET';
  book.chapters=[{id:'cover',title:'Cover',kind:'content',paragraphs:['Synthetic Crossing']},
    {id:'arrival',title:'Arrival',kind:'content',paragraphs:[read+secret]},
    {id:'ending',title:'Ending',kind:'content',paragraphs:['LATER_CHAPTER_SECRET']}];
  await reading(book,{task:'question',question:'Summarize the whole book.',readingBoundary:{chapter:999,paragraph:999,offset:999999},settings:{...app.defaultAnalysisSettings,spoilerFree:false}});
  assert.equal(transferred.at(-1).questionReading.scope,'全书');
  assert.deepEqual(transferred.at(-1).relatedPassages.map(source=>source.text),book.chapters.flatMap(chapter=>chapter.paragraphs));
  await reading(book,{task:'question',question:'What is the entire book about?',readingBoundary:{chapter:999,paragraph:999,offset:999999}});
  const stale=transferred.at(-1);
  assert.equal(stale.questionReading.scope,'已读范围');
  assert.equal(stale.questionReading.characters,0);
  assert.deepEqual(stale.relatedPassages,[]);
  assert.ok(!JSON.stringify(stale).includes(secret)&&!JSON.stringify(stale).includes('LATER_CHAPTER_SECRET'));
  await reading(book,{task:'question',question:'Summarize the whole book up to here.',readingBoundary:{chapter:1,paragraph:0,offset:read.length}});
  const bounded=transferred.at(-1);
  assert.equal(bounded.questionReading.scope,'已读范围');
  assert.deepEqual(bounded.relatedPassages.map(source=>source.text),['Synthetic Crossing',read]);
  assert.ok(!JSON.stringify(bounded).includes(secret)&&!JSON.stringify(bounded).includes('LATER_CHAPTER_SECRET'));
}
console.log('PASS: unprocessed English/Chinese title-only openings use complete short-book originals and exact Chinese citations; stale English positions normalize safely and whole-book questions preserve spoiler boundaries.');

// Ordinary long-book overview: inspect the complete real client -> dispatcher
// -> native request path. There must be one final model call, not N read calls.
for(const language of ['english','chinese']){
  const book=makeBook('fast-unprepared-overview-'+language,[]);
  book.chapters=[{id:'copyright',title:'Copyright',kind:'information',paragraphs:['FAST_FIXTURE_COPYRIGHT_DO_NOT_USE '.repeat(300)]},
    ...Array.from({length:96},(_,index)=>({id:'part-'+index,title:'Chapter '+(index+1),kind:'content',paragraphs:[
      (language==='english'?'Mira worked with her neighbours to repair the crossing. ':'小岚和邻居一起修复渡口，逐渐理解了合作的价值。').repeat(150)+' STORY_PART_'+index,
    ]})),
  ];
  book.chapters[1].paragraphs[0]='REAL_STORY_OPENING: '+book.chapters[1].paragraphs[0];
  book.chapters.at(-1).paragraphs[0]+=' REAL_STORY_ENDING: The crossing reopened.';
  fixture.books.set('reader-audit/'+book.id,book);
  const before=transferred.length;
  if(language==='english')await reading(book,{task:'question',question:'这本书讲了什么？',readingBoundary:{chapter:0,paragraph:0,offset:20},settings:{...app.defaultAnalysisSettings,spoilerFree:false}});
  else await app.runChineseAnalysis({bookId:book.id,action:'question',question:'这本书讲了什么？',scope:'book',position:{chapter:0,paragraph:0,offset:20}},{},'reader-audit');
  const requests=transferred.slice(before),final=requests.at(-1),evidence=language==='english'?final.relatedPassages:final.sourceExcerpts;
  assert.equal(requests.length,1,'A normal overview must go straight from local material selection to one final answer request');
  assert.equal(final.questionReading.coverage,'targeted');assert.equal(final.questionReading.scope,'全书');
  assert.ok(final.questionReading.availableCharacters>300000);assert.ok(final.questionReading.characters<=28000);
  assert.ok(final.questionReading.chapterMap.length>0&&final.questionReading.chapterMap.length<=80);
  assert.ok(evidence.some(source=>source.text.includes('REAL_STORY_OPENING')));assert.ok(evidence.some(source=>source.text.includes('REAL_STORY_ENDING')));
  assert.ok(evidence.some(source=>{const chapter=language==='english'?Number(source.id.match(/^c(\d+)/)?.[1])-1:source.chapter;return chapter>=30&&chapter<=65;}),'The evidence pack includes real middle-book content');
  assert.ok(!evidence.some(source=>source.text.includes('FAST_FIXTURE_COPYRIGHT_DO_NOT_USE')));
  if(language==='chinese')for(const source of evidence)assert.equal(source.text,book.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end));
}
console.log('PASS: long unprocessed English/Chinese ordinary overviews make one final AI request with bounded opening/middle/ending evidence and honest targeted coverage.');

// The real clients must pass their workspace, shelf and permitted chapter to
// local retrieval. Only the native embedding/index service is synthetic here;
// the resulting ranges still pass the production scope and original-text gates.
for(const language of ['english','chinese']){
  for(const scope of ['chapter','read','book']){
    const owner='indexed-reader-'+language+'-'+scope,book=makeBook('indexed-client-'+language+'-'+scope,[]);
    book.chapters=Array.from({length:3},(_,chapter)=>({id:'part-'+chapter,title:'Part '+chapter,kind:'content',paragraphs:
      Array.from({length:18},(_,paragraph)=>`CHAPTER_${chapter}_PARAGRAPH_${paragraph} `+'Original background in the letter. '.repeat(110))}));
    const support='INDEXED_SUPPORT_'+language+'_'+scope;
    book.chapters[1].paragraphs[7]=support+' She kept the letter because it carried her mother’s last promise. '+book.chapters[1].paragraphs[7];
    const point={chapter:1,paragraph:12,offset:1000};
    book.chapters[1].paragraphs[12]=book.chapters[1].paragraphs[12].slice(0,point.offset)+'LOCAL_INDEX_UNREAD_SUFFIX';
    fixture.books.set(owner+'/'+book.id,book);
    const sourceAt=(chapter,paragraph)=>({chapter,paragraph,start:0,end:book.chapters[chapter].paragraphs[paragraph].length,text:book.chapters[chapter].paragraphs[paragraph]});
    fixture.localIndexEvidence=async()=>({sources:[sourceAt(1,7),sourceAt(0,0),sourceAt(2,0),sourceAt(1,12),
      {...sourceAt(1,8),text:'LOCAL_INDEX_STALE_OR_INVENTED_TEXT'}],semanticUsed:true,lexicalReady:true,indexReady:true,elapsedMs:1});
    const before=transferred.length,indexBefore=fixture.localIndexCalls?.length??0;
    const question=scope==='chapter'?'这一章她为什么选择保留那封信？':'她为什么选择保留那封信？';
    if(language==='english'){
      const response=await app.localReadingFetch(book,{bookId:book.id,...englishBase,task:'question',question,readingBoundary:point,
        settings:{...app.defaultAnalysisSettings,spoilerFree:scope!=='book'}},{},owner);
      const answer=await app.readNearbyResponse(response,()=>{});assert.equal(answer.result.task,'question');
    }else await app.runChineseAnalysis({bookId:book.id,action:'question',question,position:point,...(scope==='book'?{scope:'book'}:{})},{},owner);
    const indexCalls=fixture.localIndexCalls.slice(indexBefore);
    assert.equal(indexCalls.length,1);const indexed=indexCalls[0];
    assert.equal(indexed.owner,owner);assert.equal(indexed.shelf,language);assert.equal(indexed.book,book);
    assert.equal(indexed.question,question);assert.equal(indexed.chapter,scope==='chapter'?point.chapter:undefined);
    const terminal=scope==='book'?{chapter:2,paragraph:17,offset:book.chapters[2].paragraphs[17].length}:point;
    assert.deepEqual(indexed.boundary,terminal);assert.ok(indexed.signal instanceof AbortSignal);assert.equal(indexed.signal.aborted,false);
    const requests=transferred.slice(before);assert.equal(requests.length,1,'Ready semantic evidence must skip the paid expansion and go straight to the final answer');
    const final=requests[0],evidence=language==='english'?final.relatedPassages:final.sourceExcerpts;
    assert.equal(final.questionReading.scope,scope==='chapter'?'当前章节':scope==='book'?'全书':'已读范围');
    assert.equal(final.questionReading.coverage,'targeted');assert.ok(evidence.some(source=>source.text.includes(support)));
    assert.ok(!JSON.stringify(final).includes('LOCAL_INDEX_STALE_OR_INVENTED_TEXT'));
    for(const source of evidence){
      const chapter=language==='english'?Number(source.id.match(/^c(\d+)/)[1])-1:source.chapter;
      if(scope==='chapter')assert.equal(chapter,point.chapter);
      if(scope!=='book')assert.ok(chapter<=point.chapter);
      if(language==='chinese')assert.equal(source.text,book.chapters[source.chapter].paragraphs[source.paragraph].slice(source.start,source.end));
    }
    if(scope!=='book')assert.ok(!JSON.stringify(final).includes('LOCAL_INDEX_UNREAD_SUFFIX'),'Local index ranges are clipped at the exact reading position');
  }
}
delete fixture.localIndexEvidence;
console.log('PASS: actual English/Chinese clients pass isolated workspace/shelf and exact chapter/read/book bounds to local retrieval, preserve indexed originals, reject stale ranges, and make one final model call.');

// The actual reader → dispatcher → native payload must stop inside a paragraph,
// for both chapter and book summaries, even when later text exists in that book.
for(const scope of ['chapter','book']){
  const read='The rain stopped.',unread='SUMMARY_UNREAD_SECRET';
  const enCut=makeBook('en-summary-boundary-'+scope,['Earlier evidence.',read+unread,'Later '+unread]);
  const before=transferred.length;
  await app.runLocalSummary(enCut,{...englishBase,bookId:enCut.id,task:'summary',summaryScope:scope,chapter:0,
    summaryBoundary:{chapter:0,paragraph:1,offset:read.length}},{owner:'reader-audit'});
  const english=transferred.slice(before);
  assert.equal(english.length,1);
  assert.deepEqual(english[0].paragraphs.map(p=>p.text),['Earlier evidence.',read]);
  assert.match(english[0].range,/已读部分/);
  assert.ok(!JSON.stringify(english).includes(unread));

  const zhRead='雨已经停了。',zhCut=makeBook('zh-summary-boundary-'+scope,['先前的证据。',zhRead+unread,'后来'+unread]);
  fixture.books.set('reader-audit/'+zhCut.id,zhCut);
  const start=transferred.length;
  await app.runChineseAnalysis({bookId:zhCut.id,action:'summarize',summaryScope:scope,summaryReadOnly:true,
    position:{chapter:0,paragraph:1,offset:zhRead.length}},{},'reader-audit');
  const chinese=transferred.slice(start);
  assert.equal(chinese.length,1);
  assert.equal(chinese[0].summaryReadOnly,true);
  assert.equal(chinese[0].summaryScope,scope);
  assert.match(chinese[0].scope,/已读/);
  assert.deepEqual(chinese[0].sourceExcerpts.map(p=>p.text),['先前的证据。',zhRead]);
  assert.ok(!JSON.stringify(chinese).includes(unread));
}
console.log('PASS: English/Chinese chapter and book read-only summaries preserve the interior-paragraph boundary and scope all the way to the native provider.');

// Use the on-disk 2.2 scene format. A broad question deliberately shares no
// keywords with the stored summaries. Inspect the actual native request body.
for(const shelf of ['english','chinese']){
  const title='prepared-'+shelf,book=makeBook(title,[]);
  book.chapters=Array.from({length:17},(_,chapter)=>({
    id:'chapter-'+chapter,title:'Chapter '+chapter,kind:'content',
    paragraphs:['Evidence for stage '+chapter+'.','Second line in stage '+chapter+'.'],
  }));
  fixture.books.set('reader-audit/'+book.id,book);
  const revision=createHash('sha256').update(JSON.stringify(book.chapters)).digest('hex');
  const prefix='reader-audit\npreprocess:';
  const task={bookId:book.id,shelf,title,revision,spec:'scenes-v1',status:'completed',completed:17,total:17};
  fixture.store.set(prefix+'task:'+book.id,task);
  for(const [chapter,part] of book.chapters.entries()){
    const text=part.paragraphs[0],id='c'+chapter+'p0o0',batchId='scenes-v1:c'+chapter+':b0';
    const source={id,text,anchor:{chapter,paragraph:0,start:0,end:text.length}};
    const scene={id:batchId+':s0',batchId,revision,summary:'阶段线索 '+chapter,entities:[],keywords:[],events:[],locations:[],
      sourceIds:[id],sources:[source],quotes:[{sourceId:id,quote:text}],status:'explicit',
      provenanceMaxAnchor:{chapter,paragraph:1,offset:part.paragraphs[1].length}};
    fixture.store.set(prefix+'batch:'+revision+':scenes-v1:'+batchId,{revision,scenes:[scene],completedAt:1});
  }
  const end={chapter:1,paragraph:1,offset:book.chapters[1].paragraphs[1].length};
  async function ask(spoilerFree,question='解读一下这本书'){
    if(shelf==='english')await reading(book,{task:'question',question,readingBoundary:end,settings:{...app.defaultAnalysisSettings,spoilerFree}});
    else await app.runChineseAnalysis({bookId:book.id,action:'question',question,position:end,scope:spoilerFree?'read':'book'},{},'reader-audit');
    return transferred.at(-1);
  }
  const whole=await ask(false);
  assert.equal(whole.preparedReading.scope,'全书');
  assert.deepEqual(whole.preparedReading.notes.map(n=>n.summary),book.chapters.map((_,i)=>'阶段线索 '+i));
  const bounded=await ask(true);
  assert.equal(bounded.preparedReading.scope,'已读范围');
  assert.deepEqual(bounded.preparedReading.notes.map(n=>n.chapter),[1,2]);
  assert.ok(!JSON.stringify(bounded).includes('stage 16'));
  fixture.store.set(prefix+'task:'+book.id,{...task,chapters:[1],completed:1,total:1});
  assert.equal((await ask(false,'整本书有哪些转折？')).preparedReading.scope,'全书');
  fixture.store.set(prefix+'task:'+book.id,{...task,status:'paused',completed:2});
  for(let i=2;i<17;i++)fixture.store.delete(prefix+'batch:'+revision+':scenes-v1:scenes-v1:c'+i+':b0');
  assert.equal((await ask(false)).preparedReading.scope,'部分预处理');
}
console.log('PASS: whole-book, bounded and partial prepared scene outlines reach the model in both reading modes.');

const novel=makeBook('million-character-fixture',[]);
novel.chapters=Array.from({length:256},(_,i)=>({
  id:'section-'+i,title:'第'+(i+1)+'章',paragraphs:['山'.repeat(4050)+'场景原文'+i],
}));
fixture.books.set('reader-audit/'+novel.id, novel);
const prefix='reader-audit\npreprocess:', revision=createHash('sha256').update(JSON.stringify(novel.chapters)).digest('hex');
const batchPrefix=prefix+'batch:'+revision+':scenes-v1:', keyFor=i=>batchPrefix+'scenes-v1:c'+i+':b0';
fixture.store.set(prefix+'task:'+novel.id,{bookId:novel.id,title:novel.title,revision,spec:'scenes-v1',status:'completed',completed:256,total:256});
for(const [i,chapter] of novel.chapters.entries()){
  const text=chapter.paragraphs[0],id='c'+i+'p0o0',batchId='scenes-v1:c'+i+':b0';
  const scene={summary:'第'+(i+1)+'章起点。'+'长摘要。'.repeat(120)+'转折完成'+i+'。',status:'explicit',entities:[],events:[],locations:[],keywords:[],
    sources:[{id,text,anchor:{chapter:i,paragraph:0,start:0,end:text.length}}],quotes:[{sourceId:id,quote:text.slice(0,2)}],batchId,revision,
    provenanceMaxAnchor:{chapter:i,paragraph:0,offset:text.length}};
  // Old, validated scenes have no batch status property.
  fixture.store.set(keyFor(i),{revision,scenes:[scene]});
}
const interior={chapter:123,paragraph:0,offset:101};
async function askLong(question,scope='book'){
  await app.runChineseAnalysis({bookId:novel.id,action:'question',question,position:interior,scope},{},'reader-audit');
  return transferred.at(-1);
}
const overview=(await askLong('解读一下这本书')).preparedReading;
assert.equal(overview.scope,'全书');
assert.equal(overview.availableScenes,256);
assert.ok(overview.notes.length<=96&&overview.notes.reduce((sum,n)=>sum+n.summary.length,0)<=16000);
assert.deepEqual([overview.notes[0].chapter,overview.notes.at(-1).chapter],[1,256]);
assert.match(overview.notes.at(-1).summary,/转折完成255/);
const omitted=Array.from({length:256},(_,i)=>i+1).find(ch=>!overview.notes.some(note=>note.chapter===ch));
const targeted=(await askLong('请解读第'+omitted+'章的转折')).preparedReading;
assert.ok(targeted.notes.some(note=>note.chapter===omitted));
assert.deepEqual([targeted.notes[0].chapter,targeted.notes.at(-1).chapter],[1,256]);
const bounded=(await askLong('请说说结局','read')).preparedReading;
assert.equal(bounded.scope,'已读范围');
assert.ok(bounded.notes.every(note=>note.chapter<124));
const missing=fixture.store.get(keyFor(43));
fixture.store.delete(keyFor(43));
fixture.store.set(batchPrefix+'stale-key',missing);
assert.equal((await askLong('现在的预处理覆盖哪里？')).preparedReading.scope,'部分预处理');
fixture.store.set(keyFor(43),{...missing,pendingSourceIds:['c43p0o0']});
assert.equal((await askLong('还剩哪些可用证据？')).preparedReading.scope,'部分预处理');
fixture.store.delete(prefix+'task:'+novel.id);
const fallbackStart=transferred.length;
const fallback=await askLong('这本书讲了什么？');
assert.equal(fallback.preparedReading,undefined);
assert.ok(fallback.sourceExcerpts.some(source=>source.chapter===255));
assert.equal(transferred.length-fallbackStart,1);
assert.equal(fallback.questionReading.method,'original');
assert.equal(fallback.questionReading.coverage,'targeted');
assert.ok(fallback.questionReading.availablePassages>=256);
assert.equal(fallback.questionReading.availableCharacters,novel.chapters.reduce((sum,chapter)=>sum+chapter.paragraphs.join('').length,0));
assert.equal(fallback.questionReading.characters,fallback.sourceExcerpts.reduce((sum,source)=>sum+source.text.length,0));
assert.ok(fallback.questionReading.characters<=28000);

// Exhaustive work remains an explicit, separately requested operation. This
// preserves the real read/merge protocols and recovery path under their new gate.
const exhaustiveBook=makeBook('explicit-exhaustive-fixture',[]);
exhaustiveBook.chapters=Array.from({length:24},(_,chapter)=>({id:'chapter-'+chapter,title:'Chapter '+chapter,kind:'content',paragraphs:[('Evidence for chapter '+chapter+'. ').repeat(450)]}));
await reading(exhaustiveBook,{task:'question',question:'请逐章详细完整梳理所有章节。',readingBoundary:{chapter:0,paragraph:0,offset:1},settings:{...app.defaultAnalysisSettings,spoilerFree:false}});
const exhaustiveFinal=transferred.at(-1);
assert.equal(exhaustiveFinal.questionReading.coverage,'complete');assert.equal(exhaustiveFinal.questionReading.method,'on-demand');
assert.equal(exhaustiveFinal.questionReading.characters,exhaustiveBook.chapters.reduce((sum,chapter)=>sum+chapter.paragraphs.join('').length,0));
assert.deepEqual([...new Set(questionStages.map(item=>item.stage))].sort(),['check','merge','read']);
for(const {stage,input,value} of questionStages.filter(item=>item.stage==='read')){
  assert.ok(value.evidence.length>0,stage+' must preserve real source evidence');
  assert.ok(value.evidence.every(quote=>input.sources.some(source=>source.id===quote.id&&source.text.includes(quote.quote))));
}
console.log('PASS: million-character novel preserves both ends, focuses on an otherwise omitted chapter, bounds notes, fences spoilers and detects stale or incomplete batches.');

// Subscription agents and BYOK APIs use the same JSON/stream consumer and
// separate cache identities. The fixture forbids real network access above.
const connectionKey='daguan:device-ai-connections:v2';
const seen=[];
for(const kind of ['codex','kimi','openai']){
  const preset=app.connectionPresets.find(c=>c.kind===kind);
  const connection={...preset,model:kind+'-fixture',vision:false,reasoningEffort:kind==='openai'?'default':'high'};
  storage.set(connectionKey,JSON.stringify({active:connection.id,connections:[connection]}));
  fixture.configured=true;
  fixture.start=(_id,body,receive)=>{
    assert.equal(body.connection.kind,kind);assert.equal(body.model,kind+'-fixture');
    assert.equal(body.connection.reasoningEffort,connection.reasoningEffort);seen.push(body.connection.kind);
    receive({type:'started'});receive({type:'headers',status:200,contentType:'text/event-stream',requestId:null,retryAfter:null});
    const wire='data: '+JSON.stringify({model:body.model,choices:[{delta:{content:'{"primary":"合成回答"}'},finish_reason:null}]})+'\n\n'
      +'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
    const bytes=encoder.encode(wire);for(let i=0;i<bytes.length;i+=7)receive({type:'chunk',bytes:[...bytes.slice(i,i+7)]});receive({type:'finished',error:null});
  };
  const config=await app.localProviderConfig('synthetic-agent','connection-test');
  let preview='';const result=await app.deepSeekJSON({...config,onPrimary:text=>{preview=text;}},'Return JSON',{synthetic:true});
  assert.equal(result.primary,'合成回答');assert.equal(preview,'合成回答');
  const initial=config.revision;
  storage.set(connectionKey,JSON.stringify({active:connection.id,connections:[{...connection,reasoningEffort:'low'}]}));
  assert.notEqual((await app.cachedLocalConnection('synthetic-agent')).revision,initial);
  const ledger=(await app.listLedger('synthetic-agent')).find(entry=>entry.supplier===kind);
  assert.equal(ledger.requestedModel,kind+'-fixture');assert.equal(ledger.estimate,null);assert.equal(ledger.price.rates,null);
}
assert.deepEqual(seen,['codex','kimi','openai']);storage.delete(connectionKey);
console.log('PASS: ChatGPT/Kimi/Doubao use native JSON streaming, selected model/effort, separate cache identities, and unpriced supplier ledger records.');

const cacheConnection={...app.connectionPresets.find(c=>c.kind==='codex'),model:'cache-model',reasoningEffort:'high'};
let dictionaryCalls=0;
fixture.start=(_id,body,receive)=>{
  dictionaryCalls++;assert.equal(body.connection.kind,'codex');
  sendJSON(receive,{headword:'book',groups:[{pos:'n.',meanings:['智能体词义']} ]},undefined,body.model);
};
const selectCacheConnection=changes=>storage.set(connectionKey,JSON.stringify({active:cacheConnection.id,connections:[{...cacheConnection,...changes}]}));
selectCacheConnection({});
assert.equal((await (await app.assistFetch(dictionary)).json()).result.groups[0].meanings[0],'智能体词义');
assert.equal((await (await app.assistFetch(dictionary)).json()).result.cached,true);
assert.equal(dictionaryCalls,1,'The unchanged selected agent reuses its own result');
selectCacheConnection({reasoningEffort:'low'});
await (await app.assistFetch(dictionary)).json();
assert.equal(dictionaryCalls,2,'Reasoning changes must invalidate transport results');
selectCacheConnection({model:'different-cache-model'});
await (await app.assistFetch(dictionary)).json();
assert.equal(dictionaryCalls,3,'Model changes must invalidate transport results');
storage.delete(connectionKey);
const originalDictionary=await (await app.assistFetch(dictionary)).json();
assert.equal(originalDictionary.result.cached,true);
assert.equal(originalDictionary.result.groups[0].meanings[0],'书籍');
assert.equal(dictionaryCalls,3,'Returning to DeepSeek preserves its original cached answer');
console.log('PASS: transport caches isolate provider, model and reasoning while retaining the original DeepSeek cache.');


// Changes made while retrieval is pending must not label an old snapshot with
// the new settings revision and then reuse that answer at another strength.
{
  const owner='snapshot-race',book={id:'race-book',title:'Synthetic Reader',author:'Test',format:'TXT',chapters:[{id:'c1',title:'One',paragraphs:['这一段是合成测试原文。']}]};
  fixture.books.set(owner+'/'+book.id,book);
  fixture.store.set(owner+'\nai:settings',{...settings,thinking:false});
  const thinking=[];
  fixture.beforeChineseLoad=async()=>{fixture.store.set(owner+'\nai:settings',{...settings,thinking:true});delete fixture.beforeChineseLoad;};
  fixture.start=(_id,body,receive)=>{
    thinking.push(body.thinking);const data=JSON.parse(body.prompt);
    sendJSON(receive,{primary:'合成原文说明',title:'测试',sections:[],citations:[data.sourceExcerpts[0].id]});
  };
  const request={bookId:book.id,action:'question',question:'这一段说什么？',position:{chapter:0,paragraph:0,offset:book.chapters[0].paragraphs[0].length}};
  await app.runChineseAnalysis(request,{},owner);
  await app.runChineseAnalysis(request,{},owner);
  const repeated=await app.runChineseAnalysis(request,{},owner);
  assert.deepEqual(thinking,[false,true]);assert.equal(repeated.cached,true);
  console.log('PASS: Chinese retrieval snapshots retain model/settings identity through concurrent preference changes and cache reuse.');
}
