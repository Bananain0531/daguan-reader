import assert from 'node:assert/strict';
import {build} from 'vite';
import {mkdir, writeFile} from 'node:fs/promises';
import {zipSync} from 'fflate';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE ||
  'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const [compiled] = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    lib: {entry: 'scripts/fixtures/backup-browser-modules.ts', name: 'BackupFixture', formats: ['iife']},
  },
  plugins: [{
    name: 'test-worker-fallback',
    enforce: 'pre',
    resolveId(id) {return id.endsWith('?worker') ? '\0test-worker-fallback' : null;},
    load(id) {
      return id === '\0test-worker-fallback'
        ? 'export default class { constructor() { throw Error("use main thread hash fallback") } }'
        : null;
    },
  }],
});
const fixture = compiled.output.find(item => item.type === 'chunk' && item.isEntry).code;
const origin = 'http://127.0.0.1:18134';
const makeMobileFixture = process.argv.includes('--mobile-fixture');
const makeFixture = process.argv.includes('--fixture') || makeMobileFixture;
const testLargeMerge = process.argv.includes('--large-merge');
const oldZip = zipSync({'manifest.json': new TextEncoder().encode('{"format":"transight-local","version":3,"records":[]}')});
const browser = await chromium.launch({channel: 'msedge', headless: true});
try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.request().url() === origin + '/'
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html><title>资料包测试</title>'})
    : route.abort());
  await page.goto(origin + '/');
  await page.addScriptTag({content: fixture});
  const result = await page.evaluate(async ({oldBytes, makeFixture, testLargeMerge}) => {
    const {archive, zip, db, files, dictionaries, ocr, translations, visual, library, english, chinese, ai, sessions, research, saveResearchGuide, RESEARCH_OCR_ENGINE} = globalThis.BackupFixture;
    const check = (condition, label) => {if (!condition) throw Error(label);};
    const rejected = async (action, pattern) => {
      try { await action(); }
      catch (error) {check(pattern.test(error.message), 'Unexpected rejection: ' + error.message);return;}
      throw Error('Expected rejection');
    };
    const owner = 'test-archive-' + crypto.randomUUID();
    const exportTo = async workspace => {
      const chunks = [];
      const result = await archive.writeLocalArchive(workspace, new WritableStream({write: chunk => chunks.push(chunk)}));
      return [new File(chunks, 'Transight-Open.zip'), result];
    };

    const now = Date.now();
    // A minimal valid one-page PDF for the cross-platform fixture.
    function fixturePdf() {
      const contents = 'BT /F1 12 Tf 24 72 Td (document quote chart) Tj ET\n';
      const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length ' + contents.length + ' >>\nstream\n' + contents + 'endstream',
      ];
      let source = '%PDF-1.4\n';
      const offsets = ['0000000000 65535 f \n'];
      for (const [index, object] of objects.entries()) {
        offsets.push(String(source.length).padStart(10, '0') + ' 00000 n \n');
        source += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
      }
      const xref = source.length;
      return source + 'xref\n0 6\n' + offsets.join('') + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    }
    const pdf = new Blob([makeFixture ? fixturePdf() : new Uint8Array(2 * 1024 * 1024).fill(42)], {type: 'application/pdf'});
    const hash = async blob => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const paper = 'pdf-' + await hash(pdf);
    const model = 'research-translation-v1:' + '1'.repeat(64);
    await files.writeLocalFile(owner, 'research:file:' + paper, pdf);
    await db.localSet(owner, 'research:paper:' + paper, {
      id: paper, name: 'Synthetic.pdf', title: 'Synthetic', page: 1, pageCount: 1, size: pdf.size,
      createdAt: now, updatedAt: now, revision: 1, noteVersions: {note: 1}, highlightVersions: {hl: 1, blank:1},
      notes: [{id: 'note', page: 1, color:'yellow', quote: 'document quote', content: 'research note', createdAt: now}],
      highlights: [{id: 'hl', color: 'pink', quote: 'chart', note:'Chart interpretation', createdAt: now,
        segments: [{page: 1, text: 'chart', rects: [{x: .2, y: .3, width: .1, height: .04}]}]},
        {id:'blank', color:'blue', quote:'caption', createdAt:now, segments:[{page:1,text:'caption',rects:[{x:.2,y:.4,width:.1,height:.04}]}]}],
    });
    const books = {
      id: 'english-book', title: 'Sample', author: 'Test', format: 'TXT',
      chapters: [{id: 'chapter-1', title: 'Section', paragraphs: ['Book for reading.']}],
    };
    const guideKey = 'research:guide:' + paper;
    const figure = {id:'p1-1', kind:'figure', label:'Fig. 1', caption:'Synthetic chart', page:1,
      region:{x:.1, y:.2, width:.45, height:.25}, references:[{page:1,text:'See Fig. 1'}],
      thumbnail:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ipuoAAAAASUVORK5CYII='};
    const indexOnly = {version:1, pageCount:1, scannedPages:[], hasText:true, overview:null, figures:[figure]};
    const completed = {...indexOnly, visionPages:[1], pageEvidence:[{page:1,summary:'Joint observations from the page image and text',hasVisuals:true}],
      overviewIncludesPageEvidence:true, figures:[{...figure,id:'vision-1-1',caption:'Chart located by vision'}],
      overview:{title:'Test guide', answer:'Result from the original paper', sections:[], citedPages:[1], scope:'第 1 页'}};
    const writeGuide = (workspace, guide) => saveResearchGuide(workspace, paper, guide, new AbortController().signal);
    await writeGuide(owner, indexOnly);
    await english.saveLocalBook(owner, books, new File(['Book for reading.'], 'book.txt'));
    const zh = await chinese.saveLocalChineseBook(owner, {
      ...books, id: 'chinese-book', chapters: [{...books.chapters[0], paragraphs: ['读书测试。']}],
    }, new File(['读书测试。'], 'book-zh.txt'));
    const zhState = await chinese.getLocalChineseState(owner, zh.book.id);
    await chinese.patchLocalChineseState(owner, zh.book.id, {contentRevision: zhState.contentRevision,
      position: {chapter: 0, paragraph: 0, offset: 2},
      annotations: [{id: 'zh-note', kind: 'note', contentRevision: zhState.contentRevision,
        range: {start: {chapter: 0, paragraph: 0, offset: 0}, end: {chapter: 0, paragraph: 0, offset: 2}, text: '读书'},
        color: 'green', note: '本地笔记', createdAt: now, updatedAt: now}],
    });
    const anchor = {start: {chapter: 0, paragraph: 0, offset: 0}, end: {chapter: 0, paragraph: 0, offset: 4}};
    await db.localSet(owner, 'favorites:word', {
      id: 'word', bookId: books.id, kind: 'word', bookTitle: books.title, chapterTitle: 'Section',
      text: 'Book', meaning: '书', context: 'Book for reading.', anchor, createdAt: now, available: true, details: {},
    });
    await dictionaries.saveDictionary(owner, new File(['term,meaning\nbook,书\n'], 'words.csv', {type: 'text/csv'}));
    await ocr.saveResearchOcrCache(owner, paper, {
      engine: RESEARCH_OCR_ENGINE, page: 1, region: {x: 0, y: 0, width: 1, height: 1}, text: 'OCR result',
      words: [], confidence: .99, createdAt: now,
    });
    await translations.saveResearchTranslationCache(owner, paper, model, [{
      id: 'p1-b0-' + '1'.repeat(16), page: 1, index: 0, sourceHash: '1'.repeat(64), translation: 'Retained translation',
    }]);
    await visual.saveResearchDocumentCache(owner, paper, 'visual-model', [{page: 1, summary: 'Retained chart', hasVisuals: true}]);
    const inlineImage = 'data:image/png;base64,' + (makeFixture
      ? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ipuoAAAAASUVORK5CYII='
      : 'a'.repeat(170_000));
    const sessionImage = {page: 1, dataUrl: inlineImage, width: 1, height: 1,
      region: {x: 0, y: 0, width: 1, height: 1}, kind: 'page'};
    await sessions.saveLocalReaderSession(owner, 'research', paper, paper, {
      text: 'draft', imageSelection: sessionImage, imageMemory: [sessionImage],
    });
    await db.localSet(owner, 'notes:deep', {text: 'portable note', bytes: new Uint8Array([7, 8, 9]), inlineImage});
    await db.localSet(owner, 'notes:final-note', {text: 'archive-payload-integrity-marker'});
    await db.localSet(owner, 'preprocess:task:' + books.id, {status: 'running', runId: 'machine-local'});
    await db.localSet(owner, 'preferences:skin', {version: 1, skin: 'forest', shelfMotion: false});
    await db.localSet(owner, 'ai:profile:private', {apiKey: 'DO-NOT-EXPORT'});

    await db.localSet(owner, 'ai:settings', {...ai.defaultAISettings, model:'deepseek-v4-pro', thinking:true});
    const attemptId = crypto.randomUUID(), ledgerKey = 'ai:ledger:' + attemptId;
    await db.localSet(owner, ledgerKey, {
      entryId: attemptId, attemptId, logicalTaskId: crypto.randomUUID(), deviceId: crypto.randomUUID(),
      supplier: 'deepseek', requestedModel: 'deepseek-v4-pro', returnedModel: null, task: 'reading',
      startedAt: now, finishedAt: null, status: 'pending', requestId: null, usage: null,
      usageSource: 'unknown', price: {currency: 'USD', version: 'test', tier: 'unconfirmed', rates: null}, estimate: null,
    });
    const [file, exported] = await exportTo(owner);
    const index = await archive.inspectLocalArchive([file]);
    check(index.formatVersion === 1 && index.schemaVersion === 1 && file.size === exported.bytes, 'New ZIP64 index');
    const target = owner + '-restored';
    const restored = await archive.restoreLocalArchive(target, [file]);
    const savedPdf = await files.readLocalFile(target, 'research:file:' + paper);
    const savedNote = await db.localGet(target, 'notes:deep');
    const restoredZh = await chinese.getLocalChineseState(target, zh.book.id);
    const restoredPaper = await db.localGet(target, 'research:paper:' + paper);
    check(restored.imported === index.count, 'Record count');
    check(savedPdf.size === pdf.size && savedPdf.type === pdf.type && await hash(savedPdf) === await hash(pdf), 'PDF bytes');
    check(savedNote.text === 'portable note' && savedNote.bytes.join() === '7,8,9' && savedNote.inlineImage === inlineImage, 'Nested data');
    check((await dictionaries.readSavedDictionary(target))?.name === 'words.csv', 'Dictionary');
    check((await ocr.loadResearchOcrCache(target, paper))[0]?.text === 'OCR result', 'OCR cache');
    check((await translations.loadResearchTranslationCache(target, paper, model))[0]?.translation === 'Retained translation', 'Translation');
    check((await visual.loadResearchDocumentCache(target, paper, 'visual-model'))[0]?.summary === 'Retained chart', 'Chart cache');
    const restoredGuide = await db.localGet(target, guideKey);
    check(restoredGuide.figures[0].thumbnail === figure.thumbnail && restoredGuide.figures[0].references[0].page === 1, 'Figure index and portable thumbnail');
    const otherId = 'pdf-' + 'f'.repeat(64);
    const source = new Map([['research:paper:'+otherId, {...restoredPaper, id:otherId}], ['research:file:'+otherId,pdf], ['research:guide:'+otherId,completed]]);
    const mapped = await globalThis.BackupFixture.planArchiveMerge({keys:async()=>[],get:async()=>undefined},source);
    check(mapped.changes.get(guideKey)?.overview.answer === completed.overview.answer && !mapped.changes.has('research:guide:'+otherId), 'Index must follow the digest of its original PDF');
    check((await db.localGet(target, 'preprocess:task:' + books.id)).status === 'paused', 'Restored task is paused');
    check(await db.localGet(target, 'ai:profile:private') === undefined && !(await file.text()).includes('DO-NOT-EXPORT'), 'Credential exclusion');
    const restoredAI = await db.localGet(target, 'ai:settings');
    check(restoredAI.model === 'deepseek-flash' && restoredAI.thinking, 'Former Pro settings migrate to Flash and preserve thinking mode');
    const importedLedger = await db.localGet(target, ledgerKey);
    check(importedLedger.requestedModel === 'deepseek-v4-pro' && importedLedger.status === 'unknown' && importedLedger.estimate === null && importedLedger.attemptId === attemptId,
      'A live ledger attempt must import once as unknown');
    check((await db.localGet(target, 'preferences:skin')).skin === 'forest', 'Appearance');
    check((await db.localGet(target, 'favorites:word')).anchor.end.offset === 4, 'Favorite anchor');
    check(restoredZh.annotations[0].range.text === '读书' && restoredZh.position.offset === 2, 'Chinese note and position');
    check(restoredPaper.highlights[0].segments[0].rects[0].x === .2 && restoredPaper.notes[0].content === 'research note', 'PDF highlight and note');

    const root = await navigator.storage.getDirectory();
    const parent = await root.getDirectoryHandle('qa-open-library-folders', {create: true});
    const folder = await library.prepareDiskLibraryImport(parent);
    try {
      await folder.activate();
      const importCancellation = new AbortController();
      await rejected(() => archive.mergeLocalArchive(folder.id, [file], {
        signal: importCancellation.signal,
        onProgress: message => {
          if (message.startsWith('已暂存')) importCancellation.abort(new DOMException('cancel staged merge', 'AbortError'));
        },
      }), /cancel staged merge/);
      check(!(await db.localScanPage(folder.id, '', undefined, 1)).length, 'Cancelled staged merge exposed data');
      await archive.mergeLocalArchive(folder.id, [file]);
      const mergedSession = await sessions.loadLocalReaderSession(folder.id, 'research', paper, paper);
      check(mergedSession?.imageSelection?.dataUrl === sessionImage.dataUrl &&
        mergedSession.imageMemory.length === 1 && mergedSession.imageMemory[0].dataUrl === sessionImage.dataUrl, 'Merged research image references');
      const [roundTrip] = await exportTo(folder.id);
      const to = owner + '-from-disk';
      await archive.restoreLocalArchive(to, [roundTrip]);
      check((await files.readLocalFile(to, 'research:file:' + paper))?.size === pdf.size, 'Folder round trip');
      check((await db.localGet(to, 'favorites:word')).text === 'Book', 'Folder round trip favorite');
      const foldPaper = await db.localGet(folder.id, 'research:paper:' + paper);
      check(foldPaper.highlights[0].note === 'Chart interpretation', 'PDF highlight lost its commentary');
      await db.localSet(folder.id, 'research:paper:' + paper, {...foldPaper, notes: foldPaper.notes.map(({color, ...note}) => note),
        highlights: foldPaper.highlights.map(mark => mark.id === 'blank' ? {...mark, note:''} : mark)});
      const foldBook = await db.localGet(folder.id, 'chinese:state:' + zh.book.id);
      await db.localSet(folder.id, 'chinese:state:' + zh.book.id, {...foldBook, annotations: foldBook.annotations.map(note => ({...note, color:'yellow'}))});
      const duplicate = await archive.mergeLocalArchive(folder.id, [file]);
      check(duplicate.written === 0, 'Duplicate imported a second time');
      await writeGuide(owner, {...indexOnly,visionPages:[1],overview:{...completed.overview,answer:'Older text-only result'}});
      await writeGuide(owner, completed);
      check((await sessions.loadLocalReaderSession(to, 'research', paper, paper))?.imageMemory[0].dataUrl === sessionImage.dataUrl, 'Exported research image references');
      await english.saveLocalPosition(owner, books, {chapter: 0, page: 0, paragraph: 0, offset: 7, pageCount: 1});
      await chinese.patchLocalChineseState(owner, zh.book.id, {contentRevision: zhState.contentRevision, position: {chapter: 0, paragraph: 0, offset: 3}});
      const readMarkers = {
        english: (await db.localGet(owner, 'english:entry:' + books.id)).lastReadAt,
        chinese: (await chinese.getLocalChineseState(owner, zh.book.id)).lastReadAt,
      };
      check(readMarkers.english > 0 && readMarkers.chinese > 0, 'Reading history marker was not recorded');
      await english.saveLocalBook(owner, books);
      await chinese.saveLocalChineseBook(owner, zh.book);
      check((await db.localGet(owner, 'english:entry:' + books.id)).lastReadAt === readMarkers.english, 'Reimport lost English reading history');
      check((await chinese.getLocalChineseState(owner, zh.book.id)).lastReadAt === readMarkers.chinese, 'Reimport lost Chinese reading history');
      const changedPaper = {...restoredPaper, relativeTop: .67, notes: restoredPaper.notes.map(note => ({...note, content: 'edited note'}))};
      await db.localSet(owner, 'research:paper:' + paper, changedPaper);
      const missingBlock = {id:'p1-b1-' + '2'.repeat(16),page:1,index:1,sourceHash:'2'.repeat(64),translation:'Finished on the second device'};
      await translations.saveResearchTranslationCache(owner,paper,model,[missingBlock]);
      await translations.saveResearchTranslationEmptyPages(owner,paper,[1,2]);
      await translations.saveResearchTranslationEmptyPages(folder.id,paper,[1,3]);
      const taskKey = 'preprocess:task:' + books.id, revision = 'test-revision';
      const batchKey = 'preprocess:batch:' + revision + ':test:batch-1';
      const task = {bookId:books.id,shelf:'english',spec:'test',revision,total:1,completed:0,status:'failed'};
      await db.localSet(folder.id,taskKey,task);
      await db.localSet(folder.id,batchKey,{revision,status:'failed',scenes:[]});
      await db.localSet(owner,taskKey,{...task,completed:1,status:'completed'});
      await db.localSet(owner,batchKey,{revision,status:'complete',scenes:[{id:'retained-scene'}]});
      const [changedFile] = await exportTo(owner);
      await archive.mergeLocalArchive(folder.id, [changedFile]);
      check((await db.localGet(folder.id,taskKey)).status === 'completed' &&
        (await db.localGet(folder.id,batchKey)).scenes[0].id === 'retained-scene','Completed preprocessed content did not upgrade a failed run on the other device');
      const mergedBlocks = await translations.loadResearchTranslationCache(folder.id,paper,model);
      check(mergedBlocks.length === 2 && mergedBlocks.some(block=>block.translation === missingBlock.translation),'ZIP merge lost new translations on a partially translated page');
      check((await translations.loadResearchTranslationEmptyPages(folder.id,paper)).join() === '1,2,3','ZIP merge lost confirmed empty pages');
      const upgraded = await db.localGet(folder.id,guideKey);
      check(upgraded.overview.answer === completed.overview.answer && upgraded.figures[0].id === 'vision-1-1' &&
        upgraded.visionPages.join() === '1' && upgraded.overviewIncludesPageEvidence && upgraded.pageEvidence[0].summary === completed.pageEvidence[0].summary, 'Joint page evidence and overview upgrade a previous index during ZIP import');
      await archive.mergeLocalArchive(folder.id, [file]);
      for (const workspace of [owner, folder.id]) {
        check((await writeGuide(workspace,indexOnly)).overview?.answer === completed.overview.answer, 'Late scan replaced completed guide');
        const other = {...completed, overview:{...completed.overview, answer:'Different overview'}};
        check((await writeGuide(workspace,other)).overview.answer === completed.overview.answer, 'Existing complete overview replaced');
      }
      check((await db.localGet(folder.id, 'research:paper:' + paper)).notes.length === 2, 'Concurrent notes lost');
      check((await db.localGet(folder.id, 'english:entry:' + books.id)).offset === undefined, 'Default merge replaced English progress');
      check((await chinese.getLocalChineseState(folder.id, zh.book.id)).position.offset === 2, 'Default merge replaced Chinese progress');
      check((await db.localGet(folder.id, 'research:paper:' + paper)).relativeTop === undefined, 'Default merge replaced PDF progress');
      check((await archive.mergeLocalArchive(folder.id, [changedFile])).written === 0, 'Conflict imported repeatedly');
      await archive.mergeLocalArchive(folder.id, [changedFile], {progress: 'import'});
      check((await db.localGet(folder.id, 'english:entry:' + books.id)).offset === 7, 'English anchor was not imported');
      check((await db.localGet(folder.id, 'english:entry:' + books.id)).lastReadAt === readMarkers.english, 'English reading history was not imported');
      check((await chinese.getLocalChineseState(folder.id, zh.book.id)).position.offset === 3, 'Chinese anchor was not imported');
      check((await chinese.getLocalChineseState(folder.id, zh.book.id)).lastReadAt === readMarkers.chinese, 'Chinese reading history was not imported');
      check((await db.localGet(folder.id, 'research:paper:' + paper)).relativeTop === .67, 'PDF position was not imported');
      check((await archive.mergeLocalArchive(folder.id, [changedFile], {progress: 'import'})).written === 0, 'Progress import should be idempotent');
      if (testLargeMerge) {
        const fileHandle = await root.getFileHandle('large-metadata.zip', {create: true});
        const writer = await zip.openArchiveWriter(await fileHandle.createWritable());
        const manifest = {format: 'transight-local-open', formatVersion: 1, schemaVersion: 1,
          textOffsets: 'utf16', createdAt: now, records: [], attachments: []};
        const body = new Blob(['"' + 'x'.repeat(29 * 1024 * 1024) + '"']);
        for (let index = 0; index < 9; index++) {
          const entry = await writer.add('records/' + index + '.json', new Blob([JSON.stringify({kind: 'text', index})]));
          manifest.records.push({key: 'notes:large-' + index, binary: false, entry});
          manifest.attachments.push(await writer.add('attachments/' + index + '.bin', body));
        }
        const {sha256} = await writer.add('manifest.json', new Blob([JSON.stringify(manifest)]));
        await writer.add('manifest.sha256', new Blob([sha256]));
        const bytes = await writer.close();
        check(bytes > 256 * 1024 * 1024, 'Large fixture must exceed the former metadata cap');
        const large = await fileHandle.getFile();
        check((await archive.mergeLocalArchive(folder.id, [large])).written === 9, 'Large merge failed');
        check((await db.localGet(folder.id, 'notes:large-8')).length === body.size - 2, 'Large record was truncated');
      }
      for (const workspace of [to, folder.id]) {
        const metadata=await db.localGet(workspace,'research:paper:'+paper);
        await rejected(()=>research.removeLocalResearchPaper(workspace,paper,metadata.revision+1),/更新/);
        check(!!await db.localGet(workspace,guideKey),'Revision conflict removed guide');
        await research.removeLocalResearchPaper(workspace,paper,metadata.revision);
        check(await db.localGet(workspace,guideKey) === undefined && await files.readLocalFile(workspace,'research:file:'+paper) === undefined,'Deleting paper did not remove PDF and guide');
        await rejected(()=>writeGuide(workspace,indexOnly),/移除/);
      }
    } finally { await folder.discard(); }

    // Same content can have different local book and chapter IDs after a folder merge.
    const chatFolder = await library.prepareDiskLibraryImport(parent);
    try {
      await chatFolder.activate();
      const localOwner = chatFolder.id;
      const localBook = {...books, id: 'local:english', chapters: books.chapters.map(chapter => ({...chapter, id: 'local-chapter'}))};
      await english.saveLocalBook(localOwner, localBook, new File(['Book for reading.'], 'local.txt'));
      const localZh = await chinese.saveLocalChineseBook(localOwner, {...zh.book, id:'local-chinese'}, new File(['读书测试。'], 'local-zh.txt'));
      await db.localSet(localOwner, 'research:paper:' + paper, restoredPaper);
      await files.writeLocalFile(localOwner, 'research:file:' + paper, pdf);
      const keyFor = book => 'conversation:plot:' + book.id + ':' + globalThis.BackupFixture.workspaceBookRevision(book);
      const thread = (id, draft, data = {}) => ({id, title: draft, updatedAt: now, data:{draft, ...data}});
      const localChats = {activeId:'active-local', threads:[thread('active-local','本机草稿'), thread('both','本机修改'), thread('blank-a','')]};
      const incomingChats = {activeId:'both', threads:[thread('both','另一设备的修改'), thread('other','新会话'), thread('blank-b','')]};
      const staleKey = 'conversation:plot:' + books.id + ':99-deadbeef';
      const incomingKeys = [keyFor(books), 'chinese:session:' + zh.book.id, 'research:session:' + paper];
      const destinationKeys = [keyFor(localBook), 'chinese:session:' + localZh.book.id, incomingKeys[2]];
      const localZhState = await chinese.getLocalChineseState(localOwner, localZh.book.id);
      await db.localSet(target, incomingKeys[0], incomingChats);
      await db.localSet(target, staleKey, localChats);
      await sessions.saveLocalReaderSession(target,'chinese',zh.book.id,zhState.contentRevision,{activeTool:'imported', conversations:incomingChats});
      const importedResearch = {...incomingChats, threads:[incomingChats.threads[0], thread('other','新会话',{imageSelection:sessionImage}), incomingChats.threads[2]]};
      await sessions.saveLocalReaderSession(target,'research',paper,paper,{activeTool:'imported', conversations:importedResearch});
      await db.localSet(localOwner, destinationKeys[0], localChats);
      await sessions.saveLocalReaderSession(localOwner,'chinese',localZh.book.id,localZhState.contentRevision,{activeTool:'local', conversations:localChats});
      await sessions.saveLocalReaderSession(localOwner,'research',paper,paper,{activeTool:'local', conversations:localChats});
      const [chatZip] = await exportTo(target);
      const fresh = owner + '-fresh-chats';
      await archive.restoreLocalArchive(fresh,[chatZip]);
      for (const [index,key] of incomingKeys.entries()) {
        const record = await db.localGet(fresh,key);
        const store = index ? record?.value?.conversations : record;
        check(store?.activeId === 'both' && store.threads.length === 3,'Fresh ZIP lost conversations: ' + key);
      }
      await archive.mergeLocalArchive(localOwner,[chatZip]);
      for (const [index,key] of destinationKeys.entries()) {
        const record = await db.localGet(localOwner,key);
        const store = index ? record?.value?.conversations : record;
        check(!index || record?.value?.activeTool === 'local','Imported chats overwrote local tool state: ' + key);
        check(store?.activeId === 'active-local' && store.threads.length === 6 && store.threads.some(t=>t.id==='blank-a') && store.threads.some(t=>t.id==='blank-b'),'Active chat or distinct threads lost: ' + key);
        check(store.threads.find(t=>t.id==='both')?.title === '本机修改' &&
          store.threads.some(t=>t.id.startsWith('imported-') && t.title === '另一设备的修改'),'Forked conversation lost: ' + key);
      }
      check(!await db.localGet(localOwner,incomingKeys[0]) && !await db.localGet(localOwner,staleKey),'Unmapped English conversations leaked into the target');
      const researchChat = await sessions.loadLocalReaderSession(localOwner,'research',paper,paper);
      check(researchChat.conversations.threads.find(t=>t.id==='other')?.data.imageSelection?.dataUrl === sessionImage.dataUrl,'Merged chat image could not be read');
      check((await archive.mergeLocalArchive(localOwner,[chatZip])).written === 0,'Re-import duplicated conversation records');
    } finally {await chatFolder.discard();}

    const corrupted = new Uint8Array(await file.arrayBuffer());
    const marker = new TextEncoder().encode('archive-payload-integrity-marker');
    const offset = corrupted.findIndex((byte, index) => byte === marker[0] && marker.every((value, pos) => corrupted[index + pos] === value));
    check(offset >= 0, 'Payload marker');
    corrupted[offset] ^= 1;
    const staging = owner + '-failed';
    await rejected(() => archive.restoreLocalArchive(staging, [new File([corrupted], 'damaged.zip')]), /校验失败/);
    check(!(await db.localScanPage(staging, '', undefined, 1)).length, 'Failed import left records');
    await rejected(() => archive.inspectLocalArchive([new File([new Uint8Array(oldBytes)], 'old.zip')]), /旧版资料包/);
    await rejected(() => archive.inspectLocalArchive([file, file]), /一个新版/);

    async function policyFixture(key) {
      const chunks = [];
      const writer = await zip.openArchiveWriter(new WritableStream({write: chunk => chunks.push(chunk)}));
      const entry = await writer.add('records/0.json', new Blob(['{"kind":"object","entries":[["text","portable"]]}']));
      const manifest = new Blob([JSON.stringify({format: 'transight-local-open', formatVersion: 1, schemaVersion: 1,
        textOffsets: 'utf16', createdAt: now, records: [{key, entry, binary: false}], attachments: []})]);
      const {sha256} = await writer.add('manifest.json', manifest);
      await writer.add('manifest.sha256', new Blob([sha256]));
      await writer.close();
      return new File(chunks, 'policy.zip');
    }
    const valid = await policyFixture('notes:control');
    await archive.restoreLocalArchive(staging, [valid]);
    check((await db.localGet(staging, 'notes:control')).text === 'portable', 'Valid namespace fixture rejected');
    const privateArchive = await policyFixture('ai:profile:private');
    await rejected(() => archive.inspectLocalArchive([privateArchive]), /无效的记录/);
    const orphan = await policyFixture(guideKey);
    await rejected(() => archive.inspectLocalArchive([orphan]), /文献原始 PDF/);
    await rejected(()=>writeGuide(owner,{...indexOnly, figures:[{...figure, thumbnail:'javascript:void(0)'}]}),/Invalid|invalid/);
    await rejected(()=>writeGuide(owner,{...indexOnly, figures:[{...figure, page:2}]}),/页码/);
    await rejected(()=>writeGuide(owner,{...indexOnly,visionPages:[2]}),/页码/);
    await rejected(()=>writeGuide(owner,{...indexOnly,visionPages:[1,1]}),/重复/);
    await rejected(()=>writeGuide(owner,{...indexOnly, pageCount:2}),/页数不符/);

    const cancelledTarget = owner + '-cancelled';
    const cancellation = new AbortController();
    await rejected(() => archive.restoreLocalArchive(cancelledTarget, [file], {
      signal: cancellation.signal,
      onProgress: () => cancellation.abort(new DOMException('cancel import', 'AbortError')),
    }), /cancel import/);
    check(!(await db.localScanPage(cancelledTarget, '', undefined, 1)).length, 'Cancelled import left records');

    const incomplete = owner + '-missing-original';
    await english.saveLocalBook(incomplete, books);
    await rejected(() => exportTo(incomplete), /书籍原文件或阅读记录缺失/);
    const unsafe = await zip.openArchiveWriter(new WritableStream());
    try {await rejected(() => unsafe.add('../records/0.bin', new Blob()), /条目名称无效/);}
    finally {await unsafe.abort(new Error('test complete'));}

    let aborted = false;
    let changed = false;
    await rejected(() => archive.writeLocalArchive(owner, new WritableStream({async write() {
      if (changed) return;
      changed = true;
      await db.localSet(owner, 'notes:concurrent', {text: 'new note'});
    }, abort() {aborted = true;}})), /资料发生变化/);
    check(aborted, 'Concurrent write left a completed export');
    return {records: restored.imported, bytes: file.size, diskRoundTrip: true, conflictPreserved: true,
      conversationRoundTrip: true, conversationMerge: true, cancelledMergeProtected: true, researchImagesRetained: true, progressChoice: true, largeMerge: testLargeMerge,
      malformedRejected: true, legacyRejected: true, privateRecordsExcluded: true,
      portableFixture: makeFixture ? Array.from(new Uint8Array(await file.arrayBuffer())) : undefined};
  }, {oldBytes: Array.from(oldZip), makeFixture, testLargeMerge});
  if (result.portableFixture) {
    const fixturePath = makeMobileFixture
      ? new URL('../native-app/test-results/mobile-data/Transight-Mobile-Roundtrip.zip', import.meta.url)
      : new URL('./fixtures/transight-open-v1.zip', import.meta.url);
    if (makeMobileFixture) await mkdir(new URL('./', fixturePath), {recursive: true});
    await writeFile(fixturePath, new Uint8Array(result.portableFixture));
    delete result.portableFixture;
  }
  assert.ok(result.records > 15);
  console.log('PASS ZIP64 portable library and validation', result);
} finally {
  await browser.close();
}
