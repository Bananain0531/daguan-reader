// End-to-end synthetic regression test for cross-language / near-synonymous
// Q&A stability on books with both local index and AI deep preprocessing.
// Uses 100% synthetic original text; zero network or paid API calls.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

globalThis.fetch = () => { throw new Error('Real network forbidden'); };

const fixture = globalThis.stabilityFixture = {
  store: new Map(),
  listeners: new Set(),
  books: new Map(),
  configured: true,
  requests: [],
  embeds: [],
};

const bundled = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      'export {lookupPreparedReading} from "./lib/local-assist/preprocessing";',
      'export {preprocessingBatches} from "./lib/local-assist/preprocessing-core";',
      'export {ensureBookLocalIndex, getBookLocalIndexStatus, retrieveBookLocalEvidence} from "./lib/local-assist/book-local-index";',
      'export {localReadingFetch} from "./lib/local-assist/reading";',
      'export {readNearbyResponse} from "./lib/nearby-response";',
      'export {runChineseAnalysis} from "./lib/chinese-analysis-client";',
      'export {cleanChineseInlineIds} from "./lib/chinese-analysis";',
      'export {cleanInlineSourceIds} from "./lib/deepseek-analysis";',
      'export {buildResearchQuestionRequest} from "./lib/research-question";',
      'export {defaultAnalysisSettings} from "./lib/analysis-types";',
    ].join('\n'),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
  plugins: [{
    name: 'stability-synthetic-boundaries',
    setup(b) {
      b.onResolve({filter: /\?worker$/}, () => ({path: 'worker', namespace: 'fake'}));
      b.onLoad({filter: /^worker$/, namespace: 'fake'}, () => ({contents: 'export default class UnusedWorker {}'}));
      b.onResolve({filter: /local-data\/chinese$/}, () => ({path: 'chinese-books', namespace: 'fake'}));
      b.onLoad({filter: /^chinese-books$/, namespace: 'fake'}, () => ({
        contents: 'export async function loadLocalChineseBook(owner, id) { return { book: globalThis.stabilityFixture.books.get(owner + "/" + id) }; }',
      }));
      b.onResolve({filter: /native-app\/src\/provider-ipc$/}, () => ({path: 'provider', namespace: 'fake'}));
      b.onLoad({filter: /^provider$/, namespace: 'fake'}, () => ({
        contents: `
          const enc = new TextEncoder();
          export const providerKeyStatus = async () => true;
          export const providerAgentStatus = async () => ({installed: true, authenticated: true, models: []});
          export const cancelProviderRequest = async () => {};
          export const startProviderRequest = async (_id, body, receive) => {
            globalThis.stabilityFixture.requests.push(body);
            receive({type: 'started'});
            receive({type: 'headers', status: 200, contentType: 'text/event-stream', requestId: null, retryAfter: null});
            const promptObj = JSON.parse(body.prompt);
            let replyObj;
            if (/生成原文语言的检索词/.test(body.system || '')) {
              replyObj = {sufficient: false, searchTerms: ['forehead', 'mark', 'curse', 'rebounded']};
            } else if (promptObj.sourceExcerpts) {
              replyObj = {primary: '合成中文回答', title: '测试', sections: [], citations: (promptObj.allowedCitationIds || []).slice(0, 2)};
            } else {
              const refs = (promptObj.allowedSourceIds || []).slice(0, 2);
              replyObj = {
                primary: '合成英文书问答',
                selectionKind: 'sentence',
                primaryReferences: refs,
                modules: (promptObj.requiredModuleIds || []).map(id => ({id, items: [{text: '有依据的说明。', references: refs}]})),
              };
            }
            const wire = 'data: ' + JSON.stringify({model: body.model, choices: [{delta: {content: JSON.stringify(replyObj)}, finish_reason: null}]}) + '\\n\\n'
              + 'data: ' + JSON.stringify({choices: [{delta: {}, finish_reason: 'stop'}]}) + '\\n\\ndata: [DONE]\\n\\n';
            receive({type: 'chunk', bytes: [...enc.encode(wire)]});
            receive({type: 'finished', error: null});
          };
        `,
      }));
      b.onResolve({filter: /local-data\/database$/}, () => ({path: 'database', namespace: 'fake'}));
      b.onLoad({filter: /^database$/, namespace: 'fake'}, () => ({
        contents: `
          const f = globalThis.stabilityFixture, k = (owner, id) => owner + '\\n' + id;
          export const activeLocalWorkspace = () => 'stability-owner';
          export const subscribeLocalData = fn => { f.listeners.add(fn); return () => f.listeners.delete(fn); };
          const notify = (owner, key) => { for (const fn of f.listeners) fn({workspace: owner, key}); };
          export const localGet = async (owner, id) => structuredClone(f.store.get(k(owner, id)));
          export const localSet = async (owner, id, val) => { f.store.set(k(owner, id), structuredClone(val)); notify(owner, id); };
          export const localList = async (owner, prefix) => [...f.store].filter(([key]) => key.startsWith(k(owner, prefix))).map(([key, value]) => ({key: key.slice(owner.length + 1), value: structuredClone(value)}));
          export const localMutate = async (owner, id, change) => {
            const next = change(structuredClone(f.store.get(k(owner, id))));
            if (next === undefined) f.store.delete(k(owner, id));
            else f.store.set(k(owner, id), structuredClone(next));
            notify(owner, id);
            return structuredClone(next);
          };
          export const localRecordsTransaction = async (owner, keys, change) => {
            const cur = new Map(keys.map(key => [key, structuredClone(f.store.get(k(owner, key)))]));
            const next = change(cur);
            for (const [key, val] of next.changes) { f.store.set(k(owner, key), structuredClone(val)); notify(owner, key); }
            return next.result;
          };
          export const localSetGuarded = async () => { throw new Error('Unexpected guarded write'); };
        `,
      }));
      b.onResolve({filter: /embedding-runtime$/}, () => ({path: 'embedding', namespace: 'fake'}));
      b.onLoad({filter: /^embedding$/, namespace: 'fake'}, () => ({
        contents: `
          export const EMBEDDING_MODEL_REVISION = 'synthetic-e5-stability-v1';
          export async function prepareEmbeddingModel() {}
          export async function splitEmbeddingText(text) {
            const out = [];
            for (let s = 0; s < text.length; s += 340) out.push({start: s, end: Math.min(text.length, s + 360)});
            return out;
          }
          // Simulate real multilingual-e5 behavior where literal "scar" paragraphs in 8 chapters
          // outscore a dialect "mark on yer forehead / no ordinary cut" paragraph globally (0.86 vs 0.72),
          // while inside Chapter 4 that dialect paragraph (0.72) outscores ordinary dialogue (0.25).
          export async function embedLocalTexts(texts, kind) {
            globalThis.stabilityFixture.embeds.push({kind, texts: [...texts]});
            return texts.map(t => {
              const v = Array(384).fill(0);
              if (kind === 'query') {
                v[0] = 0.86; // literal scar dimension
                v[1] = 0.72; // forehead mark / curse origin dimension
                v[2] = 0.25; // generic story dimension
                return v;
              }
              if (/LITERAL_SCAR_APPEARANCE/.test(t)) { v[0] = 1; return v; }
              if (/DIALECT_ORIGIN_EXPLANATION/.test(t)) { v[1] = 1; return v; }
              v[2] = 1;
              return v;
            });
          }
        `,
      }));
    },
  }],
});

const storage = new Map();
globalThis.window = {
  dispatchEvent() {},
  addEventListener() {},
  removeEventListener() {},
  localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, val) => storage.set(key, String(val)),
    removeItem: key => storage.delete(key),
  },
};
globalThis.localStorage = globalThis.window.localStorage;

const app = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const owner = 'stability-owner';

// Construct a 17-chapter synthetic English novel with all 4 real-world traps:
// - Chapters 0, 1, 6, 11, 13, 14, 15, 16 have literal "scar" mentions + noisy Chinese scene summaries
//   containing contiguous "里奥的伤疤" and "哪里来的" / "寄来的" bigrams.
// - Chapter 3 (Chapter 4 in 1-based UI) has 110 paragraphs; preprocessed scene points ONLY to paragraph 18
//   ("里奥得知自己是守塔人学徒"), while the actual origin explanation in regional dialect is at paragraph 92!
const chapters = Array.from({length: 17}, (_, ch) => {
  const paragraphs = Array.from({length: ch === 3 ? 110 : 18}, (__, p) =>
    `Chapter ${ch + 1} paragraph ${p + 1}. Ordinary harbour wind and cobblestone lanterns along the coast. `.repeat(4)
  );
  if ([0, 1, 6, 11, 13, 14, 15, 16].includes(ch)) {
    paragraphs[2] = `LITERAL_SCAR_APPEARANCE: In Chapter ${ch + 1}, Leo touched the pale crescent scar on his brow when the bell rang, though nothing here explained its past.`;
  }
  if (ch === 3) {
    paragraphs[18] = `Old Barnaby set his mug down. "Leo — yer a keeper's apprentice, same as yer folks before yeh."`;
    paragraphs[92] = `DIALECT_ORIGIN_EXPLANATION: Barnaby leaned closer. "Never wondered how yeh got that mark on yer forehead? That was no ordinary cut. When Malakor's dark hex struck yer parents' cottage, the spell rebounded off yeh and left that crescent mark behind."`;
  }
  return {id: `ch-${ch + 1}`, title: `Chapter ${ch + 1}`, kind: 'content', paragraphs};
});

const book = {id: 'leo-crescent-book', title: 'The Keeper of Mist Harbour', author: 'Synthetic Author', format: 'EPUB', chapters};
fixture.books.set(`${owner}/${book.id}`, book);

// Build real local index (both keywords and vectors)
await app.ensureBookLocalIndex(owner, book, 'english');
const deadline = Date.now() + 8000;
while (Date.now() < deadline) {
  const st = await app.getBookLocalIndexStatus(owner, book.id, 'english');
  if (st?.status === 'ready') break;
  await new Promise(r => setTimeout(r, 10));
}
assert.equal((await app.getBookLocalIndexStatus(owner, book.id, 'english')).status, 'ready');

// Populate completed whole-book preprocessing (per-chapter layout, also verifying legacy batch key compatibility!)
const revision = createHash('sha256').update(JSON.stringify(book.chapters)).digest('hex');
const prefix = `${owner}\npreprocess:`;
const enBatches = book.chapters.flatMap((_, ch) => app.preprocessingBatches(book, [ch]));
fixture.store.set(`${prefix}task:${book.id}`, {
  bookId: book.id, shelf: 'english', title: book.title, revision, spec: 'scenes-v1', status: 'completed', completed: enBatches.length, total: enBatches.length,
});

for (const batch of enBatches) {
  const ch = batch.chapter;
  const isFirstBatch = batch.id.endsWith(':b0');
  let summary, entities = ['里奥', 'Leo'], keywords = ['海岸'];
  let chosenSource = batch.sources[Math.min(2, batch.sources.length - 1)];
  if (ch === 0 && isFirstBatch) {
    summary = '开篇老学者把婴儿里奥送到海湾街，众人看到里奥额头上的月牙形伤疤，说这道伤疤会伴随他一生。';
    keywords = ['伤疤', '婴儿'];
  } else if ([1, 6, 11, 13, 14, 15, 16].includes(ch) && isFirstBatch) {
    // Deliberate grammatical bigram trap: exact contiguous "里奥的伤疤" + "是哪里" + "寄来的"
    summary = `第${ch + 1}章里，里奥的伤疤隐隐作痛，同时他追问那封匿名信究竟是哪里寄来的。`;
    keywords = ['伤疤', '来信'];
  } else if (ch === 3 && isFirstBatch) {
    // Realistic separated phrasing + synonym ("印记"/"来历") + single sourceId at paragraph 18 (74 paragraphs away from p92!)
    chosenSource = batch.sources.find(s => s.anchor.paragraph === 18) || batch.sources[0];
    summary = '老巴纳比告知里奥守塔人身世，并讲述当年马拉科袭击其父母、黑咒反噬失败而在婴儿额前留下月牙形印记的来历。';
    entities = ['里奥', 'Leo', '巴纳比', 'Barnaby', '马拉科', 'Malakor'];
    keywords = ['身世', '黑咒反噬', 'forehead', 'curse'];
  } else {
    // Deliberately generic summary on later batches of Chapter 4 so ONLY per-chapter vector boost or scene bridging finds p92!
    chosenSource = batch.sources[0];
    summary = `第${ch + 1}章续段记录了海风、灯塔与众人动身前往码头的经过。`;
  }
  const scene = {
    id: `${batch.id}:s0`, batchId: batch.id, revision, summary, entities, keywords, events: [], locations: ['迷雾港'],
    sourceIds: [chosenSource.id],
    sources: [chosenSource],
    quotes: [{sourceId: chosenSource.id, quote: chosenSource.text.slice(0, 60)}],
    status: 'explicit',
    provenanceMaxAnchor: batch.maxAnchor,
  };
  fixture.store.set(`${prefix}batch:${revision}:scenes-v1:${batch.id}`, {revision, scenes: [scene], completedAt: 1});
}

// Test 1: Every phrasing variant + follow-up must rank Chapter 4 (ch === 3) in matchedChapters
// AND pull paragraph 92 (DIALECT_ORIGIN_EXPLANATION) into relatedPassages!
const phrasings = [
  {question: '里奥的伤疤是哪里来的？', conversation: []},
  {question: '里奥头上的伤疤是怎么来的？', conversation: []},
  {question: '里奥的伤疤是怎么来的？', conversation: []},
  {question: '里奥额头上的月牙伤疤由来是什么？', conversation: []},
  {question: '为什么里奥额头会有伤疤？', conversation: []},
  {question: '这本书里没有写吗？', conversation: [{role: 'user', content: '里奥的伤疤是哪里来的？'}, {role: 'assistant', content: '开篇提到了伤疤。'}]},
];

for (const item of phrasings) {
  const before = fixture.requests.length;
  const response = await app.localReadingFetch(book, {
    bookId: book.id,
    mode: 'deepseek',
    task: 'question',
    question: item.question,
    conversation: item.conversation,
    chapter: 0,
    readingBoundary: {chapter: 0, paragraph: 5, offset: 50},
    settings: {...app.defaultAnalysisSettings, spoilerFree: false},
  }, {}, owner);
  await app.readNearbyResponse(response, () => {});
  const calls = fixture.requests.slice(before);
  assert.ok(calls.length >= 1, `Expected model call for: ${item.question}`);
  const finalReq = calls.at(-1);
  const promptData = JSON.parse(finalReq.prompt);
  const passages = promptData.relatedPassages || [];
  assert.ok(
    passages.some(p => p.text.includes('DIALECT_ORIGIN_EXPLANATION')),
    `Phrasing "${item.question}" MUST retrieve Chapter 4 paragraph 92 (DIALECT_ORIGIN_EXPLANATION), got IDs: ${passages.map(p => p.id).join(', ')}`
  );
  assert.equal(promptData.preparedReading?.scope, '全书');
  assert.ok(
    promptData.preparedReading?.notes.some(n => n.chapter === 4 && /马拉科|黑咒反噬/.test(n.summary)),
    `Phrasing "${item.question}" MUST include Chapter 4 preparedReading note`
  );
  assert.match(finalReq.system, /同属可信书内资料/, 'System prompt must authorize explicit preparedReading notes for specific questions');
}
console.log(`PASS 1: All ${phrasings.length} near-synonymous Chinese phrasings + follow-up deterministically retrieve Chapter 4 dialect origin excerpt (74 paragraphs away from scene anchor) and include Chapter 4 preparedReading note.`);

// Test 2: Unpreprocessed book where initial hits land ONLY in Chapter 0 (openingChapterOnly)
// must no longer skip reading-question-check due to opening/ending anchor padding!
const unprepBook = {...book, id: 'unprepared-leo-book'};
fixture.books.set(`${owner}/${unprepBook.id}`, unprepBook);
const beforeUnprep = fixture.requests.length;
const unprepResp = await app.localReadingFetch(unprepBook, {
  bookId: unprepBook.id,
  mode: 'deepseek',
  task: 'question',
  question: '里奥的伤疤是哪里来的？',
  conversation: [],
  chapter: 0,
  readingBoundary: {chapter: 0, paragraph: 2, offset: 40},
  settings: {...app.defaultAnalysisSettings, spoilerFree: false},
}, {}, owner);
await app.readNearbyResponse(unprepResp, () => {});
const unprepCalls = fixture.requests.slice(beforeUnprep);
assert.ok(
  unprepCalls.some(c => /生成原文语言的检索词/.test(c.system || '')),
  'Unpreprocessed cross-language question without index must run reading-question-check to bridge languages'
);
const unprepFinal = JSON.parse(unprepCalls.at(-1).prompt);
assert.ok(
  unprepFinal.relatedPassages.some(p => p.text.includes('DIALECT_ORIGIN_EXPLANATION')),
  'Search-term expansion from reading-question-check must pull Chapter 4 dialect paragraph even without preprocessing'
);
console.log('PASS 2: Unpreprocessed cross-language question expands search terms and retrieves Chapter 4 dialect explanation.');

// Test 3: Chinese shelf (runChineseAnalysis) with preprocessed scenes + local index
// across near-synonymous phrasings where Chapter 4 uses "印记/旧创" while other chapters have noisy "里奥的伤疤" + "哪里来的"
const zhChapters = Array.from({length: 17}, (_, ch) => {
  const paragraphs = Array.from({length: ch === 3 ? 90 : 16}, (__, p) =>
    `第${ch + 1}章第${p + 1}段：海风吹过港口的石板街，灯塔在雾中亮起微光。`.repeat(4)
  );
  if ([0, 1, 6, 11, 13, 14, 15, 16].includes(ch)) {
    paragraphs[2] = `LITERAL_SCAR_APPEARANCE：在第${ch + 1}章里，里奥摸了摸额角的月牙伤疤，但此处并未提及这道伤疤的成因。`;
  }
  if (ch === 3) {
    paragraphs[15] = `老船长放下木杯说：“里奥，你生来就是守塔人的后裔。”`;
    paragraphs[78] = `DIALECT_ORIGIN_EXPLANATION：老船长压低声音说：“你难道从没想过额头那块旧印记打哪儿落下？那可不是寻常磕碰，当年黑巫师袭击你爹娘时恶咒反噬，才在你额前烙下这道月牙痕。”`;
  }
  return {id: `zh-ch-${ch + 1}`, title: `第${ch + 1}章`, kind: 'content', paragraphs};
});
const zhBook = {id: 'zh-leo-book', title: '迷雾港守塔人', author: '合成作者', format: 'EPUB', chapters: zhChapters};
fixture.books.set(`${owner}/${zhBook.id}`, zhBook);
await app.ensureBookLocalIndex(owner, zhBook, 'chinese');
const zhDeadline = Date.now() + 8000;
while (Date.now() < zhDeadline) {
  const st = await app.getBookLocalIndexStatus(owner, zhBook.id, 'chinese');
  if (st?.status === 'ready') break;
  await new Promise(r => setTimeout(r, 10));
}
const zhRev = createHash('sha256').update(JSON.stringify(zhBook.chapters)).digest('hex');
const zhBatches = app.preprocessingBatches(zhBook);
fixture.store.set(`${prefix}task:${zhBook.id}`, {
  bookId: zhBook.id, shelf: 'chinese', title: zhBook.title, revision: zhRev, spec: 'scenes-v1', status: 'completed', completed: zhBatches.length, total: zhBatches.length,
});
for (const batch of zhBatches) {
  const chs = [...new Set(batch.sources.map(s => s.anchor.chapter))];
  const scenes = chs.map((ch, idx) => {
    const chSources = batch.sources.filter(s => s.anchor.chapter === ch);
    const isChStart = chSources[0]?.anchor.paragraph === 0;
    const chosen = ch === 3 && isChStart
      ? (chSources.find(s => s.anchor.paragraph === 15) || chSources[0])
      : chSources[0];
    const summary = ch === 0 && isChStart
      ? '开篇众人把婴儿里奥抱到海湾街，看见里奥额头上的月牙伤疤。'
      : ch === 3 && isChStart
        ? '老船长向里奥揭开身世，说明当年黑巫师杀害其父母、恶咒反噬而在婴儿额前留下月牙印记的来历。'
        : [1, 6, 11, 13, 14, 15, 16].includes(ch) && isChStart
          ? `第${ch + 1}章写里奥的伤疤隐隐作痛，并打听那封信究竟是哪里寄来的。`
          : `第${ch + 1}章续段写里奥在港口的日常学艺。`;
    return {
      id: `${batch.id}:s${idx}`, batchId: batch.id, revision: zhRev, summary,
      entities: ['里奥'], keywords: ch === 3 && isChStart ? ['身世', '恶咒反噬'] : ['日常'], events: [], locations: ['迷雾港'],
      sourceIds: [chosen.id], sources: [chosen],
      quotes: [{sourceId: chosen.id, quote: chosen.text.slice(0, 30)}], status: 'explicit',
      provenanceMaxAnchor: batch.maxAnchor,
    };
  });
  fixture.store.set(`${prefix}batch:${zhRev}:scenes-v1:${batch.id}`, {
    revision: zhRev,
    completedAt: 1,
    scenes,
  });
}

for (const q of ['里奥的伤疤是哪里来的？', '里奥头上的伤疤是怎么来的？']) {
  const beforeZh = fixture.requests.length;
  await app.runChineseAnalysis({
    bookId: zhBook.id, action: 'question', question: q, scope: 'book', position: {chapter: 0, paragraph: 1, offset: 10},
  }, {}, owner);
  const zhReq = fixture.requests.slice(beforeZh).at(-1);
  const zhPrompt = JSON.parse(zhReq.prompt);
  assert.ok(
    zhPrompt.sourceExcerpts.some(s => s.text.includes('DIALECT_ORIGIN_EXPLANATION')),
    `Chinese shelf phrasing "${q}" MUST retrieve Chapter 4 paragraph 78`
  );
  assert.match(zhReq.system, /已核实章节脉络/);
}
console.log('PASS 3: Chinese shelf runChineseAnalysis deterministically retrieves Chapter 4 origin excerpt across phrasing variants.');

// Test 4: Multi-ID inline source citations (e.g. "（c7p94、c7p96）。", "(c1p2, c3p4)", "[c6-p24-s0-e42、c6-p51-s0-e37]")
// are completely stripped while external "[web1]" citations remain intact.
for (const clean of [app.cleanChineseInlineIds, app.cleanInlineSourceIds]) {
  assert.equal(clean('婴儿额前留下一道月牙印记（c7p94、c7p96）。'), '婴儿额前留下一道月牙印记。');
  assert.equal(clean('前文已有伏笔 (c1p2, c4p19) 并与后文呼应 [c6-p24-s0-e42、c6-p51-s0-e37]。'), '前文已有伏笔并与后文呼应。');
  assert.equal(clean('结合时代背景可知 [web1] 此处是反讽（原文：c3p12 至 c3p15）。'), '结合时代背景可知 [web1] 此处是反讽。');
}
console.log('PASS 4: Multi-ID inline source citations in full-width/half-width parentheses and brackets are stripped cleanly while preserving [web1].');


