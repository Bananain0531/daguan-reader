import {restoreResearchAuth,waitResearchShelf,showResearchAssistant,openResearchLibraryPaper} from './research-ui-support.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

const modulePath = process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright';
const {chromium} = await import(modulePath);
const origin = process.env.TRANSIGHT_RESEARCH_ORIGIN || 'http://127.0.0.1:5173';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Research UI tests must only use a local preview.');
const pdfIndex = process.argv.indexOf('--pdf');
const pdfPath = path.resolve(pdfIndex >= 0 ? process.argv[pdfIndex + 1] : 'public/samples/the-letter.pdf');
assert.ok(fs.existsSync(pdfPath), 'Provide the real test PDF with --pdf.');
const output = path.resolve('.sites-runtime/research-viewer-ui');
fs.mkdirSync(output, {recursive: true});
const browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
let report, testPage;
const errors = [], paidCalls = [], selections = [], warnings = [];
try {
  const deviceScaleFactor = Number(process.env.TRANSIGHT_TEST_DPR || '1.5');
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, deviceScaleFactor});
  const page = await context.newPage();
  testPage = page;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', event => {if (['warning','error'].includes(event.type())) warnings.push(event.text());});
  // This test deliberately never asks a paid model to run.
  await page.route('**/api/research', route => {paidCalls.push(route.request().method()); return route.abort();});
  await page.goto(origin + '/login', {waitUntil: 'domcontentloaded'});
  if(!await restoreResearchAuth(context)){
  const username = `research_qa_${Date.now().toString(36)}`;
  const registered = await context.request.post(origin + '/api/auth/sign-up/username', {
    headers: {Origin: origin}, data: {username, password: 'QA-' + randomBytes(20).toString('hex')},
  });
  assert.equal(registered.ok(), true, `Local QA account creation failed (${registered.status()}); configure the local account database before running this test.`);
  }
  await page.goto(origin + '/research', {waitUntil: 'domcontentloaded'});
  await waitResearchShelf(page);
  await page.getByLabel('导入科研PDF', {exact: true}).setInputFiles(pdfPath);
  async function settled(number) {
    await page.waitForFunction(pageNumber => {
      const paper = document.querySelector('.rpv-page');
      const layer = paper?.querySelector('[role="document"]');
      return paper?.getAttribute('aria-busy') === 'false' && layer?.getAttribute('aria-label') === `论文第 ${pageNumber} 页可选文字` && layer.querySelectorAll('span').length > 10;
    }, number, {timeout: 45000});
  }
  await settled(1);
  await page.waitForFunction(() => !document.querySelector('.rpv-footer')?.textContent?.includes('正在准备全文搜索'), null, {timeout: 45000});
  const dimensions = await page.evaluate(() => {
    const canvas = document.querySelector('.rpv-page canvas'), rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d'), data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 160) if (data[i] + data[i + 1] + data[i + 2] < 650 && data[i + 3] > 0) dark++;
    return {pixelWidth: canvas.width, cssWidth: rect.width, cssHeight: rect.height, dark,
      pages: Number(document.querySelector('input[aria-label="论文页码"]').max),
      spans: document.querySelectorAll('.rpv-text-layer span').length,
      scale: document.querySelector('.rpv-scale').textContent};
  });
  assert.ok(dimensions.pixelWidth >= dimensions.cssWidth * 1.4, 'The canvas must render at display density.');
  assert.ok(dimensions.dark > 100, 'The page canvas must contain painted PDF content.');
  assert.ok(dimensions.spans > 30, 'The page needs a matching selectable text layer.');
  if (/fcell-10-994001\.pdf$/i.test(pdfPath)) assert.equal(dimensions.pages, 10);
  await page.screenshot({path: path.join(output, 'research-original-page-1.png'), fullPage: true});

  const pageInput = page.getByLabel('论文页码', {exact: true});
  await pageInput.fill('2'); await pageInput.press('Enter'); await settled(2);
  const canvasPng = await page.locator('.rpv-page canvas').evaluate(canvas => canvas.toDataURL('image/png').split(',')[1]);
  fs.writeFileSync(path.join(output, 'canvas-page-2.png'), Buffer.from(canvasPng, 'base64'));
  const layerDiagnostics = await page.evaluate(()=>{
    const target=[...document.querySelectorAll('.rpv-text-layer span')].find(span=>span.textContent.startsWith('extended hours'))||document.querySelector('.rpv-text-layer span');
    const style=getComputedStyle(target),rect=target.getBoundingClientRect();
    const cvs=document.createElement('canvas'),ctx=cvs.getContext('2d');ctx.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const measuredWidth=ctx.measureText(target.textContent).width;
    return {text:target.textContent,width:rect.width,fontSize:style.fontSize,fontFamily:style.fontFamily,fontWeight:style.fontWeight,letterSpacing:style.letterSpacing,color:style.color,textShadow:style.textShadow,fill:style.webkitTextFillColor,transform:style.transform,measuredWidth,fonts:[...document.fonts].map(font=>({family:font.family,status:font.status,weight:font.weight})),devicePixelRatio:devicePixelRatio};
  });
  fs.writeFileSync(path.join(output,'layer-diagnostics.json'),JSON.stringify({layerDiagnostics,warnings},null,2));
  async function dragColumn(side) {
    const target = await page.evaluate(column => {
      const host = document.querySelector('.rpv-page').getBoundingClientRect();
      const viewport = document.querySelector('.rpv-viewport').getBoundingClientRect();
      return [...document.querySelectorAll('.rpv-text-layer span')].map(span => {
        const rect = span.getBoundingClientRect();
        return {text: span.textContent, x: rect.x, y: rect.y, width: rect.width, height: rect.height};
      }).find(item => item.text.trim().length > 25 && item.width > 100 &&
        item.y > viewport.top + 15 && item.y + item.height < viewport.bottom - 20 &&
        (column === 'left' ? item.x < host.x + host.width * .48 : item.x > host.x + host.width * .48));
    }, side);
    assert.ok(target, `A visible ${side}-column sentence is required for drag selection.`);
    await page.mouse.move(target.x + 2, target.y + target.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width - 2, target.y + target.height / 2, {steps: 12});
    await page.mouse.up();
    selections.push({side,target,native:await page.evaluate(()=>{const selection=window.getSelection();return {text:selection?.toString(),anchor:selection?.anchorNode?.parentElement?.outerHTML,focus:selection?.focusNode?.parentElement?.outerHTML};})});
    await page.waitForFunction(() => (document.querySelector('.research-selected blockquote')?.textContent?.length || 0) > 6);
    const value = await page.locator('.research-selected blockquote').textContent();
    assert.ok(value.length <= target.text.length + 8 && (target.text.includes(value.trim()) || value.includes(target.text.trim()) || value.length > target.text.length * .65), `${side}-column drag crossed into another line/column.`);
    return value;
  }
  const leftSelection = await dragColumn('left');
  await page.locator('.research-selected button').click();
  const rightSelection = await dragColumn('right');
  assert.notEqual(leftSelection, rightSelection, 'Left/right columns must yield their own text.');
  await page.screenshot({path: path.join(output, 'research-selected-page-2.png'), fullPage: true});
  const desktopOutput = path.resolve('tmp/research-mode');
  fs.mkdirSync(desktopOutput, {recursive: true});
  await page.screenshot({path: path.join(desktopOutput, 'viewer-desktop.png'), fullPage: true});

  const beforeZoom = await page.locator('.rpv-page canvas').boundingBox();
  await page.getByRole('button', {name: '放大论文', exact: true}).click();
  await settled(2);
  const afterZoom = await page.locator('.rpv-page canvas').boundingBox();
  assert.ok(afterZoom.width > beforeZoom.width, 'Zoom must enlarge the original page and its text layer.');
  const textAlignment = await page.evaluate(() => {
    const canvas = document.querySelector('.rpv-page canvas').getBoundingClientRect();
    const text = document.querySelector('.rpv-text-layer').getBoundingClientRect();
    return {width: Math.abs(canvas.width - text.width), height: Math.abs(canvas.height - text.height), x: Math.abs(canvas.x - text.x), y: Math.abs(canvas.y - text.y)};
  });
  assert.ok(Object.values(textAlignment).every(value => value < 2), 'Text layer must stay aligned with the canvas after zoom.');
  await page.getByRole('button', {name: '论文适应宽度', exact: true}).click(); await settled(2);
  await page.getByRole('button', {name: '章节目录', exact: true}).click();
  await page.getByRole('tab',{name:'搜索',exact:true}).click();
  await page.getByRole('textbox', {name: '搜索论文关键词', exact: true}).fill(/fcell-10-994001\.pdf$/i.test(pdfPath) ? 'fatigue' : 'the');
  const results = page.getByRole('search',{name:'论文原文搜索'}).getByRole('button');
  await results.first().waitFor();
  assert.ok(await results.count() > 0, 'Search results should identify PDF page numbers.');
  await results.first().click();
  await page.waitForFunction(() => document.querySelectorAll('.rpv-search-markers i').length > 0);
  const markedPage = Number(await pageInput.inputValue());
  await page.screenshot({path: path.join(output, 'research-search.png'), fullPage: true});

  // Rapid page switches must never leave the final page labelled with another page's content.
  for (const number of [3, 5, 4, 2, 3]) {
    if (number > dimensions.pages) continue;
    await pageInput.fill(String(number)); await pageInput.press('Enter');
  }
  const finalPage = Math.min(3, dimensions.pages);
  await settled(finalPage);
  assert.equal(await pageInput.inputValue(), String(finalPage));
  assert.equal(await page.locator('.rpv-page canvas').count(), 1);
  assert.equal(await page.locator('.rpv-text-layer').count(), 1);
  assert.equal(await page.locator('.rpv-page-error').count(), 0);

  await page.reload({waitUntil: 'domcontentloaded'});
  await settled(finalPage);
  assert.equal(await pageInput.inputValue(), String(finalPage), 'Reading page and local PDF should survive reopening.');
  await page.setViewportSize({width: 900, height: 900});
  await settled(finalPage);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'The research workbench must not overflow the window.');
  assert.deepEqual(paidCalls, [], 'PDF viewing/search must never call a paid AI endpoint.');
  assert.deepEqual(errors, [], 'Unexpected browser runtime errors.');
  report = {passed: true, origin, deviceScaleFactor, pages: dimensions.pages, canvas: dimensions, markedPage,
    checks: ['original PDF canvas', 'device-density rendering', 'left/right column drag selection', 'zoom/text alignment', 'full-document search and markers', 'rapid page-switch cancellation', 'PDF/page restoration', 'responsive viewport', 'no paid AI calls', 'no runtime exceptions'],
    screenshots: ['research-original-page-1.png', 'research-selected-page-2.png', 'research-search.png'].map(name => path.join(output, name))};
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  if (testPage) {
    await testPage.screenshot({path: path.join(output, 'failure.png'), fullPage: true}).catch(() => {});
    const diagnostic = {error: error.message, errors, warnings, selections, url: testPage.url(), body: (await testPage.locator('body').innerText()).slice(0, 9000)};
    fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify(diagnostic, null, 2));
    console.error(JSON.stringify(diagnostic, null, 2));
  }
  throw error;
} finally {await browser.close();}
