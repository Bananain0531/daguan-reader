import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, '.sites-runtime/research-pdf-tests');
fs.mkdirSync(out, {recursive: true});
const source = fs.readFileSync(path.join(root, 'lib/research-pdf.ts'), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
fs.writeFileSync(path.join(out, 'research-pdf.mjs'), compiled);
const {researchPageText, orderedPdfItems, cleanResearchText, searchResearchPages, researchSelectionContext} = await import(pathToFileURL(path.join(out, 'research-pdf.mjs')).href);
const item = (str, x, y, width = 200) => ({str, transform: [10, 0, 0, 10, x, y], width, height: 10});

const interleaved = [item('Full width section heading', 30, 760, 520)];
for (let i = 0; i < 12; i++) {
  interleaved.push(item(`Right column sentence ${i}.`, 320, 720 - i * 14));
  interleaved.push(item(`Left column sentence ${i}.`, 30, 720 - i * 14));
}
const ordered = researchPageText(interleaved, 600);
assert.ok(ordered.indexOf('Full width') === 0);
assert.ok(ordered.indexOf('Left column sentence 11.') < ordered.indexOf('Right column sentence 0.'), 'Two-column text must finish the left column before starting the right.');
assert.equal(orderedPdfItems(interleaved, 600).length, interleaved.length, 'Column ordering must retain every text item.');

const single = Array.from({length: 14}, (_, i) => item(`Single-column scientific sentence ${i}.`, 50, 700 - i * 15, 490));
assert.equal(researchPageText(single.reverse(), 600).split('\n')[0], 'Single-column scientific sentence 0.');
assert.equal(cleanResearchText('A poly-\nmerase chain\n reaction.'), 'A polymerase chain\nreaction.');
const fragments = [item('The', 20, 300, 18), item('research', 43, 300, 42), item('result.', 90, 300, 35)];
assert.equal(researchPageText(fragments, 600), 'The research result.');
assert.equal(researchPageText([], 600), '', 'Scanned pages should remain empty instead of inventing extractable text.');
assert.equal(researchPageText([item('Bad', NaN, 300), item('Good', 10, 200)], 600), 'Good');

const pages = [{page: 1, text: 'Abstract\nCell biology and CELL signalling.'}, {page: 2, text: 'A control group had no detectable effect.'}, {page: 3, text: 'Cell function.'}];
assert.deepEqual(searchResearchPages(pages, 'cell').map(({page, count}) => ({page, count})), [{page: 1, count: 2}, {page: 3, count: 1}]);
assert.deepEqual(searchResearchPages(pages, ''), []);
assert.equal(searchResearchPages(pages, 'control group')[0].page, 2);
const context = researchSelectionContext('x'.repeat(5000) + ' selected sentence ' + 'y'.repeat(5000), 'selected sentence', 1800);
assert.ok(context.includes('selected sentence'));
assert.ok(context.length <= 1800);
console.log('PASS: two-column ordering, full-width headings, fragmented lines, hyphen normalization, scanned pages, invalid geometry, full-document search and bounded selection context.');

const pdfIndex = process.argv.indexOf('--pdf');
if (pdfIndex >= 0) {
  const pdfPath = path.resolve(process.argv[pdfIndex + 1]);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(root, 'public/vendor/pdf.worker.min.mjs')).href;
  const task = pdfjs.getDocument({data: new Uint8Array(fs.readFileSync(pdfPath)), useSystemFonts: true});
  try {
    const pdf = await task.promise;
    const extracted = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n), content = await page.getTextContent();
      const text = researchPageText(content.items.filter(item => 'str' in item), page.getViewport({scale: 1, rotation: 0}).width);
      extracted.push({page: n, text});
      page.cleanup();
    }
    assert.ok(extracted.some(page => page.text.length > 1000));
    fs.writeFileSync(path.join(out, 'sample-extracted.json'), JSON.stringify(extracted, null, 2));
    console.log(`PASS: actual PDF ${pdf.numPages} pages, ${extracted.reduce((sum, page) => sum + page.text.length, 0)} text characters; structured text saved for inspection.`);
  } finally {await task.destroy();}
}
