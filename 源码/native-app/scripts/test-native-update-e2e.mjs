// Actual Windows Tauri/WebView2 + Ed25519 release verification. No installer,
// external browser opening, real publishing key or production endpoint.
// The binary built with this ephemeral fixture key/origin is NOT deliverable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {startSignedUpdateFixture} from '../src-tauri/update-service/fixtures/signed-update-fixture.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(appRoot, 'test-results/native-update-e2e');
fs.mkdirSync(out, {recursive: true});
const checks = [];
const scope = 'Actual Windows Tauri/WebView2 signed release checks; ephemeral in-memory Ed25519 private key, loopback notices and isolated trust state only; no installer or external browser opened';
const report = extra => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({status: 'RUNNING', scope, checks, ...extra}, null, 2));
report({});
const pass = name => {checks.push({name, status: 'PASS'});console.log('PASS ' + name);report({});};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function run(args, env) {
  return new Promise((resolve, reject) => {const child = spawn(process.execPath, args, {cwd: appRoot, env, stdio: 'inherit', windowsHide: true});child.once('error', reject);child.once('exit', code => code === 0 ? resolve() : reject(new Error('Synthetic native update build failed: ' + code)));});
}
async function freePort() {const server = net.createServer();await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));const port = server.address().port;await new Promise(resolve => server.close(resolve));return port;}
let fixture, child, browser;
try {
  assert.equal(process.platform, 'win32', 'Installed WebView2 E2E is a Windows-only test. Android source is not APK validation.');
  fixture = await startSignedUpdateFixture();
  const env = {...process.env};
  for (const key of Object.keys(env)) if (key === 'TRANSIGHT_ACCOUNT_ORIGIN' || key.startsWith('TRANSIGHT_UPDATE_')) delete env[key];
  Object.assign(env, {TRANSIGHT_UPDATE_MANIFEST_URL: fixture.manifestUrl, TRANSIGHT_UPDATE_PUBLIC_KEY: fixture.publicKeyBase64, TRANSIGHT_UPDATE_RELEASE_ORIGIN: fixture.releaseOrigin});
  const inheritedPath = process.env.PATH || process.env.Path || '';
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  env.PATH = path.dirname(process.execPath) + ';' + inheritedPath;
  const tools = process.env.TRANSIGHT_NATIVE_TOOLS || path.resolve(appRoot, '../.native-tools');
  if (fs.existsSync(path.join(tools, 'cargo/bin/cargo.exe'))) {env.CARGO_HOME = path.join(tools, 'cargo');env.RUSTUP_HOME = path.join(tools, 'rustup');env.PATH = path.join(tools, 'mingw64/bin') + ';' + path.join(tools, 'cargo/bin') + ';' + env.PATH;env.CC = 'gcc';env.CXX = 'g++';}
  await run([path.join(appRoot, 'node_modules/@tauri-apps/cli/tauri.js'), 'build', '--no-bundle', '--debug'], env);
  pass('isolated native update binary builds with an ephemeral test public key only');
  const port = await freePort(), profile = fs.mkdtempSync(path.join(out, 'webview-profile-'));
  const exe = path.join(appRoot, 'src-tauri/target/debug/transight-native.exe');
  child = spawn(exe, [], {cwd: path.dirname(exe), env: {...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`, WEBVIEW2_USER_DATA_FOLDER: profile, TRANSIGHT_NATIVE_TEST_RUNTIME_DIR: path.join(profile, 'native-runtime')}, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
  let stderr = '';child.stderr.on('data', chunk => {stderr += String(chunk);});
  let ready = false;
  for (let i = 0; i < 100; i++) {if (child.exitCode !== null) throw new Error('Native update app exited before WebView2: ' + stderr.slice(0, 500));try {if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) {ready = true;break;}} catch {}await wait(250);}
  assert.ok(ready, 'Actual native WebView2 debugging endpoint must become ready.');
  const modulePath = process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const {chromium} = await import(pathToFileURL(modulePath).href);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];let page;
  for (let i = 0; i < 60; i++) {page = context.pages().find(value => /tauri\.localhost|tauri:\/\/localhost/.test(value.url()));if (page) break;await wait(250);}
  assert.ok(page, 'Bundled native page must exist.');
  await page.getByRole('heading', {name: '今天，从哪一本开始？'}).waitFor({timeout: 30_000});
  const status = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('native_update_status'));
  assert.equal(status.configured, true);assert.equal(status.currentVersion, '0.1.0');assert.equal(status.platform, 'windows-x86_64');assert.equal(status.installationSupported, false);
  assert.equal(fixture.snapshot().trace.length, 0, 'Reading status must not check the network automatically.');
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__);
    window.__updateTestIPC = [];
    window.__TAURI_INTERNALS__.invoke = (command, args) => {if (command.startsWith('native_update_')) window.__updateTestIPC.push({command, confirmed: args?.confirmed});return original(command, args);};
  });
  await page.getByRole('button', {name: 'App 设置', exact: true}).click();
  await page.getByRole('button', {name: '查看版本与更新', exact: true}).click();
  const panel = page.locator('.native-update-page');
  await panel.getByRole('heading', {name: '版本与更新', exact: true}).waitFor();
  await panel.getByText('windows-x86_64', {exact: true}).waitFor();
  pass('actual runtime version/platform reaches the original App settings update entry without automatic checking');
  const check = panel.getByRole('button', {name: '检查更新', exact: true});
  await check.click();
  await panel.getByRole('heading', {name: '发现 0.2.0', exact: true}).waitFor({timeout: 15_000});
  await panel.getByText('发布清单签名已核实', {exact: true}).waitFor();
  await panel.getByText('安装包尚未在本机下载或校验', {exact: false}).waitFor();
  const nativeCheck = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('native_update_check'));
  assert.equal(nativeCheck.state, 'available');assert.equal(nativeCheck.signatureVerified, true);assert.equal(nativeCheck.packageVerified, false);assert.equal(nativeCheck.installationSupported, false);assert.equal(nativeCheck.artifact.fileName, 'SYNTHETIC-NOT-AN-INSTALLER.exe');
  pass('real native HTTP and pinned Ed25519 key verify the signed platform release notice without claiming installer verification');
  // A fresh native check intentionally replaces the UI token. Refresh the UI so
  // its explicit confirmation uses the current result rather than a stale one.
  await check.click();await panel.getByRole('heading', {name: '发现 0.2.0', exact: true}).waitFor();
  const beforeOpenCommands = await page.evaluate(() => window.__updateTestIPC.filter(value => value.command === 'native_update_open_release').length);
  await panel.getByRole('button', {name: '打开可信发行页', exact: true}).click();
  const confirmation = panel.getByRole('region', {name: '确认打开可信发行页', exact: true});
  await confirmation.waitFor();
  await confirmation.getByText(fixture.releaseOrigin, {exact: true}).waitFor();
  await confirmation.getByText('安装包尚未下载或校验', {exact: false}).waitFor();
  assert.equal(await confirmation.getByRole('button', {name: '确认打开', exact: true}).isEnabled(), true);
  assert.equal(await page.evaluate(() => window.__updateTestIPC.filter(value => value.command === 'native_update_open_release').length), beforeOpenCommands, 'First click must only show the in-App confirmation.');
  await confirmation.getByRole('button', {name: '取消', exact: true}).click();
  await confirmation.waitFor({state: 'hidden'});
  assert.equal(await page.evaluate(() => window.__updateTestIPC.filter(value => value.command === 'native_update_open_release').length), beforeOpenCommands);
  assert.equal(fixture.snapshot().releasePageVisits, 0);
  const missingConfirmation = await page.evaluate(async token => {try {await window.__TAURI_INTERNALS__.invoke('native_update_open_release', {checkToken: token, confirmed: false});return {unexpectedSuccess: true};} catch (error) {return {code: error.code};}}, nativeCheck.checkToken);
  assert.equal(missingConfirmation.code, 'confirmation_required');
  const wrongToken = await page.evaluate(async () => {try {await window.__TAURI_INTERNALS__.invoke('native_update_open_release', {checkToken: 'not-the-verified-token', confirmed: true});return {unexpectedSuccess: true};} catch (error) {return {code: error.code};}});
  assert.equal(wrongToken.code, 'check_expired');assert.equal(fixture.snapshot().releasePageVisits, 0);
  pass('UI cancellation, missing confirmation and forged tokens cannot open any browser or installer');
  fixture.setVariant('tampered');await check.click();await panel.getByRole('alert').filter({hasText: '签名验证失败'}).waitFor();
  assert.equal(await panel.getByRole('button', {name: '打开可信发行页', exact: true}).count(), 0);
  const stale = await page.evaluate(async token => {try {await window.__TAURI_INTERNALS__.invoke('native_update_open_release', {checkToken: token, confirmed: true});return {unexpectedSuccess: true};} catch (error) {return {code: error.code};}}, nativeCheck.checkToken);
  assert.equal(stale.code, 'check_required');
  pass('tampered signed payload is rejected in the actual native verifier and invalidates old opening tokens');
  fixture.setVariant('incompatible');await check.click();await panel.getByRole('heading', {name: '新版本暂不兼容当前资料版本', exact: true}).waitFor();assert.equal(await panel.getByRole('button', {name: '打开可信发行页', exact: true}).count(), 0);
  fixture.setVariant('expired');await check.click();await panel.getByRole('alert').filter({hasText: '已过期'}).waitFor();
  pass('incompatible data and expired notices retain local data and expose no update-opening action');
  fixture.setVariant('latest-version');await check.click();await panel.getByRole('heading', {name: '发现 0.3.0', exact: true}).waitFor();
  fixture.setVariant('available');await check.click();await panel.getByRole('alert').filter({hasText: '已拒绝回退'}).waitFor();assert.equal(await panel.getByRole('button', {name: '打开可信发行页', exact: true}).count(), 0);
  pass('persisted verified-version watermark rejects a replayed lower signed release through actual native IPC');
  assert.equal(fixture.snapshot().releasePageVisits, 0);assert.ok(fixture.snapshot().trace.every(value => !value.cookieReceived && !value.authorizationReceived));
  await page.screenshot({path: path.join(out, 'native-update-replay-refused.png'), fullPage: true});
  report({status: 'PASS', checks, snapshot: fixture.snapshot(), nativePageOrigin: new URL(page.url()).origin, installerDownloaded: false, externalBrowserOpened: false, realSigningKey: false, productionEndpoint: false, deliveryBinary: false});
  console.log('PASS actual Windows native signed-update checks and confirmation boundary; no external browser opened.');
} catch (error) {report({status: 'FAIL', error: error instanceof Error ? error.message : String(error)});throw error;}
finally {if (browser) await browser.close().catch(() => {});if (child && child.exitCode === null) child.kill();if (fixture) await fixture.close();}
