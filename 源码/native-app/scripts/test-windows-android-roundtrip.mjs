// Windows release-mode QA round trip. A separate operator handles only the owned system pickers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const [exeArg, zipArg, run, resumeFlag, resumeArg] = process.argv.slice(2);
assert.ok(exeArg && zipArg && run === '--run', 'Usage: node test-windows-android-roundtrip.mjs <isolated QA exe> <synthetic Android ZIP> --run [--resume <owned test directory>]');
const exe = path.resolve(exeArg);
const input = path.resolve(zipArg);
const identifier = 'com.transight.reader.open.roundtrip-qa';
assert.ok(fs.readFileSync(exe).includes(identifier), 'Expected the distinct release-mode QA app identifier');
assert.ok(input.endsWith('.zip'), 'Expected a synthetic Android export ZIP path');
const suite = path.resolve(import.meta.dirname, '../test-results/windows-android-roundtrip');
fs.mkdirSync(suite, {recursive: true});
const resume = resumeFlag === '--resume' && resumeArg;
const root = resume ? path.resolve(resumeArg) : fs.mkdtempSync(path.join(suite, 'run-'));
if(resume){assert.equal(path.dirname(root), suite);assert.match(path.basename(root), /^run-/);}
const libraryParent = path.join(root, 'synthetic-library');
const output = path.join(root, 'Windows-roundtrip.zip');
const profile = path.join(root, 'qa-webview');
if(!resume){fs.mkdirSync(libraryParent);fs.mkdirSync(profile);}
const previous = resume ? JSON.parse(fs.readFileSync(path.join(root, 'report.json'), 'utf8')) : null;
const checks = previous?.checks || [], errors = [], external = [];
if(resume)assert.ok(checks.some(item => item.name.startsWith('reimport of identical ZIP')), 'Only resume an already verified import');
const scope = 'Windows release-mode Tauri/WebView2 with production UI, separate QA identifier and profile; actual OS folder/open/save pickers; synthetic APK-export ZIP only.';
let child, browser, page;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function phase(name, target) {
  const state = {name, target, pid: child?.pid, root, input, output};
  fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify(state, null, 2));
  console.log('PHASE ' + JSON.stringify(state));
}
function check(name, detail) {
  checks.push({name, detail});
  console.log('PASS ' + name);
}
async function until(fn, label, timeout = 20000) {
  const limit = Date.now() + timeout;
  while (Date.now() < limit) {
    if (child?.exitCode != null) throw Error('Owned QA app exited: ' + child.exitCode);
    const value = await fn();
    if (value) return value;
    await wait(150);
  }
  throw Error('Timed out: ' + label);
}
async function freePort() {
  const portFinder = net.createServer();
  await new Promise(resolve => portFinder.listen(0, '127.0.0.1', resolve));
  const port = portFinder.address().port;
  await new Promise(resolve => portFinder.close(resolve));
  return port;
}
function report(error) {
  fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify({
    status: error ? 'FAIL' : 'PASS', scope, root, checks, errors, external, error: error?.stack,
  }, null, 2));
}

async function openTools() {
  await page.getByRole('button', {name: '更多操作', exact: true}).click();
  await page.getByRole('menuitem', {name: '本机资料与备份', exact: true}).click();
  await page.getByRole('button', {name: '导入资料包', exact: true}).waitFor();
}
async function merge(label) {
  phase(label, input);
  await page.getByRole('button', {name: '导入资料包', exact: true}).click();
  await page.getByRole('button', {name: '合并到当前资料库', exact: true}).click({timeout: 300000});
  const status = page.locator('.library-restore').getByText(/已合并 \d+ 本书|这些资料已在当前资料库中/);
  await status.waitFor({timeout: 300000});
  return status.textContent();
}
async function closeTools() {
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: '导入资料包', exact: true}).waitFor({state: 'hidden'});
}
async function navigate(href, shelf) {
  await page.locator('nav[aria-label="阅读模式"] a[href="' + href + '"]').click();
  await page.locator(shelf).waitFor();
}

try {
  const playwright = process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const {chromium} = await import(pathToFileURL(playwright).href);
  const port = await freePort();
  child = spawn(exe, [], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: false,
    env: {
      ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port +
        ' --remote-debugging-address=127.0.0.1 --disable-background-networking' +
        ' --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE tauri.localhost, EXCLUDE ipc.localhost"',
    },
  });
  let launchError;
  child.on('error', error => {launchError = error;});
  phase('starting');
  await until(async () => {
    if (launchError) throw launchError;
    try {return (await fetch('http://127.0.0.1:' + port + '/json/version')).ok;}
    catch {return false;}
  }, 'release WebView2 startup');
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  page = await until(() => browser.contexts().flatMap(context => context.pages()).find(target => /tauri\.localhost|tauri:\/\/localhost/.test(target.url())), 'isolated WebView page');
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', route => {
    const url = new URL(route.request().url());
    if (['tauri.localhost', 'ipc.localhost', 'asset.localhost'].includes(url.hostname) || ['data:', 'blob:', 'tauri:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  if(!resume){
    await page.getByRole('heading', {name: '选择资料保存文件夹', exact: true}).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('transight.open.library-selection')), null);
    phase('choose-empty-library-parent', libraryParent);
    await page.getByRole('button', {name: '选择资料保存文件夹', exact: true}).click();
    await page.locator('.bookshelf .reading-shelf-grid').waitFor({timeout: 300000});
    const library = await page.evaluate(async () => {
      const id = localStorage.getItem('transight.open.library-selection');
      return window.__TAURI_INTERNALS__.invoke('native_folder_location', {libraryId: id});
    });
    assert.equal(path.dirname(library).toLowerCase(), libraryParent.toLowerCase());
    assert.ok(fs.existsSync(path.join(library, 'transight-library.json')));
    check('actual folder picker created an isolated on-disk Windows library', library);
  
    phase('awaiting-android-export', input);
    await until(() => fs.existsSync(input) && fs.statSync(input).isFile() && fs.statSync(input).size > 0, 'APK-exported ZIP', 600000);
    await openTools();
    const imported = await merge('choose-android-export');
    assert.match(imported, /已合并 [1-9]\d* 本书、[1-9]\d* 篇论文/);
    await page.screenshot({path: path.join(root, 'android-import.png')});
    check('actual Windows picker imported the APK-exported ZIP into the selected library', imported);
    const duplicate = await merge('choose-android-export-again');
    assert.ok(/这些资料已在当前资料库中|已合并 0 本书、0 篇论文、0 条笔记或高亮和 0 条收藏/.test(duplicate), duplicate);
    check('reimport of identical ZIP created no duplicate books, papers, notes or favorites', duplicate);
    await closeTools();
  } else {
    await page.locator('.bookshelf .reading-shelf-grid').waitFor();
    check('isolated Windows release reopened the imported library after a process restart');
  }

  const english = page.locator('.bookshelf .reading-shelf-open');
  await english.first().waitFor();
  const englishCount = await english.count();
  assert.ok(englishCount > 0);
  await english.first().click();
  await page.getByLabel('书籍正文', {exact: true}).waitFor();
  assert.ok((await page.locator('.paged-reader-stack').innerText()).trim());
  await page.getByRole('button', {name: '返回书架', exact: true}).click();
  await navigate('/chinese', '.zh-shelf');
  const chinese = page.locator('.zh-shelf .reading-shelf-open');
  await chinese.first().waitFor();
  const chineseCount = await chinese.count();
  assert.ok(chineseCount > 0);
  await chinese.first().click();
  await page.getByLabel('中文正文', {exact: true}).waitFor();
  assert.ok((await page.locator('.paged-reader-stack').innerText()).trim());
  await page.getByRole('button', {name: '返回中文书架', exact: true}).click();
  await navigate('/research', '.research-shelf');
  const papers = page.locator('.research-shelf .reading-shelf-open');
  await papers.first().waitFor();
  const paperCount = await papers.count();
  assert.ok(paperCount > 0);
  await papers.first().click();
  await page.locator('.research-workspace canvas').first().waitFor();
  check('original English, Chinese and research files open offline in actual Windows UI', {englishCount, chineseCount, paperCount});

  // Desktop header remains available while reading.
  await openTools();
  phase('save-windows-return-zip', output);
  await page.getByRole('button', {name: '导出全部资料', exact: true}).click();
  await page.getByText(/资料包「.*」已保存并校验/).waitFor({timeout: 300000});
  assert.ok(fs.statSync(output).size > 0);
  const digest = createHash('sha256').update(fs.readFileSync(output)).digest('hex');
  check('actual Windows save picker wrote and verified a single return ZIP', {output, sha256: digest});
  await page.screenshot({path: path.join(root, 'windows-export.png')});
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  report();
  phase('complete', output);
} catch (error) {
  await page?.screenshot({path: path.join(root, 'failure.png')}).catch(() => {});
  report(error);
  throw error;
} finally {
  if (child?.exitCode === null) child.kill();
  await browser?.close().catch(() => {});
}
