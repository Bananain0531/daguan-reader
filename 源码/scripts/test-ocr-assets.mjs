import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {prepareOcrWorker} from './prepare-ocr-worker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const files = prepareOcrWorker();
const mtimes = files.map(file => fs.statSync(path.join(root, 'public', file.path)).mtimeMs);
assert.deepEqual(prepareOcrWorker(), files);
assert.deepEqual(files.map(file => fs.statSync(path.join(root, 'public', file.path)).mtimeMs), mtimes, 'Repeated preparation must not rewrite unchanged files.');
for (const file of files) {
  const bytes = fs.readFileSync(path.join(root, 'public', file.path));
  assert.equal(bytes.length, file.bytes);
  assert.equal(hash(bytes), file.sha256);
  if (file.path.endsWith('.gz')) {
    assert.deepEqual([...bytes.subarray(0, 2)], [0x1f, 0x8b], 'Language data must be gzip, not an HTTP error page.');
    assert.ok(gunzipSync(bytes).length > 1_000_000, 'Language data must decompress into a traineddata model.');
  }
  if (file.path.endsWith('.wasm.js')) {
    const base64 = bytes.toString('utf8').match(/Ga\("(AGFzbQ[A-Za-z\d+/=]+)"\)/)?.[1];
    assert.ok(base64, 'The selected core must embed WebAssembly.');
    const binary = Buffer.from(base64, 'base64');
    assert.deepEqual([...binary.subarray(0, 8)], [0, 97, 115, 109, 1, 0, 0, 0]);
    const original = fs.readFileSync(path.join(root, 'node_modules/tesseract.js-core', path.basename(file.path).replace(/\.js$/, '')));
    assert.equal(hash(binary), hash(original), 'Embedded WASM must match the installed binary.');
    await WebAssembly.compile(binary);
  }
}
assert.match(fs.readFileSync(path.join(root, 'public/vendor/licenses/tesseract-language-data.txt'), 'utf8'), /Apache License/);
console.log('PASS: OCR asset integrity, gzip decompression, all three WASM variants, licenses and idempotent preparation.');

// --static-only is useful in build environments with no installed browser.
if (!process.argv.includes('--static-only')) {
  const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
  const types = {'.js': 'text/javascript', '.json': 'application/json', '.gz': 'application/gzip'};
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end('<!doctype html><html><head><meta charset="utf-8"><title>Local OCR asset verification</title></head><body><script src="/__test/tesseract.min.js"></script></body></html>');
      return;
    }
    const filename = pathname === '/__test/tesseract.min.js'
      ? path.join(root, 'node_modules/tesseract.js/dist/tesseract.min.js')
      : path.resolve(root, 'public', '.' + pathname);
    if (!(filename.startsWith(path.join(root, 'public') + path.sep) || pathname === '/__test/tesseract.min.js') || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      response.writeHead(404); response.end(); return;
    }
    response.setHeader('Content-Type', types[path.extname(filename)] || 'application/octet-stream');
    fs.createReadStream(filename).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  const externalRequests = [];
  try {
    browser = await chromium.launch({channel: process.env.TRANSIGHT_BROWSER_CHANNEL || 'msedge', headless: true});
    const context = await browser.newContext();
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {externalRequests.push(url.origin); return route.abort();}
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.goto(origin);
    const result = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200; canvas.height = 220;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000'; ctx.font = '48px Arial';
      ctx.fillText('HELLO OCR 123', 35, 75);
      ctx.font = '48px "Microsoft YaHei", sans-serif';
      ctx.fillText('科学阅读', 35, 160);
      const worker = await Tesseract.createWorker('eng+chi_sim', 1, {
        workerPath: location.origin + '/vendor/ocr/worker.min.js',
        corePath: location.origin + '/vendor/ocr/core',
        langPath: location.origin + '/vendor/ocr/lang',
        gzip: true, workerBlobURL: false, cacheMethod: 'none',
      });
      try {
        await worker.setParameters({tessedit_pageseg_mode: '6'});
        const {data} = await worker.recognize(canvas.toDataURL('image/png'), {}, {text: true, blocks: true, tsv: true});
        return {text: data.text, confidence: data.confidence, hasBlocks: Boolean(data.blocks?.length), hasTsv: data.tsv?.includes('HELLO')};
      } finally {await worker.terminate();}
    });
    assert.match(result.text, /HELLO\s+OCR\s+123/);
    assert.match(result.text.replace(/\s/g, ''), /科学阅读/);
    assert.ok(result.hasBlocks, 'OCR must return coordinates for a selectable text overlay.');
    assert.ok(result.hasTsv);
    assert.deepEqual(externalRequests, [], 'Browser OCR must not contact a CDN or external OCR service.');
    console.log('PASS: Real browser OCR recognizes English and Simplified Chinese, returns word coordinates and makes only same-origin requests.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
