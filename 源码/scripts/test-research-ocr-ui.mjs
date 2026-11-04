import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {build} from 'esbuild';
const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname));
const out = path.resolve('.sites-runtime/research-ocr-ui'); fs.mkdirSync(out, {recursive: true});
const cacheModule=(await build({entryPoints:['lib/research-ocr-cache.ts'],bundle:true,format:'esm',platform:'browser',write:false,logLevel:'silent'})).outputFiles[0].text;
const browser = await chromium.launch({channel: 'msedge', headless: true});
let page, report;
const errors = [], remoteRequests = [], paidCalls = [];
try {
  const context = await browser.newContext({viewport: {width: 1500, height: 1050}});
  await context.addInitScript(() => localStorage.setItem('transight:library-guide-seen','1'));
  page = await context.newPage();
  await page.route('**/__ocr-cache-test.mjs', route => route.fulfill({contentType: 'text/javascript', body: cacheModule}));
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {if (!request.url().startsWith(origin) && /^https?:/.test(request.url())) remoteRequests.push(request.url());});
  await page.route('**/api/research', route => {paidCalls.push(route.request().method()); return route.abort();});
  await page.goto(origin + '/login', {waitUntil: 'domcontentloaded'});
  const account = `ocr_qa_${Date.now().toString(36)}`;
  const registered = await context.request.post(origin + '/api/auth/sign-up/username', {headers: {Origin: origin}, data: {username: account, password: 'QA-' + randomBytes(20).toString('hex')}});
  assert.equal(registered.ok(), true);
  await page.goto(origin + '/research', {waitUntil: 'domcontentloaded'});
  await page.getByRole('heading',{name:'从第一篇文献开始'}).waitFor({timeout: 45000});
  // A PDF containing only a raster image has no native selectable text.
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 1550;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1200, 1550); ctx.fillStyle = '#111';
    ctx.font = 'bold 48px Arial'; ctx.fillText('SCANNED RESEARCH', 100, 160);
    ctx.font = '32px Arial'; ctx.fillText('The control group improved after treatment.', 100, 260);
    ctx.fillText('Participants reported less fatigue.', 100, 320);
    ctx.font = '35px "Microsoft YaHei", sans-serif'; ctx.fillText('研究结果：实验组表现改善', 100, 400);
    ctx.strokeStyle = '#333'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(160, 1000); ctx.lineTo(160, 600); ctx.moveTo(160, 1000); ctx.lineTo(1000, 1000); ctx.stroke();
    ctx.fillStyle = '#294f45'; ctx.fillRect(260, 800, 120, 200); ctx.fillRect(580, 650, 120, 350);
    ctx.font = '30px Arial'; ctx.fillStyle = '#111'; ctx.fillText('Control', 260, 1050); ctx.fillText('Treatment', 580, 1050);
    return canvas.toDataURL('image/jpeg', .95).split(',')[1];
  });
  const image = Buffer.from(jpeg, 'base64'), chunks = [Buffer.from('%PDF-1.4\n')], offsets = [0];
  const pageCommands = 'q 600 0 0 775 0 0 cm /Im0 Do Q\n';
  const objects = [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'), Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 775] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1200 /Height 1550 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`), image, Buffer.from('\nendstream')]),
    Buffer.from(`<< /Length ${pageCommands.length} >>\nstream\n${pageCommands}endstream`)];
  for (let i = 0; i < objects.length; i++) {offsets.push(chunks.reduce((sum, chunk) => sum + chunk.length, 0)); chunks.push(Buffer.from(`${i + 1} 0 obj\n`), objects[i], Buffer.from('\nendobj\n'));}
  const xref = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  chunks.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF`));
  await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles({name: 'ocr-synthetic-fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.concat(chunks)});
  await page.waitForFunction(() => document.querySelector('.rpv-page')?.getAttribute('aria-busy') === 'false' && document.querySelector('.rpv-page canvas'), null, {timeout: 45000});
  assert.equal(await page.locator('.rpv-text-layer span').count(), 0);
  const started = Date.now();
  await page.getByRole('button', {name: '识别本页文字', exact: true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.rpv-ocr-text-layer span').length > 8, null, {timeout: 180000});
  const recognizedText = await page.locator('.rpv-ocr-text-layer').textContent();
  assert.match(recognizedText, /control/i);
  assert.match(recognizedText, /fatigue/i);
  const chinese = /研究|结果|实验/.test(recognizedText);
  assert.equal(chinese, true, 'The same-origin Chinese model must recognize Chinese text.');
  assert.equal(paidCalls.length, 0); assert.equal(remoteRequests.length, 0, 'Browser OCR must never request a remote CDN or AI service.');
  const spansBeforeZoom = await page.locator('.rpv-ocr-text-layer span').count();
  await page.screenshot({path: path.join(out, 'recognized-scanned-page.png'), fullPage: true});
  const span = page.locator('.rpv-ocr-text-layer span').filter({hasText: /control/i}).first();
  const box = await span.boundingBox();
  await page.mouse.move(box.x + 1, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, {steps: 8}); await page.mouse.up();
  await page.waitForFunction(() => !!document.querySelector('.research-selected blockquote')?.textContent?.trim(), null, {timeout: 10000});
  await page.getByRole('button', {name: '放大论文', exact: true}).click();
  await page.waitForFunction(count => document.querySelector('.rpv-page')?.getAttribute('aria-busy') === 'false' && document.querySelectorAll('.rpv-ocr-text-layer span').length === count, spansBeforeZoom, {timeout: 30000});
  await page.reload({waitUntil: 'domcontentloaded'});
  await page.waitForFunction(count => document.querySelectorAll('.rpv-ocr-text-layer span').length === count, spansBeforeZoom, {timeout: 45000});
  const isolation = await page.evaluate(async () => {
    const all = await new Promise((resolve, reject) => {
      const request = indexedDB.open('transight-local-v1', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, read = db.transaction('records').objectStore('records').getAll();
        read.onsuccess = () => {db.close(); resolve(read.result);};
        read.onerror = () => {db.close(); reject(read.error);};
      };
    });
    const paper = new URL(location.href).searchParams.get('paper');
    const row=all.find(item=>item.key?.startsWith('research:ocr:'+encodeURIComponent(paper)+':'));
    const record=row.value.record,owner=row.workspace;
    const cache = await import('/__ocr-cache-test.mjs');
    const ownBefore = await cache.loadResearchOcrCache(owner, paper);
    const foreignBefore = await cache.loadResearchOcrCache('different-account-test', paper);
    await cache.saveResearchOcrCache('different-account-test', paper, {...record, text: 'Other account private OCR'});
    const ownAfter = await cache.loadResearchOcrCache(owner, paper);
    await cache.deleteResearchOcrCache('different-account-test', paper);
    const foreignAfterDelete = await cache.loadResearchOcrCache('different-account-test', paper);
    return {ownBefore: ownBefore.length, foreignBefore: foreignBefore.length, ownUnchanged: JSON.stringify(ownAfter) === JSON.stringify(ownBefore), foreignAfterDelete: foreignAfterDelete.length};
  });
  assert.ok(isolation.ownBefore > 0); assert.equal(isolation.foreignBefore, 0); assert.equal(isolation.ownUnchanged, true); assert.equal(isolation.foreignAfterDelete, 0);
  await page.getByRole('button', {name: '框选识别', exact: true}).click();
  const surface = await page.locator('.rpv-region-surface').boundingBox();
  await page.mouse.move(surface.x + surface.width * .1, surface.y + surface.height * .12); await page.mouse.down();
  await page.mouse.move(surface.x + surface.width * .9, surface.y + surface.height * .22, {steps: 8}); await page.mouse.up();
  await page.getByRole('button', {name: '取消识别', exact: true}).click();
  await page.locator('.rpv-ocr-progress').waitFor({state: 'detached'});
  assert.equal(errors.length, 0, 'No browser runtime error is expected.');
  report = {status: 'passed', account, recognizedText, chinese, recognitionSeconds: (Date.now() - started) / 1000, spansBeforeZoom,
    isolation, checks: ['genuine image-only PDF', 'English and Chinese local OCR', 'positioned selectable overlay', 'drag reaches existing assistant', 'zoom geometry', 'refresh cache', 'cache account isolation and scoped deletion', 'region OCR cancellation', 'no paid calls or remote asset requests'], errors, remoteRequests, paidCalls};
  console.log(JSON.stringify(report, null, 2));
} catch (failure) {
  report = {status: 'failed', error: failure.stack, errors, remoteRequests, paidCalls};
  if (page) await page.screenshot({path: path.join(out, 'failure.png'), fullPage: true}).catch(() => {});
  throw failure;
} finally {if (report) fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2)); await browser.close();}
