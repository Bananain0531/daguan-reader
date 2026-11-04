import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

assert.ok(process.argv.includes('--allow-live'), 'This test requires explicit --allow-live because it may invoke the configured model twice.');
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Live document smoke test is local-only.');
const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
const output = path.resolve('tmp/research-document-live');
fs.mkdirSync(output, {recursive: true});
const report = {liveModels: true, maximumModelCalls: 2, checks: [], failures: [], requests: [], responses: [], pageErrors: [], blockedRequests: []};
const counts = {vision: 0, analysis: 0};
let page;

/** Only JPEG images are embedded: no font, selectable glyph, OCR, or hidden answer text. */
function imageOnlyPdf(images) {
  const objects = [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'), null,
    Buffer.from('<< /Title (QA_live_image_only) /Producer (Transight local synthetic test) >>')];
  const pageIds = [];
  for (const image of images) {
    const id = objects.length + 1, contentId = id + 1, imageId = id + 2;
    pageIds.push(id);
    const content = Buffer.from('q 600 0 0 840 0 0 cm /PageImage Do Q\n');
    const jpeg = Buffer.from(image.split(',')[1], 'base64');
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 840] /Resources << /XObject << /PageImage ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    objects.push(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('endstream')]));
    objects.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1000 /Height 1400 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, Buffer.from('\nendstream')]));
  }
  objects[1] = Buffer.from(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`);
  const parts = [Buffer.from('%PDF-1.4\n')], offsets = [0];
  let size = parts[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(size);
    const object = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), objects[i], Buffer.from('\nendobj\n')]);
    parts.push(object); size += object.length;
  }
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
try {
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, deviceScaleFactor: 1});
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (/^https?:/.test(url.protocol) && url.origin !== origin) {report.blockedRequests.push(url.origin); return route.abort();}
    if (request.method() === 'POST') {
      if (url.pathname === '/api/research/document-vision') {
        counts.vision++;
        if (counts.vision > 1) {report.blockedRequests.push('additional visual batch'); return route.abort();}
        const payload = request.postDataJSON();
        report.requests.push({type: 'vision', pages: payload.sources.map(source => source.page), imageCount: payload.sources.length,
          nativeContextCharacters: payload.sources.reduce((n, source) => n + (source.context || '').length, 0),
          actualJpegs: payload.sources.every(source => source.image.dataUrl.startsWith('data:image/jpeg;base64,/9j/')),
          fullPages: payload.sources.every(source => JSON.stringify(source.image.region) === JSON.stringify({x: 0, y: 0, width: 1, height: 1}))});
      } else if (url.pathname === '/api/research') {
        counts.analysis++;
        if (counts.analysis > 1) {report.blockedRequests.push('additional final answer'); return route.abort();}
        const payload = request.postDataJSON();
        report.requests.push({type: 'analysis', action: payload.action, nativeTextCharacters: payload.pages.reduce((n, source) => n + source.text.length, 0),
          visualPages: payload.visualPages?.map(source => source.page) || []});
      } else if (/^\/api\/(research\/vision|analysis|chat)/.test(url.pathname)) {
        report.blockedRequests.push(url.pathname); return route.abort();
      }
    }
    return route.continue();
  });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.pageErrors.push(error.message));
  page.on('response', async response => {
    const url = new URL(response.url());
    if (response.request().method() !== 'POST' || !['/api/research', '/api/research/document-vision'].includes(url.pathname)) return;
    try {
      const data = await response.json();
      report.responses.push({path: url.pathname, status: response.status(), ...(data.pages ? {pages: data.pages} : {}), ...(data.result ? {result: data.result} : {}), ...(data.error ? {error: data.error} : {})});
    } catch {report.responses.push({path: url.pathname, status: response.status(), error: 'Response was not JSON'});}
  });

  const images = await page.evaluate(() => {
    return [0, 1].map(index => {
      const canvas = document.createElement('canvas'); canvas.width = 1000; canvas.height = 1400;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 1000, 1400);
      ctx.fillStyle = '#213e34'; ctx.font = 'bold 36px Arial'; ctx.fillText(`Synthetic QA chart ${index ? 'B' : 'A'}`, 75, 105);
      ctx.font = '26px Arial'; ctx.fillText(index ? 'Mean processing time (seconds)' : 'Accuracy by treatment group (%)', 75, 160);
      ctx.fillStyle = '#596b60'; ctx.font = '21px Arial'; ctx.fillText('Illustrative data for software verification only', 75, 210);
      const values = index ? [14, 11, 7] : [62, 76, 91], maximum = index ? 16 : 100;
      const labels = ['Baseline', 'Method A', 'Method B'];
      const left = 140, bottom = 1030, chartHeight = 660;
      ctx.lineWidth = 1;
      for (let tick = 0; tick <= 4; tick++) {
        const value = tick * maximum / 4, y = bottom - value / maximum * chartHeight;
        ctx.strokeStyle = '#dfe6df'; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(885, y); ctx.stroke();
        ctx.fillStyle = '#506357'; ctx.font = '23px Arial'; ctx.textAlign = 'right'; ctx.fillText(String(value), left - 17, y + 8);
      }
      values.forEach((value, i) => {
        const x = 210 + i * 235, height = value / maximum * chartHeight;
        ctx.fillStyle = ['#8fa896', '#5b856c', '#244f45'][i]; ctx.fillRect(x, bottom - height, 125, height);
        ctx.textAlign = 'center'; ctx.fillStyle = '#183c2c'; ctx.font = 'bold 32px Arial'; ctx.fillText(`${value}${index ? ' s' : '%'}`, x + 62.5, bottom - height - 20);
        ctx.font = '26px Arial'; ctx.fillText(labels[i], x + 62.5, bottom + 55);
      });
      ctx.strokeStyle = '#263e2e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(left, 340); ctx.lineTo(left, bottom); ctx.lineTo(885, bottom); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillStyle = '#4e6756'; ctx.font = '24px Arial'; ctx.fillText(index ? 'Lower processing time is better.' : 'Higher accuracy is better.', 140, 1180);
      ctx.fillStyle = '#7b8b7e'; ctx.font = '20px Arial'; ctx.fillText('Synthetic evaluation data - not a published study', 75, 1310);
      ctx.textAlign = 'right'; ctx.fillText(`Page ${index + 1} of 2`, 925, 1310);
      return canvas.toDataURL('image/jpeg', .94);
    });
  });
  const pdf = imageOnlyPdf(images), fixturePath = path.join(output, 'QA_live_image_only.pdf');
  fs.writeFileSync(fixturePath, pdf);
  images.forEach((image, index) => fs.writeFileSync(path.join(output, `source-page-${index + 1}.jpg`), Buffer.from(image.split(',')[1], 'base64')));

  await page.goto(origin + '/login', {waitUntil: 'domcontentloaded'});
  const registration = await context.request.post(origin + '/api/auth/sign-up/username', {headers: {Origin: origin}, data: {
    username: 'rdlive_' + Date.now().toString(36) + '_' + randomBytes(3).toString('hex'), password: 'QA-' + randomBytes(20).toString('hex'),
  }});
  assert.ok(registration.ok(), `Local isolated QA registration failed (${registration.status()}).`);
  await page.goto(origin + '/research', {waitUntil: 'domcontentloaded'});
  await page.locator('.research-empty').waitFor({timeout: 45000});
  await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles(fixturePath);
  await page.waitForFunction(() => document.querySelector('.rpv-page')?.getAttribute('aria-busy') === 'false' && document.querySelector('.rpv-page canvas'), null, {timeout: 45000});
  await page.waitForFunction(() => !document.querySelector('.rpv-footer')?.textContent?.includes('正在准备全文搜索'), null, {timeout: 45000});
  assert.equal(await page.locator('.rpv-text-layer span').count(), 0, 'Fixture must have no selectable native text.');
  assert.equal(await page.locator('.research-image-selection').count(), 0, 'No manual image region should be selected.');
  report.checks.push('Two pure-image PDF pages imported with no native text or manual region selection.');
  await page.getByRole('tab', {name: '问答', exact: true}).click();
  await page.locator('#research-question').fill('请结合第1页准确率图和第2页处理时间图，比较 Baseline、Method A、Method B，说明哪个准确率最高且处理时间最短，给出两项数值及各自页码。这些只是演示数据，不作真实科研结论。');
  const started = Date.now();
  await page.locator('.research-question-form').getByRole('button', {name: '发送', exact: true}).click();
  await page.waitForFunction(() => Boolean(document.querySelector('.research-conversation .research-answer') || document.querySelector('.research-document-status.is-error') || document.querySelector('.research-ai-error')), null, {timeout: 110000});
  report.elapsedMs = Date.now() - started;
  await page.screenshot({path: path.join(output, 'live-question-1440.png'), fullPage: true});
  const issue = await page.locator('.research-document-status.is-error, .research-ai-error').allTextContents();
  assert.equal(issue.length, 0, issue.join('\n'));
  assert.deepEqual(counts, {vision: 1, analysis: 1});
  const visual = report.requests.find(item => item.type === 'vision'), analysis = report.requests.find(item => item.type === 'analysis');
  assert.deepEqual(visual.pages, [1, 2]); assert.equal(visual.nativeContextCharacters, 0); assert.ok(visual.actualJpegs && visual.fullPages);
  assert.equal(analysis.nativeTextCharacters, 0); assert.deepEqual(analysis.visualPages, [1, 2]);
  assert.equal(report.responses.length, 2); assert.ok(report.responses.every(item => item.status === 200));
  const answer = report.responses.find(item => item.path === '/api/research').result;
  const combined = [answer.answer, ...answer.sections.map(section => section.content)].join('\n');
  assert.match(combined, /Method\s*B/i); assert.match(combined, /91/); assert.match(combined, /7/);
  const cited = [...answer.citedPages, ...answer.sections.flatMap(section => section.pages)];
  assert.ok(cited.includes(1) && cited.includes(2), 'Both actual image pages must be cited.');
  assert.equal(report.pageErrors.length, 0); assert.equal(report.blockedRequests.length, 0);
  report.checks.push('One real full-page image batch and one real final answer completed without mocks or retries.');
  report.checks.push('Answer identified Method B, 91% accuracy and 7 seconds using page 1 and page 2 evidence.');
  report.checks.push('Only the temporary local QA account was used; no credentials were read or included in the report.');
  console.log('PASS: real image-only document Q&A, two model calls, Method B / 91% / 7 seconds.');
} catch (error) {
  report.failures.push(error.message);
  await page?.screenshot({path: path.join(output, 'live-failure.png'), fullPage: true}).catch(() => {});
  console.error('FAIL: ' + error.message); process.exitCode = 1;
} finally {
  report.counts = counts;
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
