// The opt-in research preview seeds a real multi-page PDF and cached translations.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

const {chromium} = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const origin = process.env.TRANSIGHT_PREVIEW_ORIGIN || 'http://127.0.0.1:1439';
const url = origin + '/?layout=phone&design=4&reader=research';
const browser = await chromium.launch({channel: 'msedge', headless: true});
const context = await browser.newContext({
  viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await context.route('**/*', route => {
  const target = new URL(route.request().url());
  if (/^https?:$/.test(target.protocol) && target.origin !== origin) {
    errors.push('External request: ' + target.origin);
    return route.abort();
  }
  return route.continue();
});

const viewport = page.locator('.rpv-original-viewport');
const menu = page.getByRole('combobox', {name: '页面翻译显示方式'});
const mask = viewport.locator('.rpv-page-translation-mask').first();
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
  type, touchPoints: points.map(([x, y], id) => ({x, y, id})),
});
async function rendered(number) {
  await page.waitForFunction(n => {
    const node = document.querySelector('.rpv-original-viewport .rpv-page');
    return node?.getAttribute('aria-busy') === 'false'
      && node.querySelector('canvas')?.dataset.renderedPage === String(n);
  }, number);
}
function measure() {
  const view = document.querySelector('.rpv-original-viewport');
  const pdf = view.querySelector('.rpv-page').getBoundingClientRect();
  const line = [...view.querySelectorAll('.rpv-text-layer span')].find(node => node.textContent.trim());
  const rect = line.getBoundingClientRect();
  return [view.scrollLeft, view.scrollTop, pdf.x, pdf.y, pdf.width, pdf.height, rect.x, rect.y];
}
async function switchLayer(name, number) {
  const before = await page.evaluate(measure);
  await page.evaluate(() => {
    const canvas = document.querySelector('.rpv-original-viewport .rpv-page canvas');
    window.__switchFrames = [];
    window.__observeSwitch = true;
    const sample = () => {
      if (!window.__observeSwitch) return;
      const rect = canvas.getBoundingClientRect();
      window.__switchFrames.push([rect.x, rect.y, rect.width, rect.height, canvas.isConnected]);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await menu.tap();
  await page.getByRole('option', {name, exact: true}).tap();
  await page.waitForFunction(() => getComputedStyle(document.body).pointerEvents !== 'none');
  await rendered(number);
  await mask.waitFor({state: name === '译本' ? 'visible' : 'detached'});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const samples = await page.evaluate(() => {
    window.__observeSwitch = false;
    return window.__switchFrames;
  });
  const failed = samples.find(frame => !frame[4] ||
    frame.slice(0, 4).some((n, i) => Math.abs(n - samples[0][i]) > 1));
  assert.equal(failed, undefined, 'The PDF moved or changed size during the switch: ' + JSON.stringify(failed));
  const after = await page.evaluate(measure);
  assert(before.every((n, i) => Math.abs(n - after[i]) <= 1),
    'Scroll offsets, page bounds or source line moved: ' + JSON.stringify({before, after}));
}
async function pan() {
  const view = await viewport.boundingBox();
  const x = view.x + view.width * .68, y = view.y + view.height * .67;
  await touch('touchStart', [[x, y]]);
  for (let step = 12; step <= 72; step += 12) {
    await touch('touchMove', [[x - step, y - step]]);
  }
  await touch('touchEnd', []);
}

try {
  await page.goto(url);
  await rendered(1);
  if (!await menu.isVisible()) await page.getByRole('button', {name: '翻译', exact: true}).tap();
  await page.getByRole('button', {name: '论文下一页'}).tap();
  await rendered(2);
  const view = await viewport.boundingBox();
  const x = view.x + view.width / 2, y = view.y + view.height / 2;
  await touch('touchStart', [[x - 22, y], [x + 22, y]]);
  for (let span = 32; span <= 102; span += 10) {
    await touch('touchMove', [[x - span, y], [x + span, y]]);
  }
  await touch('touchEnd', []);
  await page.waitForFunction(() => {
    const v = document.querySelector('.rpv-original-viewport');
    return !v.hasAttribute('data-pinch-zoom') && v.scrollWidth > v.clientWidth + 90 && v.scrollHeight > v.clientHeight + 90;
  });
  await rendered(2);
  await pan();
  await page.waitForFunction(() => {
    const view = document.querySelector('.rpv-original-viewport');
    return view.scrollTop > 30 && view.scrollLeft > 30;
  });
  for (const layer of ['译本', '原文', '译本']) await switchLayer(layer, 2);
  await pan();
  await switchLayer('原文', 2);
  console.log('PASS Real pinch and diagonal touch pan, page 2, four switches without a displaced frame or source line.');

  await switchLayer('译本', 2);
  await page.getByRole('button', {name: '中文译本下一页'}).tap();
  await rendered(3);
  await mask.waitFor();
  await viewport.locator('.rpv-page-translation-region').nth(2).tap();
  const dialog = page.getByRole('dialog', {name: '当前译段中英对照'});
  await dialog.waitFor();
  assert((await dialog.locator('[lang=zh-CN]').textContent()).trim().length > 0);
  await page.getByRole('button', {name: '关闭译段对照'}).tap();
  await switchLayer('原文', 3);
  const selectable = viewport.locator('.rpv-text-layer span').filter({hasText: /\w/}).nth(3);
  await selectable.scrollIntoViewIfNeeded();
  const point = await viewport.evaluate(view => {
    // At high zoom a single PDF text run can be much wider than the phone.
    for (const span of view.querySelectorAll('.rpv-text-layer span')) {
      const text = span.firstChild;
      if (text?.nodeType !== Node.TEXT_NODE) continue;
      for (let index = 0; index < text.length; index += 3) {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + 1);
        const rect = range.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        if (document.elementFromPoint(x, y) === span && document.caretRangeFromPoint(x, y)?.startContainer === text) {
          return [x, y];
        }
      }
    }
    throw new Error('No visible, hit-testable source text');
  });
  await touch('touchStart', [point]);
  try {
    await page.waitForFunction(() => window.getSelection()?.toString().trim(), undefined, {timeout: 3500});
  } finally {
    await touch('touchEnd', []);
  }
  console.log('PASS Translated page turns update the original page, tapping opens the translated passage, and long press selects source text.');

  await page.evaluate(() => {
    const layout = Object.keys(localStorage).find(key => key.startsWith('transight-research-phone:') && key.endsWith('"layout"]'));
    if (!layout) throw new Error('Missing research layout');
    localStorage.removeItem(layout.replace('"layout"]', '"viewport"]'));
    localStorage.setItem(layout, JSON.stringify({open: true, mode: 'translation'}));
    localStorage.setItem(layout.replace('"layout"]', '"translation"]'),
      JSON.stringify({page: 2, zoom: 1.8, left: .42, top: .21}));
  });
  await page.goto(url);
  await rendered(2);
  await mask.waitFor();
  const restored = await page.evaluate(measure);
  const horizontalRange = await viewport.evaluate(el => el.scrollWidth - el.clientWidth);
  assert(Math.abs(restored[0] - horizontalRange * .42) <= 1, JSON.stringify(restored));
  assert(Math.abs(restored[1] - restored[5] * .21) <= 1, JSON.stringify(restored));
  assert(Math.abs(restored[4] - 612 * 1.8) <= 1, JSON.stringify(restored));
  await switchLayer('原文', 2);
  console.log('PASS A legacy translated-view bookmark restores page, magnification and both offsets.');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
