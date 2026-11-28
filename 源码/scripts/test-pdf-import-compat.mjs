import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import {preparePdfWorker} from './prepare-pdf-worker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '.sites-runtime/pdf-import-tests');
const childCase = process.argv.find(argument => argument.startsWith('--case='))?.slice(7);
const pdfIndex = process.argv.indexOf('--pdf');
const pdfPath = pdfIndex >= 0 ? path.resolve(process.argv[pdfIndex + 1]) : path.join(root, 'public/samples/the-letter.pdf');
const scriptPath = fileURLToPath(import.meta.url);

if (!childCase) {
  preparePdfWorker();
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(fs.readFileSync(path.join(root, 'public/vendor/pdf.worker.min.mjs'))), hash(fs.readFileSync(path.join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'))), 'The served worker must match the installed legacy build.');
  for (const name of ['real', 'metadata']) {
    const result = spawnSync(process.execPath, [scriptPath, `--case=${name}`, '--pdf', pdfPath], {cwd: root, encoding: 'utf8'});
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    assert.equal(result.status, 0, `${name} PDF import subprocess failed`);
  }
  console.log('PASS: PDF compatibility, matching legacy worker, metadata fault isolation and cleanup.');
} else {
  // Import the module only after removing methods absent from affected browsers.
  for (const prototype of [Map.prototype, WeakMap.prototype]) {
    delete prototype.getOrInsert;
    delete prototype.getOrInsertComputed;
    assert.equal(prototype.getOrInsertComputed, undefined);
  }
  fs.mkdirSync(output, {recursive: true});
  let source = fs.readFileSync(path.join(root, 'lib/pdf-book-import.ts'), 'utf8');
  assert.match(source, /import\('pdfjs-dist\/legacy\/build\/pdf\.mjs'\)/);
  assert.match(source, /workerSrc\s*=\s*'\/vendor\/pdf\.worker\.min\.mjs\?v=legacy-'/);
  source = source.replace("'/vendor/pdf.worker.min.mjs?v=legacy-' + pdfjs.version", 'globalThis.__pdfWorkerUrl');
  if (childCase === 'metadata') source = source.replace("await import('pdfjs-dist/legacy/build/pdf.mjs')", 'await globalThis.__loadPdfForTest()');
  for (const name of ['book-images', 'pdf-text-content']) {
    const dependency = fs.readFileSync(path.join(root, 'lib', name + '.ts'), 'utf8');
    fs.writeFileSync(path.join(output, name + '.mjs'), ts.transpileModule(dependency, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText);
    source = source.replace(`from './${name}'`, `from './${name}.mjs'`);
  }
  const compiled = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
  const modulePath = path.join(output, `pdf-book-import-${childCase}.mjs`);
  fs.writeFileSync(modulePath, compiled);
  const installedVersion = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/pdfjs-dist/package.json'), 'utf8')).version;
  globalThis.__pdfWorkerUrl = pathToFileURL(path.join(root, 'public/vendor/pdf.worker.min.mjs')).href + '?v=legacy-' + installedVersion;
  const {loadPdfDocument} = await import(pathToFileURL(modulePath).href);
  if (childCase === 'real') {
    const progress = [];
    const book = await loadPdfDocument(new File([fs.readFileSync(pdfPath)], path.basename(pdfPath), {type: 'application/pdf', lastModified: 1}), (completed, total) => progress.push([completed, total]));
    assert.ok(book.chapters.length > 0);
    assert.ok(book.chapters.some(chapter => chapter.paragraphs.some(paragraph => paragraph.length > 10)), 'All real PDF pages must be parsed into readable text.');
    assert.deepEqual(progress.at(-1), [book.chapters.length, book.chapters.length]);
    assert.ok(book.title.length > 0 && book.title.length <= 1000);
    console.log(`PASS: real PDF ${book.chapters.length} pages, ${book.chapters.reduce((sum, chapter) => sum + chapter.paragraphs.join('').length, 0)} text characters without native getOrInsertComputed.`);
  } else {
    const file = new File(['fake bytes'], 'fallback.pdf', {lastModified: 1});
    async function checkMetadata(getMetadata, expectedTitle, expectedAuthor) {
      let destroyed = 0, cleaned = 0;
      const progress = [];
      const pdf = {numPages: 1, getMetadata, getPage: async() => ({getTextContent: async() => ({items: [{str: 'The researcher checked the result.', transform: [1, 0, 0, 1, 0, 1], hasEOL: true}]}), cleanup: () => cleaned++})};
      globalThis.__loadPdfForTest = async() => ({version: installedVersion, GlobalWorkerOptions: {}, getDocument: () => ({promise: Promise.resolve(pdf), destroy: async() => destroyed++})});
      const book = await loadPdfDocument(file, (completed, total) => progress.push([completed, total]));
      assert.equal(book.title, expectedTitle);
      assert.equal(book.author, expectedAuthor);
      assert.equal(book.chapters[0].paragraphs[0], 'The researcher checked the result.');
      assert.equal(destroyed, 1);
      assert.equal(cleaned, 1);
      assert.deepEqual(progress, [[0, 1], [1, 1]]);
    }
    await checkMetadata(() => { throw new TypeError('this[#t].getOrInsertComputed is not a function'); }, 'fallback', '导入书籍');
    await checkMetadata(() => Promise.reject(new Error('metadata failed')), 'fallback', '导入书籍');
    await checkMetadata(async() => ({info: {Title: 123, Author: {name: 'invalid'}}}), 'fallback', '导入书籍');
    await checkMetadata(async() => ({info: {Title: '  Example\u0000  title\n ', Author: '  Example author  '}}), 'Example title', 'Example author');
    await checkMetadata(async() => ({info: {Title: 'x'.repeat(1100), Author: 'y'.repeat(1100)}}), 'x'.repeat(1000), 'y'.repeat(1000));
    for (const mode of ['empty', 'page-error', 'too-many']) {
      let destroyed = 0, cleaned = 0;
      const pdf = {numPages: mode === 'too-many' ? 1501 : 1, getMetadata: async() => ({info: {}}), getPage: async() => ({getTextContent: async() => {if (mode === 'page-error') throw new Error('text extraction failed'); return {items: []};}, cleanup: () => cleaned++})};
      globalThis.__loadPdfForTest = async() => ({version: installedVersion, GlobalWorkerOptions: {}, getDocument: () => ({promise: Promise.resolve(pdf), destroy: async() => destroyed++})});
      await assert.rejects(() => loadPdfDocument(file), mode === 'empty' ? /OCR/ : mode === 'too-many' ? /1500/ : /text extraction failed/);
      assert.equal(destroyed, 1);
      assert.equal(cleaned, mode === 'too-many' ? 0 : 1);
    }
    console.log('PASS: metadata sync throw, promise rejection, invalid field types, sanitized length limits, progress, empty/scanned PDF errors and parser cleanup.');
  }
}

