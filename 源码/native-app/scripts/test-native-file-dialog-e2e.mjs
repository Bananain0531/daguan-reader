// Real Windows system save/open dialog + final candidate Tauri IPC validation.
// Run only while a separate computer-use operator owns the desktop. This script
// never types into, selects or dismisses a native dialog or closes an App window.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const suite = path.join(app, 'test-results/native-file-dialog-e2e');
fs.mkdirSync(suite, {recursive: true});
const root = fs.mkdtempSync(path.join(suite, 'run-'));
const output = path.join(root, 'synthetic-roundtrip.zip');
const runtime = path.join(root, 'native-runtime');
const profile = path.join(root, 'webview-profile');
fs.mkdirSync(runtime);fs.mkdirSync(profile);
const control = path.join(root, 'control.json');
const report = path.join(root, 'report.json');
fs.writeFileSync(path.join(suite, 'last-run.json'), JSON.stringify({root, control, report, output}, null, 2));
const exe = process.env.TRANSIGHT_NATIVE_TEST_EXE || path.join(app, 'artifacts/windows-preview-r3/TransightPreview.exe');
const digest = value => createHash('sha256').update(value).digest('hex');
const require = createRequire(path.join(app, '../reader-source/package.json'));
const {zipSync} = require('fflate');
const payload = Uint8Array.from({length: 1024 * 1024 + 731}, (_, i) => (i * 31 + 7) % 251);
const archive = Buffer.from(zipSync({'synthetic-test-only.bin': payload, 'fixture.json': Buffer.from(JSON.stringify({synthetic: true, purpose: 'native file dialog roundtrip'}))}, {level: 0}));
const expected = {bytes: archive.length, sha256: digest(archive)};
const checks = [];
let child, page, browser, stderr = '', phase = 'prepared';
const scope = 'Final Windows candidate; actual system Save/Open selection by computer-use; actual Tauri/Rust chunk I/O; only synthetic ZIP and isolated runtime/WebView profile; no installs, logins, payments or production data';
function state(next, more = {}) {
  phase = next;
  const value = {phase, childPid: child?.pid ?? null, exe, output, expected, ...more};
  fs.writeFileSync(control, JSON.stringify(value, null, 2));
  console.log('PHASE ' + next + ' ' + JSON.stringify(more));
}
function record(name) {checks.push({name, status: 'PASS'});fs.writeFileSync(report, JSON.stringify({status: 'RUNNING', scope, exe, root, checks}, null, 2));console.log('PASS ' + name);}
async function freePort() {
  const server = net.createServer();await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;await new Promise(resolve => server.close(resolve));return port;
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function timeout(promise, label, milliseconds = 10 * 60 * 1000) {
  let timer;return Promise.race([promise, new Promise((_resolve, reject) => {timer = setTimeout(() => reject(new Error('Timed out waiting for computer-use operator: ' + label)), milliseconds);})]).finally(() => clearTimeout(timer));
}
state('prepared');
if (!process.argv.includes('--run')) {
  console.log('Prepared only. Re-run with --run after exclusive desktop access is granted.');
  process.exit(0);
}
try {
  assert.ok(fs.statSync(exe).isFile());assert.ok(!fs.existsSync(output));
  const port = await freePort();
  const env = {...process.env, TRANSIGHT_NATIVE_TEST_RUNTIME_DIR: runtime, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`};
  child = spawn(exe, [], {cwd: path.dirname(exe), env, windowsHide: false, stdio: ['ignore', 'ignore', 'pipe']});
  child.stderr.on('data', value => {stderr = (stderr + String(value)).slice(-2000);});
  state('starting-own-app', {port});
  let ready = false;
  for (let n = 0; n < 120; n++) {
    if (child.exitCode !== null) throw new Error('Candidate exited before CDP was ready: ' + child.exitCode + ' ' + stderr);
    try {if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) {ready = true;break;}} catch {}
    await pause(250);
  }
  assert.ok(ready, 'CDP must expose the actual isolated WebView2');
  const playwright = process.env.PLAYWRIGHT_MODULE || 'C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const {chromium} = await import(pathToFileURL(playwright).href);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  for (let n = 0; n < 100; n++) {
    page = browser.contexts().flatMap(context => context.pages()).find(item => /tauri\.localhost|tauri:\/\/localhost/.test(item.url()));
    if (page) break;await pause(100);
  }
  assert.ok(page);await page.waitForFunction(() => typeof window.__TAURI_INTERNALS__?.invoke === 'function');
  record('final candidate starts with isolated runtime and WebView2 profile; actual native IPC is available');
  const configuration = await page.evaluate(async () => ({account: await window.__TAURI_INTERNALS__.invoke('account_service_status'), update: await window.__TAURI_INTERNALS__.invoke('native_update_status')}));
  assert.equal(configuration.account.configured, false);assert.equal(configuration.account.origin, null);
  assert.equal(configuration.update.configured, false);assert.equal(configuration.update.installationSupported, false);
  fs.writeFileSync(path.join(root, 'configuration.json'), JSON.stringify(configuration, null, 2));
  record('final candidate has no account origin or update source; installation remains unsupported');
  state('awaiting-system-save-selection', {suggestedName: path.basename(output)});
  const selected = await timeout(page.evaluate(name => window.__TAURI_INTERNALS__.invoke('native_files_save_begin', {suggestedName: name}), path.basename(output)), 'system save dialog');
  assert.ok(selected?.id);assert.equal(selected.name, path.basename(output));assert.ok(!fs.existsSync(output));
  record('system save dialog returns opaque handle for new selected ZIP without publishing it');
  let offset = 0;
  for (let start = 0; start < archive.length; start += 256 * 1024) {
    const bytes = Array.from(archive.subarray(start, Math.min(start + 256 * 1024, archive.length)));
    const next = await page.evaluate(args => window.__TAURI_INTERNALS__.invoke('native_files_save_write', args), {id: selected.id, offset, bytes});
    assert.equal(next, offset + bytes.length);offset = next;
  }
  assert.ok(!fs.existsSync(output));
  const saved = await page.evaluate(args => window.__TAURI_INTERNALS__.invoke('native_files_save_finish', args), {id: selected.id, expectedBytes: archive.length, expectedSha256: expected.sha256});
  assert.equal(saved.bytes, archive.length);assert.equal(saved.sha256, expected.sha256);
  const actual = fs.readFileSync(output);assert.deepEqual(actual, archive);assert.equal(digest(actual), expected.sha256);
  record('actual Rust chunks and atomic commit create selected disk file with exact bytes and SHA256');
  state('awaiting-system-open-selection');
  const imported = await timeout(page.evaluate(() => window.__TAURI_INTERNALS__.invoke('native_files_pick_imports')), 'system open dialog');
  assert.equal(imported?.length, 1);const item = imported[0];assert.equal(item.name, path.basename(output));assert.equal(item.bytes, expected.bytes);assert.equal(item.sha256, expected.sha256);
  record('system open dialog selects that ZIP and returns verified private snapshot metadata');
  const recovered = [];
  try {
    for (let offset = 0; offset < item.bytes; offset += 256 * 1024) {
      const length = Math.min(256 * 1024, item.bytes - offset);
      const bytes = await page.evaluate(args => window.__TAURI_INTERNALS__.invoke('native_files_read_import', args), {id: item.id, offset, length});
      assert.equal(bytes.length, length);recovered.push(Buffer.from(bytes));
    }
  } finally {await page.evaluate(id => window.__TAURI_INTERNALS__.invoke('native_files_release_import', {id}), item.id);}
  const restored = Buffer.concat(recovered);assert.deepEqual(restored, archive);assert.equal(digest(restored), expected.sha256);
  assert.deepEqual(fs.readdirSync(path.join(runtime, 'cache/native-backup-transfer')), []);
  record('actual Rust selected-file range reads roundtrip exact ZIP bytes and release all scratch files');
  state('awaiting-own-app-close', {instruction: 'Computer-use must close only this test app window. Do not terminate a process or close another App.'});
  await timeout(new Promise(resolve => {if (child.exitCode !== null) resolve();else child.once('exit', resolve);}), 'own test app window close');
  record('computer-use closes the owned test App; no child window is left open');
  state('complete');
  fs.writeFileSync(report, JSON.stringify({status: 'PASS', scope, exe, root, output, expected, checks}, null, 2));
  console.log('PASS real Windows system file-dialog roundtrip; report=' + report);
} catch (error) {
  state(child && child.exitCode === null ? 'failed-needs-owned-window-cleanup' : 'failed', {error: error?.message || String(error)});
  fs.writeFileSync(report, JSON.stringify({status: 'FAIL', scope, exe, root, output, phase, error: error?.message || String(error), checks}, null, 2));
  console.error(error?.stack || error);process.exitCode = 1;
  if (child && child.exitCode === null) {child.unref();child.stderr?.unref();}
}
