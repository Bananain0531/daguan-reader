import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {pathToFileURL} from 'node:url';
import {installKindleDOM} from './fixtures/kindle-dom.mjs';
import {makeMobi} from './fixtures/kindle-fixture.mjs';

installKindleDOM();
const root = process.cwd();
const output = path.resolve('.sites-runtime/import-format-tests');
fs.mkdirSync(output, {recursive: true});
for (const name of ['book-import', 'book-images', 'epub-book-import', 'pdf-text-content', 'pdf-book-import', 'text-document-import', 'kindle-book-import', 'book-content', 'library-import-client', 'book-cache', 'reader-json']) {
  let source = fs.readFileSync(`lib/${name}.ts`, 'utf8');
  if (name === 'pdf-book-import') source = source.replace("'/vendor/pdf.worker.min.mjs?v=legacy-' + pdfjs.version", 'globalThis.__pdfWorkerUrl');
  const code = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText
    .replace(/from '(\.\/[^']+)'/g, (_, id) => `from '${id.endsWith('.js') ? pathToFileURL(path.resolve('lib', id)).href : id + '.mjs'}'`);
  fs.writeFileSync(path.join(output, name + '.mjs'), code);
}
globalThis.__pdfWorkerUrl = pathToFileURL(path.join(root, 'public/vendor/pdf.worker.min.mjs')).href;
const moduleAt = name => import(pathToFileURL(path.join(output, `${name}.mjs`)));
const {loadBook} = await moduleAt('book-import');
const {bookLayout, annotateBook} = await moduleAt('book-content');
const {saveImportedBook, loadStoredBook} = await moduleAt('library-import-client');
const sampleText = 'Chapter 1\n\nChecked the result.\n\nThe experiment was complete.\n\nChapter 2\n\nMara read the next chapter.\n';
fs.writeFileSync(path.join(output, 'local-import-sample.txt'), sampleText);
const fixtures = [
  new File(['A short note without punctuation'], 'note.TXT'),
  new File([sampleText], 'local-import-sample.txt'),
  new File([fs.readFileSync('public/samples/the-letter.pdf')], 'the-letter.PDF'),
  new File([makeMobi('<html><body><h1>Chapter 1</h1><p>The reader opened a new book.</p><mbp:pagebreak/><h1>Chapter 2</h1><p>Every source paragraph was saved.</p></body></html>')], 'local-import-sample.MOBI'),
  new File([makeMobi('<html><body><h1>Chapter 1</h1><p>The reader opened a second book.</p></body></html>')], 'local-import-sample.AZW3'),
];
for (const extension of ['mobi', 'azw3']) {
  const sample = path.resolve(`.sites-runtime/kindle-import-fixtures/alice-gutenberg-11.${extension}`);
  if (fs.existsSync(sample)) fixtures.push(new File([fs.readFileSync(sample)], `Alice.${extension}`));
  else console.log(`SKIP: optional real ${extension.toUpperCase()} fixture. Download the public-domain Alice edition from https://www.gutenberg.org/ebooks/11 to ${sample}`);
}
for (const file of fixtures) {
  const progress = [];
  const parsed = await loadBook(file, (completed, total) => progress.push([completed, total]));
  assert.ok(bookLayout(parsed).sections.length > 0, `${file.name} must open readable sections`);
  assert.ok(parsed.chapters.some(chapter => chapter.paragraphs.length));
  const id = crypto.randomUUID();
  let sent;
  const entry = {id, title: parsed.title, author: parsed.author, format: parsed.format, chapterCount: parsed.chapters.length, chapter: 0, page: 0, progress: 0, updatedAt: 1, isSample: false};
  const saved = await saveImportedBook(parsed, id, async (_url, options) => {
    sent = JSON.parse(options.body);
    return {entry};
  }, async () => {});
  assert.equal(saved.book.id, id);
  assert.deepEqual(sent.chapters.map(chapter => chapter.paragraphs), parsed.chapters.map(chapter => chapter.paragraphs));
  // Mirror server normalization, then reload via the actual chunked transfer path.
  const stored = {...sent, id, chapters: sent.chapters.map((chapter, index) => ({id: `chapter-${index + 1}`, title: chapter.title, paragraphs: chapter.paragraphs, ...(chapter.illustrations?.length ? {illustrations: chapter.illustrations} : {}), ...(chapter.kind === 'information' ? {kind: 'information'} : {})}))};
  const json = JSON.stringify(stored), middle = Math.floor(json.length / 2);
  const segments = [json.slice(0, middle), json.slice(middle)];
  const requests = [];
  const reopened = await loadStoredBook(id, async url => {
    requests.push(url);
    if (url.endsWith('?view=transfer')) return {entry, transfer: {version: id, parts: [{index: 0, segments: 2}]}};
    const segment = Number(new URL(url, 'https://reader.test').searchParams.get('segment'));
    return {version: id, part: 0, segment, content: segments[segment]};
  });
  const reloaded = annotateBook(reopened.book);
  assert.deepEqual(reloaded.chapters.map(chapter => chapter.paragraphs), parsed.chapters.map(chapter => chapter.paragraphs));
  assert.deepEqual(reloaded.metadata, parsed.metadata);
  assert.deepEqual(reloaded.assets,parsed.assets);
  assert.deepEqual(reloaded.chapters.map(c=>c.illustrations),parsed.chapters.map(c=>c.illustrations));
  assert.equal(reloaded.format, parsed.format);
  assert.ok(bookLayout(reloaded).sections.length > 0, 'Saved books must remain navigable after reopening');
  assert.equal(requests.length, 3);
  assert.equal(progress[0][0], 0);
  console.log(`PASS: ${file.name}: ${parsed.chapters.length} sections; source-preserving save and chunked reopen.`);
}
for (const extension of ['doc', 'docx', 'rtf']) await assert.rejects(() => loadBook(new File(['unsupported'], `example.${extension}`)), /EPUB.*PDF.*TXT.*MOBI.*AZW3/);
await assert.rejects(() => loadBook(new File([], 'empty.txt')), /为空/);
await assert.rejects(() => loadBook({size: 40 * 1024 * 1024 + 1, name: 'large.mobi'}), /40 MB/);
for (const component of ['reader', 'chinese-reader']) {
  const accept = fs.readFileSync('components/' + component + '.tsx', 'utf8').match(/accept="([^"]*\.epub[^"]*)"/)?.[1];
  assert.deepEqual(accept?.split(',').sort(), ['.azw3', '.epub', '.mobi', '.pdf', '.txt']);
}
assert.doesNotMatch(fs.readFileSync('lib/book-import.ts', 'utf8'), /loadDocxDocument/);
console.log('PASS: shared format routing, mixed formats, unsupported/empty/size limits and saved-text reopening.');
