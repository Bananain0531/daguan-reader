import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {deflateSync} from 'node:zlib';
import JSZip from 'jszip';
import ts from 'typescript';
import {installKindleDOM} from './fixtures/kindle-dom.mjs';

installKindleDOM();
globalThis.window = {decodeURIComponent, URL: globalThis.URL, requestAnimationFrame: callback => setTimeout(callback, 0), location: {href: 'http://localhost/'}};
const TestDOMParser = globalThis.DOMParser;
globalThis.DOMParser = class extends TestDOMParser {
  parseFromString(text, mime) {
    const doc = super.parseFromString(text, mime);
    // linkedom omits XML namespace matching; EPUB.js reads dc:* metadata with it.
    for (const node of [doc, ...Array.from(doc.querySelectorAll('*'))]) {
      const getElements = node.getElementsByTagName.bind(node);
      node.getElementsByTagName = name => name === '*' ? node.querySelectorAll('*') : getElements(name);
      node.getElementsByTagNameNS = function (_namespace, name) {
        return Array.from(this.querySelectorAll('*')).filter(element => element.localName.split(':').at(-1) === name);
      };
    }
    return doc;
  }
};
const require = createRequire(import.meta.url);
globalThis.__epubFactory = require('epubjs').default;
const output = path.resolve('.sites-runtime/epub-image-tests');
fs.mkdirSync(output, {recursive: true});
const imageReads = [];
globalThis.__createTestImageCollector = () => {
  const assets = [], cache = new Map();
  return {assets, async add(bytes, mime, key) {
    if (globalThis.__rejectImageCapacity) throw new Error('插图总大小过大');
    imageReads.push(key);
    if (cache.has(key)) return cache.get(key);
    if (mime !== 'image/svg+xml' && (bytes[0] !== 137 || bytes[1] !== 80)) return;
    const asset = {id: `test-image-${assets.length + 1}`, data: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`, width: 1, height: 1};
    cache.set(key, asset); assets.push(asset); return asset;
  }};
};
let source = fs.readFileSync('lib/epub-book-import.ts', 'utf8');
source = source.replace("import {createBookImageCollector} from './book-images';", 'const createBookImageCollector = globalThis.__createTestImageCollector;');
let code = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
code = code.replace(/const \{ default: Epub \} = await import\('epubjs'\);/, 'const Epub = globalThis.__epubFactory;');
const importer = path.join(output, 'epub-book-import.mjs');
fs.writeFileSync(importer, code);
const {loadEpubDocument} = await import(pathToFileURL(importer));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhuQAAAAASUVORK5CYII=', 'base64');
function pngChunk(name, data) {
  const type = Buffer.from(name), content = Buffer.concat([type, data]);
  let crc = 0xffffffff;
  for (const byte of content) {crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1;}
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, content, checksum]);
}
const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
const blue = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 255, 255]))), pngChunk('IEND', Buffer.alloc(0))]);
const zip = new JSZip();
zip.file('mimetype', 'application/epub+zip');
zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
zip.file('OPS/book.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Illustrated Test Book</dc:title><dc:creator>Example Author</dc:creator><dc:identifier id="book-id">urn:test:images</dc:identifier><dc:language>en</dc:language><dc:publisher>Local Test</dc:publisher></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="ch3" href="text/ch3.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="ch1"/><itemref idref="ch2"/><itemref idref="ch3"/></spine></package>');
zip.file('OPS/toc.ncx', '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>Illustrated Test Book</text></docTitle><navMap><navPoint id="one" playOrder="1"><navLabel><text>Chapter One</text></navLabel><content src="text/ch1.xhtml"/></navPoint><navPoint id="two" playOrder="2"><navLabel><text>Picture Chapter</text></navLabel><content src="text/ch2.xhtml"/></navPoint><navPoint id="three" playOrder="3"><navLabel><text>Vector Chapter</text></navLabel><content src="text/ch3.xhtml"/></navPoint></navMap></ncx>');
const wrap = body => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink"><head><title>Test</title></head><body>${body}</body></html>`;
zip.file('OPS/text/ch1.xhtml', wrap('<h1>Chapter One</h1><img src="../images/cover%20one.png" alt="Before text"/><p>Alpha paragraph.</p><svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="../images/cover%20one.png"/></svg><p><img src="../images/blue.png"/>Beta paragraph.</p><p>Gamma paragraph.<img src="../images/blue.png"/></p><img src="../../../escape.png"/><img src="https://example.invalid/tracker.png"/><img src="//example.invalid/tracker.png"/><img src="data:image/png;base64,never"/><img src="../images/missing.png"/><img src="../images/corrupt.png"/><script>bad text</script>'));
zip.file('OPS/text/ch2.xhtml', wrap('<img src="../images/blue.png" alt="An image-only page"/>'));
zip.file('OPS/text/ch3.xhtml', wrap('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="black"/></svg>'));
zip.file('OPS/images/cover one.png', png);
zip.file('OPS/images/blue.png', blue);
zip.file('OPS/images/corrupt.png', 'not an image');
zip.file('escape.png', png);
const data = await zip.generateAsync({type: 'uint8array'});
fs.writeFileSync(path.join(output, 'illustrated-test.epub'), data);
const progress = [];
const parsed = await loadEpubDocument(new File([data], 'illustrated-test.epub', {lastModified: 1}), (...args) => progress.push(args));
assert.equal(parsed.title, 'Illustrated Test Book');
assert.equal(parsed.author, 'Example Author');
assert.equal(parsed.metadata.language, 'en');
assert.equal(parsed.chapters.length, 3, 'Keep chapters containing only images or SVG');
assert.deepEqual(parsed.chapters.map(chapter => chapter.title), ['Chapter One', 'Picture Chapter', 'Vector Chapter']);
assert.deepEqual(parsed.chapters[0].paragraphs, ['Alpha paragraph.', 'Beta paragraph.', 'Gamma paragraph.'], 'Images must not alter text paragraphs or source indices');
assert.deepEqual(parsed.chapters[0].illustrations.map(image => image.beforeParagraph), [0, 1, 1, 3], 'Place illustrations in DOM order beside the original text blocks');
assert.equal(parsed.chapters[0].illustrations[0].alt, 'Before text');
assert.equal(parsed.chapters[0].illustrations[0].imageId, parsed.chapters[0].illustrations[1].imageId, 'SVG image wrappers and img references should deduplicate the same archive resource');
assert.equal(parsed.chapters[0].illustrations[2].imageId, parsed.chapters[1].illustrations[0].imageId, 'Cross-chapter resources should share an image asset');
assert.deepEqual(parsed.chapters[1].paragraphs, []);
assert.equal(parsed.chapters[1].illustrations[0].beforeParagraph, 0);
assert.equal(parsed.chapters[2].illustrations.length, 1);
assert.equal(parsed.assets.length, 3, 'External, missing and corrupt resources are skipped');
assert.ok(!imageReads.some(key => /escape|tracker|never|missing/.test(key)), 'Never resolve remote resources or path traversal');
assert.deepEqual(progress.at(-1), [3, 3]);
const reopened = JSON.parse(JSON.stringify(parsed));
assert.deepEqual(reopened.assets, parsed.assets);
assert.deepEqual(reopened.chapters, parsed.chapters, 'Image anchors survive JSON serialization');
await assert.rejects(async () => loadEpubDocument(new File([await new JSZip().generateAsync({type: 'uint8array'})], 'bad.epub')), /有效的 EPUB/);
globalThis.__rejectImageCapacity = true;
await assert.rejects(() => loadEpubDocument(new File([data], 'too-many-images.epub')), /插图总大小/, 'Do not silently drop illustrations when the book exceeds capacity');
globalThis.__rejectImageCapacity = false;
// Run the same real ZIP through the production raster collector as well. Node has no
// browser canvas, so the optional vector-only chapter is intentionally unavailable.
const imageCode = ts.transpileModule(fs.readFileSync('lib/book-images.ts', 'utf8'), {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
fs.writeFileSync(path.join(output, 'book-images.mjs'), imageCode);
const productionSource = fs.readFileSync('lib/epub-book-import.ts', 'utf8');
const productionCode = ts.transpileModule(productionSource, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText
  .replace("from './book-images'", "from './book-images.mjs'")
  .replace(/const \{ default: Epub \} = await import\('epubjs'\);/, 'const Epub = globalThis.__epubFactory;');
fs.writeFileSync(path.join(output, 'epub-images-production.mjs'), productionCode);
const {loadEpubDocument: loadProductionEpub} = await import(pathToFileURL(path.join(output, 'epub-images-production.mjs')));
const productionBook = await loadProductionEpub(new File([data], 'illustrated-test.epub'));
assert.equal(productionBook.assets.length, 2);
assert.equal(productionBook.chapters.length, 2);
assert.deepEqual(productionBook.chapters[0].paragraphs, parsed.chapters[0].paragraphs);
assert.deepEqual(productionBook.chapters[0].illustrations.map(image => image.beforeParagraph), [0, 1, 1, 3]);
assert.ok(productionBook.assets.every(image => /^data:image\/png;base64,/.test(image.data) && image.width === 1 && image.height === 1));
console.log('PASS: actual zipped EPUB parsing, production PNG collector, ordered images, SVG wrappers, image-only chapters, metadata, text/source preservation, deduplication, capacity errors and safe local-resource handling.');