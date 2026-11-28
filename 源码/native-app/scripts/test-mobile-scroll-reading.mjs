import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'vite';

const app = path.resolve(import.meta.dirname, '..');
const root = path.resolve(app, '..').replaceAll('\\', '/');
const results = path.join(app, 'test-results/mobile-scroll-reading');
fs.mkdirSync(results, {recursive: true});
const checks = [], errors = [], external = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser, page, cdp;

async function check(name, run) {
  await run();
  checks.push(name);
  console.log('PASS ' + name);
}

const viewport = () => page.locator('[data-mobile-book-surface]');
const button = name => page.getByRole('button', {name, exact: true});

async function swipe() {
  const {x, y, width, height} = await viewport().boundingBox();
  const points = [0.82, 0.72, 0.60, 0.48, 0.34, 0.19].map(part => ({x: Math.round(x + width / 2), y: Math.round(y + height * part)}));
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [points[0]]});
  for (const point of points.slice(1)) {
    await wait(28);
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [point]});
  }
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  await viewport().evaluate(surface => new Promise(resolve => {
    let top = surface.scrollTop;
    let lastMovement = performance.now();
    function frame(now) {
      if (surface.scrollTop !== top) {
        top = surface.scrollTop;
        lastMovement = now;
      }
      if (now - lastMovement > 200) resolve();
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
}

async function choosePageMode(value) {
  await button('更多阅读操作').tap();
  await button('阅读设置').tap();
  await page.getByRole('radiogroup', {name: '翻页方式'}).getByRole('radio', {name: value === 'scroll' ? '上下滚动' : '固定分页'}).check();
  await button('关闭阅读设置').tap();
}
async function centerTap() {
  const {x, y, width, height} = await viewport().boundingBox();
  await page.touchscreen.tap(x + width / 2, y + height / 2);
}

async function readAnchor() {
  return page.evaluate(async () => {
    const {db, owner} = window.scrollFixture;
    const key = location.pathname === '/chinese' ? 'chinese:state:scroll-zh' : 'english:entry:scroll-en';
    const item = await db.localGet(owner, key);
    const pos = item?.position || item;
    return pos && {chapter: pos.chapter, paragraph: pos.paragraph, offset: pos.offset};
  });
}

async function nearText(chapter) {
  return viewport().evaluate((surface, chapter) => {
    const bounds = surface.getBoundingClientRect();
    return [...surface.querySelectorAll('p[data-chapter="' + chapter + '"]')].some(p => {
      const r = p.getBoundingClientRect();
      return r.top < bounds.bottom - 30 && r.bottom > bounds.top + 30;
    });
  }, chapter);
}

async function pressWord() {
  const at = await viewport().evaluate(surface => {
    const bounds = surface.getBoundingClientRect();
    for (const p of surface.querySelectorAll('p[data-paged-paragraph]')) {
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let node;
      while (node = walker.nextNode()) {
        for (let index = 0; index < Math.min(node.length - 1, 240); index += 9) {
          const range = new Range();
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width > 2 && rect.top > bounds.top + 100 && rect.bottom < bounds.bottom - 120) {
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
          }
        }
      }
    }
    throw new Error('No visible text to select');
  });
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [at]});
  await wait(620);
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
}

try {
  server = await createServer({root: app, configFile: path.join(app, 'vite.config.ts'), server: {host: '127.0.0.1', port: 0, hmr: false}});
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const {chromium} = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs'));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const context = await browser.newContext({viewport: {width: 390, height: 824}, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/^https?:/.test(url.protocol) && url.origin !== origin) {
      external.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  cdp = await context.newCDPSession(page);
  await page.goto(origin);
  await page.getByRole('heading', {name: '选择资料保存文件夹', exact: true}).waitFor();
  await page.evaluate(async root => {
    const db = await import('/@fs/' + root + '/lib/local-data/database.ts');
    const {useBrowserLibrary} = await import('/@fs/' + root + '/lib/local-data/disk-library.ts');
    const {saveLocalBook} = await import('/@fs/' + root + '/lib/local-data/library.ts');
    const {saveLocalChineseBook} = await import('/@fs/' + root + '/lib/local-data/chinese.ts');
    const owner = 'scroll-reader-test-' + crypto.randomUUID();
    const make = (id, title, zh) => ({
      id, title, author: 'Synthetic', format: 'TXT',
      chapters: Array.from({length: 4}, (_, chapter) => ({
        id: 'chapter-' + chapter,
        title: zh ? '第 ' + (chapter + 1) + ' 章' : 'Chapter ' + (chapter + 1),
        kind: 'content',
        paragraphs: Array.from({length: 4}, (_, paragraph) => zh
          ? '走过安静的小路，灯光从旧书店的门口透了出来。'.repeat(8) + ' 段落 ' + paragraph
          : 'The lantern stood beside the quiet river. Mara kept reading past the dark window. '.repeat(3) + ' Paragraph ' + paragraph),
      })),
    });
    await saveLocalBook(owner, make('scroll-en', 'River Scroll', false), new Blob(['English original']));
    await saveLocalChineseBook(owner, make('scroll-zh', '连读样本', true), new Blob(['中文原文']));
    window.scrollFixture = {db, owner};
    useBrowserLibrary(owner);
  }, root);

  await page.getByRole('button',{name:/^(?:继续阅读|阅读) River Scroll$/}).tap();
  await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
  await choosePageMode('scroll');
  await viewport().waitFor();
  assert.equal(await page.getByRole('navigation', {name: '阅读快捷操作'}).getByRole('button', {name: '笔记', exact:true}).count(), 0);
  await button('沉浸').tap();

  await check('The mobile reading menu enables uninterrupted touch scroll across chapter boundaries', async () => {
    assert.equal(await page.locator('.paged-reader-footer').count(), 0);
    assert.equal(await button('返回书架').isVisible(), false);
    const inLaterChapter = async () => await nearText(1) || await nearText(2) || await nearText(3);
    for (let tries = 0; tries < 4 && !await inLaterChapter(); tries++) await swipe();
    assert.ok(await inLaterChapter());
    assert.ok(await viewport().evaluate(node => node.scrollTop > 300));
    assert.equal(await button('返回书架').isVisible(), false);
    await page.screenshot({path: path.join(results, 'immersive-scroll.png')});
  });

  await check('Center tap toggles tools without moving the scroll viewport or text', async () => {
    const before = await viewport().boundingBox();
    const top = await viewport().evaluate(node => node.scrollTop);
    await centerTap();
    await button('更多阅读操作').waitFor();
    assert.deepEqual(await viewport().boundingBox(), before);
    assert.equal(await viewport().evaluate(node => node.scrollTop), top);
    await page.screenshot({path: path.join(results, 'scroll-controls.png')});
    await centerTap();
    await button('显示阅读工具').waitFor();
    assert.equal(await viewport().evaluate(node => node.scrollTop), top);
  });

  await check('Assistant releases the live DOM range, then touch lookup, selection tools and bookmarks remain available', async () => {
    if (await button('显示阅读工具').isVisible()) await button('显示阅读工具').tap();
    await pressWord();
    const selection = page.getByRole('toolbar', {name: '英文选文操作'});
    await selection.waitFor();
    // A desktop test browser does not consistently create a native touch range on long press.
    // Keep an actual DOM range alive for the overlay path to release.
    await viewport().evaluate(host => {
      const visible = host.getBoundingClientRect();
      for (const p of host.querySelectorAll('p[data-paged-paragraph]')) {
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let text;
        while (text = walker.nextNode()) {
          for (const match of text.data.matchAll(/\blantern\b/g)) {
            const range = document.createRange();
            range.setStart(text, match.index);
            range.setEnd(text, match.index + match[0].length);
            const rect = range.getBoundingClientRect();
            if (rect.top < visible.top + 40 || rect.bottom > visible.bottom - 40) continue;
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            return;
          }
        }
      }
      throw new Error('No visible source for live selection');
    });
    assert.equal(await page.evaluate(() => getSelection().toString()), 'lantern');
    await button('打开 AI 助读').tap();
    await page.getByLabel('阅读助手', {exact: true}).waitFor();
    assert.equal(await page.evaluate(() => getSelection().isCollapsed), true);
    await button('收起阅读助手').tap();
    await selection.waitFor();
    await selection.getByRole('button', {name: '翻译 / 解析', exact: true}).tap();
    await page.getByLabel('阅读助手', {exact: true}).waitFor();
    await button('收起阅读助手').tap();
    const close = button('关闭选文操作');
    if (await close.isVisible()) await close.tap();
    if (await button('显示阅读工具').isVisible()) await button('显示阅读工具').tap();
    await button('更多阅读操作').tap();
    await button('添加书签').tap();
    await page.waitForFunction(async () => {
      const {db, owner} = window.scrollFixture;
      const value = await db.localGet(owner, 'english:annotations:scroll-en');
      return value?.annotations.some(item => item.kind === 'bookmark');
    });
  });

  await check('Scroll and page modes switch without losing the original paragraph and offset', async () => {
    const anchor = await readAnchor();
    assert.ok(anchor?.chapter >= 0 && Number.isInteger(anchor?.paragraph));
    await choosePageMode('paged');
    await page.locator('.paged-reader-footer').waitFor();
    const fragments = page.locator(`.paged-reader-stack p[data-chapter="${anchor.chapter}"][data-paragraph="${anchor.paragraph}"]`);
    await fragments.first().waitFor();
    assert.ok(await fragments.evaluateAll((nodes, offset) => nodes.some(node =>
      Number(node.dataset.start) <= offset && Number(node.dataset.end) >= offset), anchor.offset));
    await choosePageMode('scroll');
    await viewport().waitFor();
    await wait(300);
    assert.ok(await nearText(anchor.chapter));
    await button('返回书架').tap();
    await button('继续阅读 River Scroll').tap();
    await viewport().waitFor();
    await wait(300);
    assert.ok(await nearText(anchor.chapter));
  });

  await check('Chinese reading uses the saved continuous preference', async () => {
    await page.evaluate(() => {
      history.pushState({}, '', '/chinese?book=scroll-zh');
      window.dispatchEvent(new Event('transight:native-route'));
    });
    await viewport().waitFor();
    await page.getByLabel('中文正文', {exact: true}).waitFor();
    const shortcuts = page.getByRole('navigation', {name: '阅读快捷操作'});
    await shortcuts.waitFor();
    assert.equal(await shortcuts.getByRole('button', {name: '笔记', exact:true}).count(), 0);
    await swipe();
    assert.ok(await viewport().evaluate(node => node.scrollTop > 180));
    assert.equal(await button('返回书架').isVisible(), true);
    await page.screenshot({path: path.join(results, 'chinese-scroll.png')});
  });

  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  fs.writeFileSync(path.join(results, 'report.json'), JSON.stringify({status: 'PASS', checks, errors, external}, null, 2));
} catch (error) {
  await page?.screenshot({path: path.join(results, 'failure.png')}).catch(() => {});
  fs.writeFileSync(path.join(results, 'report.json'), JSON.stringify({status: 'FAIL', checks, errors, external, error: error.stack}, null, 2));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
}
