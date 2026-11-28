import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {fileURLToPath, pathToFileURL} from 'node:url';
import ts from 'typescript';
import {createCanvas, DOMMatrix, Image, ImageData, Path2D, loadImage} from '@napi-rs/canvas';
import {preparePdfWorker} from './prepare-pdf-worker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '.sites-runtime/pdf-image-tests');
fs.mkdirSync(output, {recursive: true});
preparePdfWorker();
for (const name of ['book-images', 'pdf-text-content', 'pdf-book-import']) {
  let source = fs.readFileSync(path.join(root, `lib/${name}.ts`), 'utf8');
  source = source.replace(/from '\.\/(book-images|pdf-text-content)'/g, "from './$1.mjs'");
  if (name === 'pdf-book-import') source = source.replace("'/vendor/pdf.worker.min.mjs?v=legacy-' + pdfjs.version", 'globalThis.__pdfWorkerUrl');
  fs.writeFileSync(path.join(output, `${name}.mjs`), ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText);
}
globalThis.__pdfWorkerUrl = pathToFileURL(path.join(root, 'public/vendor/pdf.worker.min.mjs')).href;
Object.assign(globalThis, {DOMMatrix, Image, ImageData, Path2D});
globalThis.document = {createElement: tag => {
  assert.equal(tag, 'canvas', 'Image import must not inject PDF HTML into the document.');
  return createCanvas(1, 1);
}};
const {loadPdfDocument} = await import(pathToFileURL(path.join(output, 'pdf-book-import.mjs')).href);

function fixturePdf(scannedOnly = false) {
  const objects = [];
  const add = body => {objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body)); return objects.length;};
  const stream = (dictionary, bytes) => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${bytes.length} >>\nstream\n`), bytes, Buffer.from('\nendstream')]);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(scannedOnly ? '<< /Type /Pages /Kids [5 0 R] /Count 1 >>' : '<< /Type /Pages /Kids [5 0 R 7 0 R 9 0 R 11 0 R] /Count 4 >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pixels = Buffer.from([255, 30, 20, 20, 140, 230, 20, 140, 230, 255, 30, 20]);
  add(stream('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode', deflateSync(pixels)));
  const page = content => {
    const next = objects.length + 2;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 4 0 R >> >> /Contents ${next} 0 R >>`);
    add(stream('', Buffer.from(content)));
  };
  if (!scannedOnly) {
  page('BT /F1 14 Tf 40 720 Td (A plain text page remains selectable.) Tj ET');
  page('BT /F1 14 Tf 40 720 Td (A photo and its caption.) Tj ET q 200 0 0 200 100 300 cm /Im1 Do Q');
  page('BT /F1 14 Tf 40 720 Td (A vector chart remains visible.) Tj ET q 0.1 0.55 0.85 rg 100 220 250 160 re f Q');
  }
  page('q 350 0 0 350 80 250 cm /Im1 Do Q');
  const chunks = [Buffer.from('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n', 'binary')];
  const offsets = [0];
  let position = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(position);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]);
    chunks.push(chunk); position += chunk.length;
  });
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

const bytes = fixturePdf();
fs.writeFileSync(path.join(output, 'pdf-images-fixture.pdf'), bytes);
const progress = [];
const book = await loadPdfDocument(new File([bytes], 'pictures.pdf', {lastModified: 1}), (done, count) => progress.push([done, count]));
assert.equal(book.chapters.length, 4);
assert.ok(book.chapters[0].paragraphs[0].includes('plain text'));
assert.equal(book.chapters[0].illustrations?.length ?? 0, 0, 'Plain text pages must not duplicate their text as images.');
for (const index of [1, 2, 3]) {
  assert.equal(book.chapters[index].illustrations?.length, 1, `PDF page ${index + 1} needs a visible preview.`);
  assert.equal(book.chapters[index].illustrations[0].kind, 'pdf-page');
  const asset = book.assets.find(candidate => candidate.id === book.chapters[index].illustrations[0].imageId);
  assert.ok(asset, 'Each illustration must refer to a persisted asset.');
  assert.match(asset.data, /^data:image\/jpeg;base64,/);
  const imageBytes = Buffer.from(asset.data.split(',')[1], 'base64');
  const decoded = await loadImage(imageBytes);
  assert.ok(decoded.width > 600 && decoded.width <= 1441 && decoded.height <= 1441);
  const inspection = createCanvas(decoded.width, decoded.height);
  const context = inspection.getContext('2d');
  context.drawImage(decoded, 0, 0);
  const pixels = context.getImageData(0, 0, inspection.width, inspection.height).data;
  let saturated = 0;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (Math.max(pixels[offset], pixels[offset + 1], pixels[offset + 2]) - Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) > 60) saturated++;
  }
  assert.ok(saturated > 2000, 'The saved preview must actually contain the colored image or vector chart.');
  fs.writeFileSync(path.join(output, `page-${index + 1}.jpg`), imageBytes);
}
assert.deepEqual(book.chapters[3].paragraphs, [], 'A scan must remain explicitly unselectable; do not fabricate OCR text.');
assert.match(book.chapters[3].illustrations[0].alt, /OCR/);
assert.deepEqual(progress.at(-1), [4, 4]);
const scan = await loadPdfDocument(new File([fixturePdf(true)], 'scan.pdf', {lastModified: 1}));
assert.equal(scan.chapters.length, 1);
assert.equal(scan.assets.length, 1);
assert.deepEqual(scan.chapters[0].paragraphs, []);
assert.match(scan.format, /无可选文字/);
const reloaded = JSON.parse(JSON.stringify(book));
assert.deepEqual(reloaded.assets, book.assets, 'Image data must survive serializing and reopening a book.');
assert.deepEqual(reloaded.chapters[2].illustrations, book.chapters[2].illustrations);
console.log(`PASS: bitmap image, vector chart, scanned page, selectable text, preview dimensions and persisted references (${book.assets.length} assets).`);

const pdfIndex = process.argv.indexOf('--pdf');
if (pdfIndex >= 0) {
  const pdfPath = path.resolve(process.argv[pdfIndex + 1]);
  const real = await loadPdfDocument(new File([fs.readFileSync(pdfPath)], path.basename(pdfPath), {lastModified: 2}));
  assert.ok(real.assets?.length > 0, 'The real illustrated PDF must preserve visual pages.');
  fs.writeFileSync(path.join(output, 'real-first-preview.jpg'), Buffer.from(real.assets[0].data.split(',')[1], 'base64'));
  assert.ok(real.chapters.some(chapter => chapter.paragraphs.length), 'The real PDF must also retain selectable text.');
  assert.ok(real.chapters.filter(chapter => chapter.illustrations?.length).length > 0);
  console.log(`PASS: real illustrated PDF, ${real.chapters.length} pages, ${real.assets.length} page previews, ${real.chapters.reduce((sum, chapter) => sum + chapter.paragraphs.join('').length, 0)} text characters.`);
}


