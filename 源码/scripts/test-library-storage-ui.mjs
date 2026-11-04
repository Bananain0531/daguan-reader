import assert from 'node:assert/strict';

const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const origin = process.env.TRANSIGHT_TEST_ORIGIN || 'http://127.0.0.1:5173';
const browser = await chromium.launch({channel: 'msedge', headless: true});
let currentPage;

async function openReader(options = {}) {
  const context = await browser.newContext({acceptDownloads: true, ...options});
  // Keep a fixture from reloading during a running import when the dev server hot-updates.
  await context.routeWebSocket('**/*', () => {});
  await context.addInitScript(() => {
    window.qaModule = pathname => import(performance.getEntriesByType('resource')
      .map(entry => entry.name).findLast(url => new URL(url).pathname === pathname) || pathname);
    // Simulate the system chooser while using a real browser filesystem handle.
    window.qaDirectoryPicks = 0;
    Object.defineProperty(window, 'showDirectoryPicker', {configurable: true, value: async () => {
      window.qaDirectoryPicks++;
      const root = await navigator.storage.getDirectory();
      const parent = await root.getDirectoryHandle('qa-reader-folder', {create: true});
      const selected = sessionStorage.getItem('qaSelectExistingFolder');
      return selected ? parent.getDirectoryHandle(selected) : parent;
    }});
    Object.defineProperty(window, 'showSaveFilePicker', {configurable: true, value: undefined});
  });
  await context.route('**/api/**', route => route.fulfill({status: 401, json: {error: 'QA offline account'}}));
  const page = await context.newPage();
  currentPage = page;
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => console.error(error.message));
  await page.goto(origin, {waitUntil: 'domcontentloaded'});
  return page;
}

async function openDataPanel(page) {
  await page.getByRole('button', {name: '更多操作'}).click();
  await page.getByRole('menuitem', {name: '本机资料与备份'}).click();
  await page.getByRole('heading', {name: '备份与恢复'}).waitFor();
}

async function archiveBytes(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name: '导出全部资料', exact: true}).click(),
  ]);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return {name: download.suggestedFilename(), mimeType: 'application/zip', buffer: Buffer.concat(chunks)};
}

async function readFixture(page) {
  return page.evaluate(async () => {
    const db = await window.qaModule('/lib/local-data/database.ts');
    return db.localGet(db.activeLocalWorkspace(), 'qa:library-storage-fixture');
  });
}

async function readOriginal(page, id) {
  return page.evaluate(async bookId => {
    const db = await window.qaModule('/lib/local-data/database.ts');
    const files = await window.qaModule('/lib/local-data/file-store.ts');
    return (await files.readLocalFile(db.activeLocalWorkspace(), `english:file:${bookId}`))?.text();
  }, id);
}

try {
  const desktop = await openReader({viewport: {width: 1395, height: 884}});
  await desktop.getByRole('heading', {name: '选择资料保存位置'}).waitFor();
  assert.equal(await desktop.evaluate(() => window.qaDirectoryPicks), 0);
  await desktop.getByRole('button', {name: '创建文件夹资料库'}).click();
  await desktop.getByRole('heading', {name: '英语书架', exact: true}).waitFor();
  await desktop.locator('[data-reader-ready="true"]').waitFor();
  const original = 'Chapter One\n\nMara stood by the river and thought about the letter.\n\nShe had promised to keep the appointment.\n';
  await desktop.getByRole('button', {name: '导入书籍', exact: true}).click();
  const [chooser] = await Promise.all([
    desktop.waitForEvent('filechooser'),
    desktop.getByRole('button', {name: /普通导入/}).click(),
  ]);
  await chooser.setFiles({name: 'StorageFixture.txt', mimeType: 'text/plain', buffer: Buffer.from(original)});
  const book = desktop.locator('[data-book-id]').filter({hasText: 'StorageFixture'});
  await book.waitFor();
  const bookId = await book.getAttribute('data-book-id');
  assert.ok(bookId);
  assert.equal(await readOriginal(desktop, bookId), original);
  await desktop.evaluate(async () => {
    const db = await window.qaModule('/lib/local-data/database.ts');
    await db.localSet(db.activeLocalWorkspace(), 'qa:library-storage-fixture', {note: '来自电脑的资料'});
  });
  assert.deepEqual(await desktop.evaluate(async () => {
    const db = await window.qaModule('/lib/local-data/database.ts');
    const disk = await window.qaModule('/lib/local-data/disk-library.ts');
    return disk.diskRecords(db.activeLocalWorkspace()).get('qa:library-storage-fixture');
  }), {note: '来自电脑的资料'}, 'Folder mode must persist records in the chosen folder');
  await openDataPanel(desktop);
  await desktop.getByText(/^文件夹资料库 · /).waitFor();
  const fromDesktop = await archiveBytes(desktop);
  assert.equal(fromDesktop.buffer.subarray(0, 2).toString(), 'PK');

  const mobile = await openReader({
    viewport: {width: 412, height: 915}, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  });
  await mobile.getByRole('heading', {name: '英语书架', exact: true}).waitFor();
  assert.equal(await mobile.evaluate(() => window.qaDirectoryPicks), 0, 'Mobile opened a directory chooser on startup');
  await openDataPanel(mobile);
  await mobile.getByText('浏览器资料库 · 自动保存', {exact: true}).waitFor();
  await mobile.locator('.library-restore input').setInputFiles(fromDesktop);
  await mobile.getByRole('button', {name: '恢复到浏览器'}).click();
  await mobile.getByRole('heading', {name: '备份与恢复'}).waitFor({state: 'hidden'});
  assert.deepEqual(await readFixture(mobile), {note: '来自电脑的资料'});
  assert.equal(await readOriginal(mobile, bookId), original);
  await mobile.evaluate(async () => {
    const db = await window.qaModule('/lib/local-data/database.ts');
    await db.localSet(db.activeLocalWorkspace(), 'qa:library-storage-fixture', {note: '来自手机的修改'});
  });
  await openDataPanel(mobile);
  const fromMobile = await archiveBytes(mobile);
  await mobile.getByText(/上次生成资料包/).waitFor();
  await mobile.evaluate(async () => {
    const db = await window.qaModule('/lib/local-data/database.ts');
    await db.localSet(db.activeLocalWorkspace(), 'qa:library-storage-fixture', {note: '导出后新修改'});
  });
  await mobile.getByText('有新修改尚未导出。', {exact: true}).waitFor();
  assert.equal(await mobile.evaluate(() => window.qaDirectoryPicks), 0, 'Mobile browser mode asked for a directory');
  await mobile.getByRole('button', {name: '复制现有资料到文件夹'}).click();
  await mobile.getByRole('heading', {name: '备份与恢复'}).waitFor({state: 'hidden'});
  assert.equal(await mobile.evaluate(() => window.qaDirectoryPicks), 1);
  assert.deepEqual(await readFixture(mobile), {note: '导出后新修改'});
  await openDataPanel(mobile);
  await mobile.getByRole('button', {name: '打开浏览器资料库', exact: true}).click();
  await mobile.getByRole('heading', {name: '备份与恢复'}).waitFor({state: 'hidden'});
  assert.deepEqual(await readFixture(mobile), {note: '导出后新修改'}, 'Copying to a folder must preserve the previous browser library');

  const destination = await openReader({viewport: {width: 1395, height: 884}});
  await destination.getByRole('heading', {name: '选择资料保存位置'}).waitFor();
  await destination.locator('.library-restore input').setInputFiles(fromMobile);
  await destination.getByRole('button', {name: '恢复到文件夹'}).click();
  await destination.getByRole('heading', {name: '英语书架', exact: true}).waitFor();
  assert.deepEqual(await readFixture(destination), {note: '来自手机的修改'});
  assert.equal(await readOriginal(destination, bookId), original);
  await destination.reload({waitUntil: 'domcontentloaded'});
  await destination.getByRole('heading', {name: '英语书架', exact: true}).waitFor();
  assert.deepEqual(await readFixture(destination), {note: '来自手机的修改'});
  await destination.evaluate(async () => {
    const disk = await window.qaModule('/lib/local-data/disk-library.ts');
    sessionStorage.setItem('qaSelectExistingFolder', disk.getDiskLibraryState().name);
    // The chooser fixture itself uses OPFS. Clear only the browser's link to it.
    localStorage.clear();
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase('transight-library-handles');
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Folder handle metadata remained open'));
    });
  });
  await destination.reload({waitUntil: 'domcontentloaded'});
  const setup = destination.getByRole('heading', {name: '选择资料保存位置'});
  const shelf = destination.getByRole('heading', {name: '英语书架', exact: true});
  await setup.or(shelf).waitFor();
  if (await shelf.isVisible()) await openDataPanel(destination);
  await destination.getByRole('button', {name: '打开已有资料库'}).click();
  await destination.locator('[data-book-id]').filter({hasText: 'StorageFixture'}).waitFor();
  assert.deepEqual(await readFixture(destination), {note: '来自手机的修改'});
  assert.equal(await readOriginal(destination, bookId), original);
  console.log('PASS desktop folder onboarding, mobile browser mode, two-way ZIP UI, backup change reminder and reopening after lost folder metadata');
} catch (error) {
  if (currentPage) console.error((await currentPage.locator('body').innerText().catch(() => '')).slice(0, 1500));
  throw error;
} finally {
  await browser.close();
}
