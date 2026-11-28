// Shared production reader modules in an isolated Edge profile. Storage failures
// are deliberately injected; this is not a real-device quota or Android test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(appRoot, 'test-results/native-local-data-browser');
fs.mkdirSync(out, {recursive: true});
const scope = 'Shared reader source bundled as a test-only IIFE in fresh Edge; real IndexedDB/OPFS and React hook lifecycle, injected storage faults; not installed-App, real-device or user data';
const checks = [];
const writeReport = extra => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({status: 'RUNNING', scope, checks, ...extra}, null, 2) + '\n');
writeReport({});
const origin = process.env.TRANSIGHT_NATIVE_TEST_ORIGIN || 'http://127.0.0.1:1420';
const modulePath = process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
let browser, page, apiRequests = 0;
const pageErrors = [];
async function check(name, run) {const evidence = await run();checks.push({name, status: 'PASS', evidence});writeReport({});console.log('PASS ' + name);}

try {
  const {buildLocalDataFixture, attachLocalDataFixture} = await import('./test-native-local-data-fixture.mjs');
  const fixture = await buildLocalDataFixture();
  const {chromium} = await import(modulePath.startsWith('file:') ? modulePath : pathToFileURL(path.resolve(modulePath)).href);
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({viewport: {width: 1366, height: 900}});
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) {apiRequests++;return route.fulfill({status: 503, json: {error: 'No account, AI or user service is used by this synthetic storage test'}});}
    if (/^https?:$/.test(url.protocol) && url.origin !== origin) return route.abort();
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin, {waitUntil: 'domcontentloaded'});
  await page.locator('#root').waitFor({state:'attached'});
  await attachLocalDataFixture(page, fixture);
  await page.evaluate(async () => {
    if (!navigator.storage?.getDirectory || typeof FileSystemFileHandle === 'undefined' || typeof FileSystemFileHandle.prototype.createWritable !== 'function') throw Error('This regression requires real writable OPFS, not an IDB-only fallback');
    const id = crypto.randomUUID(), originalPut = IDBObjectStore.prototype.put;
    const probe = {
      id, quota: null, quotaHits: 0,
      englishOwner: 'synthetic-english-' + id, chineseOwner: 'synthetic-chinese-' + id,
      ownerA: 'synthetic-progress-a-' + id, ownerB: 'synthetic-progress-b-' + id,
      bookId: 'synthetic-book-' + id, chineseId: 'synthetic-zh-' + id,
      expect(condition, message) {if (!condition) throw Error(message);},
      book(id, title) {return {id, title, author: 'Synthetic fixture', format: 'TXT', chapters: [0, 1].map(chapter => ({id: 'chapter-' + (chapter + 1), title: 'Chapter ' + (chapter + 1), paragraphs: Array.from({length: 9}, (_, paragraph) => `${title}: paragraph ${chapter}-${paragraph}, retained source.`)}))};},
      inject(owner, key, always = false) {probe.quota = {owner, key, always};probe.quotaHits = 0;},
      clear() {probe.quota = null;},
      async opfsFiles() {const root = await navigator.storage.getDirectory();let directory;try {directory = await root.getDirectoryHandle('transight-local-files');} catch (error) {if (error.name === 'NotFoundError') return [];throw error;}const names = [];for await (const entry of directory.values()) if (entry.kind === 'file') names.push(entry.name);return names.sort();},
      async rows(owner, keys) {const {db} = window.__transightLocalDataTest;return Promise.all(keys.map(async key => [key, await db.localGet(owner, key)]));},
      async failed(work) {try {await work();return null;} catch (error) {return {name: error.name, message: error.message};}},
    };
    IDBObjectStore.prototype.put = function(value, ...args) {
      const fault = probe.quota;
      if (fault && this.name === 'records' && value?.workspace === fault.owner && value?.key === fault.key) {probe.quotaHits++;if (!fault.always) probe.quota = null;throw new DOMException('Synthetic injected quota failure', 'QuotaExceededError');}
      return Reflect.apply(originalPut, this, [value, ...args]);
    };
    probe.restore = () => {probe.clear();IDBObjectStore.prototype.put = originalPut;};
    window.__localDataProbe = probe;
    await window.__transightLocalDataTest.db.openLocalDatabase();
  });

  await check('English new import quota failure publishes no records and leaves no staged OPFS orphan', async () => page.evaluate(async () => {
    const {db, english} = window.__transightLocalDataTest, p = window.__localDataProbe;
    const book = p.book('failed-new-' + p.id, 'Synthetic new English'), before = await p.opfsFiles();
    p.inject(p.englishOwner, 'english:entry:' + book.id);
    let failure;
    try {failure = await p.failed(() => english.saveLocalBook(p.englishOwner, book, new Blob(['uncommitted new original'], {type: 'text/plain'})));} finally {p.clear();}
    p.expect(failure?.name === 'QuotaExceededError', 'The injected English metadata quota failure was not surfaced');
    for (const type of ['book', 'entry', 'file']) p.expect(await db.localGet(p.englishOwner, `english:${type}:${book.id}`) === undefined, 'Partial English record was published: ' + type);
    p.expect(JSON.stringify(await p.opfsFiles()) === JSON.stringify(before), 'Failed English import leaked an OPFS staging file');
    return {quotaHits: p.quotaHits, publishedRecords: 0, opfsFilesUnchanged: true};
  }));

  await check('English overwrite quota failure preserves the original file, book, entry and reading position', async () => page.evaluate(async () => {
    const {db, files, english} = window.__transightLocalDataTest, p = window.__localDataProbe, book = p.book(p.bookId, 'Retained English');
    await english.saveLocalBook(p.englishOwner, book, new Blob(['original English source'], {type: 'text/plain'}));
    await english.saveLocalPosition(p.englishOwner, book, {chapter: 1, page: 1});
    const keys = ['book', 'entry', 'file'].map(type => `english:${type}:${book.id}`), beforeRows = await p.rows(p.englishOwner, keys), beforeFiles = await p.opfsFiles(), pointer = await db.localGet(p.englishOwner, keys[2]);
    p.expect(pointer?.kind === 'transight-opfs-v1', 'English original did not use genuine OPFS');
    p.inject(p.englishOwner, 'english:entry:' + book.id);
    let failure;
    try {failure = await p.failed(() => english.saveLocalBook(p.englishOwner, {...book, title: 'Uncommitted replacement'}, new Blob(['replacement English source'], {type: 'text/plain'})));} finally {p.clear();}
    p.expect(failure?.name === 'QuotaExceededError', 'Overwrite did not reach the injected quota failure');
    p.expect(JSON.stringify(await p.rows(p.englishOwner, keys)) === JSON.stringify(beforeRows), 'English atomic metadata rollback lost an old record');
    p.expect(await (await files.readLocalFile(p.englishOwner, keys[2])).text() === 'original English source', 'English old original was deleted/replaced');
    p.expect(JSON.stringify(await p.opfsFiles()) === JSON.stringify(beforeFiles), 'Overwrite failure leaked/deleted an OPFS file');
    return {quotaHits: p.quotaHits, trueOpfsPointer: true, oldPositionPreserved: true, allThreeRowsUnchanged: true};
  }));

  await check('Chinese new import state quota failure rolls back all metadata and staged original bytes', async () => page.evaluate(async () => {
    const {db, chinese} = window.__transightLocalDataTest, p = window.__localDataProbe, book = p.book('failed-zh-' + p.id, 'Synthetic Chinese');
    const before = await p.opfsFiles();p.inject(p.chineseOwner, 'chinese:state:' + book.id);
    let failure;try {failure = await p.failed(() => chinese.saveLocalChineseBook(p.chineseOwner, book, new Blob(['uncommitted Chinese source'], {type: 'text/plain'})));} finally {p.clear();}
    p.expect(failure?.name === 'QuotaExceededError', 'Chinese state write did not surface quota failure');
    for (const type of ['book', 'entry', 'state', 'file']) p.expect(await db.localGet(p.chineseOwner, `chinese:${type}:${book.id}`) === undefined, 'Partial Chinese import was published: ' + type);
    p.expect(JSON.stringify(await p.opfsFiles()) === JSON.stringify(before), 'Failed Chinese import leaked OPFS bytes');
    return {quotaHits: p.quotaHits, publishedRecords: 0, opfsFilesUnchanged: true};
  }));

  await check('Chinese overwrite failure preserves annotations, position, metadata and the original OPFS file', async () => page.evaluate(async () => {
    const {db, files, chinese} = window.__transightLocalDataTest, p = window.__localDataProbe, book = p.book(p.chineseId, 'Retained Chinese');
    await chinese.saveLocalChineseBook(p.chineseOwner, book, new Blob(['original Chinese source'], {type: 'text/plain'}));
    let state = await chinese.getLocalChineseState(p.chineseOwner, book.id);
    const annotation = {id: 'retained-note', kind: 'bookmark', contentRevision: state.contentRevision, position: {chapter: 0, paragraph: 1, offset: 3}, color: 'yellow', note: 'Retain this synthetic annotation', createdAt: 1, updatedAt: 1};
    await chinese.patchLocalChineseState(p.chineseOwner, book.id, {contentRevision: state.contentRevision, expectedVersion: state.version, annotations: [annotation], position: {chapter: 1, paragraph: 2, offset: 4}});
    const keys = ['book', 'entry', 'state', 'file'].map(type => `chinese:${type}:${book.id}`), beforeRows = await p.rows(p.chineseOwner, keys), beforeFiles = await p.opfsFiles(), pointer = await db.localGet(p.chineseOwner, keys[3]);
    p.expect(pointer?.kind === 'transight-opfs-v1', 'Chinese original did not use genuine OPFS');
    p.inject(p.chineseOwner, 'chinese:state:' + book.id);
    let failure;try {failure = await p.failed(() => chinese.saveLocalChineseBook(p.chineseOwner, {...book, title: 'Uncommitted Chinese title'}, new Blob(['uncommitted replacement source'], {type: 'text/plain'})));} finally {p.clear();}
    p.expect(failure?.name === 'QuotaExceededError', 'Chinese overwrite missed the state failure point');
    p.expect(JSON.stringify(await p.rows(p.chineseOwner, keys)) === JSON.stringify(beforeRows), 'Chinese overwrite lost old state/annotations or metadata');
    p.expect(await (await files.readLocalFile(p.chineseOwner, keys[3])).text() === 'original Chinese source', 'Chinese original bytes were replaced on failure');
    p.expect(JSON.stringify(await p.opfsFiles()) === JSON.stringify(beforeFiles), 'Chinese overwrite failure leaked/deleted an OPFS file');
    state = await chinese.getLocalChineseState(p.chineseOwner, book.id);p.expect(state.annotations[0]?.note === annotation.note && state.position.chapter === 1 && state.position.paragraph === 2, 'Retained annotation or reading position changed');
    return {quotaHits: p.quotaHits, trueOpfsPointer: true, annotationsRetained: 1, allFourRowsUnchanged: true};
  }));

  await check('reading an original detects same-sized OPFS byte tampering rather than trusting its length', async () => page.evaluate(async () => {
    const {db, files} = window.__transightLocalDataTest, p = window.__localDataProbe, key = 'english:file:' + p.bookId, pointer = await db.localGet(p.englishOwner, key);
    p.expect(pointer?.kind === 'transight-opfs-v1', 'Tamper fixture requires a genuine OPFS pointer');
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('transight-local-files'), handle = await directory.getFileHandle(pointer.path), original = new Uint8Array(await (await handle.getFile()).arrayBuffer()), tampered = original.slice();tampered[0] ^= 1;
    let output = await handle.createWritable();await output.write(tampered);await output.close();
    p.expect((await handle.getFile()).size === pointer.size, 'Tamper fixture must keep exactly the original length');
    let failure;
    try {failure = await p.failed(() => files.readLocalFile(p.englishOwner, key));} finally {output = await handle.createWritable();await output.write(original);await output.close();}
    p.expect(failure && /缺失|不完整|校验/.test(failure.message), 'Same-sized modified bytes were silently accepted');
    p.expect(await (await files.readLocalFile(p.englishOwner, key)).text() === 'original English source', 'Restoring the synthetic bytes did not restore readability');
    return {sameLength: pointer.size, checksumMismatchRejected: true, originalRestored: true};
  }));

  await check('position tracked immediately before owner switch commits only to the original owner', async () => {
    await page.evaluate(async () => {
      const {english, mountShelf} = window.__transightLocalDataTest, p = window.__localDataProbe;
      p.progressBookA = p.book('shared-progress-book-' + p.id, 'Owner A book');p.progressBookB = {...p.progressBookA, title: 'Owner B book'};
      await english.saveLocalBook(p.ownerA, p.progressBookA);await english.saveLocalBook(p.ownerB, p.progressBookB);mountShelf(p.ownerA);
    });
    await page.waitForFunction(() => {const a = window.__transightLocalDataTest, p = window.__localDataProbe;return a.getShelfOwner() === p.ownerA && a.getShelf()?.access === 'ready';});
    await page.evaluate(() => {const a = window.__transightLocalDataTest, p = window.__localDataProbe;a.getShelf().trackPosition(p.progressBookA, {chapter: 1, page: 2});a.switchShelf(p.ownerB);});
    await page.waitForFunction(async () => {const a = window.__transightLocalDataTest, p = window.__localDataProbe, entry = await a.db.localGet(p.ownerA, 'english:entry:' + p.progressBookA.id);return a.getShelfOwner() === p.ownerB && a.getShelf()?.access === 'ready' && entry?.chapter === 1 && entry?.page === 2;});
    return page.evaluate(async () => {const a = window.__transightLocalDataTest, p = window.__localDataProbe, b = await a.db.localGet(p.ownerB, 'english:entry:' + p.progressBookB.id);p.expect(b.chapter === 0 && b.page === 0 && b.title === 'Owner B book', 'Owner switch retagged A progress as B');p.expect(a.positionJournal.pendingPositions(p.ownerA).length === 0, 'Committed A position retained a stale journal');return {ownerA: {chapter: 1, page: 2}, ownerB: {chapter: b.chapter, page: b.page}, journalCleared: true};});
  });

  await check('failed progress survives unmount in the journal and remount recovers A without modifying B', async () => {
    await page.evaluate(() => {const a = window.__transightLocalDataTest, p = window.__localDataProbe;a.switchShelf(p.ownerA);});
    await page.waitForFunction(() => {const a = window.__transightLocalDataTest, p = window.__localDataProbe;return a.getShelfOwner() === p.ownerA && a.getShelf()?.access === 'ready';});
    await page.evaluate(async () => {
      const a = window.__transightLocalDataTest, p = window.__localDataProbe;p.inject(p.ownerA, 'english:entry:' + p.progressBookA.id, true);a.getShelf().trackPosition(p.progressBookA, {chapter: 0, page: 2});
      p.expect(await a.getShelf().finishPending() === false, 'Failed progress incorrectly reported a successful save barrier');
      p.expect(a.positionJournal.pendingPositions(p.ownerA).some(draft => draft.bookId === p.progressBookA.id && draft.position.chapter === 0 && draft.position.page === 2), 'Failed progress was not journaled');a.unmountShelf();
    });
    await page.waitForFunction(() => window.__localDataProbe.quotaHits >= 2);
    await page.evaluate(async () => {
      const a = window.__transightLocalDataTest, p = window.__localDataProbe, old = await a.db.localGet(p.ownerA, 'english:entry:' + p.progressBookA.id);
      p.expect(old.chapter === 1 && old.page === 2, 'A failed unmount save changed its durable entry');p.expect(a.positionJournal.pendingPositions(p.ownerA).length === 1, 'Unmount lost the pending position journal');p.clear();a.mountShelf(p.ownerA);
    });
    await page.waitForFunction(async () => {const a = window.__transightLocalDataTest, p = window.__localDataProbe, entry = await a.db.localGet(p.ownerA, 'english:entry:' + p.progressBookA.id);return a.getShelf()?.access === 'ready' && entry?.chapter === 0 && entry?.page === 2 && a.positionJournal.pendingPositions(p.ownerA).length === 0;});
    return page.evaluate(async () => {const a = window.__transightLocalDataTest, p = window.__localDataProbe, b = await a.db.localGet(p.ownerB, 'english:entry:' + p.progressBookB.id);p.expect(b.chapter === 0 && b.page === 0, 'Recovering A journal changed B');a.unmountShelf();return {failedWritesObserved: p.quotaHits, recoveredAfterRemount: true, ownerBUnchanged: true, journalClearedAfterCommit: true};});
  });

  await check('research conversation attachments keep their own page and crop while sharing image bytes', async () => page.evaluate(async () => {
    const {db, readerSessions} = window.__transightLocalDataTest, p = window.__localDataProbe;
    const owner = 'synthetic-thread-images-' + p.id, id = 'paper-a';
    await db.localSet(owner, 'research:paper:' + id, {id});
    const first = {kind:'region', page:1, width:12, height:12, dataUrl:'data:image/png;base64,AA==', region:{x:.1,y:.2,width:.3,height:.4}};
    const second = {...first, page:2, region:{...first.region,x:.45}};
    const make = (id,imageSelection) => ({id,title:id,updatedAt:7,data:{question:id,messages:[],imageSelection}});
    const saved = {conversations:{activeId:'second',threads:[make('first',first),make('second',second),make('none',null)]}};
    await readerSessions.saveLocalReaderSession(owner,'research',id,id,saved);
    await readerSessions.flushLocalReaderSessions(owner);
    const raw = await db.localGet(owner,'research:session:' + id);
    const references = raw.value.conversations.threads.map(thread => thread.data.imageSelectionRef);
    p.expect(references[0].key === references[1].key && references[2] === undefined, 'Different chat sources duplicated or incorrectly inherited crop bytes');
    p.expect(!JSON.stringify(raw).includes('data:image/'), 'Conversation snapshots included inline image data');
    const loaded = await readerSessions.loadLocalReaderSession(owner,'research',id,id);
    const threads = loaded.conversations.threads;
    p.expect(loaded.conversations.activeId === 'second' && threads[0].data.imageSelection.page === 1, 'Cold loading moved an image between threads');
    p.expect(threads[1].data.imageSelection.page === 2 && threads[1].data.imageSelection.region.x === .45 && threads[1].data.imageSelection.dataUrl === first.dataUrl, 'Identical images lost their own original PDF locations');
    p.expect(!threads[2].data.imageSelection, 'A text-only conversation acquired a crop');
    return {threads:3, distinctImages:1, sourcePages:[1,2]};
  }));

  await check('reader-session flush retains already-settled failures until the same owner and paper genuinely save', async () => page.evaluate(async () => {
    const {db, readerSessions} = window.__transightLocalDataTest, p = window.__localDataProbe;
    p.expect(!!readerSessions?.flushLocalReaderSessions, 'Fixture is missing the real reader-session flush barrier');
    const owner = 'synthetic-session-a-' + p.id, other = 'synthetic-session-b-' + p.id, id = 'session-paper', sibling = 'another-paper', revision = 'synthetic-revision';
    await db.localSet(owner, 'chinese:state:' + id, {bookId: id});await db.localSet(owner, 'chinese:state:' + sibling, {bookId: sibling});await db.localSet(other, 'chinese:state:' + id, {bookId: id});
    p.inject(owner, 'chinese:session:' + id);
    let failure;try {failure = await p.failed(() => readerSessions.saveLocalReaderSession(owner, 'chinese', id, revision, {draft: 'unsaved A'}));} finally {p.clear();}
    p.expect(failure?.name === 'QuotaExceededError', 'Session failure injection was not reached');
    const settledFailure = await p.failed(() => readerSessions.flushLocalReaderSessions(owner));p.expect(settledFailure && /尚未保存/.test(settledFailure.message), 'Flush forgot a failure after its queue entry settled');
    await readerSessions.saveLocalReaderSession(other, 'chinese', id, revision, {draft: 'other owner'});await readerSessions.flushLocalReaderSessions(other);
    p.expect(await p.failed(() => readerSessions.flushLocalReaderSessions(owner)), 'Other owner success incorrectly cleared A failure');
    await readerSessions.saveLocalReaderSession(owner, 'chinese', sibling, revision, {draft: 'other paper'});
    p.expect(await p.failed(() => readerSessions.flushLocalReaderSessions(owner)), 'Other paper success incorrectly cleared the failed scope');
    await readerSessions.saveLocalReaderSession(owner, 'chinese', id, revision, {draft: 'successfully retried A'});await readerSessions.flushLocalReaderSessions(owner);await readerSessions.flushLocalReaderSessions();
    p.expect((await readerSessions.loadLocalReaderSession(owner, 'chinese', id, revision))?.draft === 'successfully retried A', 'Same-scope retry was not durable');
    return {settledFailureRemembered: true, otherOwnerCannotClear: true, otherPaperCannotClear: true, sameScopeRetryClears: true};
  }));

  await check('DiskRecords preserves a fully committed value when commit close acknowledges with a late error', async () => page.evaluate(async () => {
    const {DiskRecords} = window.__transightLocalDataTest, p = window.__localDataProbe, parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('synthetic-disk-' + p.id, {create: true}), records = await parent.getDirectoryHandle('records', {create: true}), payloads = await parent.getDirectoryHandle('files', {create: true});
    const key = 'notes:late-close', disk = new DiskRecords('synthetic-disk-' + p.id, records, payloads);
    await disk.mutate(key, () => ({text: 'old commit', attachment: new Blob(['old attachment'], {type: 'text/plain'})}));
    const createWritable = FileSystemFileHandle.prototype.createWritable;let faults = 0, committedBeforeFault = false;
    FileSystemFileHandle.prototype.createWritable = async function(...args) {
      const writable = await Reflect.apply(createWritable, this, args);
      if (!/^r-[a-f0-9-]{36}\.json$/.test(this.name) || faults) return writable;
      faults++;
      const writer = writable.getWriter();
      return new WritableStream({write(chunk) {return writer.write(chunk);}, async close() {await writer.close();writer.releaseLock();committedBeforeFault = true;throw new DOMException('Synthetic acknowledgement lost after commit close', 'UnknownError');}, async abort(reason) {try {await writer.abort(reason);} finally {try {writer.releaseLock();} catch {}}}});
    };
    try {await disk.mutate(key, () => ({text: 'new committed value', attachment: new Blob(['new attachment retained'], {type: 'text/plain'})}));}
    finally {FileSystemFileHandle.prototype.createWritable = createWritable;}
    p.expect(faults === 1 && committedBeforeFault, 'Fault did not occur after an actual OPFS commit close');
    const same = await disk.get(key), reopened = await new DiskRecords('synthetic-disk-' + p.id, records, payloads).get(key);
    p.expect(same.text === 'new committed value' && reopened.text === same.text, 'Acknowledgement loss discarded the committed record');
    p.expect(await same.attachment.text() === 'new attachment retained' && await reopened.attachment.text() === 'new attachment retained', 'Late commit error deleted the committed attachment');
    return {realOpfsCommitClosed: true, lateErrorInjected: faults, valueReadableOnFreshInstance: true, attachmentRetained: true};
  }));

  assert.equal(apiRequests, 0, 'Local data regressions must not request an account/model service');
  assert.deepEqual(pageErrors, []);
  await page.screenshot({path: path.join(out, 'isolated-local-data-regressions.png'), fullPage: true});
  writeReport({status: 'PASS', checks, apiRequests, pageErrors});
  console.log(JSON.stringify({status: 'PASS', passedChecks: checks.length, apiRequests, report: path.join(out, 'report.json')}));
} catch (error) {
  await page?.screenshot({path: path.join(out, 'failure.png'), fullPage: true}).catch(() => {});
  writeReport({status: 'FAIL', error: error instanceof Error ? error.message : String(error), apiRequests, pageErrors});
  throw error;
} finally {
  await page?.evaluate(() => {window.__localDataProbe?.restore();window.__transightLocalDataTest?.unmountShelf();}).catch(() => {});
  await browser?.close();
}
