import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
import {installKindleDOM} from './fixtures/kindle-dom.mjs';
installKindleDOM();
// The import path may never load an external resource or execute book scripts.
let fetches = 0;
globalThis.fetch = async () => {fetches++; throw new Error('Unexpected network request while importing a local book.');};
globalThis.__kindleScriptExecuted = false;

const source = fs.readFileSync(new URL('../lib/kindle-book-import.ts', import.meta.url), 'utf8');
const vendor = pathToFileURL(require.resolve('../lib/vendor/foliate/mobi.js')).href;
const imageSource = fs.readFileSync(new URL('../lib/book-images.ts', import.meta.url), 'utf8');
const imageCode = ts.transpileModule(imageSource, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
const imageModule = 'data:text/javascript;base64,' + Buffer.from(imageCode).toString('base64');
const code = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText
  .replace(/from '\.\/vendor\/foliate\/mobi\.js'/, `from ${JSON.stringify(vendor)}`)
  .replace(/from '\.\/book-images'/, `from ${JSON.stringify(imageModule)}`);
const {loadKindleDocument} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));

import {makeMobi, kindleFile as file, packKindleRecords, splitKindleRecords} from './fixtures/kindle-fixture.mjs';
import {imagePNG, makeImageMobi} from './fixtures/kindle-images.mjs';
const paragraphs = book => book.chapters.flatMap(chapter => chapter.paragraphs);
const allText = book => paragraphs(book).join(' ').replace(/\s+/g, ' ').trim();

const progress = [];
const plain = await loadKindleDocument(file(makeMobi('<html><body><h1>Opening</h1><p>Hello, reader.</p><mbp:pagebreak/><h2>A return</h2><p>第二段正文。</p></body></html>')), (...point) => progress.push(point));
assert.equal(plain.title, 'A & B');
assert.equal(plain.author, 'Sample Author');
assert.equal(plain.format, 'MOBI · 文字重排');
assert.equal(plain.metadata.publisher, 'Test Press');
assert.equal(plain.metadata.language, 'en');
assert.deepEqual(plain.chapters.map(chapter => chapter.title), ['Opening', 'A return']);
assert.deepEqual(paragraphs(plain), ['Opening', 'Hello, reader.', 'A return', '第二段正文。']);
assert.deepEqual(progress, [[0, 2], [1, 2], [2, 2]]);
assert.equal(new Set(plain.chapters.map(chapter => chapter.id)).size, plain.chapters.length);
assert.equal((await loadKindleDocument(file(makeMobi('<p>Text.</p>'), 'UPPER.AZW3'))).format, 'AZW3 · 文字重排');

const hostile = await loadKindleDocument(file(makeMobi('<html><head><style>HIDDEN STYLE</style></head><body><script>globalThis.__kindleScriptExecuted=true</script><iframe src="https://example.com">HIDDEN FRAME</iframe><object data="https://example.com">HIDDEN OBJECT</object><img src="https://example.com/private.png"><p onclick="alert(1)">Safe <b>text</b>.</p><table><tr><th>Name</th><th>Score</th></tr><tr><td>Alice</td><td>98</td></tr></table></body></html>')));
assert.equal(allText(hostile), 'Safe text. Name | Score Alice | 98');
assert.equal(globalThis.__kindleScriptExecuted, false);
assert.equal(fetches, 0);
const longText = '文字😀与完整 words. '.repeat(700);
const long = await loadKindleDocument(file(makeMobi(`<p>${longText}</p>`)));
assert.ok(paragraphs(long).every(paragraph => paragraph.length <= 1400));
assert.ok(paragraphs(long).every(paragraph => !/[\uD800-\uDBFF]$/.test(paragraph)));
assert.equal(allText(long).replace(/\s/g, ''), longText.replace(/\s/g, ''));
const mixed = await loadKindleDocument(file(makeMobi('<h1>Chapter</h1><div>Entire story here</div><blockquote>before<p>middle <strong>inline</strong> words</p>after</blockquote><div>outside<p>inside</p>ending</div>')));
assert.deepEqual(paragraphs(mixed), ['Chapter', 'Entire story here', 'before', 'middle inline words', 'after', 'outside', 'inside', 'ending']);
const literal = '1234567890123456MOBI is a common ebook format. style="example" href="literal text"';
assert.equal(allText(await loadKindleDocument(file(makeMobi(`${literal}<p>Valid body.</p>`)))), `${literal} Valid body.`);

const illustrated = await loadKindleDocument(file(makeImageMobi('<h1>Illustrated</h1><p>Before.</p><img recindex="1" alt="First illustration"><p>After.</p><p>Inline <img recindex="1">image.</p>')));
assert.deepEqual(paragraphs(illustrated), ['Illustrated', 'Before.', 'After.', 'Inline image.']);
assert.equal(illustrated.assets.length, 1, 'Repeated embedded resources are stored once.');
assert.deepEqual(illustrated.chapters[0].illustrations.map(image => image.beforeParagraph), [2, 4], 'Inline images never split existing paragraphs.');
assert.ok(illustrated.chapters[0].illustrations.every(image => image.imageId === illustrated.assets[0].id));
assert.equal(illustrated.chapters[0].illustrations[0].alt, 'First illustration');
assert.equal(illustrated.assets[0].width, 12); assert.equal(illustrated.assets[0].height, 8);
const imageOnly = await loadKindleDocument(file(makeImageMobi('<img recindex="1">')));
assert.deepEqual(imageOnly.chapters[0].paragraphs, []);
assert.equal(imageOnly.chapters[0].illustrations[0].beforeParagraph, 0);
const embeddedURI = await loadKindleDocument(file(makeImageMobi('<p>One.</p><img src="kindle:embed:0001?mime=image/png"><p>Two.</p><svg><image xlink:href="kindle:embed:0001?mime=image/png"/></svg>')));
assert.deepEqual(embeddedURI.chapters[0].illustrations.map(image => image.beforeParagraph), [1, 2]);
assert.equal(embeddedURI.assets.length, 1);
const unsafeImages = await loadKindleDocument(file(makeImageMobi('<p>Safe.</p><img src="https://example.com/a.png"><img src="data:image/png;base64,AA"><img data-kindle-image="0" src="javascript:alert(1)"><img src="kindle:embed:0001?mime=text/html"><img recindex="99999999">')));
assert.equal(unsafeImages.assets, undefined);
assert.equal(allText(unsafeImages), 'Safe.');
const mixedResources = await loadKindleDocument(file(makeImageMobi('<p>Good text.</p><img recindex="1"><img recindex="2">', [Buffer.from('<html>not an image</html>'), imagePNG()])));
assert.equal(mixedResources.assets.length, 1, 'An unsupported local resource is omitted without discarding good text or images.');
const splitImage = await loadKindleDocument(file(makeImageMobi(`<p>${longText}</p><img recindex="1">`)));
assert.equal(splitImage.chapters[0].illustrations[0].beforeParagraph, splitImage.chapters[0].paragraphs.length, 'An image after a long block follows every split paragraph.');
await assert.rejects(() => loadKindleDocument(file(makeImageMobi('<p>Bounded images.</p>' + '<img recindex="1">'.repeat(1001)))), /插图位置过多/);
assert.equal(fetches, 0);

await assert.rejects(() => loadKindleDocument(file('')), /文件为空/);
await assert.rejects(() => loadKindleDocument({size: 41 * 1024 * 1024}), /40 MB/);
await assert.rejects(() => loadKindleDocument(file('not a kindle book')), /格式损坏/);
const renamedPDF = Buffer.alloc(200); renamedPDF.write('%PDF-1.7');
await assert.rejects(() => loadKindleDocument(file(renamedPDF)), /不是有效/);
await assert.rejects(() => loadKindleDocument(file(makeMobi('<p>Secret.</p>', {encryption: 2}))), /DRM/);
await assert.rejects(() => loadKindleDocument(file(makeMobi('<p>Text.</p>', {declaredSize: 121 * 1024 * 1024}))), /120 MB/);
await assert.rejects(() => loadKindleDocument(file(makeMobi('<html><body><img src="cover.jpg"></body></html>'))), /没有可阅读/);
const corruptOffsets = Buffer.from(makeMobi('<p>Text.</p>'));
corruptOffsets.writeUInt32BE(corruptOffsets.readUInt32BE(78), 86);
await assert.rejects(() => loadKindleDocument(file(corruptOffsets)), /格式损坏/);
const corruptHeader = Buffer.from(makeMobi('<p>Text.</p>'));
corruptHeader.writeUInt32BE(0x7fffffff, corruptHeader.readUInt32BE(78) + 20);
await assert.rejects(() => loadKindleDocument(file(corruptHeader)), /格式损坏/);
await assert.rejects(() => loadKindleDocument(file(makeMobi(Array.from({length: 1501}, (_, i) => `<p>${i}</p>${i < 1500 ? '<mbp:pagebreak/>' : ''}`).join('')))), /1500/);

function maliciousHuff({zeroLength = false, cyclic = false, outOfBounds = false, excessive = false} = {}) {
  const [header] = splitKindleRecords(makeMobi('<p>Text.</p>'));
  header.writeUInt16BE(17480); header.writeUInt32BE(2, 112); header.writeUInt32BE(2, 116); header.writeUInt32BE(4, 108);
  const huff = Buffer.alloc(1304); huff.write('HUFF'); huff.writeUInt32BE(24, 8); huff.writeUInt32BE(1048, 12);
  for (let i = 0; i < 256; i++) huff.writeUInt32BE(zeroLength ? 0 : (((outOfBounds ? 100 : i >>> 7) << 8) | 0x81), 24 + i * 4);
  const value = excessive ? Buffer.alloc(32767, 65) : Buffer.from([0]);
  const cdic = Buffer.alloc(20 + value.length); cdic.write('CDIC'); cdic.writeUInt32BE(16, 4); cdic.writeUInt32BE(1, 8); cdic.writeUInt32BE(0, 12);
  cdic.writeUInt16BE(2, 16); cdic.writeUInt16BE((cyclic ? 0 : 0x8000) | value.length, 18); value.copy(cdic, 20);
  return packKindleRecords([header, Buffer.alloc(excessive ? 5 : 1), huff, cdic]);
}
for (const options of [{zeroLength: true}, {cyclic: true}, {outOfBounds: true}, {excessive: true}]) {
  await assert.rejects(() => loadKindleDocument(file(maliciousHuff(options))), /格式损坏|过大/);
}

const fixtureDirectory = new URL('../.sites-runtime/kindle-import-fixtures/', import.meta.url);
const requireReal = process.argv.includes('--require-real');
for (const extension of ['mobi', 'azw3']) {
  const fixture = new URL(`alice-gutenberg-11.${extension}`, fixtureDirectory);
  if (!fs.existsSync(fixture)) {
    const message = `Public-domain ${extension.toUpperCase()} fixture missing: ${fixture.pathname}. Download locally from https://www.gutenberg.org/ebooks/11.${extension === 'mobi' ? 'kindle' : 'kf8'}.images (not bundled with this project).`;
    if (requireReal) assert.fail(message);
    console.log(`SKIP external real-book test: ${message}`);
    continue;
  }
  const actual = await loadKindleDocument(file(fs.readFileSync(fixture), `Alice.${extension}`));
  assert.match(actual.title, /Alice.*Adventure/i);
  assert.match(actual.author, /Lewis Carroll|Carroll, Lewis/i);
  assert.ok(actual.chapters.length >= 12, `${extension} preserves real chapters.`);
  assert.match(allText(actual), /Alice was beginning to get very tired/i);
  assert.match(allText(actual), /curiouser and curiouser/i);
  assert.ok(allText(actual).length > 120_000);
  assert.ok(actual.chapters.some(chapter => /rabbit.hole/i.test(chapter.title)), `${extension} uses a real TOC label or heading.`);
  assert.ok(paragraphs(actual).every(paragraph => paragraph.length <= 1400));
  assert.ok(actual.assets?.length > 0, `${extension} retains real embedded images.`);
  assert.ok(actual.chapters.some(chapter => chapter.illustrations?.length), `${extension} places images in a chapter.`);
  const restored = JSON.parse(JSON.stringify(actual)), ids = new Set(restored.assets.map(asset => asset.id));
  assert.ok(restored.chapters.flatMap(chapter => chapter.illustrations ?? []).every(image => ids.has(image.imageId)));
  assert.ok(restored.chapters.every(chapter => (chapter.illustrations ?? []).every(image => image.beforeParagraph >= 0 && image.beforeParagraph <= chapter.paragraphs.length)));
  console.log(`${extension.toUpperCase()}: ${actual.chapters.length} readable sections, ${allText(actual).length} characters, ${actual.assets.length} embedded images, image chapters: ${actual.chapters.filter(chapter => chapter.illustrations?.length).map(chapter => `${chapter.id}(${chapter.paragraphs.length} paragraphs)`).join(', ')}; author/title/TOC/body verified.`);
  if (extension === 'azw3') {
    assert.ok(actual.chapters.some(chapter => chapter.paragraphs.length === 0 && chapter.illustrations?.length), 'A real KF8 SVG flow wrapper is resolved and its image-only section survives.');
    const kf8 = splitKindleRecords(fs.readFileSync(fixture));
    const legacy = splitKindleRecords(makeMobi('<p>Legacy fallback.</p>', {extra: [(() => {
      const item = Buffer.alloc(12); item.writeUInt32BE(121); item.writeUInt32BE(12, 4); item.writeUInt32BE(3, 8); return item;
    })()]}));
    const combo = await loadKindleDocument(file(packKindleRecords([...legacy, Buffer.from('BOUNDARY'), ...kf8])));
    assert.match(combo.title, /Alice.*Adventure/i);
    assert.match(allText(combo), /Alice was beginning to get very tired/i);
    assert.doesNotMatch(allText(combo), /Legacy fallback/);
    const encrypted = kf8.map(record => Buffer.from(record)); encrypted[0].writeUInt16BE(2, 12);
    await assert.rejects(() => loadKindleDocument(file(packKindleRecords([...legacy, Buffer.from('BOUNDARY'), ...encrypted]))), /DRM/);
    const damagedIndex = kf8.map(record => Buffer.from(record));
    const skel = damagedIndex[0].readUInt32BE(252), tagx = damagedIndex[skel].readUInt32BE(4);
    assert.equal(damagedIndex[skel].toString('ascii', tagx, tagx + 4), 'TAGX');
    for (let position = tagx + 12; position < tagx + damagedIndex[skel].readUInt32BE(tagx + 4); position += 4) {
      if (!(damagedIndex[skel][position + 3] & 1)) {damagedIndex[skel][position + 2] = 0; break;}
    }
    await assert.rejects(() => loadKindleDocument(file(packKindleRecords(damagedIndex), 'Damaged.azw3')), /格式损坏/);
    console.log('Combo MOBI selects its real KF8 rendition; encrypted combo headers and malformed KF8 index masks are rejected.');
  }
}
assert.equal(fetches, 0);
console.log('Kindle import: synthetic MOBI, real MOBI6/KF8, metadata, paragraphs, safe text extraction, DRM and damaged/oversized file handling passed.');
