// Renderer file protocol + original ZIP codec regression, with an explicit IPC mock.
// Real temporary files are written/read below. This does NOT test system dialogs,
// the Rust command implementation, installed Windows Apps or Android providers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {File as NodeFile} from 'node:buffer';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = process.env.TRANSIGHT_READER_SOURCE_ROOT || path.resolve(root, '..');
const out = path.join(root, 'test-results/native-files');
fs.mkdirSync(out, {recursive: true});
const scratch = fs.mkdtempSync(path.join(out, 'isolated-'));
const readerRequire = createRequire(path.join(source, 'package.json'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const moduleUrl = name => pathToFileURL(path.join(scratch, name)).href;
const CHUNK = 256 * 1024;
const checks = [];
const scope = 'Renderer native-files protocol and original ZIP codec with IPC mock and real isolated filesystem bytes; excludes native system dialogs, Rust command integration and Android device/provider validation';
const report = status => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({status, scope, checks, scratch}, null, 2) + '\n');
function compile(input, output, replacements = []) {
  let code = ts.transpileModule(fs.readFileSync(input, 'utf8'), {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
  for (const [from, to] of replacements) {assert.ok(code.includes(from), `Expected import ${from}`);code = code.replaceAll(from, to);}
  fs.writeFileSync(path.join(scratch, output), code);
}
compile(path.join(source, 'lib/portable-files.ts'), 'portable-files.mjs', [
  ["'@noble/hashes/sha2.js'", JSON.stringify(pathToFileURL(readerRequire.resolve('@noble/hashes/sha2.js')).href)],
]);
compile(path.join(source, 'lib/local-data/file-hash-core.ts'), 'file-hash.mjs', [
  ["'@noble/hashes/sha2.js'", JSON.stringify(pathToFileURL(readerRequire.resolve('@noble/hashes/sha2.js')).href)],
]);
fs.appendFileSync(path.join(scratch, 'file-hash.mjs'), '\nexport {hashBlobStream as streamingFileHash};\n');
compile(path.join(source, 'lib/local-data/archive-zip.ts'), 'archive-zip.mjs', [
  ["'@noble/hashes/sha2.js'", JSON.stringify(pathToFileURL(readerRequire.resolve('@noble/hashes/sha2.js')).href)],
]);
fs.writeFileSync(path.join(scratch, 'ipc.mjs'), 'export function invoke(command,args) { return globalThis.__nativeFileIPC(command,args); }\n');
compile(path.join(root, 'src/native-files.ts'), 'native-files.mjs', [
  ["'@tauri-apps/api/core'", "'./ipc.mjs'"],
  ["'@reader/lib/portable-files'", "'./portable-files.mjs'"],
  ["'@reader/lib/local-data/file-hash'", "'./file-hash.mjs'"],
]);

globalThis.File ||= NodeFile;
globalThis.window = {__TAURI_INTERNALS__: {}};
const memoryStorage = () => Object.defineProperty(globalThis, 'navigator', {value: {storage: {}}, configurable: true});
memoryStorage();
const {installNativeFiles} = await import(moduleUrl('native-files.mjs'));
const portable = await import(moduleUrl('portable-files.mjs'));
const codec = await import(moduleUrl('archive-zip.mjs'));
installNativeFiles();
const bridge = portable.portableFiles();
assert.ok(bridge);

let state;
function reset() {
  state = {writers: new Map(), imports: new Map(), select: [], released: [], operations: [], saved: [], aborted: [], cancelSave: false, writeFailure: false, wrongAck: false, badFinishHash: false, readShort: false, readCorrupt: false};
  memoryStorage();
}
function addImport(name, bytes, options = {}) {
  const id = randomUUID();
  const file = path.join(scratch, `${id}.import.zip`);
  fs.writeFileSync(file, bytes);
  const item = {id, name, bytes: options.bytes ?? bytes.length, sha256: options.sha256 ?? digest(bytes)};
  state.imports.set(id, {file, descriptor: item});state.select.push(item);return item;
}
globalThis.__nativeFileIPC = async (command, args = {}) => {
  state.operations.push({command, args: {...args, ...(args.bytes ? {bytes: `[${args.bytes.length} bytes]`} : {})}});
  assert.ok(!('path' in args) && !('uri' in args) && !('target' in args), 'Renderer must not provide a file path or URI');
  if (command === 'native_files_save_begin') {
    assert.deepEqual(Object.keys(args), ['suggestedName']);
    if (state.cancelSave) return null;
    const id = randomUUID(), stage = path.join(scratch, `${id}.partial`), target = path.join(scratch, `${id}.saved${path.extname(args.suggestedName)}`);
    state.writers.set(id, {stage, target, fd: fs.openSync(stage, 'wx'), bytes: 0, name: args.suggestedName});
    return {id, name: args.suggestedName};
  }
  if (command === 'native_files_save_write') {
    assert.ok(args.bytes.length > 0 && args.bytes.length <= CHUNK, 'Every IPC write must be bounded');
    const writer = state.writers.get(args.id);assert.ok(writer);assert.equal(args.offset, writer.bytes);
    if (state.writeFailure) throw {code: 'file_io', message: 'Synthetic storage failure'};
    const bytes = Buffer.from(args.bytes);fs.writeSync(writer.fd, bytes);writer.bytes += bytes.length;
    return writer.bytes - (state.wrongAck ? 1 : 0);
  }
  if (command === 'native_files_save_abort') {
    const writer = state.writers.get(args.id);
    if (writer) {fs.closeSync(writer.fd);fs.unlinkSync(writer.stage);state.writers.delete(args.id);}
    state.aborted.push(args.id);return;
  }
  if (command === 'native_files_save_finish') {
    const writer = state.writers.get(args.id);assert.ok(writer);assert.equal(args.expectedBytes, writer.bytes);
    fs.fsyncSync(writer.fd);fs.closeSync(writer.fd);state.writers.delete(args.id);
    const bytes = fs.readFileSync(writer.stage);assert.equal(bytes.length, args.expectedBytes);
    fs.renameSync(writer.stage, writer.target);state.saved.push(writer.target);
    assert.equal(args.expectedSha256, digest(bytes));
    return {name: writer.name, bytes: bytes.length, sha256: state.badFinishHash ? '0'.repeat(64) : digest(bytes)};
  }
  if (command === 'native_files_pick_imports') return state.select;
  if (command === 'native_files_read_import') {
    assert.ok(args.length > 0 && args.length <= CHUNK, 'Every IPC read must be bounded');
    const selected = state.imports.get(args.id);assert.ok(selected);
    const file = fs.openSync(selected.file, 'r');
    try {
      const bytes = Buffer.alloc(args.length);const read = fs.readSync(file, bytes, 0, args.length, args.offset);assert.equal(read, args.length);
      if (state.readCorrupt) bytes[0] ^= 1;
      return Array.from(bytes.subarray(0, state.readShort ? bytes.length - 1 : bytes.length));
    } finally {fs.closeSync(file);}
  }
  if (command === 'native_files_release_import') {state.released.push(args.id);state.imports.delete(args.id);return;}
  throw new Error('Unexpected mock command: ' + command);
};
async function check(name, action) {
  reset();
  try {await action();checks.push({name, status: 'PASS'});console.log('PASS ' + name);report('RUNNING');}
  finally {
    for (const writer of state.writers.values()) {try {fs.closeSync(writer.fd);} catch {}try {fs.unlinkSync(writer.stage);} catch {}}
  }
}
function fakeOPFS() {
  const directory = path.join(scratch, 'opfs-' + randomUUID());fs.mkdirSync(directory);
  const removed = [], writes = [];
  function directoryHandle(location) {
    return {
      async getDirectoryHandle(name, options) {const child = path.join(location, name);if (options?.create) fs.mkdirSync(child, {recursive: true});return directoryHandle(child);},
      async getFileHandle(name, options) {
        const file = path.join(location, name);if (options?.create && !fs.existsSync(file)) fs.writeFileSync(file, '');
        return {
          async createWritable() {
            const fd = fs.openSync(file, 'w');let closed = false;
            return {async write(bytes) {writes.push(bytes.byteLength);assert.ok(bytes.byteLength <= CHUNK);fs.writeSync(fd, bytes);}, async close() {fs.fsyncSync(fd);fs.closeSync(fd);closed = true;}, async abort() {if (!closed) fs.closeSync(fd);}};
          },
          async getFile() {return new File([fs.readFileSync(file)], name, {type: 'application/zip'});},
        };
      },
      async removeEntry(name, options) {const child = path.join(location, name);removed.push(child);fs.rmSync(child, {recursive: options?.recursive ?? false, force: true});},
    };
  }
  Object.defineProperty(globalThis, 'navigator', {value: {storage: {async getDirectory() {return directoryHandle(directory);}}}, configurable: true});
  return {directory, removed, writes};
}

report('RUNNING');
try {
  await check('chunked writer does not publish before finish; exact bytes and SHA256 after real temporary-file commit', async () => {
    const input = Uint8Array.from({length: CHUNK * 3 + 53}, (_, n) => n % 251);
    const target = await bridge.createWriter('synthetic.zip'), writer = target.stream.getWriter();
    await writer.write(input);await writer.close();
    assert.equal(state.saved.length, 0);
    const result = await target.finish(input.length);
    assert.equal(result.bytes, input.length);assert.equal(result.sha256, digest(input));assert.deepEqual(fs.readFileSync(state.saved[0]), Buffer.from(input));
    const writes = state.operations.filter(op => op.command === 'native_files_save_write');assert.equal(writes.length, 4);assert.deepEqual(writes.map(op => op.args.offset), [0, CHUNK, CHUNK * 2, CHUNK * 3]);
  });
  await check('savePortableBlob streams through the host and returns verified actual file bytes', async () => {
    const bytes = Buffer.from('合成资料 Unicode\n'.repeat(30000));
    const result = await portable.savePortableBlob(new Blob([bytes]), 'blob.zip');assert.equal(result.sha256, digest(bytes));assert.deepEqual(fs.readFileSync(state.saved[0]), bytes);
  });
  await check('Markdown system export normalizes an arbitrary document title and preserves UTF-8 bytes', async () => {
    const bytes = Buffer.from('# 合成笔记\n选文与位置');
    const result = await portable.savePortableBlob(new Blob([bytes]), '../' + '长论文："对照"？'.repeat(40) + '.MD');
    const selected = state.operations.find(op => op.command === 'native_files_save_begin').args.suggestedName;
    assert.ok(/^[\p{L}\p{N}_. -]+\.md$/u.test(selected));
    assert.ok(Buffer.byteLength(selected) <= 160);
    assert.equal(result.name, selected);
    assert.equal(result.sha256, digest(bytes));
    assert.deepEqual(fs.readFileSync(state.saved[0]), bytes);
  });
  await check('cancelled system save selection yields AbortError without creating an export or aborting an unknown handle', async () => {
    state.cancelSave = true;
    await assert.rejects(() => bridge.createWriter('cancel.zip'), error => error instanceof DOMException && error.name === 'AbortError');
    assert.equal(state.writers.size, 0);assert.equal(state.saved.length, 0);assert.equal(state.aborted.length, 0);
  });
  await check('short write acknowledgement and storage failure abort staging without a saved-file success', async () => {
    for (const kind of ['wrongAck', 'writeFailure']) {
      state[kind] = true;
      const target = await bridge.createWriter('failed.zip'), writer = target.stream.getWriter();
      await assert.rejects(() => writer.write(new Uint8Array([1, 2, 3])));
      assert.equal(state.writers.size, 0);assert.equal(state.saved.length, 0);assert.ok(state.aborted.length);
      state[kind] = false;
    }
  });
  await check('incomplete finish and malformed success receipt are rejected rather than claiming export success', async () => {
    const target = await bridge.createWriter('incomplete.zip'), writer = target.stream.getWriter();
    await writer.write(new Uint8Array([1, 2]));await writer.close();await assert.rejects(() => target.finish(3));assert.equal(state.saved.length, 0);assert.equal(state.writers.size, 0);
    state.badFinishHash = true;await assert.rejects(() => portable.savePortableBlob(new Blob(['receipt']), 'receipt.zip'));
  });
  await check('original ZIP STORE codec writes through bounded IPC and reads the saved imported File without format changes', async () => {
    const binary = Uint8Array.from({length: CHUNK * 2 + 31}, (_, n) => (n * 13) % 251);
    const json = new Blob([JSON.stringify({title: '合成资料', note: 'Unicode 🐱', progress: 83})]);
    const target = await bridge.createWriter('codec.zip'), archive = await codec.openArchiveWriter(target.stream);
    await archive.add('records/0.json', json);await archive.add('attachments/0.bin', new Blob([binary]));
    const manifest = new Blob([JSON.stringify({format: 'transight-local', version: 3, records: [{key: 'synthetic-note'}]})]);
    await archive.add('manifest.json', manifest);const bytes = await archive.close();const saved = await target.finish(bytes);
    const content = fs.readFileSync(state.saved[0]);assert.equal(saved.sha256, digest(content));
    const selected = addImport('codec.zip', content);const files = await bridge.chooseArchives();assert.equal(files.length, 1);assert.ok(files[0] instanceof File);assert.equal(files[0].name, 'codec.zip');
    assert.ok(state.released.includes(selected.id));assert.equal(state.imports.size, 0);
    const reopened = await codec.openArchiveReader(files[0]);assert.equal(reopened.count, 3);
    assert.equal(await (await reopened.read('records/0.json', 1024)).text(), await json.text());
    assert.deepEqual(new Uint8Array(await (await reopened.read('attachments/0.bin', binary.length)).arrayBuffer()), binary);
    assert.equal(JSON.parse(await (await reopened.read('manifest.json', 1024)).text()).version, 3);await bridge.releaseFiles(files);
  });
  await check('multi-file imports preserve names and exact bytes and release every native opaque handle', async () => {
    const values = [Buffer.from('first synthetic volume'), Buffer.from('second synthetic volume')];
    values.forEach((value, i) => addImport('part-' + (i + 1) + '.zip', value));
    const files = await bridge.chooseArchives();assert.deepEqual(files.map(file => file.name), ['part-1.zip', 'part-2.zip']);
    for (let i = 0; i < files.length; i++) assert.deepEqual(Buffer.from(await files[i].arrayBuffer()), values[i]);
    assert.equal(state.released.length, 2);assert.equal(state.imports.size, 0);await bridge.releaseFiles(files);
  });
  await check('cancelled import is AbortError and oversized no-OPFS import is refused before allocation, with every handle released', async () => {
    state.select = null;await assert.rejects(() => bridge.chooseArchives(), error => error instanceof DOMException && error.name === 'AbortError');
    state.select = [];
    const item = addImport('too-large.zip', Buffer.from('not allocated'), {bytes: 192 * 1024 * 1024 + 1});
    await assert.rejects(() => bridge.chooseArchives());assert.ok(state.released.includes(item.id));assert.equal(state.imports.size, 0);assert.ok(!state.operations.some(op => op.command === 'native_files_read_import'));
  });
  await check('short import reads and wrong SHA256 fail and release the selected files', async () => {
    for (const kind of ['readShort', 'readCorrupt']) {
      state[kind] = true;state.select = [];
      const item = addImport(kind + '.zip', Buffer.from('synthetic integrity bytes'));
      await assert.rejects(() => bridge.chooseArchives());assert.ok(state.released.includes(item.id));assert.equal(state.imports.size, 0);state[kind] = false;
    }
  });
  await check('OPFS branch writes bounded chunks, creates compatible File snapshots and removes staging on release', async () => {
    const opfs = fakeOPFS(), content = Buffer.alloc(CHUNK * 2 + 19, 43);addImport('opfs.zip', content);
    const files = await bridge.chooseArchives();assert.deepEqual(Buffer.from(await files[0].arrayBuffer()), content);assert.equal(opfs.writes.length, 3);assert.equal(opfs.removed.length, 0);
    await bridge.releaseFiles(files);assert.equal(opfs.removed.length, 1);assert.equal(state.imports.size, 0);
    assert.deepEqual(fs.readdirSync(path.join(opfs.directory, 'transight-native-imports')), []);
  });
  await check('OPFS integrity failure removes temporary storage and releases the native handle', async () => {
    const opfs = fakeOPFS();state.readCorrupt = true;const item = addImport('corrupt-opfs.zip', Buffer.from('storage integrity'));
    await assert.rejects(() => bridge.chooseArchives());assert.ok(opfs.removed.length);assert.ok(state.released.includes(item.id));assert.deepEqual(fs.readdirSync(path.join(opfs.directory, 'transight-native-imports')), []);
  });
  report('PASS');console.log('PASS native-files renderer protocol + codec: ' + checks.length + ' checks. System dialogs, Rust integration and Android remain separate validation.');
} catch (error) {
  checks.push({name: 'test failure', status: 'FAIL', error: String(error?.stack || error)});report('FAIL');throw error;
}
