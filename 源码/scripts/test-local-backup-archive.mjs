import assert from 'node:assert/strict';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE ||
  'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin = process.env.TRANSIGHT_TEST_ORIGIN || 'http://127.0.0.1:5173';
const browser = await chromium.launch({channel: 'msedge', headless: true});
try {
  const page = await browser.newPage();
  await page.goto(`${origin}/login`, {waitUntil: 'domcontentloaded'});
  const checks = await page.evaluate(async () => {
    const {archive, db, files, dictionaries, ocr, translations, visual, library, RESEARCH_OCR_ENGINE} =
      await import('/scripts/fixtures/backup-browser-modules.ts');
    const owner = 'test-streaming-archive-' + crypto.randomUUID();
    const target = owner + '-restored';
    const paper = 'pdf-' + '0'.repeat(64);
    const model = 'research-translation-v1:' + '1'.repeat(64);
    const pdf = new Blob([new Uint8Array(2 * 1024 * 1024).fill(42)], {type: 'application/pdf'});
    const dictionary = new File(['term,meaning\nbook,书\n'], 'words.csv', {type: 'text/csv'});
    await files.writeLocalFile(owner, 'research:file:' + paper, pdf);
    // Exercise adoption of a dictionary from the previous standalone browser database.
    const oldDictionary = await new Promise((resolve, reject) => {
      const request = indexedDB.open('transight-dictionaries', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('dictionaries', {keyPath: 'owner'});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const transaction = oldDictionary.transaction('dictionaries', 'readwrite');
        transaction.objectStore('dictionaries').put({owner, schema: 1, name: dictionary.name, type: dictionary.type,
          lastModified: dictionary.lastModified, size: dictionary.size, blob: dictionary});
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      oldDictionary.close();
    }
    await ocr.saveResearchOcrCache(owner, paper, {
      engine: RESEARCH_OCR_ENGINE,
      page: 1,
      region: {x: 0, y: 0, width: 1, height: 1},
      text: 'OCR result',
      words: [],
      confidence: 0.99,
      createdAt: Date.now(),
    });
    await translations.saveResearchTranslationCache(owner, paper, model, [{id: 'p1-b0-' + '1'.repeat(16), page: 1, index: 0,
      sourceHash: '1'.repeat(64), translation: 'Retained paid translation'}]);
    await visual.saveResearchDocumentCache(owner, paper, 'visual-model', [{page: 1, summary: 'Retained chart', hasVisuals: true}]);
    const inlineImage = 'data:image/png;base64,' + 'a'.repeat(170_000);
    await db.localSet(owner, 'notes:deep', {text: 'portable note', bytes: new Uint8Array([7, 8, 9]), inlineImage});
    await db.localSet(owner, 'preprocess:task:book', {status: 'completed', inFlight: undefined});
    await db.localSet(owner, 'preprocess:batch:book:paid', {scenes: [{text: 'Paid scene'}]});
    await db.localSet(owner, 'ai:profile:private', {apiKey: 'DO-NOT-EXPORT'});
    await db.localSet(owner, 'notes:final-note', {text: 'archive-payload-integrity-marker'});

    const output = [];
    const exported = await archive.writeLocalArchive(owner, new WritableStream({write: chunk => output.push(chunk)}));
    const zip = new File(output, 'archive.zip', {type: 'application/zip'});
    const index = await archive.inspectLocalArchive([zip]);
    if (index.formatVersion !== 3 || index.count !== 9 || zip.size !== exported.bytes) throw new Error('Unexpected streamed package index');
    const restored = await archive.restoreLocalArchive(target, [zip]);
    const savedPdf = await files.readLocalFile(target, 'research:file:' + paper);
    const savedNote = await db.localGet(target, 'notes:deep');
    const matches = {
      count: restored.imported === index.count,
      pdf: !!savedPdf && savedPdf.size === pdf.size && savedPdf.type === pdf.type && new Uint8Array(await savedPdf.slice(-1).arrayBuffer())[0] === 42,
      note: savedNote.text === 'portable note' && savedNote.bytes.join() === '7,8,9' && savedNote.inlineImage === inlineImage,
      dictionary: (await dictionaries.readSavedDictionary(target))?.name === 'words.csv',
      ocr: (await ocr.loadResearchOcrCache(target, paper))[0]?.text === 'OCR result',
      translation: (await translations.loadResearchTranslationCache(target, paper, model))[0]?.translation === 'Retained paid translation',
      visual: (await visual.loadResearchDocumentCache(target, paper, 'visual-model'))[0]?.summary === 'Retained chart',
      task: (await db.localGet(target, 'preprocess:task:book')).status === 'completed',
      result: (await db.localGet(target, 'preprocess:batch:book:paid')).scenes[0].text === 'Paid scene',
      private: await db.localGet(target, 'ai:profile:private') === undefined,
    };
    if (Object.values(matches).some(value => !value)) throw new Error('Archive restore did not preserve the correct records: ' + JSON.stringify(matches));

    // Use a real directory handle in the isolated profile. This simulates only the OS picker.
    const root = await navigator.storage.getDirectory();
    const parent = await root.getDirectoryHandle('qa-library-folders', {create: true});
    const originalPicker = window.showDirectoryPicker;
    window.showDirectoryPicker = async () => parent;
    let folder;
    try {
      folder = await library.prepareDiskLibraryImport();
    } finally {
      window.showDirectoryPicker = originalPicker;
    }
    try {
      const restoredToDisk = await archive.restoreLocalArchive(folder.id, [zip]);
      const actualFolder = await parent.getDirectoryHandle(folder.name);
      const privateFolder = await actualFolder.getDirectoryHandle('.transight');
      const storedRecords = await privateFolder.getDirectoryHandle('records');
      let durableRecords = 0;
      for await (const handle of storedRecords.values()) if (handle.kind === 'directory') durableRecords++;
      if (restoredToDisk.imported !== index.count || !durableRecords) throw new Error('Archive records did not reach the selected folder');
      const diskZip = [];
      await archive.writeLocalArchive(folder.id, new WritableStream({write: chunk => diskZip.push(chunk)}));
      const phoneWorkspace = owner + '-phone';
      await archive.restoreLocalArchive(phoneWorkspace, [new File(diskZip, 'from-folder.zip')]);
      if ((await files.readLocalFile(phoneWorkspace, 'research:file:' + paper))?.size !== pdf.size ||
        (await dictionaries.readSavedDictionary(phoneWorkspace))?.name !== 'words.csv' ||
        (await translations.loadResearchTranslationCache(phoneWorkspace, paper, model))[0]?.translation !== 'Retained paid translation') {
        throw new Error('Round trip from folder to browser lost archive contents');
      }
    } finally {
      await folder.discard();
    }

    const bytes = new Uint8Array(await zip.arrayBuffer());
    const marker = 'archive-payload-integrity-marker';
    const search = new TextEncoder().encode(marker);
    let markerOffset = -1;
    for (let index = bytes.length - search.length; index >= 0; index--) {
      if (bytes[index] === search[0] && search.every((value, offset) => bytes[index + offset] === value)) {
        markerOffset = index;
        break;
      }
    }
    if (markerOffset < 0) throw new Error('Integrity fixture was not found');
    bytes[markerOffset] ^= 1;
    const corrupt = new File([bytes], 'corrupt.zip');
    const staging = owner + '-failed';
    let rejected = false;
    try {await archive.restoreLocalArchive(staging, [corrupt]);} catch (error) {rejected = /校验失败/.test(error.message);}
    if (!rejected || (await db.localScanPage(staging, '', undefined, 1)).length ||
      (await db.localGet(target, 'notes:deep')).text !== 'portable note') throw new Error('Corrupt archive affected restored data');

    let aborted = false;
    let changed = false;
    let concurrentRejected = false;
    try {
      await archive.writeLocalArchive(owner, new WritableStream({async write() {
        if (!changed) {
          changed = true;
          await db.localSet(owner, 'notes:concurrent', {text: 'new note'});
        }
      }, abort() {aborted = true;}}));
    } catch (error) {concurrentRejected = /资料发生变化/.test(error.message);}
    if (!aborted || !concurrentRejected) throw new Error('Concurrent change was not detected');

    const legacy = await archive.exportLegacyLocalBackup(owner);
    const legacyIndex = await archive.inspectLocalArchive([new File([legacy], 'legacy.zip')]);
    if (legacyIndex.formatVersion !== 1) throw new Error('Legacy index is no longer recognized');
    const parts = [];
    for await (const part of archive.exportLocalBackupParts(owner, {partBytes: 1024 * 1024})) {
      parts.push(new File([part.blob], part.filename));
    }
    const volumeIndex = await archive.inspectLocalArchive(parts);
    if (parts.length < 2 || volumeIndex.formatVersion !== 2) throw new Error('Split backup index is no longer recognized');
    return {owner, records: restored.imported, bytes: zip.size, corruptRejected: rejected, concurrentRejected, splitVolumes: parts.length};
  });
  const {owner, ...result} = checks;
  const [download, saved] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(async workspace => (await import('/scripts/fixtures/backup-browser-modules.ts')).archive.exportLocalArchive(workspace, {save: 'download'}), owner),
  ]);
  assert.equal(saved.status, 'download-started');
  assert.equal(download.suggestedFilename(), saved.filename);
  assert.equal(await download.failure(), null);
  let actualBytes = 0;
  for await (const chunk of await download.createReadStream()) actualBytes += chunk.length;
  assert.equal(actualBytes, saved.bytes);
  assert.equal(result.records, 9);
  console.log('PASS streaming ZIP, downloaded bytes, folder round trip, OCR, dictionary, paid results and rollback', result);
} finally {
  await browser.close();
}

