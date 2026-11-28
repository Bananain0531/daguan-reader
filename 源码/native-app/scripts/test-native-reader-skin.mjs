import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const native = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const origin = new URL(process.env.TRANSIGHT_NATIVE_TEST_ORIGIN || 'http://127.0.0.1:1420').origin;
assert.ok(new URL(origin).hostname === '127.0.0.1', 'Use an isolated local preview');
const output = path.join(native, 'test-results', 'reader-skin');
const playwright = process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const {chromium} = await import(pathToFileURL(playwright).href);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function memoryLibrary() {
  const id = 'folder-' + randomUUID();
  const entries = new Map(), readers = new Map(), writers = new Map();
  const make = (name, kind) => {
    const info = {id: randomUUID(), name, kind};
    const entry = {info, children: new Map(), bytes: Buffer.alloc(0)};
    entries.set(info.id, entry);
    return entry;
  };
  const root = make('Synthetic library', 'directory');
  const marker = make('transight-library.json', 'file');
  marker.bytes = Buffer.from(JSON.stringify({format: 'transight-library', version: 1, id}));
  root.children.set(marker.info.name, marker);
  const storage = make('.transight', 'directory');
  root.children.set('.transight', storage);
  for (const name of ['records', 'files']) storage.children.set(name, make(name, 'directory'));

  async function ipc(command, args = {}) {
    const current = entries.get(args.id);
    switch (command) {
      case 'account_service_status': return {configured: false, sessionPersistence: 'process'};
      case 'account_service_clear_local_session': return true;
      case 'native_close_ready':
      case 'native_close_finish':
      case 'account_service_cancel': return;
      case 'native_folder_restore': return args.libraryId === id ? root.info : null;
      case 'native_folder_child': {
        let child = current.children.get(args.name);
        if (!child && args.create) {
          child = make(args.name, args.kind);
          current.children.set(args.name, child);
        }
        if (!child) throw {code: 'not_found', message: 'Synthetic file missing'};
        return child.info;
      }
      case 'native_folder_list': return [...current.children.values()].map(entry => entry.info);
      case 'native_folder_read_begin': {
        const reader = randomUUID();
        readers.set(reader, current.bytes);
        return {id: reader, name: current.info.name, bytes: current.bytes.length, sha256: sha(current.bytes)};
      }
      case 'native_files_read_import':
        return [...readers.get(args.id).subarray(args.offset, args.offset + args.length)];
      case 'native_files_release_import': readers.delete(args.id);return;
      case 'native_folder_write_begin': {
        const writer = randomUUID();
        writers.set(writer, {entry: current, bytes: Buffer.alloc(0)});
        return {id: writer};
      }
      case 'native_folder_write': {
        const writer = writers.get(args.id);
        assert.equal(writer.bytes.length, args.offset);
        writer.bytes = Buffer.concat([writer.bytes, Buffer.from(args.bytes)]);
        return writer.bytes.length;
      }
      case 'native_folder_write_finish': {
        const writer = writers.get(args.id);
        assert.equal(writer.bytes.length, args.expectedBytes);
        assert.equal(sha(writer.bytes), args.expectedSha256);
        writer.entry.bytes = writer.bytes;
        writers.delete(args.id);
        return {bytes: writer.bytes.length, sha256: sha(writer.bytes)};
      }
      case 'native_folder_write_abort': writers.delete(args.id);return;
      case 'native_folder_remove': current.children.delete(args.name);return;
      default: throw Error('Unexpected synthetic IPC ' + command);
    }
  }

  return {id, ipc};
}

await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'msedge', headless: true});
const checks = [];
let page;
try {
  const library = memoryLibrary();
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  const errors = [];
  await context.exposeBinding('syntheticIPC', (_, command, args) => library.ipc(command, args));
  await context.addInitScript(id => {
    localStorage.setItem('transight.library-selection', id);
    localStorage.setItem('transight:native-appearance:v1', 'dark');
    window.__TAURI_INTERNALS__ = {invoke: (command, args) => window.syntheticIPC(command, args)};
  }, library.id);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    return route.abort();
  });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('button', {name: '游客进入', exact: true}).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-app-theme'), 'dark');
  await page.screenshot({path: path.join(output, 'login-dark.png')});
  checks.push('Restores the last device appearance before a library opens');

  await page.getByRole('button', {name: '游客进入', exact: true}).click();
  await page.getByRole('heading', {name: '英语书架', exact: true}).waitFor();
  const gotoMode = async (name, heading) => {
    const mode = page.locator('.reading-mode-nav').getByRole('link', {name, exact: true});
    if ((await page.locator('.reading-mode-nav [aria-current="page"]').innerText()).trim() !== name) await mode.click();
    await page.getByRole('heading', {name: heading, exact: name !== '科研阅读'}).waitFor();
  };
  const geometry = async () => page.evaluate(() => {
    const header = document.querySelector('.reader-app-header');
    const selectors = [
      '.app-brand-mark', '.reading-mode-nav', ...[1, 2, 3].map(i => '.reading-mode-nav > :nth-child(' + i + ')'),
      '.app-settings-trigger', '.app-ai-trigger', '.app-import-trigger', '.app-more-trigger', '.app-account-slot',
    ];
    const positions = Object.fromEntries(selectors.map(selector => {
      const rect = header.querySelector(selector).getBoundingClientRect();
      return [selector, [rect.x, rect.y, rect.width, rect.height].map(Math.round)];
    }));
    return {positions, horizontalOverflow: header.scrollWidth - header.clientWidth};
  });
  for (const width of [1920, 1440, 1280, 820, 767, 390, 320]) {
    await page.setViewportSize({width, height: 900});
    await gotoMode('英语阅读', '英语书架');
    const english = await geometry();
    assert.ok(english.horizontalOverflow <= 1, JSON.stringify(english));
    for (const [mode, heading] of [['中文阅读', '中文书架'], ['科研阅读', '科研文献库']]) {
      await gotoMode(mode, heading);
      assert.deepEqual(await geometry(), english, 'Header jumps at ' + width + 'px in ' + mode);
    }
    assert.ok(await page.getByRole('button', {name: '更多操作', exact: true}).isVisible());
  }
  checks.push('Brand, mode tabs, and action slots are pixel-stable across three modes at seven window widths');

  await page.getByRole('button', {name: '更多操作', exact: true}).click();
  assert.equal(await page.getByRole('menuitem', {name: 'AI 接口', exact: true}).count(), 0);
  assert.equal(await page.getByRole('menuitem', {name: '词典管理', exact: true}).count(), 0);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width: 1440, height: 900});
  await page.getByRole('button', {name: '阅读设置', exact: true}).click();
  const settings = page.getByRole('dialog', {name: '阅读设置'});
  await settings.waitFor();
  const dark = settings.getByRole('button', {name: /夜间/});
  await dark.click();
  await page.waitForFunction(() => document.documentElement.dataset.appTheme === 'dark');
  await settings.getByText('设置已保存在本机', {exact: true}).waitFor();
  await page.screenshot({path: path.join(output, 'research-settings-dark.png'), animations: 'disabled'});
  await settings.getByRole('button', {name: '关闭阅读设置', exact: true}).click();
  await settings.waitFor({state: 'hidden'});
  await page.screenshot({path: path.join(output, 'research-dark.png'), animations: 'disabled'});
  await gotoMode('中文阅读', '中文书架');
  assert.equal(await page.locator('html').getAttribute('data-app-theme'), 'dark');
  await page.screenshot({path: path.join(output, 'chinese-dark.png')});
  await page.getByRole('button', {name: '更多操作', exact: true}).click();
  assert.equal(await page.getByRole('menuitem', {name: '词典管理', exact: true}).count(), 0);
  await page.keyboard.press('Escape');
  await gotoMode('英语阅读', '英语书架');
  assert.equal(await page.locator('html').getAttribute('data-app-theme'), 'dark');
  await page.getByRole('button', {name: '更多操作', exact: true}).click();
  await page.getByRole('menuitem', {name: '词典管理', exact: true}).waitFor();
  await page.keyboard.press('Escape');
  checks.push('Mobile tools and mode-only menu items stay accessible, with one shared theme');

  await page.getByRole('button', {name: '阅读设置', exact: true}).click();
  await settings.getByRole('button', {name: /纸色/}).click();
  await page.waitForFunction(() => document.documentElement.dataset.appTheme === 'paper');
  await page.keyboard.press('Escape');
  await settings.waitFor({state: 'hidden'});
  await page.screenshot({path: path.join(output, 'english-paper.png')});
  await page.locator('.shelf-book-open').first().click();
  const word = page.locator('.reading-text .word').first();
  await word.click();
  const resize = page.getByRole('separator', {name: '调整英语阅读助手宽度'});
  const bounds = await resize.boundingBox();
  const original = Number(await resize.getAttribute('aria-valuenow'));
  assert.ok(bounds);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 40);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 75, bounds.y + 40, {steps: 8});
  await page.waitForFunction(width => Number(document.querySelector('.reader-panel-resize-handle').getAttribute('aria-valuenow')) > width, original);
  const liveWidth = Number(await resize.getAttribute('aria-valuenow'));
  assert.equal(Math.round((await page.locator('#reader-assistant').boundingBox()).width), liveWidth);
  await page.mouse.up();
  assert.equal(Number(await resize.getAttribute('aria-valuenow')), liveWidth);
  await page.screenshot({path: path.join(output, 'english-reading.png'), animations: 'disabled'});
  checks.push('The assistant edge and divider move together before pointer release');
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'report.json'), JSON.stringify({status: 'PASS', checks}, null, 2));
  for (const check of checks) console.log('PASS ' + check);
} catch (error) {
  await page?.screenshot({path: path.join(output, 'failure.png')}).catch(() => {});
  await writeFile(path.join(output, 'report.json'), JSON.stringify({status: 'FAIL', checks, error: String(error)}, null, 2));
  throw error;
} finally {
  await browser.close();
}
