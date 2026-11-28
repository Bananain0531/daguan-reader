import assert from 'node:assert/strict';
import {mkdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const nativeRoot = fileURLToPath(new URL('..', import.meta.url));
const sourceRoot = path.resolve(nativeRoot, '..').replaceAll('\\', '/');
const resultDir = path.join(nativeRoot, 'test-results', 'shelf-switch');
const modes = [
  {name: 'english', href: '/', selector: '.bookshelf.reading-shelf', prefix: 'english:entry:', query: 'Synthetic book', sort: 'title'},
  {name: 'chinese', href: '/chinese', selector: '.zh-shelf', prefix: 'chinese:state:', query: '合成书籍', sort: 'imported'},
  {name: 'research', href: '/research', selector: '.research-shelf', prefix: 'research:paper:', query: 'Synthetic paper', sort: 'recent'},
];
const dataModule = '/@fs/' + sourceRoot + '/lib/local-data/database.ts';
let server, browser;
const traces = [];
const external = [];
const errors = [];

try {
  server = await createServer({
    root: nativeRoot,
    configFile: path.join(nativeRoot, 'vite.config.ts'),
    server: {host: '127.0.0.1', port: 0, hmr: false},
    plugins: [{
      name: 'shelf-switch-synthetic-disk-latency',
      enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/lib/local-data/file-store.ts')) return source.replace(
          /(export async function hasLocalFiles[^\r\n]*\{)\r?\n/,
          "$1\n  await globalThis.__shelfDelayRead?.('research:file-check');\n",
        );
        if (!id.endsWith('/lib/local-data/database.ts')) return;
        return source.replace(
          /(export async function localList[^\r\n]*\{)\r?\n/,
          '$1\n  await globalThis.__shelfDelayRead?.(prefix);\n',
        );
      },
    }],
  });
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const playwrightModule = process.env.PLAYWRIGHT_MODULE ??
    'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const {chromium} = await import(playwrightModule.startsWith('file:') ? playwrightModule : pathToFileURL(playwrightModule));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({
    viewport: {width: 1366, height: 900},
    reducedMotion: 'reduce',
    ...(process.env.TRANSIGHT_TEST_RECORD_VIDEO ? {recordVideo: {dir: resultDir, size: {width: 1366, height: 900}}} : {}),
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && (url.origin !== origin || url.pathname.startsWith('/api/'))) {
      external.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(modes => {
    if(!localStorage.getItem('transight.open.library-selection'))localStorage.setItem('transight.open.library-selection','qa-shelf-local');
    const pending = new Map();
    window.__shelfProbe = {
      reads: [],
      frames: [],
      pause(prefix) {
        let resume;
        const promise = new Promise(resolve => {resume = resolve;});
        pending.set(prefix, {promise, resume});
      },
      resume(prefix) {
        pending.get(prefix)?.resume();
        pending.delete(prefix);
      },
      start(selector) {
        cancelAnimationFrame(this.raf);
        this.frames = [];
        const tick = () => {
          const shelf = document.querySelector(selector);
          const grid = shelf?.querySelector('.reading-shelf-grid');
          const shelfTop = shelf?.getBoundingClientRect().top;
          const card = grid && Array.from(grid.querySelectorAll('.reading-shelf-card')).find(item =>
            item.getBoundingClientRect().bottom > shelfTop,
          );
          this.frames.push({
            shelf: !!shelf,
            loading: !!shelf?.querySelector('.reading-shelf-placeholder-grid'),
            grid: !!grid,
            continue: !!shelf?.querySelector('.reading-shelf-continue'),
            tools: !!shelf?.querySelector('.reading-shelf-tools'),
            y: grid?.getBoundingClientRect().y ?? null,
            card: card?.dataset.bookId ?? null,
            cardY: card?.getBoundingClientRect().y ?? null,
            scrollTop: shelf?.scrollTop ?? null,
          });
          this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
      },
      stop() {
        cancelAnimationFrame(this.raf);
        return this.frames;
      },
    };
    window.__shelfDelayRead = prefix => {
      window.__shelfProbe.reads.push(prefix);
      return pending.get(prefix)?.promise;
    };
    const params = new URLSearchParams(location.search);
    const mode = modes.find(value => value.href === location.pathname);
    if (mode && params.has('cold')) window.__shelfProbe.pause(mode.prefix);
    if (mode && ['cold', 'book', 'paper'].some(key => params.has(key))) window.__shelfProbe.start(mode.selector);
  }, modes);

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.locator('.bookshelf .shelf-import').waitFor();
  assert.equal(await page.locator('.bookshelf .reading-shelf-card').count(), 0, 'a fresh library should start empty');
  assert.equal(await page.getByRole('button', {name: '原创示例', exact: true}).count(), 0);
  await mkdir(resultDir, {recursive: true});
  // Closing the picker with Escape must leave the preprocessing sheet open.
  await page.getByRole('button', {name: 'AI 深度预处理', exact: true}).click();
  const preparation = page.getByRole('dialog', {name: 'AI 深度预处理'});
  const shelfPicker = preparation.getByRole('combobox', {name: '预处理书架'});
  await shelfPicker.press('Space');
  await page.getByRole('option', {name: '中文书架', exact: true}).waitFor();
  await page.keyboard.press('Escape');
  await shelfPicker.waitFor();
  await shelfPicker.press('Space');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await preparation.getByRole('combobox', {name: '选择文献'}).waitFor();
  await page.keyboard.press('Escape');
  await preparation.waitFor({state: 'hidden'});
  const emptyGeometry = [];
  for (const width of [1366, 390]) {
    await page.setViewportSize({width, height: 900});
    await page.evaluate(mobile => {document.documentElement.toggleAttribute('data-mobile-layout', mobile);window.dispatchEvent(new Event('transight:mobile-layout-change'));}, width < 768);
    let baseline;
    for (const mode of modes) {
      const switcher = page.locator('nav[aria-label="阅读模式"] a[href="' + mode.href + '"]');
      if (await switcher.count()) await switcher.click();
      const shelf = page.locator(mode.selector);
      await shelf.locator('.shelf-import').waitFor();
      assert.equal(await page.locator('.app-brand').count(), 0);
      assert.equal(await shelf.locator('.reading-shelf-continue.is-empty').count(), 1);
      assert.equal(await shelf.locator('.reading-shelf-continue strong').innerText(), '当前书架为空');
      assert.equal(await shelf.locator('.reading-shelf-empty').count(),0);
      assert(await shelf.evaluate(el => el.scrollHeight <= el.clientHeight + 1), mode.name + ' empty shelf needlessly scrolls');
      const geometry = await shelf.evaluate(el => {
        const rect = selector => {
          const r = el.querySelector(selector).getBoundingClientRect();
          return {x:r.x,y:r.y,width:r.width,height:r.height};
        };
        return {
          header:rect('.reading-shelf-heading'),
          importButton:rect('.shelf-heading-import'),
          preprocessButton:el.querySelector('.preprocess-button') ? rect('.preprocess-button') : null,
          title:rect('.library-shelf-title'),
          tools:rect('.reading-shelf-tools'),
          empty:rect('.reading-shelf-continue'),
          add:rect('.shelf-import'),
          scrollHeight:el.scrollHeight,
        };
      });
      const {header, importButton, title} = geometry;
      assert(Math.abs(importButton.x + importButton.width - header.x - header.width) <= 1, 'Import aligns to the right edge');
      assert(importButton.x >= title.x + title.width && Math.abs(importButton.y + importButton.height / 2 - title.y - title.height / 2) <= 1,
        'Import and the shelf title share a row');
      if (width < 768) {
        const preprocess = geometry.preprocessButton;
        assert(preprocess && preprocess.x + preprocess.width <= importButton.x, 'Preprocessing precedes import');
        assert(Math.abs(preprocess.y + preprocess.height / 2 - importButton.y - importButton.height / 2) <= 1, 'Shelf actions share one row');
      }
      if (baseline) for (const key of ['tools','empty','add']) {
        for (const axis of ['x','y','width','height']) assert.ok(
          Math.abs(geometry[key][axis] - baseline[key][axis]) <= 1,
          mode.name + ' empty shelf differs at ' + width + ': ' + key + '.' + axis,
        );
      }
      else baseline = geometry;
      emptyGeometry.push({width,mode:mode.name,geometry});
      await page.screenshot({path:path.join(resultDir, 'empty-' + width + '-' + mode.name + '.png')});
    }
  }
  await page.setViewportSize({width:1366,height:900});
  await page.evaluate(() => {document.documentElement.removeAttribute('data-mobile-layout');window.dispatchEvent(new Event('transight:mobile-layout-change'));});
  await page.locator('nav[aria-label="阅读模式"] a[href="/"]').click();

  // Use real local storage with a fresh browser profile and synthetic data.
  const fixtures = await page.evaluate(async ({dataModule, sourceRoot}) => {
    const db = await import(dataModule);
    const english = await import('/@fs/' + sourceRoot + '/lib/local-data/library.ts');
    const chinese = await import('/@fs/' + sourceRoot + '/lib/local-data/chinese.ts');
    const research = await import('/@fs/' + sourceRoot + '/lib/research-storage.ts');
    const owner = db.activeLocalWorkspace();

    function pdf(index) {
      const stream = 'BT /F1 18 Tf 50 300 Td (Synthetic paper ' + index + ') Tj ET';
      const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
      ];
      let content = '%PDF-1.4\n';
      const offsets = [];
      for (const [i, object] of objects.entries()) {
        offsets.push(content.length);
        content += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
      }
      const xref = content.length;
      content += 'xref\n0 6\n0000000000 65535 f \n' +
        offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
        'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
      return new File([content], 'Synthetic paper ' + index + '.pdf', {type: 'application/pdf'});
    }

    let firstPaper, secondPaper;
    for (let index = 0; index < 15; index++) {
      const book = {
        id: 'synthetic-' + index, title: 'Synthetic book ' + index, author: 'Fixture', format: 'TXT',
        chapters: [{id: 'chapter-1', title: 'Chapter 1', paragraphs: ['An opening passage.', 'A second paragraph.']}],
      };
      const text = new Blob(['Chapter 1\nAn opening passage.\nA second paragraph.'], {type: 'text/plain'});
      await english.saveLocalBook(owner, book, text);
      const zhBook = {...book, id: 'zh-' + book.id, title: '合成书籍 ' + index};
      await chinese.saveLocalChineseBook(owner, zhBook, text);
      const paper = await research.importResearchPaper(owner, pdf(index));
      if (index === 1) secondPaper = paper.id;
      if (index === 0) {
        await english.saveLocalPosition(owner, book, {chapter: 0, page: 0});
        const state = await chinese.getLocalChineseState(owner, zhBook.id);
        await chinese.patchLocalChineseState(owner, zhBook.id, {
          contentRevision: state.contentRevision, expectedVersion: state.version,
          position: {chapter: 0, paragraph: 1, offset: 0},
        });
        await research.updateResearchPaper(owner, paper.id, {lastOpenedAt: Date.now(), page: 1});
        firstPaper = paper.id;
      }
    }
    const enEntries = await english.listLocalBooks(owner);
    const zhEntries = await chinese.listLocalChineseBooks(owner);
    if (enEntries.filter(entry=>entry.lastReadAt).length !== 1 || zhEntries.filter(entry=>entry.lastReadAt).length !== 1) throw new Error('Only opened/read books should have reading history');
    return {english: 'synthetic-0', chinese: 'zh-synthetic-0', research: firstPaper, secondPaper};
  }, {dataModule, sourceRoot});

  async function moveTo(mode) {
    await page.locator('nav[aria-label="阅读模式"] a[href="' + mode.href + '"]').click();
    await page.locator(mode.selector).waitFor();
  }

  async function sampleFrames(count) {
    await page.evaluate(async count => {
      for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
    }, count);
  }

  function checkFrames(mode, frames, expectedScroll) {
    const complete = frames.filter(frame => frame.grid && frame.card);
    assert.ok(complete.length >= 3, mode.name + ': not enough first-render frames');
    for (const frame of complete) {
      assert.ok(frame.tools && frame.continue, mode.name + ': partial shelf rendered');
      assert.equal(frame.card, complete[0].card, mode.name + ': first card unexpectedly changed');
      assert.ok(Math.abs(frame.scrollTop - expectedScroll) <= 1, mode.name + ': incorrect first-frame scroll ' + frame.scrollTop);
      assert.ok(Math.abs(frame.y - complete[0].y) <= 1, mode.name + ': grid moved after first visible frame');
      assert.ok(Math.abs(frame.cardY - complete[0].cardY) <= 1, mode.name + ': visible book moved after first visible frame');
    }
  }

  // Cold data is held behind a deterministic gate, not a fixed timeout.
  for (const mode of modes) {
    await page.goto(origin + mode.href + '?cold=1');
    await page.locator(mode.selector + ' .reading-shelf-placeholder-grid').waitFor();
    await page.waitForFunction(prefix => window.__shelfProbe.reads.includes(prefix), mode.prefix);
    await sampleFrames(6);
    if (mode.name === 'research') await page.evaluate(() => window.__shelfProbe.pause('research:file-check'));
    await page.evaluate(prefix => window.__shelfProbe.resume(prefix), mode.prefix);
    await page.locator(mode.selector + ' .reading-shelf-card').first().waitFor();
    if (mode.name === 'research') {
      const original=page.locator(mode.selector+' [data-book-id="'+fixtures.research+'"]');
      await page.waitForFunction(()=>window.__shelfProbe.reads.includes('research:file-check'));
      assert.equal(await original.locator('.reading-shelf-open').isEnabled(),true,'PDF lookup blocked the shelf');
      assert.equal(await original.locator('.reading-shelf-position span').first().getAttribute('title'),'PDF 文献');
      await page.evaluate(()=>window.__shelfProbe.resume('research:file-check'));
      await original.locator('.reading-shelf-position [title="PDF 保存在本机"]').waitFor();
    } else {
      const prefix = mode.name === 'chinese' ? 'zh-' : '';
      assert.equal(await page.locator(mode.selector + ' .reading-shelf-continue strong').textContent(),
        mode.name === 'chinese' ? '合成书籍 0' : 'Synthetic book 0');
      assert.equal(await page.locator(mode.selector + ' [data-book-id="' + prefix + 'synthetic-1"] .reading-shelf-detail strong').textContent(), '开始阅读');
      assert.equal(await page.locator(mode.selector + ' [data-book-id="' + prefix + 'synthetic-0"] .reading-shelf-detail strong').textContent(), '继续阅读');
    }
    await sampleFrames(8);
    const frames = await page.evaluate(() => window.__shelfProbe.stop());
    assert.ok(frames.some(frame => frame.loading && !frame.grid), mode.name + ': cold shelf rendered an incomplete grid');
    checkFrames(mode, frames, 0);
    traces.push({kind: 'cold', mode: mode.name, frames});
  }

  async function rememberScroll(mode, top) {
    const shelf = page.locator(mode.selector);
    await shelf.locator('.reading-shelf-card').first().waitFor();
    await shelf.evaluate((element, top) => {element.scrollTop = top;}, top);
    await sampleFrames(3);
    return shelf.evaluate(element => element.scrollTop);
  }

  const scroll = {};
  for (const [width, skin] of [[1366, '青山渡'], [780, '西街花信']]) {
    await page.setViewportSize({width, height: 900});
    await page.getByRole('button', {name: '阅读设置', exact: true}).click();
    await page.getByRole('tab', {name: '外观', exact: true}).click();
    await page.locator('.reading-skins-disclosure summary').click();
    const skinButton = page.getByRole('button', {name: skin});
    await skinButton.click();
    await skinButton.and(page.locator('[aria-pressed="true"]')).waitFor();
    await page.keyboard.press('Escape');

    scroll[width] = {};
    for (const [index, mode] of modes.entries()) {
      await moveTo(mode);
      const shelf = page.locator(mode.selector);
      await shelf.locator('.reading-shelf-tools input:not([type="checkbox"])').fill(mode.query);
      await shelf.locator('.reading-shelf-tools select').selectOption(mode.sort);
      scroll[width][mode.name] = await rememberScroll(mode, 470 + index * 140);
      assert.ok(scroll[width][mode.name] > 0, mode.name + ': fixture does not overflow');
    }

    for (let i = 0; i < 15; i++) {
      const mode = modes[i % modes.length];
      const count = await page.evaluate(({selector, prefix}) => {
        window.__shelfProbe.pause(prefix);
        window.__shelfProbe.start(selector);
        return window.__shelfProbe.reads.filter(value => value === prefix).length;
      }, mode);
      await moveTo(mode);
      assert.equal(await page.evaluate(prefix => window.__shelfProbe.reads.filter(value => value === prefix).length, mode.prefix), count,
        mode.name + ' reread the full shelf on a clean mode switch');
      await sampleFrames(6);
      const shelf = page.locator(mode.selector);
      assert.equal(await shelf.locator('.reading-shelf-placeholder-grid').count(), 0, 'warm snapshot should be immediate');
      assert.equal(await shelf.locator('.reading-shelf-tools input:not([type="checkbox"])').inputValue(), mode.query);
      assert.equal(await shelf.locator('.reading-shelf-tools select').inputValue(), mode.sort);
      await page.evaluate(prefix => window.__shelfProbe.resume(prefix), mode.prefix);
      await sampleFrames(7);
      const frames = await page.evaluate(() => window.__shelfProbe.stop());
      checkFrames(mode, frames, scroll[width][mode.name]);
      traces.push({kind: 'warm', width, skin, switch: i + 1, mode: mode.name, frames});
    }
  }

  // Visit another paper, return to its shelf, then switch modes. The next
  // warm library frame must already know the new continue-reading target.
  const researchMode = modes[2];
  const nextPaper = page.locator('.research-shelf [data-book-id="' + fixtures.secondPaper + '"] button').first();
  await nextPaper.click();
  await page.locator('.research-workspace .research-return-library').click();
  await moveTo(modes[0]);
  await page.evaluate(prefix => window.__shelfProbe.pause(prefix), researchMode.prefix);
  await moveTo(researchMode);
  assert.equal(await page.locator('.research-shelf .reading-shelf-continue strong').textContent(), 'Synthetic paper 1');
  // Rapidly leave while refresh is blocked, then release it after the old view
  // unmounts. The stale request cannot replace the active Chinese snapshot.
  await moveTo(modes[1]);
  await page.evaluate(prefix => window.__shelfProbe.resume(prefix), researchMode.prefix);
  await sampleFrames(6);
  assert.equal(await page.locator('.zh-shelf .reading-shelf-tools input:not([type="checkbox"])').inputValue(), modes[1].query);
  assert.equal(await page.locator('.research-shelf').count(), 0);

  for (const mode of modes) {
    const param = mode.name === 'research' ? 'paper' : 'book';
    const href = mode.href + '?' + param + '=' + encodeURIComponent(fixtures[mode.name]);
    await page.goto(origin + href);
    const viewer = mode.name === 'research' ? '.research-workspace .research-return-library'
      : mode.name === 'chinese' ? '.zh-reader-toolbar' : '.book-reader-toolbar';
    await page.locator(viewer).waitFor();
    const frames = await page.evaluate(() => window.__shelfProbe.stop());
    assert.ok(frames.length > 0 && frames.every(frame => !frame.shelf), mode.name + ': flashed a shelf on a direct reading link');
    traces.push({kind: 'direct', mode: mode.name, frames});
  }

  // Exercise a larger library in the same isolated browser. Populate metadata
  // as one import and publish once, just like an archive merge.
  await page.setViewportSize({width:1366,height:900});
  await page.goto(origin);
  await page.locator('.bookshelf .reading-shelf-card').first().waitFor();
  await page.evaluate(async ({dataModule, fixtures}) => {
    const db = await import(dataModule);
    const owner = db.activeLocalWorkspace();
    const prefixes = [
      ['english:entry:', fixtures.english], ['chinese:entry:', fixtures.chinese],
      ['chinese:state:', fixtures.chinese], ['research:paper:', fixtures.research],
    ];
    const templates = await Promise.all(prefixes.map(([prefix,id])=>db.localGet(owner,prefix+id)));
    const store = await db.openLocalDatabase();
    await new Promise((resolve,reject) => {
      const tx = store.transaction('records','readwrite');
      for (let i=0;i<220;i++) {
        for (const [index,[prefix]] of prefixes.entries()) {
          const id = prefix==='research:paper:' ? 'pdf-'+(i+1).toString(16).padStart(64,'0') : 'perf-'+i;
          const value = {...templates[index],...(prefix==='chinese:state:'?{bookId:id}:{id}),title:'Library benchmark '+i,updatedAt:i};
          const key = prefix+id;
          tx.objectStore('records').put({id:owner+'\0'+key,workspace:owner,key,value});
        }
      }
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
    db.announceLocalArchiveMerge(owner);
  }, {dataModule,fixtures});
  for (const mode of modes) {
    if (!await page.locator(mode.selector).count()) await moveTo(mode);
    const shelf = page.locator(mode.selector);
    await shelf.locator('.reading-shelf-more').waitFor({state:'attached'});
    const count = await shelf.locator('.reading-shelf-card').count();
    assert.ok(count>=24&&count<=48,mode.name+' mounted too many cards on the first screen: '+count);
    if (mode.name==='research') await shelf.locator('.reading-shelf-position [title*="原文件缺失"]').first().waitFor();
  }
  const timings=[];
  for (let i=0;i<30;i++) {
    const mode=modes[i%modes.length];
    const duration=await page.evaluate(({href,selector})=>new Promise((resolve,reject)=>{
      const link=document.querySelector('nav[aria-label="阅读模式"] a[href="'+href+'"]');
      const start=performance.now();
      link.click();
      const poll=()=>{
        const shelf=document.querySelector(selector);
        if(shelf?.querySelector('.reading-shelf-card button:not([disabled])') && shelf.querySelector('.reading-shelf-more')) {
          // Wait through one painted frame after the target is actionable.
          requestAnimationFrame(()=>resolve(performance.now()-start));
        } else if(performance.now()-start>3000)reject(new Error('Shelf was not actionable'));
        else requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }),mode);
    timings.push({mode:mode.name,ms:Math.round(duration)});
  }
  const sorted=timings.map(row=>row.ms).sort((a,b)=>a-b);
  const perf={booksPerMode:235,measurements:timings,p50:sorted[14],p95:sorted[28],max:sorted[29]};
  console.log('Large shelf warm switches '+JSON.stringify(perf));

  // A write on an inactive shelf should update only the changed book. Confirm
  // both insertion and deletion without scanning that shelf or reloading.
  const inactive=modes[0];
  const scanCount=()=>page.evaluate(prefix=>window.__shelfProbe.reads.filter(value=>value===prefix).length,inactive.prefix);
  const scansBefore=await scanCount();
  await page.evaluate(async dataModule=>{
    const db=await import(dataModule),owner=db.activeLocalWorkspace();
    const copy=await db.localGet(owner,'english:entry:perf-1');
    await db.localSet(owner,'english:entry:targeted-update',{...copy,id:'targeted-update',title:'Updated while inactive',updatedAt:Date.now()+5000});
  },dataModule);
  await moveTo(inactive);
  await page.locator('.bookshelf [data-book-id="targeted-update"]').waitFor();
  await moveTo(modes[1]);
  await page.evaluate(async dataModule=>{
    const db=await import(dataModule);
    await db.localDelete(db.activeLocalWorkspace(),'english:entry:targeted-update');
  },dataModule);
  await moveTo(inactive);
  await page.locator('.bookshelf [data-book-id="targeted-update"]').waitFor({state:'detached'});
  assert.equal(await scanCount(),scansBefore,'Changing one book forced a full shelf scan');

  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  await mkdir(resultDir, {recursive: true});
  await writeFile(path.join(resultDir, 'frames.json'), JSON.stringify({scroll, traces, emptyGeometry, perf}, null, 2));
  const video = page.video();
  await context.close();
  if (video) {
    await video.saveAs(path.join(resultDir, 'switches.webm'));
    await video.delete();
  }
  await rm(path.join(resultDir, 'failure.json'), {force: true});
  console.log('PASS 30 cached mode switches, three cold shelves and direct links, and latest reading on a rapid switch.');
} catch (error) {
  await mkdir(resultDir, {recursive: true});
  await writeFile(path.join(resultDir, 'failure.json'), JSON.stringify({error: error.message, external, errors, traces}, null, 2));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
}
