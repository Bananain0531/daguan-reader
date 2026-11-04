import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {installKindleDOM} from './fixtures/kindle-dom.mjs';
import {makeMobi} from './fixtures/kindle-fixture.mjs';
import JSZip from 'jszip';

installKindleDOM();
const require = createRequire(import.meta.url), iconv = require('iconv-lite');
globalThis.window = {decodeURIComponent, URL: globalThis.URL, requestAnimationFrame: callback => setTimeout(callback, 0), location: {href: 'http://localhost/'}};
const TestDOMParser = globalThis.DOMParser;
globalThis.DOMParser = class extends TestDOMParser {
  parseFromString(text, mime) {
    const doc = super.parseFromString(text, mime);
    for (const node of [doc, ...Array.from(doc.querySelectorAll('*'))]) {
      const original = node.getElementsByTagName.bind(node);
      node.getElementsByTagName = name => name === '*' ? node.querySelectorAll('*') : original(name);
      node.getElementsByTagNameNS = function (_namespace, name) {return Array.from(this.querySelectorAll('*')).filter(element => element.localName.split(':').at(-1) === name);};
    }
    return doc;
  }
};
globalThis.__epubFactory = require('epubjs').default;
const output = path.resolve('.sites-runtime/chinese-import-tests');
fs.mkdirSync(output, {recursive: true});
for (const name of ['chinese-import', 'text-document-import', 'book-import', 'book-content', 'book-images', 'epub-book-import', 'pdf-book-import', 'kindle-book-import']) {
  const source = fs.readFileSync(`lib/${name}.ts`, 'utf8');
  let code = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText
    .replace(/from '(\.\/[^']+)'/g, (_, id) => `from '${id.endsWith('.js') ? pathToFileURL(path.resolve('lib', id)).href : id + '.mjs'}'`);
  if (name === 'epub-book-import') code = code.replace(/const \{ default: Epub \} = await import\('epubjs'\);/, 'const Epub = globalThis.__epubFactory;');
  if (name === 'pdf-book-import') code = code.replace("await import('pdfjs-dist/legacy/build/pdf.mjs')", 'await globalThis.__chinesePdfFixture()');
  fs.writeFileSync(path.join(output, `${name}.mjs`), code);
}
const {importChineseBookFile, previewChineseText, prepareChineseBook} = await import(pathToFileURL(path.join(output, 'chinese-import.mjs')));
const {annotateBook, bookLayout} = await import(pathToFileURL(path.join(output, 'book-content.mjs')));
// Exercise the real production validation function without booting persistence
// bindings. Extract its AST node, not a copied/approximate validator.
const storeSource = ts.createSourceFile('library-store.ts', fs.readFileSync('lib/library-store.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const validationNodes = storeSource.statements.filter(node => (ts.isFunctionDeclaration(node) && node.name?.text === 'validateBook') || (ts.isClassDeclaration(node) && node.name?.text === 'LibraryError'));
assert.equal(validationNodes.length, 2);
const validationSource = `import {validateBookImages} from '${pathToFileURL(path.join(output, 'book-images.mjs')).href}';\nimport {annotateBook} from '${pathToFileURL(path.join(output, 'book-content.mjs')).href}';\n${validationNodes.map(node => node.getText(storeSource)).join('\n')}`;
const validationCode = ts.transpileModule(validationSource, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
const {validateBook} = await import('data:text/javascript;base64,' + Buffer.from(validationCode).toString('base64'));
const file = (value, name = '中文示例.txt') => new File([value], name, {lastModified: 20});
const source = '第一卷 春天\n\n初春的溪水流过石桥。\n\n第一章 山路\n\n旅人沿着山路前行，远处传来鸟鸣。\n\n第二章 归来\n\n他看见熟悉的灯火，又想起临行前的约定。';
for (const [name, bytes, encoding] of [
  ['UTF-8', source, 'utf-8'],
  ['GB18030', iconv.encode(source, 'gb18030'), 'gb18030'],
  ['UTF-16 LE', Buffer.concat([Buffer.from([255, 254]), Buffer.from(source, 'utf16le')]), 'utf-16le'],
  ['UTF-16 BE', Buffer.concat([Buffer.from([254, 255]), Buffer.from(source, 'utf16le').swap16()]), 'utf-16be'],
]) {
  const parsed = await importChineseBookFile(file(bytes));
  assert.deepEqual(parsed.book.chapters.map(chapter => chapter.title), ['第一卷 春天', '第一章 山路', '第二章 归来']);
  assert.equal(parsed.encoding, encoding);
  assert.equal(parsed.book.metadata.language, 'zh');
  assert.equal(parsed.needsPreview, false, 'Confident normal text opens directly.');
  assert.equal(parsed.book.chapters[0].kind, 'content');
  assert.match(parsed.book.chapters[2].paragraphs[0], /熟悉的灯火/);
  console.log(`PASS: Chinese ${name} import, volume/chapter headings and direct-open classification.`);
}
const noBom = await previewChineseText(file(Buffer.from('第一章 A\n\n中文 text 内容。', 'utf16le')), {encoding: 'auto'});
assert.equal(noBom.encoding, 'utf-16le');
const explicit = await previewChineseText(file(iconv.encode(source, 'gb18030')), {encoding: 'gb18030'});
assert.equal(explicit.encoding, 'gb18030');
await assert.rejects(() => previewChineseText(file(iconv.encode(source, 'gb18030')), {encoding: 'utf-8'}), /切换编码/);
await assert.rejects(() => previewChineseText(file('text', 'other.epub')), /TXT/);

const poem = '第一章 夜思\n\n床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。\n\n繁體與𠮷字、English 2026。';
const verse = await previewChineseText(file(poem));
assert.equal(verse.book.chapters[0].paragraphs[0], '床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。');
assert.equal(verse.book.chapters[0].paragraphs[1], '繁體與𠮷字、English 2026。');
const preserved = await previewChineseText(file('第一章 原样\n\n第一行是正文\n第二行仍须保留\n\n下一段正文。'), {paragraphMode: 'preserve'});
assert.equal(preserved.book.chapters[0].paragraphs[0], '第一行是正文\n第二行仍须保留');
const longLine = '正文是连续长段，完整句子无需空格。'.repeat(140);
const split = await previewChineseText(file(longLine));
assert.ok(split.book.chapters.flatMap(chapter => chapter.paragraphs).every(paragraph => paragraph.length <= 1400));
assert.equal(split.book.chapters.flatMap(chapter => chapter.paragraphs).join(''), longLine);
const suspicious = await importChineseBookFile(file('这段文字\uFFFD可能不完整。'));
assert.equal(suspicious.needsPreview, true);
assert.ok(suspicious.warnings.length);
assert.equal((await previewChineseText(file('A normal English text.'))).book.metadata, undefined, 'Do not label English source as Chinese.');
const first = await previewChineseText(file(poem)), second = await previewChineseText(file(poem));
assert.deepEqual(first, second, 'Parsing the same file and options must preserve exact source coordinates.');
console.log('PASS: encoding correction, verse line breaks, Unicode, stable source, warning preview and Chinese sentence splitting.');

const imageBook = {id: 'test', title: '阅读样本', author: '作者', format: 'EPUB', chapters: [
  {id: 'c1', title: '版权页', paragraphs: ['版权所有。'], kind: 'information'},
  {id: 'c2', title: '第一章', paragraphs: ['短篇正文没有英文标点'], illustrations: [{imageId: 'image-1', beforeParagraph: 1}], kind: 'information'},
  {id: 'c3', title: '插图页', paragraphs: [], illustrations: [{imageId: 'image-1', beforeParagraph: 0}]},
], assets: [{id: 'image-1', data: 'data:image/png;base64,fixture', width: 1, height: 1}]};
const classified = prepareChineseBook(imageBook);
assert.equal(classified.chapters[0].kind, 'information');
assert.equal(classified.chapters[1].kind, 'content');
assert.deepEqual(classified.chapters.map(chapter => chapter.paragraphs), imageBook.chapters.map(chapter => chapter.paragraphs));
assert.deepEqual(classified.assets, imageBook.assets);
assert.deepEqual(classified.chapters.map(chapter => chapter.illustrations), imageBook.chapters.map(chapter => chapter.illustrations));
for (const text of ['山间落着细雨，旅人踏上石桥。', '短篇正文没有句号']) {
  const original = {id: 'short-chinese', title: '山间随笔', author: '样本作者', format: 'EPUB', chapters: [
    {id: 'cover', title: '封面', paragraphs: ['山间随笔'], kind: 'information'},
    {id: 'copyright', title: '版权页', paragraphs: ['版权所有。'], kind: 'information'},
    {id: 'author', title: '署名', paragraphs: ['样本作者']},
    {id: 'body', title: '晨读', paragraphs: [text], kind: 'content'},
  ]};
  const validated = validateBook(original), reopened = annotateBook(JSON.parse(JSON.stringify(validated)));
  assert.deepEqual(bookLayout(reopened).kinds, ['information', 'information', 'information', 'content']);
  assert.deepEqual(reopened.chapters.map(chapter => chapter.paragraphs), original.chapters.map(chapter => chapter.paragraphs));
  assert.equal(bookLayout(reopened).sections[0].index, 3);
}
const englishLeaf = validateBook({title: 'English sample', author: 'Example writer', format: 'EPUB', chapters: [{title: 'An unlabelled leaf', paragraphs: ['An ordinary short preliminary leaf']}, {title: 'Chapter One', paragraphs: ['The actual story begins.']}]});
assert.deepEqual(bookLayout(englishLeaf).kinds, ['information', 'content'], 'Keep existing English front matter classification.');
console.log('PASS: production validateBook + serialized reopen preserves short Chinese prose, source indices and real information pages.');
for (const ext of ['mobi', 'azw3']) {
  // These formats share the Palm/MOBI parsing path; real KF8 has its own
  // existing Kindle regression suite, retained separately.
  const fixture = makeMobi('<html><body><h1>第一章</h1><p>中文读者沿着山路前行，清晨的阳光洒在树梢。</p></body></html>');
  const result = await importChineseBookFile(file(fixture, `中文样本.${ext}`));
  assert.ok(result.book.chapters.some(chapter => chapter.paragraphs.some(text => text.includes('中文读者'))));
  assert.equal(result.book.metadata.language, 'en', 'Keep the source-declared metadata; reading mode and normalized source language are separate.');
  assert.ok(result.book.chapters.some(chapter => chapter.kind === 'content'));
}
console.log('PASS: classification preserves images/indices, Chinese MOBI/AZW3 routing.');

const zip = new JSZip();
zip.file('mimetype', 'application/epub+zip');
zip.file('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
zip.file('OPS/book.opf', '<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>中文图文样本</dc:title><dc:creator>测试作者</dc:creator><dc:identifier id="book-id">urn:test:chinese</dc:identifier><dc:language>zh</dc:language></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="ch1" href="text/one.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="ch1"/></spine></package>');
zip.file('OPS/toc.ncx', '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>中文图文样本</text></docTitle><navMap><navPoint id="one" playOrder="1"><navLabel><text>第一章 清晨</text></navLabel><content src="text/one.xhtml"/></navPoint></navMap></ncx>');
const longChinese = '明月照过山岗，旅人走向远方。'.repeat(160);
zip.file('OPS/text/one.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>清晨</title></head><body><h1>第一章 清晨</h1><p>床前明月光，<br/>疑是地上霜。</p><img src="../images/one.png" alt="清晨的插图"/><p>${longChinese}</p><pre>第一行\n第二行𠮷字</pre></body></html>`);
zip.file('OPS/images/one.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhuQAAAAASUVORK5CYII=', 'base64'));
const epub = await importChineseBookFile(file(await zip.generateAsync({type: 'uint8array'}), '图文.epub'));
assert.equal(epub.book.chapters[0].paragraphs[0], '床前明月光，\n疑是地上霜。');
assert.equal(epub.book.chapters[0].paragraphs.at(-1), '第一行\n第二行𠮷字');
assert.equal(epub.book.chapters[0].paragraphs.slice(1, -1).join(''), longChinese);
assert.ok(epub.book.chapters[0].paragraphs.every(paragraph => paragraph.length <= 1400));
assert.ok(epub.book.chapters[0].paragraphs.every(paragraph => !/[\uD800-\uDBFF]$/.test(paragraph)));
assert.equal(epub.book.assets.length, 1);
assert.equal(epub.book.chapters[0].illustrations[0].beforeParagraph, 1);
assert.equal(epub.book.metadata.language, 'zh');
console.log('PASS: actual Chinese EPUB ZIP, poetry/br/pre line breaks, CJK long paragraphs and ordered image anchors.');

let cleaned = 0, destroyed = 0;
globalThis.__chinesePdfFixture = async () => ({version: 'fixture', GlobalWorkerOptions: {}, OPS: {}, getDocument: () => ({promise: Promise.resolve({numPages: 1, getMetadata: async () => ({info: {Title: '中文 PDF'}}), getPage: async () => ({
  getTextContent: async () => ({items: [
    ...['中', '文', '字', '符', '。'].map(str => ({str, transform: [1, 0, 0, 1, 10, 700]})),
    {str: '下一行', transform: [1, 0, 0, 1, 10, 680], hasEOL: true},
    {str: 'English', transform: [1, 0, 0, 1, 10, 660]}, {str: 'words', transform: [1, 0, 0, 1, 10, 660], hasEOL: true},
  ]}), cleanup: () => cleaned++,
})}), destroy: async () => destroyed++})});
const pdf = await importChineseBookFile(file('mock-pdf-text', '中文.pdf'));
assert.equal(pdf.book.chapters[0].paragraphs[0], '中文字符。下一行 English words');
assert.ok(pdf.warnings.some(warning => warning.includes('科研阅读')));
assert.equal(cleaned, 1); assert.equal(destroyed, 1);
console.log('PASS: PDF CJK text-item/line joining retains English word spaces and original-reading advice (mock page).');
