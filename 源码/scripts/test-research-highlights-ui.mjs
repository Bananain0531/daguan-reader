import {restoreResearchAuth,waitResearchShelf,showResearchAssistant,openResearchLibraryPaper} from './research-ui-support.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes, createHash} from 'node:crypto';
import ts from 'typescript';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Highlight tests only run against a local preview.');
const output = path.resolve('tmp/research-highlights-ui');fs.mkdirSync(output, {recursive: true});
const checks = [], failures = [], errors = [], remoteRequests = [], paidCalls = [];
let page;

function makePDF(objects, infoId) {
  const chunks = [Buffer.from('%PDF-1.4\n')], offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    chunks.push(Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(objects[index]), Buffer.from('\nendobj\n'));
  }
  const xref = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Root 1 0 R /Size ${objects.length + 1}${infoId ? ` /Info ${infoId} 0 R` : ''} >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(chunks);
}
function nativeFixture() {
  const title = 'QA_persistent_highlights', objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'], pageIds = [];
  for (let number = 1; number <= 3; number++) {
    const id = objects.length + 1;pageIds.push(id);
    const lines = ['Alpha observation compares control and treatment groups.', 'Beta evidence supports careful reading of the research.', 'Gamma conclusion connects the methods and visible data.', 'Delta discussion explains limitations and future context.'];
    const commands = `BT /F1 20 Tf 50 735 Td (${title} - Page ${number}) Tj /F1 13 Tf 0 -55 Td ${lines.map((line, i) => `${i ? '0 -35 Td ' : ''}(Page ${number}: ${line}) Tj`).join(' ')} ET\n`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`, `<< /Length ${Buffer.byteLength(commands)} >>\nstream\n${commands}endstream`);
  }
  objects[1] = `<< /Type /Pages /Count 3 /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`;
  objects.push(`<< /Title (${title}) /Producer (Transight local QA) >>`);
  return {name: title + '.pdf', mimeType: 'application/pdf', buffer: makePDF(objects, objects.length)};
}
const native = nativeFixture();fs.writeFileSync(path.join(output, native.name), native.buffer);
const paperId = createHash('sha256').update(native.buffer).digest('hex');
async function check(name, run) {
  try {await run();checks.push(name);console.log('PASS: ' + name);}
  catch (error) {failures.push({name, error: error.stack});console.error('FAIL: ' + name + ' — ' + error.message);await page?.screenshot({path: path.join(output, `failure-${failures.length}.png`), fullPage: true}).catch(() => {});}
}
async function settled(number, ocr = false) {
  await page.waitForFunction(({number, ocr}) => {
    const host = document.querySelector('.rpv-page'), layer = host?.querySelector('.rpv-text-layer');
    return host?.getAttribute('aria-busy') === 'false' && layer?.getAttribute('aria-label') === `论文第 ${number} 页可选文字` && (ocr ? host.querySelectorAll('.rpv-ocr-text-layer span').length > 3 : layer.querySelectorAll('span').length > 3);
  }, {number, ocr}, {timeout: 45000});
  await page.waitForFunction(() => !/正在准备全文搜索|正在建立文字索引/.test(document.querySelector('.rpv-footer')?.textContent || ''), null, {timeout: 45000});
}
async function go(number) {
  const input = page.getByLabel('论文页码', {exact: true});await input.fill(String(number));await input.press('Enter');await settled(number);
}
/** All selection events are genuine mouse drags; no DOM Range is injected. */
async function dragNative(word) {
  await showResearchAssistant(page);
  await page.getByRole('tab', {name: '选文', exact: true}).click();
  const span = page.locator('.rpv-text-layer span').filter({hasText: word}).first();await span.scrollIntoViewIfNeeded();
  const box = await span.boundingBox();assert.ok(box && box.width > 100 && box.height > 8);
  await page.mouse.move(box.x + 1, box.y + box.height / 2);await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, {steps: 18});await page.mouse.up();
  await page.waitForFunction(word => document.querySelector('.research-assistant')?.textContent.includes(word) && !!window.getSelection()?.toString().trim(), word, {timeout: 10000});
  const selected = await page.evaluate(() => window.getSelection().toString().replace(/\s+/g, ' ').trim());assert.ok(selected.includes(word), selected);
  return selected;
}
async function stored(id = 'pdf-' + paperId) {
  return page.evaluate(id => new Promise((resolve, reject) => {
    const open = indexedDB.open('transight-research');open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('papers'), request = tx.objectStore('papers').getAll();
      request.onsuccess = () => resolve(request.result.find(paper => paper.id === id));request.onerror = () => reject(request.error);tx.oncomplete = () => db.close();
    };
  }), id);
}
async function waitSaved(count, id = 'pdf-' + paperId) {
  for (let attempt = 0; attempt < 100; attempt++) {const record = await stored(id);if (record?.highlights?.length === count) return record;await page.waitForTimeout(50);}
  throw Error(`Expected ${count} saved highlights.`);
}
async function overlay(id) {
  await page.waitForFunction(id => !!document.querySelector(`.rpv-saved-highlights [data-highlight-id="${id}"]`), id, {timeout: 10000});
  return page.evaluate(id => {
    const layer = document.querySelector('.rpv-saved-highlights'), parent = layer.getBoundingClientRect();
    return [...layer.querySelectorAll(`[data-highlight-id="${id}"]`)].map(node => {
      const box = node.getBoundingClientRect();return {x: (box.x - parent.x) / parent.width, y: (box.y - parent.y) / parent.height, width: box.width / parent.width, height: box.height / parent.height, pixels: box.width * box.height, color: getComputedStyle(node).backgroundColor};
    });
  }, id);
}
function sameGeometry(actual, expected) {
  assert.equal(actual.length, expected.length);
  for (let index = 0; index < actual.length; index++) for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[index][key] - expected[index][key]) < .003, `${key} moved after scaling: ${actual[index][key]} vs ${expected[index][key]}`);
}
async function saveSelection(color, expectedCount, id) {
  await chooseColor(color);
  await page.getByRole('button', {name: '高亮选文', exact: true}).click();return waitSaved(expectedCount, id);
}
async function chooseColor(color) {
  await page.getByRole('button', {name: '选择高亮颜色', exact: true}).click();
  await page.getByRole('button', {name: `${{yellow: '黄', green: '绿', blue: '蓝', pink: '粉'}[color]}色高亮`, exact: true}).click();
  await page.getByRole('button', {name: '黄色高亮', exact: true}).waitFor({state: 'hidden'});
}
async function highlightsTab() {await showResearchAssistant(page);await page.getByRole('tab', {name: /笔记/}).click();}

const browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
try {
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, deviceScaleFactor: 1});
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (/^https?:/.test(url.protocol) && url.origin !== origin) {remoteRequests.push(url.origin);return route.abort();}
    if (url.pathname === '/__highlight-ocr-cache.mjs') {
      const body = ts.transpileModule(fs.readFileSync('lib/research-ocr-cache.ts', 'utf8'), {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText.replace("'./research-ocr'", "'/__highlight-ocr-lib.mjs'");
      return route.fulfill({contentType: 'text/javascript', body});
    }
    if (url.pathname === '/__highlight-ocr-lib.mjs') return route.fulfill({contentType: 'text/javascript', body: ts.transpileModule(fs.readFileSync('lib/research-ocr.ts', 'utf8'), {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText});
    if (route.request().method() === 'POST' && /^\/api\/(research|analysis|chat)/.test(url.pathname)) {paidCalls.push(url.pathname);return route.abort();}
    return route.continue();
  });
  page = await context.newPage();page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/login', {waitUntil: 'domcontentloaded'});
  if(!await restoreResearchAuth(context)){
  const username = 'rhl_' + Date.now().toString(36) + '_' + randomBytes(3).toString('hex');
  const registered = await context.request.post(origin + '/api/auth/sign-up/username', {headers: {Origin: origin}, data: {username, password: 'QA-' + randomBytes(20).toString('hex')}});
  assert.ok(registered.ok(), `Local QA account creation failed (${registered.status()}).`);
  }
  await page.goto(origin + '/research', {waitUntil: 'domcontentloaded'});await waitResearchShelf(page);
  await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles(native);await settled(1);
  let initial, cross;
  await check('PDF controls share one toolbar row on desktop and remain available in mobile tools', async () => {
    try {
      for (const viewport of [{width: 1395, height: 884}, {width: 1280, height: 800}, {width: 390, height: 844}]) {
        await page.setViewportSize(viewport);await page.waitForTimeout(250);await settled(1);
        if(viewport.width<768)await page.locator('.rpv-more-tools summary').click();
        const metrics = await page.evaluate(() => {
          const toolbar = document.querySelector('.rpv-toolbar');if (!toolbar) throw Error('PDF toolbar is missing.');
          const labels = ['识别本页文字', '框选识别', '框选图表', '高亮选文', '选择高亮颜色', '搜索论文文字'];
          const buttons = [...document.querySelectorAll('button')];
          const controls = labels.map(label => {
            const button = buttons.find(node => (node.getAttribute('aria-label') === label || node.textContent.trim() === label)&&node.getBoundingClientRect().width>0);if (!button) throw Error('Missing visible toolbar control: ' + label);
            const box = button.getBoundingClientRect();return {label, sameToolbar: button.closest('.rpv-toolbar') === toolbar, y: box.y + box.height / 2, width: box.width, height: box.height};
          });
          const box = toolbar.getBoundingClientRect(), assistant = document.querySelector('.research-assistant');
          return {controls, independentImageRows: document.querySelectorAll('.rpv-viewer > .rpv-image-tools').length,
            sidebarHighlights: [...(assistant?.querySelectorAll('button') || [])].filter(node => /^(高亮选文|更新高亮|已高亮|选择高亮颜色)$/.test(node.getAttribute('aria-label') || node.textContent.trim())).length,
            documentWidth: document.documentElement.scrollWidth, viewport: innerWidth, toolbarLeft: box.left, toolbarRight: box.right,
            scrollWidth: toolbar.scrollWidth, clientWidth: toolbar.clientWidth, overflowX: getComputedStyle(toolbar).overflowX};
        });
        assert.ok(metrics.controls.every(control => control.sameToolbar && control.width > 0 && control.height > 0), JSON.stringify(metrics));
        assert.equal(metrics.independentImageRows, 0, 'The former second image-tools row remains outside the toolbar.');assert.equal(metrics.sidebarHighlights, 0, 'Highlight actions remain duplicated in the right assistant.');
        if (viewport.width > 900) assert.ok(Math.max(...metrics.controls.map(control => control.y)) - Math.min(...metrics.controls.map(control => control.y)) <= 3, 'Desktop tools are wrapping to different rows: ' + JSON.stringify(metrics));
        assert.ok(metrics.documentWidth <= viewport.width + 2, 'The entire page overflows horizontally: ' + JSON.stringify(metrics));
        assert.ok(metrics.toolbarLeft >= -1 && metrics.toolbarRight <= viewport.width + 1, 'Toolbar container extends outside the viewport: ' + JSON.stringify(metrics));
        assert.ok(metrics.scrollWidth<=metrics.clientWidth+2,'The toolbar must fit or collect actions in its tools menu.');
        await page.screenshot({path: path.join(output, `toolbar-${viewport.width}.png`), fullPage: true});
        if(viewport.width<768)await page.locator('.rpv-more-tools summary').click();
      }
    } finally {await page.setViewportSize({width: 1440, height: 1000});await settled(1);}
  });
  await check('real mouse selections save four distinct colors with normalized PDF geometry', async () => {
    for (const [index, color] of ['yellow', 'green', 'blue', 'pink'].entries()) {
      const quote = await dragNative(['Alpha', 'Beta', 'Gamma', 'Delta'][index]);const record = await saveSelection(color, index + 1);
      const found = record.highlights.find(highlight => highlight.quote === quote);assert.ok(found);assert.equal(found.color, color);assert.deepEqual(found.segments.map(segment => segment.page), [1]);
      assert.ok(found.segments[0].rects.length > 0);assert.ok((await overlay(found.id)).every(rect => rect.pixels > 1));
    }
    initial = (await stored()).highlights;assert.equal(new Set(initial.map(highlight => highlight.color)).size, 4);
    await page.screenshot({path: path.join(output, 'four-colors.png'), fullPage: true});
  });
  await check('recoloring an existing selection updates the same highlight without duplicates', async () => {
    const quote = await dragNative('Alpha'), original = initial.find(highlight => highlight.quote === quote);assert.ok(original);
    await chooseColor('green');await page.getByRole('button', {name: '更新高亮', exact: true}).click();
    for (let attempt = 0; attempt < 100; attempt++) {if ((await stored()).highlights.find(highlight => highlight.id === original.id)?.color === 'green') break;await page.waitForTimeout(50);}
    const record = await stored(), updated = record.highlights.find(highlight => highlight.id === original.id);
    assert.equal(record.highlights.length, 4);assert.equal(updated.color, 'green');assert.equal(updated.createdAt, original.createdAt);assert.deepEqual(updated.segments, original.segments);
    await page.waitForFunction(id => document.querySelector(`.rpv-saved-highlights [data-highlight-id="${id}"]`)?.getAttribute('data-color') === 'green', original.id);
    initial = record.highlights;
  });
  await check('finishing an older save preserves a newer mouse selection', async () => {
    const quote = await dragNative('Alpha'), record = await stored(), original = record.highlights.find(highlight => highlight.quote === quote);assert.ok(original);
    // Hold a real IndexedDB transaction ahead of the save; do not stub storage
    // or replace the browser's selection API. The UI can keep accepting drags.
    await page.evaluate(({owner, id}) => new Promise((resolve, reject) => {
      const open = indexedDB.open('transight-research');open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction('papers', 'readwrite'), store = tx.objectStore('papers'), started = Date.now();window.__releaseHighlightTestLock = false;
        const keepAlive = () => {const read = store.get([owner, id]);read.onsuccess = () => {if (!window.__releaseHighlightTestLock && Date.now() - started < 15000) keepAlive();};};
        tx.oncomplete = () => db.close();tx.onabort = () => db.close();keepAlive();resolve();
      };
    }), {owner: record.owner, id: record.id});
    try {
      await chooseColor('pink');await page.getByRole('button', {name: '更新高亮', exact: true}).click();
      await page.waitForFunction(() => document.querySelector('.research-save-status')?.textContent.includes('正在保存'));
      const newer = await dragNative('Beta');await page.evaluate(() => {window.__releaseHighlightTestLock = true;});
      await page.waitForFunction(() => !document.querySelector('.research-save-status')?.textContent.includes('正在保存'), null, {timeout: 10000});
      assert.equal(await page.evaluate(() => window.getSelection().toString().replace(/\s+/g, ' ').trim()), newer, 'The old save cleared a later text selection.');
      assert.ok((await page.locator('.research-selected blockquote').innerText()).includes('Beta'));
      const updated = await stored();assert.equal(updated.highlights.length, 4);assert.equal(updated.highlights.find(highlight => highlight.id === original.id).color, 'pink');initial = updated.highlights;
    } finally {await page.evaluate(() => {window.__releaseHighlightTestLock = true;});}
  });
  await check('saved highlights survive page navigation, scaling and reload at the same page coordinates', async () => {
    assert.ok(initial?.length === 4);const id = initial[0].id, before = await overlay(id);
    await go(2);assert.equal(await page.locator('.rpv-saved-highlights [data-highlight-id]').count(), 0);await go(1);sameGeometry(await overlay(id), before);
    await page.getByRole('button', {name: '放大论文', exact: true}).click();await settled(1);sameGeometry(await overlay(id), before);
    await page.reload({waitUntil: 'domcontentloaded'});await settled(1);sameGeometry(await overlay(id), before);assert.deepEqual((await stored()).highlights, initial);
    await highlightsTab();assert.equal(await page.getByRole('button', {name: '删除这条高亮', exact: true}).count(), 4);
    await page.screenshot({path: path.join(output, 'restored-highlights.png'), fullPage: true});
  });
  await check('one cross-page highlight persists both page 2 and page 3 and locates each source', async () => {
    await go(2);const first = await dragNative('Alpha');await page.getByRole('button', {name: '跨页接续选文', exact: true}).click();
    await go(3);const second = await dragNative('Beta');await page.getByRole('button', {name: '加入选文', exact: true}).click();await page.getByRole('button', {name: '结束接续', exact: true}).click();
    const record = await saveSelection('green', 5);cross = record.highlights.find(highlight => highlight.segments.length === 2);assert.ok(cross);assert.deepEqual(cross.segments.map(segment => segment.page), [2, 3]);assert.ok(cross.quote.includes(first) && cross.quote.includes(second));
    await overlay(cross.id);await go(2);await overlay(cross.id);await page.reload({waitUntil: 'domcontentloaded'});await settled(2);await overlay(cross.id);
    await highlightsTab();const item = page.locator('.research-highlight').filter({hasText: first}).filter({hasText: second});assert.equal(await item.count(), 1);
    await item.getByRole('button', {name: '第 3 页', exact: true}).click();await settled(3);await overlay(cross.id);
    await item.getByRole('button', {name: '第 2 页', exact: true}).click();await settled(2);await overlay(cross.id);
    await page.screenshot({path: path.join(output, 'cross-page-highlight.png'), fullPage: true});
  });
  await check('Markdown export includes highlight text, colors and cross-page references', async () => {
    await highlightsTab();const downloadReady = page.waitForEvent('download');await page.getByRole('button', {name: '导出 Markdown', exact: true}).click();
    const download = await downloadReady, destination = path.join(output, 'highlights-export.md');await download.saveAs(destination);const content = fs.readFileSync(destination, 'utf8');
    assert.match(content, /## 高亮 · 第 2、3 页 · 绿色/);assert.match(content, /## 高亮 · 第 1 页 · 粉色/);
    for (const segment of cross.segments) assert.ok(content.includes(segment.text));
    for (const highlight of initial) assert.ok(content.includes(highlight.quote));
  });
  await check('reimporting the same PDF preserves highlights and deletion persists after reload', async () => {
    const before = (await stored()).highlights;await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles({...native, name: 'renamed-identical-highlight-fixture.pdf'});await settled(2);assert.deepEqual((await stored()).highlights, before);
    await highlightsTab();const item = page.locator('.research-highlight').filter({hasText: cross.quote.split('\n')[0]});await item.getByRole('button', {name: '删除这条高亮', exact: true}).click();await waitSaved(4);
    assert.equal(await page.locator(`.rpv-saved-highlights [data-highlight-id="${cross.id}"]`).count(), 0);await go(3);assert.equal(await page.locator(`.rpv-saved-highlights [data-highlight-id="${cross.id}"]`).count(), 0);
    await page.reload({waitUntil: 'domcontentloaded'});await settled(3);assert.equal((await stored()).highlights.some(highlight => highlight.id === cross.id), false);await go(1);await overlay(initial[0].id);
  });
  await check('positioned OCR text can be highlighted without a native text layer or model call', async () => {
    const drawing = await page.evaluate(() => {
      const canvas = document.createElement('canvas');canvas.width = 1200;canvas.height = 1584;const ctx = canvas.getContext('2d');ctx.fillStyle = '#fff';ctx.fillRect(0, 0, canvas.width, canvas.height);ctx.fillStyle = '#111';ctx.font = '32px Arial';
      let x = 80;const y = 220, words = [];
      for (const text of 'OCR highlight survives reload with its original page coordinates.'.split(' ')) {const width = ctx.measureText(text).width;ctx.fillText(text, x, y);words.push({text, line: 1, confidence: 100, x: x / 1200, y: (y - 32) / 1584, width: width / 1200, height: 38 / 1584});x += width + 9;}
      return {jpeg: canvas.toDataURL('image/jpeg', .95).split(',')[1], words};
    });
    const image = Buffer.from(drawing.jpeg, 'base64'), commands = 'q 600 0 0 792 0 0 cm /Im0 Do Q\n';
    const buffer = makePDF(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>', Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1200 /Height 1584 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`), image, Buffer.from('\nendstream')]), `<< /Length ${commands.length} >>\nstream\n${commands}endstream`]);
    const scanId = 'pdf-' + createHash('sha256').update(buffer).digest('hex');
    await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles({name: 'QA_highlight_ocr_scan.pdf', mimeType: 'application/pdf', buffer});
    await page.waitForFunction(() => document.querySelector('.rpv-page')?.getAttribute('aria-busy') === 'false' && document.querySelectorAll('.rpv-text-layer span').length === 0, null, {timeout: 45000});
    const record = await stored(scanId);assert.ok(record);
    await page.evaluate(async ({owner, id, words}) => {
      const cache = await import('/__highlight-ocr-cache.mjs'), lib = await import('/__highlight-ocr-lib.mjs');
      await cache.saveResearchOcrCache(owner, id, {engine: lib.RESEARCH_OCR_ENGINE, page: 1, region: {x: 0, y: 0, width: 1, height: 1}, text: words.map(word => word.text).join(' '), words, confidence: 100, createdAt: Date.now()});
    }, {owner: record.owner, id: scanId, words: drawing.words});
    await page.reload({waitUntil: 'domcontentloaded'});await settled(1, true);assert.equal(await page.locator('.rpv-text-layer span').count(), 0);
    await showResearchAssistant(page);await page.getByRole('tab', {name: '选文', exact: true}).click();const first = page.locator('.rpv-ocr-text-layer span').first(), last = page.locator('.rpv-ocr-text-layer span').last();await first.scrollIntoViewIfNeeded();const a = await first.boundingBox(), b = await last.boundingBox();
    await page.mouse.move(a.x + 1, a.y + a.height / 2);await page.mouse.down();await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, {steps: 22});await page.mouse.up();await page.waitForFunction(() => document.querySelector('.research-selected blockquote')?.textContent.includes('highlight survives'), null, {timeout: 10000});
    const saved = await saveSelection('blue', 1, scanId), highlight = saved.highlights[0];assert.match(highlight.quote, /highlight survives/);const before = await overlay(highlight.id);
    await page.getByRole('button', {name: '放大论文', exact: true}).click();await settled(1, true);sameGeometry(await overlay(highlight.id), before);
    await page.reload({waitUntil: 'domcontentloaded'});await settled(1, true);sameGeometry(await overlay(highlight.id), before);
    await page.screenshot({path: path.join(output, 'ocr-highlight.png'), fullPage: true});
  });
  await check('the 2001st highlight is rejected without blocking deletion or subsequent saves', async () => {
    await openResearchLibraryPaper(page,'QA_persistent_highlights');await settled(1);const record = await stored();assert.ok(record.owner);
    // Only the disposable account created above is modified. Every seeded
    // record obeys the actual highlight schema and references this PDF.
    await page.evaluate(({owner, id, seed}) => new Promise((resolve, reject) => {
      const open = indexedDB.open('transight-research');open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction('papers', 'readwrite'), store = tx.objectStore('papers'), request = store.get([owner, id]);
        request.onsuccess = () => {const paper = request.result;paper.highlights = Array.from({length: 2000}, (_, index) => ({...seed, id: `qa-limit-${index}`, quote: `QA_LIMIT_${index}`, segments: [{...seed.segments[0], page: 2, text: `QA_LIMIT_${index}`}]}));store.put(paper);};
        tx.oncomplete = () => {db.close();resolve();};tx.onerror = () => {db.close();reject(tx.error);};tx.onabort = () => {db.close();reject(tx.error);};
      };
    }), {owner: record.owner, id: record.id, seed: record.highlights[0]});
    await page.reload({waitUntil: 'domcontentloaded'});await settled(1);await dragNative('Gamma');await chooseColor('yellow');await page.getByRole('button', {name: '高亮选文', exact: true}).click();
    await page.getByText('当前文献已保存 2000 条高亮，请在笔记中删除部分标记后再添加。', {exact: true}).waitFor();assert.equal((await stored()).highlights.length, 2000);assert.equal(await page.getByRole('button', {name: '重试保存', exact: true}).count(), 0);
    await highlightsTab();const deletion = page.getByRole('button', {name: '删除这条高亮', exact: true}).first();assert.equal(await deletion.isEnabled(), true);await deletion.click();await waitSaved(1999);
    await dragNative('Gamma');const saved = await saveSelection('yellow', 2000);assert.ok(saved.highlights.some(highlight => highlight.quote.includes('Gamma')));assert.equal(await page.getByRole('button', {name: '重试保存', exact: true}).count(), 0);
  });
  await check('all checks use local document operations and no AI services', async () => {assert.deepEqual(paidCalls, []);assert.deepEqual(remoteRequests, []);assert.deepEqual(errors, []);});
} catch (error) {failures.push({name: 'setup', error: error.stack});console.error(error.stack);}
finally {
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({checks, failures, errors, remoteRequests, paidCalls}, null, 2));await browser.close();
}
if (failures.length) process.exitCode = 1;
