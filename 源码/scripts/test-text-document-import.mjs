import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const iconv = require('iconv-lite');
const source = fs.readFileSync(new URL('../lib/text-document-import.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
const {loadTextDocument} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const textFile = (text, name = 'Novel.txt') => new File([text], name, {lastModified: 123456});
const paragraphs = book => book.chapters.flatMap(chapter => chapter.paragraphs);
const allText = book => paragraphs(book).join(' ').replace(/\s+/g, ' ').trim();
const withoutSpace = text => text.replace(/\s+/g, '');
const progress = [];
const english = await loadTextDocument(textFile('\uFEFFChapter 1: A beginning\r\n\r\nFirst line wraps\r\ninto this line.\r\n\r\nChapter II — A return\r\n\r\n<script>plain text</script> stays visible.'), (...point) => progress.push(point));
assert.equal(english.title, 'Novel');
assert.equal(english.author, '导入书籍');
assert.equal(english.format, 'TXT · 文字重排');
assert.deepEqual(english.chapters.map(chapter => chapter.title), ['Chapter 1: A beginning', 'Chapter II — A return']);
assert.deepEqual(paragraphs(english), ['First line wraps into this line.', '<script>plain text</script> stays visible.']);
assert.deepEqual(progress, [[0, 1], [1, 1]]);
assert.ok(english.chapters.every(chapter => chapter.kind === 'content'));
assert.deepEqual((await loadTextDocument(textFile('第一章 启程\n一段中文。\n第二章 归来\n第二段正文。', '中文.txt'))).chapters.map(chapter => chapter.title), ['第一章 启程', '第二章 归来']);
assert.equal(allText(await loadTextDocument(textFile('中文第一行\n继续这一行。\n\n新的段落。'))), '中文第一行继续这一行。 新的段落。');
assert.deepEqual(paragraphs(await loadTextDocument(textFile('First standalone line.\nSecond standalone line.'))), ['First standalone line.', 'Second standalone line.']);
const encoded = 'Chapter 1\n\n中文与 English。';
const le = Buffer.from(encoded, 'utf16le');
const be = Buffer.from(le); be.swap16();
for (const bytes of [Buffer.concat([Buffer.from([0xff, 0xfe]), le]), Buffer.concat([Buffer.from([0xfe, 0xff]), be]), iconv.encode(encoded, 'gb18030')]) {
  assert.equal(allText(await loadTextDocument(textFile(bytes))), '中文与 English。');
}
const longText = '正文😀和完整的英文 words. '.repeat(2400);
const split = await loadTextDocument(textFile(longText));
assert.ok(split.chapters.length > 1, 'Long unstructured text is divided into readable sections.');
assert.ok(paragraphs(split).every(paragraph => paragraph.length <= 1400));
assert.ok(paragraphs(split).every(paragraph => !/[\uD800-\uDBFF]$/.test(paragraph)), 'Do not split surrogate pairs.');
assert.equal(withoutSpace(allText(split)), withoutSpace(longText));
assert.equal(new Set(split.chapters.map(chapter => chapter.id)).size, split.chapters.length);
assert.deepEqual((await loadTextDocument(textFile(longText))).chapters.map(chapter => chapter.id), split.chapters.map(chapter => chapter.id));
for (const value of ['', '  \r\n \t ']) await assert.rejects(() => loadTextDocument(textFile(value)), /文件为空|没有可阅读/);
await assert.rejects(() => loadTextDocument(textFile('hello\u0000binary')), /二进制/);
await assert.rejects(() => loadTextDocument(textFile('%PDF-1.7')), /不是纯文本/);
await assert.rejects(() => loadTextDocument(textFile(Buffer.from([0xff, 0xfe, 0x61]))), /文字编码/);
await assert.rejects(() => loadTextDocument(textFile('a'.repeat(8_000_001))), /800 万/);
await assert.rejects(() => loadTextDocument({size: 41 * 1024 * 1024}), /40 MB/);
await assert.rejects(() => loadTextDocument(textFile(Array.from({length: 1501}, (_, i) => `Chapter ${i + 1}\nText.`).join('\n'))), /1500/);

console.log('PASS: TXT encodings, chapter detection, paragraph preservation, Unicode and import limits.');
