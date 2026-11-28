import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import {Readable} from 'node:stream';
import {build} from 'vite';
import {mkdtemp, open, rmdir, unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openArchiveReader, openArchiveWriter} from '../lib/local-data/archive-zip.ts';

const many = [];
const writer = await openArchiveWriter(new WritableStream({write: chunk => many.push(chunk)}));
const empty = new Blob();
for (let i = 0; i < 65_536; i++) await writer.add(`records/${i}.bin`, empty);
const manyBytes = await writer.close();
const directory = await openArchiveReader(new Blob(many));
assert.equal(directory.count, 65_536);
assert.equal((await directory.read('records/65535.bin', 0)).size, 0);
console.log('PASS ZIP64 entry count', {entries: directory.count, bytes: manyBytes});

// Node's openAsBlob on Windows reports file sizes modulo 4 GiB. Use actual
// 64-bit filesystem offsets here, then check the archive with an Edge File.
function fileBytes(path, start, end) {
  const size = end - start;
  const clamp = n => n < 0 ? Math.max(size + n, 0) : Math.min(n, size);
  return {
    size,
    stream: () => Readable.toWeb(createReadStream(path, {start, end: end - 1, highWaterMark: 4 * 1024 * 1024})),
    slice(from = 0, to = size) {
      const offset = start + clamp(from);
      return fileBytes(path, offset, Math.max(offset, start + clamp(to)));
    },
    async arrayBuffer() {
      assert.ok(size < 64 * 1024 * 1024, 'Test must not read a large file in one allocation');
      const bytes = new Uint8Array(size);
      const handle = await open(path, 'r');
      try {
        let offset = 0;
        while (offset < size) {
          const {bytesRead} = await handle.read(bytes, offset, size - offset, start + offset);
          assert.ok(bytesRead > 0, 'Truncated test file');
          offset += bytesRead;
        }
      } finally {await handle.close();}
      return bytes.buffer;
    },
    async text() {return new TextDecoder().decode(await this.arrayBuffer());},
  };
}

async function verifyInBrowser(path, size) {
  const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE ||
    'file:///C:/Users/aige/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
  const [compiled] = await build({
    configFile: false, logLevel: 'error',
    build: {write: false, lib: {entry: 'lib/local-data/archive-zip.ts', name: 'ZIP64', formats: ['iife']}},
  });
  const fixture = compiled.output.find(item => item.type === 'chunk' && item.isEntry).code;
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage();
    await page.setContent('<input type="file" aria-label="ZIP64">');
    await page.addScriptTag({content: fixture});
    await page.getByLabel('ZIP64').setInputFiles(path);
    const actual = await page.evaluate(async size => {
      const file = document.querySelector('input').files[0];
      const archive = await globalThis.ZIP64.openArchiveReader(file);
      const entry = await archive.read('records/0.bin', size);
      const first = new Uint8Array(await entry.slice(-1).arrayBuffer())[0];
      const second = await (await archive.read('records/1.bin', 64)).text();
      return {size: entry.size, first, second};
    }, size);
    assert.deepEqual(actual, {size, first: 0xa5, second: 'entry after 4 GiB'});
  } finally {await browser.close();}
}

if (process.argv.includes('--large')) {
  const folder = await mkdtemp(join(tmpdir(), 'transight-zip64-'));
  const sourceName = join(folder, 'source.bin');
  const archiveName = join(folder, 'archive.zip');
  const source = await open(sourceName, 'wx+');
  const destination = await open(archiveName, 'wx+');
  try {
    const size = 4 * 1024 ** 3 + 1;
    const marker = Buffer.from([0xa5]);
    await source.write(marker, 0, marker.length, size - 1);
    await source.close();
    const large = fileBytes(sourceName, 0, size);
    const fileWriter = await openArchiveWriter(new WritableStream({
      write: chunk => destination.writeFile(chunk),
      close: () => destination.sync(),
    }));
    await fileWriter.add('records/0.bin', large);
    await fileWriter.add('records/1.bin', new Blob(['entry after 4 GiB']));
    const bytes = await fileWriter.close();
    await destination.close();
    assert.ok(bytes > size);
    const reader = await openArchiveReader(fileBytes(archiveName, 0, bytes));
    const entry = await reader.read('records/0.bin', size);
    assert.equal(entry.size, size);
    assert.equal(new Uint8Array(await entry.slice(-1).arrayBuffer())[0], marker[0]);
    assert.equal(await (await reader.read('records/1.bin', 64)).text(), 'entry after 4 GiB');
    await verifyInBrowser(archiveName, size);
    console.log('PASS Windows ZIP64 real-file offsets and Edge File slices', {bytes, entryBytes: entry.size});
  } finally {
    await source.close().catch(() => {});
    await destination.close().catch(() => {});
    await unlink(sourceName).catch(() => {});
    await unlink(archiveName).catch(() => {});
    await rmdir(folder).catch(() => {});
  }
}
