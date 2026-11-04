import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Vision tests must run locally.');
const out = path.resolve('.sites-runtime/research-vision-ui'); fs.mkdirSync(out, {recursive: true});
const browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
const checks = [], failures = [], requests = [], errors = [], paidCalls = [], remoteRequests = [], held = [];
let page, report, holdNext = false;
const sourcePagesFor = payload => [...new Set([...(payload.previousImages || []).map(value => value.page), payload.page])].sort((a, b) => a - b);
const resultFor = (payload, marker = '') => ({
  title: 'QA 图表解读（模拟响应）', answer: marker || 'QA_VISION_ANSWER: ' + payload.question,
  sections: [{heading: 'QA 图中证据', content: 'QA_FIXTURE：测试图像信息与附近文字共同展示，不是模型分析。', pages: sourcePagesFor(payload)}],
  citedPages: sourcePagesFor(payload), scope: '仅本地 UI 自动化测试；未调用真实 AI。',
});
async function check(name, action) {
  try {await action(); checks.push(name); console.log('PASS: ' + name);}
  catch (error) {failures.push({name, error: error.stack}); console.error('FAIL: ' + name + ' — ' + error.message); await page?.screenshot({path: path.join(out, `failure-${failures.length}.png`), fullPage: true}).catch(() => {});}
}
async function settled(number) {
  await page.waitForFunction(number => {
    const host = document.querySelector('.rpv-page');
    return host?.getAttribute('aria-busy') === 'false' && !!host.querySelector('canvas') && document.querySelector('input[aria-label="论文页码"]')?.value === String(number);
  }, number, {timeout: 45000});
  await page.waitForFunction(() => !document.querySelector('.rpv-footer')?.textContent?.includes('正在建立文字索引'), null, {timeout: 45000});
}
async function go(number) {const input = page.getByLabel('论文页码', {exact: true}); await input.fill(String(number)); await input.press('Enter'); await settled(number);}
async function crop(region = {x: .12, y: .13, width: .58, height: .19}) {
  await page.locator('.rpv-viewport').evaluate(node => {node.scrollTop = 0; node.scrollLeft = 0;});
  await page.getByRole('button', {name: '框选图表', exact: true}).click();
  const surface = await page.getByLabel('框选图表区域', {exact: true}).boundingBox(); assert.ok(surface);
  await page.mouse.move(surface.x + surface.width * region.x, surface.y + surface.height * region.y);
  await page.mouse.down();
  await page.mouse.move(surface.x + surface.width * (region.x + region.width), surface.y + surface.height * (region.y + region.height), {steps: 9});
  await page.mouse.up();
  await page.locator('.research-image-selection img').waitFor();
  assert.equal(await page.locator('.rpv-region-surface').count(), 0);
  return region;
}
async function dragNativeText() {
  await page.locator('.rpv-viewport').evaluate(node => {node.scrollTop = 0; node.scrollLeft = 0;});
  // Clicking a sidebar button can leave the browser's old highlight in place.
  // Start from a real blank-page click so mousedown selects, rather than drags,
  // already-selected native text on the second pass through this helper.
  const paper = await page.locator('.rpv-page').boundingBox();
  await page.mouse.click(paper.x + 10, paper.y + 10);
  const target = await page.evaluate(() => {
    const viewport = document.querySelector('.rpv-viewport').getBoundingClientRect();
    return [...document.querySelectorAll('.rpv-text-layer span')].map(span => {
      const rect = span.getBoundingClientRect(); return {text: span.textContent, x: rect.x, y: rect.y, width: rect.width, height: rect.height};
    }).find(value => value.text.trim().length > 30 && value.width > 120 && value.y > viewport.top + 5 && value.y + value.height < viewport.bottom - 5 && value.x > viewport.left && value.x + value.width < viewport.right);
  });
  assert.ok(target, 'A visible native PDF line is required for real mouse selection.');
  await page.mouse.move(target.x + 2, target.y + target.height / 2); await page.mouse.down();
  await page.mouse.move(target.x + target.width - 2, target.y + target.height / 2, {steps: 12}); await page.mouse.up();
  await page.waitForFunction(() => (document.querySelector('.research-selected blockquote')?.textContent?.trim().length || 0) > 15);
}
async function send(question, hold = false) {
  const count = requests.length; await page.locator('#research-image-question').fill(question); holdNext = hold;
  await page.locator('.research-question-form').getByRole('button').click();
  await page.waitForFunction(() => document.querySelector('#research-image-question')?.value === '');
  await page.waitForTimeout(50);
  assert.equal(requests.length, count + 1, 'The image form should submit exactly one request.');
  return requests.at(-1);
}
function answer(marker) {return page.locator('.research-image-message').filter({hasText: marker});}
async function saveAnswer(marker) {
  const before = (await storedNotes()).length;
  await answer(marker).locator('.research-image-message-save').click();
  await page.waitForFunction(expected => new Promise((resolve, reject) => {
    const request = indexedDB.open('transight-research', 1); request.onerror = () => reject(request.error);
    request.onsuccess = () => {const db = request.result, tx = db.transaction('papers', 'readonly'), read = tx.objectStore('papers').getAll(); read.onsuccess = () => resolve(read.result.reduce((count, row) => count + row.notes.length, 0) === expected); read.onerror = () => reject(read.error); tx.oncomplete = () => db.close();};
  }), before + 1);
  await page.getByText('图表解读已加入阅读笔记', {exact: true}).waitFor();
}
async function outline() {
  return page.getByLabel('已收藏图片的原文位置', {exact: true}).evaluate(node => {
    const rect = node.getBoundingClientRect(), pageRect = document.querySelector('.rpv-page').getBoundingClientRect();
    return {x: (rect.x - pageRect.x) / pageRect.width, y: (rect.y - pageRect.y) / pageRect.height, width: rect.width / pageRect.width, height: rect.height / pageRect.height};
  });
}
function sameRegion(actual, expected) {for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(actual[key] - expected[key]) < .01, 'Saved source outline should match its original PDF image crop.');}
async function release(marker, status = 200) {
  const item = held.shift(); assert.ok(item, 'Expected a delayed request.');
  await item.route.fulfill({status, contentType: 'application/json', body: JSON.stringify(status === 200 ? {result: resultFor(item.payload, marker)} : {error: marker})});
  await page.waitForTimeout(200);
}
async function storedNotes() {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('transight-research', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {const db = request.result, tx = db.transaction('papers', 'readonly'), read = tx.objectStore('papers').getAll(); read.onsuccess = () => resolve(read.result.flatMap(row => row.notes)); read.onerror = () => reject(read.error); tx.oncomplete = () => db.close();};
  }));
}
try {
  const context = await browser.newContext({viewport: {width: 1500, height: 1050}, acceptDownloads: true});
  await context.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    // Late replies must exercise identity checks as well as AbortController.
    window.fetch = (input, options) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (new URL(url, location.href).pathname === '/api/research/vision') return nativeFetch(input, {...options, signal: undefined});
      return nativeFetch(input, options);
    };
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (/^https?:/.test(url.protocol) && url.origin !== origin) {remoteRequests.push(url.origin); return route.abort();}
    if (url.pathname === '/api/research/vision') {
      assert.equal(route.request().method(), 'POST'); const payload = route.request().postDataJSON(); requests.push(payload);
      if (holdNext) {holdNext = false; held.push({route, payload}); return;}
      return route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({result: resultFor(payload)})});
    }
    if (/^\/api\/(research$|analysis|chat|ai\/.*test)/.test(url.pathname)) {paidCalls.push(url.pathname); return route.abort();}
    return route.continue();
  });
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.goto(origin + '/login', {waitUntil: 'domcontentloaded'});
  const account = 'rvi_' + Date.now().toString(36) + '_' + randomBytes(3).toString('hex');
  const registered = await context.request.post(origin + '/api/auth/sign-up/username', {headers: {Origin: origin}, data: {username: account, password: 'QA-' + randomBytes(20).toString('hex')}});
  assert.equal(registered.ok(), true, `Local QA registration failed (${registered.status()}).`);
  await page.goto(origin + '/research', {waitUntil: 'domcontentloaded'});
  await page.locator('.research-empty').waitFor({timeout: 45000});
  await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles(path.resolve('public/samples/the-letter.pdf'));
  await settled(1); await go(2);
  let savedRegion, firstImage, secondRegion;
  await check('actual mouse crop sends raster image, normalized region, page and native context', async () => {
    savedRegion = await crop();
    const question = 'QA_FIRST：请解释框选内容'; const payload = await send(question);
    await page.getByText('QA_VISION_ANSWER: ' + question, {exact: true}).waitFor();
    assert.equal(payload.page, 2); assert.equal(payload.question, question); assert.deepEqual(payload.history, []);
    assert.match(payload.image.dataUrl, /^data:image\/png;base64,iVBOR/); assert.ok(payload.image.dataUrl.length > 1000);
    firstImage = payload.image;
    assert.ok(payload.image.width > 100 && payload.image.height > 50);
    assert.ok(payload.context.length > 100); assert.match(payload.context, /Mara|brother|letter/i);
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(payload.image.region[key] - savedRegion[key]) < .01, 'The request crop should match the mouse rectangle.');
    const preview = await page.locator('.research-image-selection img').getAttribute('src'); assert.equal(preview, payload.image.dataUrl);
    await page.screenshot({path: path.join(out, 'native-image-analysis.png'), fullPage: true});
  });
  await check('two-round image follow-up clears immediately and includes previous question and answer', async () => {
    const question = 'QA_FOLLOWUP：依据是什么？'; const payload = await send(question, true);
    assert.equal(await page.locator('#research-image-question').inputValue(), '');
    assert.equal(payload.history.length, 2); assert.equal(payload.history[0].role, 'user'); assert.match(payload.history[0].content, /QA_FIRST/);
    assert.equal(payload.history[1].role, 'assistant'); assert.match(payload.history[1].content, /QA_VISION_ANSWER/);
    await release('QA_SECOND_ANSWER'); await page.getByText('QA_SECOND_ANSWER', {exact: true}).waitFor();
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), 2);
  });
  await check('page flip and new image preserve completed answers; cross-page follow-up includes actual prior PNG and source-labelled history', async () => {
    await go(3); assert.equal(await page.locator('.research-image-conversation .research-result').count(), 2);
    await page.getByText('QA_SECOND_ANSWER', {exact: true}).waitFor();
    secondRegion = await crop({x: .2, y: .19, width: .4, height: .14});
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), 2);
    const payload = await send('QA_CROSS_PAGE：对比本页图片和上一页图片');
    await page.getByText('QA_VISION_ANSWER: QA_CROSS_PAGE：对比本页图片和上一页图片', {exact: true}).waitFor();
    assert.equal(payload.page, 3); sameRegion(payload.image.region, secondRegion);
    assert.ok(payload.history.some(value => value.content.includes('QA_SECOND_ANSWER')));
    assert.ok(payload.history.some(value => /第\s*2\s*页/.test(value.content)), 'Prior history must retain the image page provenance.');
    assert.ok(Array.isArray(payload.previousImages) && payload.previousImages.length >= 1 && payload.previousImages.length <= 2);
    const previous = payload.previousImages.find(value => value.page === 2); assert.ok(previous, 'Page 2 raster image must accompany the page 3 question.');
    assert.equal(previous.image.dataUrl, firstImage.dataUrl); assert.equal(previous.image.width, firstImage.width); assert.equal(previous.image.height, firstImage.height); sameRegion(previous.image.region, savedRegion);
    assert.notEqual(payload.image.dataUrl, previous.image.dataUrl); assert.ok(previous.context.length > 100);
    await page.screenshot({path: path.join(out, 'cross-page-image-conversation.png'), fullPage: true});
  });
  await check('ordinary text selection remains transient after image chat and returning to images; flipping pages clears text without losing completed image answers', async () => {
    const completed = await page.locator('.research-image-conversation .research-result').count();
    await dragNativeText(); await page.locator('.research-return-images').waitFor();
    assert.equal(await page.locator('.research-selected').count(), 1);
    await page.locator('.research-return-images').click();
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), completed);
    await page.getByText('QA_VISION_ANSWER: QA_CROSS_PAGE：对比本页图片和上一页图片', {exact: true}).waitFor();
    await dragNativeText(); await go(2);
    await page.locator('.research-selected').waitFor({state: 'detached'});
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), completed);
    await page.getByText('QA_VISION_ANSWER: QA_CROSS_PAGE：对比本页图片和上一页图片', {exact: true}).waitFor();
    await go(3);
  });
  await check('saving an old answer on a newer image preserves its original page and rectangle', async () => {
    assert.equal(await page.getByLabel('论文页码', {exact: true}).inputValue(), '3');
    await saveAnswer('QA_VISION_ANSWER: QA_FIRST：请解释框选内容');
    const notes = await storedNotes(); assert.equal(notes.length, 1); assert.equal(notes[0].page, 2);
    assert.equal(notes[0].imageSources.length, 1); assert.equal(notes[0].imageSources[0].page, 2); sameRegion(notes[0].imageSources[0].region, savedRegion);
    sameRegion(notes[0].imageRegion, savedRegion);
    assert.match(notes[0].content, /QA_FIRST/); assert.match(notes[0].content, /QA 图中证据/);
    await page.getByRole('tab', {name: /笔记/}).click();
    await page.locator('.research-note').filter({hasText: 'QA_FIRST'}).locator('.research-note-pages button').first().click(); await settled(2);
    sameRegion(await outline(), savedRegion);
    await go(3); await page.getByRole('tab', {name: '选文', exact: true}).click();
  });
  await check('cross-image answer saves multiple page regions; reload, source highlights and Markdown keep each source', async () => {
    await saveAnswer('QA_VISION_ANSWER: QA_CROSS_PAGE：对比本页图片和上一页图片');
    const notes = await storedNotes(); assert.equal(notes.length, 2);
    const crossSaved = notes.find(value => value.content.includes('QA_CROSS_PAGE'));
    assert.deepEqual(crossSaved.pages, [2, 3]); assert.equal(crossSaved.page, 2); assert.equal(crossSaved.imageSources.length, 2);
    sameRegion(crossSaved.imageSources.find(value => value.page === 2).region, savedRegion);
    sameRegion(crossSaved.imageSources.find(value => value.page === 3).region, secondRegion);
    assert.ok(!JSON.stringify(notes).includes('data:image/'), 'Temporary image crops must not be persisted in notes.');
    await page.reload({waitUntil: 'domcontentloaded'}); await settled(3);
    await page.getByRole('tab', {name: /笔记/}).click(); assert.equal(await page.locator('.research-note').count(), 2);
    const crossNote = page.locator('.research-note').filter({hasText: 'QA_CROSS_PAGE'});
    const pageButtons = crossNote.locator('.research-note-pages button'); assert.equal(await pageButtons.count(), 2);
    await pageButtons.filter({hasText: /第\s*2\s*页/}).click(); await settled(2); sameRegion(await outline(), savedRegion);
    await pageButtons.filter({hasText: /第\s*3\s*页/}).click(); await settled(3); sameRegion(await outline(), secondRegion);
    const downloaded = page.waitForEvent('download'); await page.getByRole('button', {name: '导出 Markdown', exact: true}).click();
    const download = await downloaded, content = fs.readFileSync(await download.path(), 'utf8');
    assert.match(content, /第 2 页/); assert.match(content, /第 3 页/); assert.match(content, /左 \d+%，上 \d+%，宽 \d+%，高 \d+%/); assert.match(content, /QA_FIRST/); assert.match(content, /QA_CROSS_PAGE/); assert.ok(!content.includes('data:image/'));
    await page.screenshot({path: path.join(out, 'saved-region-source.png'), fullPage: true});
  });
  await check('cancel ignores a late successful image response', async () => {
    await crop(); await send('QA_CANCEL_QUESTION', true);
    await page.locator('.research-ai-progress').getByRole('button', {name: '取消', exact: true}).click();
    await release('QA_LATE_CANCELLED_ANSWER'); assert.equal(await page.getByText('QA_LATE_CANCELLED_ANSWER', {exact: true}).count(), 0);
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), 0);
  });
  await check('new image rectangle ignores unfinished old response while preserving completed answers', async () => {
    await send('QA_COMPLETED_BEFORE_NEW_CROP'); await page.getByText('QA_VISION_ANSWER: QA_COMPLETED_BEFORE_NEW_CROP', {exact: true}).waitFor();
    const completed = await page.locator('.research-image-conversation .research-result').count();
    await send('QA_OLD_REGION_QUESTION', true);
    await crop({x: .2, y: .19, width: .4, height: .14});
    await release('QA_LATE_OLD_REGION_ANSWER'); assert.equal(await page.getByText('QA_LATE_OLD_REGION_ANSWER', {exact: true}).count(), 0);
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), completed);
    await page.getByText('QA_VISION_ANSWER: QA_COMPLETED_BEFORE_NEW_CROP', {exact: true}).waitFor();
    assert.equal(await page.locator('#research-image-question').inputValue(), '');
  });
  // Build a genuine image-only PDF locally; no source paper or image leaves the machine.
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1000; canvas.height = 1300; const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1000, 1300); ctx.fillStyle = '#111'; ctx.font = '40px Arial'; ctx.fillText('QA IMAGE ONLY CHART', 90, 140);
    ctx.font = '28px Arial'; ctx.fillText('Control 30 / Treatment 60', 90, 200); ctx.fillStyle = '#315e4d'; ctx.fillRect(170, 400, 130, 300); ctx.fillRect(450, 280, 130, 420);
    return canvas.toDataURL('image/jpeg', .95).split(',')[1];
  });
  const image = Buffer.from(jpeg, 'base64'), chunks = [Buffer.from('%PDF-1.4\n')], offsets = [0], commands = 'q 600 0 0 780 0 0 cm /Im0 Do Q\n';
  const objects = [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'), Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 780] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1000 /Height 1300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`), image, Buffer.from('\nendstream')]),
    Buffer.from(`<< /Length ${commands.length} >>\nstream\n${commands}endstream`)];
  for (let i = 0; i < objects.length; i++) {offsets.push(chunks.reduce((sum, chunk) => sum + chunk.length, 0)); chunks.push(Buffer.from(`${i + 1} 0 obj\n`), objects[i], Buffer.from('\nendobj\n'));}
  const xref = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  chunks.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF`));
  const scannedFile = {name: 'vision-qa-image-only.pdf', mimeType: 'application/pdf', buffer: Buffer.concat(chunks)};
  await check('changing document ignores a late image response', async () => {
    await send('QA_PREVIOUS_DOCUMENT_QUESTION', true);
    await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles(scannedFile); await settled(1);
    await release('QA_LATE_PREVIOUS_DOCUMENT_ANSWER'); assert.equal(await page.getByText('QA_LATE_PREVIOUS_DOCUMENT_ANSWER', {exact: true}).count(), 0);
    assert.equal(await page.locator('.research-image-selection').count(), 0);
  });
  await check('image-only PDF with no text can use image analysis and empty nearby context', async () => {
    assert.equal(await page.locator('.rpv-text-layer span').count(), 0); assert.equal(await page.locator('.rpv-ocr-text-layer span').count(), 0);
    await crop({x: .1, y: .1, width: .6, height: .35}); const payload = await send('QA_SCAN：请看图片中的柱状图');
    await page.getByText('QA_VISION_ANSWER: QA_SCAN：请看图片中的柱状图', {exact: true}).waitFor();
    assert.equal(payload.context, ''); assert.equal(payload.page, 1); assert.match(payload.image.dataUrl, /^data:image\/png;base64/);
    await page.screenshot({path: path.join(out, 'image-only-analysis.png'), fullPage: true});
  });
  await check('failed image request restores submitted question and preserves a newer draft', async () => {
    await send('QA_FAILURE_RESTORE', true); await release('QA_SIMULATED_MODEL_FAILURE', 502);
    await page.getByText('QA_SIMULATED_MODEL_FAILURE', {exact: true}).waitFor();
    assert.equal(await page.locator('#research-image-question').inputValue(), 'QA_FAILURE_RESTORE');
    await send('QA_FAILURE_OLD', true); await page.locator('#research-image-question').fill('QA_NEW_DRAFT_KEEP'); await release('QA_SIMULATED_MODEL_FAILURE_2', 502);
    assert.equal(await page.locator('#research-image-question').inputValue(), 'QA_NEW_DRAFT_KEEP');
  });
  let samePagePayload;
  await check('two images on the same page retain distinct note regions and ambiguous page citations never pick the first image', async () => {
    const second = await crop({x: .21, y: .21, width: .4, height: .25});
    samePagePayload = await send('QA_SAMEPAGE_COMPARISON：比较本页两张图像');
    await page.getByText('QA_VISION_ANSWER: QA_SAMEPAGE_COMPARISON：比较本页两张图像', {exact: true}).waitFor();
    assert.equal(samePagePayload.page, 1); assert.equal(samePagePayload.previousImages.length, 1);
    assert.equal(samePagePayload.previousImages[0].page, 1); sameRegion(samePagePayload.image.region, second);
    const message = answer('QA_VISION_ANSWER: QA_SAMEPAGE_COMPARISON：比较本页两张图像');
    const sources = message.locator('.research-image-message-sources button'); assert.equal(await sources.count(), 2);
    await sources.nth(0).click(); await settled(1); sameRegion(await outline(), samePagePayload.previousImages[0].image.region);
    await message.locator('.research-result .research-citations button').first().click();
    await page.getByLabel('已收藏图片的原文位置', {exact: true}).waitFor({state: 'detached'});
    assert.equal(await page.getByLabel('论文页码', {exact: true}).inputValue(), '1');
    await sources.nth(1).click(); sameRegion(await outline(), second);
    await saveAnswer('QA_VISION_ANSWER: QA_SAMEPAGE_COMPARISON：比较本页两张图像');
    const note = (await storedNotes()).find(value => value.content.includes('QA_SAMEPAGE_COMPARISON'));
    assert.ok(note); assert.equal(note.page, 1); assert.ok(!note.pages || (note.pages.length === 1 && note.pages[0] === 1), 'Page lists must not repeat the same page for two image regions.');
    assert.equal(note.imageSources.length, 2); assert.ok(note.imageSources.every(source => source.page === 1));
    sameRegion(note.imageSources[0].region, samePagePayload.previousImages[0].image.region); sameRegion(note.imageSources[1].region, second);
    await page.getByRole('tab', {name: /笔记/}).click();
    const buttons = page.locator('.research-note').filter({hasText: 'QA_SAMEPAGE_COMPARISON'}).locator('.research-note-pages button');
    assert.equal(await buttons.count(), 2);
    for (let index = 0; index < 2; index++) {await buttons.nth(index).click(); await settled(1); sameRegion(await outline(), note.imageSources[index].region);}
    await page.getByRole('tab', {name: '选文', exact: true}).click();
  });
  await check('fourth new image sends exactly the latest two previous images while retaining all completed answers and explaining the three-image limit', async () => {
    const completed = await page.locator('.research-image-conversation .research-result').count();
    await crop({x: .13, y: .1, width: .32, height: .13});
    const third = await send('QA_THIRD_IMAGE：继续看第三张图');
    await page.getByText('QA_VISION_ANSWER: QA_THIRD_IMAGE：继续看第三张图', {exact: true}).waitFor();
    assert.equal(third.previousImages.length, 2);
    await crop({x: .44, y: .12, width: .28, height: .16});
    assert.match(await page.getByLabel('本次图表问答范围', {exact: true}).innerText(), /最多.*3.*张/);
    assert.match(await page.locator('.research-image-context strong').innerText(), /3\s*张/);
    const fourth = await send('QA_FOURTH_IMAGE：第四张图与最近两张图比较');
    await page.getByText('QA_VISION_ANSWER: QA_FOURTH_IMAGE：第四张图与最近两张图比较', {exact: true}).waitFor();
    assert.equal(fourth.previousImages.length, 2);
    assert.deepEqual(fourth.previousImages.map(value => value.image.dataUrl), [samePagePayload.image.dataUrl, third.image.dataUrl]);
    assert.ok(!fourth.previousImages.some(value => value.image.dataUrl === samePagePayload.previousImages[0].image.dataUrl), 'The oldest of four distinct images must leave the request attachment window.');
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), completed + 2);
    await page.getByText('QA_VISION_ANSWER: QA_SCAN：请看图片中的柱状图', {exact: true}).waitFor();
    await page.getByText('QA_VISION_ANSWER: QA_SAMEPAGE_COMPARISON：比较本页两张图像', {exact: true}).waitFor();
    await page.screenshot({path: path.join(out, 'same-page-four-image-history.png'), fullPage: true});
  });
  await check('clearing an attachment preserves completed conversation; explicitly clearing image chat resets history', async () => {
    const lastCompletedQuestion = await page.locator('.research-image-message .research-user-message').last().innerText();
    await page.getByRole('button', {name: '清除图像选区', exact: true}).click();
    await crop({x: .2, y: .14, width: .45, height: .22});
    const continued = await send('QA_AFTER_ATTACHMENT_CLEAR');
    assert.ok(continued.history.some(value => value.content.includes(lastCompletedQuestion)), 'Removing an attachment must not erase completed image discussion.');
    assert.ok(continued.previousImages.length >= 1 && continued.previousImages.length <= 2);
    await page.getByText('QA_VISION_ANSWER: QA_AFTER_ATTACHMENT_CLEAR', {exact: true}).waitFor();
    await page.getByRole('button', {name: '清空图表对话', exact: true}).click();
    assert.equal(await page.locator('.research-image-conversation .research-result').count(), 0);
    await crop({x: .1, y: .1, width: .6, height: .35});
    const cleared = await send('QA_AFTER_EXPLICIT_CLEAR');
    await page.getByText('QA_VISION_ANSWER: QA_AFTER_EXPLICIT_CLEAR', {exact: true}).waitFor();
    assert.deepEqual(cleared.history, []); assert.equal(cleared.previousImages?.length || 0, 0);
  });
  await check('no runtime errors, real model calls or nonlocal requests', async () => {
    assert.deepEqual(errors, []); assert.deepEqual(paidCalls, []); assert.deepEqual(remoteRequests, []); assert.equal(held.length, 0);
    assert.ok(requests.every(value => (value.previousImages?.length || 0) <= 2), 'No image request may send more than two previous images.');
  });
  report = {status: failures.length ? 'failed' : 'passed', account, checks, failures, errors, paidCalls, remoteRequests,
    requests: requests.map(value => ({page: value.page, imageBytes: value.image.dataUrl.length, width: value.image.width, height: value.image.height, region: value.image.region, contextCharacters: value.context.length, historyMessages: value.history.length,
      previousImages: (value.previousImages || []).map(previous => ({page: previous.page, imageBytes: previous.image.dataUrl.length, region: previous.image.region}))}))};
  console.log(JSON.stringify(report, null, 2));
  if (failures.length) process.exitCode = 1;
} catch (error) {report = {status: 'failed', fatal: error.stack, checks, failures, errors, paidCalls, remoteRequests}; process.exitCode = 1; await page?.screenshot({path: path.join(out, 'fatal.png'), fullPage: true}).catch(() => {}); console.error(error);}
finally {for (const item of held) await item.route.abort().catch(() => {}); if (report) fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2)); await browser.close();}
