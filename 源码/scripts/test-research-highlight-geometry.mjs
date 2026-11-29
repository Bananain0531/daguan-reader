import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output = path.resolve('.sites-runtime/research-highlight-geometry');
fs.mkdirSync(output, {recursive: true});
const compiled = ts.transpileModule(fs.readFileSync('lib/research-highlight-geometry.ts', 'utf8'), {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
const moduleFile = path.join(output, 'geometry.mjs'); fs.writeFileSync(moduleFile, compiled);
const {normalizeResearchSelectionRects: normalize} = await import(pathToFileURL(moduleFile).href);
const frame = {left: 100, top: 200, width: 600, height: 800};
const line = (x, y, width = 160, height = 12) => ({left: frame.left + x, top: frame.top + y, width, height});
const source = [line(30, 40), line(30, 40), line(194, 40, 30), line(330, 40), line(30, 60), line(330, 60)];
const actual = normalize(source, frame);
assert.equal(actual.overflow, false);
assert.equal(actual.rects.length, 4, 'Duplicate glyphs collapse, words join, but the two-column gutter stays clear.');
assert.ok(Math.abs(actual.rects[0].width - 194 / 600) < 1e-9);
const zoomed = normalize(source.map(rect => ({left: (rect.left - frame.left) * 1.75 + 24, top: (rect.top - frame.top) * 1.75 + 79, width: rect.width * 1.75, height: rect.height * 1.75})), {left: 24, top: 79, width: 1050, height: 1400});
assert.deepEqual(zoomed, actual, 'Normalized geometry is invariant under zoom and scroll offsets.');
const wrappers = normalize([line(30, 40, 460, 32), line(30, 40, 460, 12), ...source], frame);
assert.deepEqual(wrappers, actual, 'Cross-column and multiline container boxes cannot create oversized highlights.');
const clipped = normalize([line(-3, -4, 15, 14), line(595, 790, 20, 20), line(800, 0), line(20, 20, 0), line(0, 0, Infinity)], frame);
assert.deepEqual(clipped.rects, [{x: 0, y: 0, width: 12 / 600, height: 10 / 800}, {x: 595 / 600, y: 790 / 800, width: 5 / 600, height: 10 / 800}]);
assert.deepEqual(normalize([line(0, 0)], {...frame, width: 0}), {rects: [], overflow: false});
const excessive = normalize(Array.from({length: 301}, (_, i) => ({left: 10, top: i * 2, width: 10, height: 1})), {left: 0, top: 0, width: 100, height: 800});
assert.deepEqual(excessive, {rects: [], overflow: true}, 'Over 300 fragments must reject the entire geometry, never silently persist a partial selection.');
console.log('PASS: normalized zoom-independent geometry, column gutters, wrapper/duplicate removal, page clipping and atomic overflow.');

if (process.argv.includes('--browser')) {
  const {chromium} = await import(process.env.TRANSIGHT_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage();
    await page.route('http://geometry.test/**', route => route.fulfill({contentType: 'text/javascript', body: compiled}));
    await page.goto('http://geometry.test/module');
    const result = await page.evaluate(async () => {
      const {captureResearchSelectionRects} = await import('http://geometry.test/geometry.mjs');
      document.body.innerHTML = `<style>body{margin:0}.sheet{position:relative;width:600px;height:800px;margin:40px}.rpv-text-layer,.rpv-ocr-text-layer{position:absolute;inset:0}.text{position:absolute;font:16px Arial;line-height:20px;white-space:pre}.right{left:340px;top:40px}.ocr{left:40px;top:120px;transform:scaleX(1.3);transform-origin:0 0;color:transparent}</style><div class="sheet"><div class="rpv-text-layer"><span id="left" class="text" style="left:40px;top:40px">  Selected native words  </span><span id="second" class="text" style="left:40px;top:65px">Next line text</span><span id="right" class="text right">Right column text</span><span id="space" class="text" style="left:40px;top:90px">       </span></div><div class="rpv-ocr-text-layer"><span id="ocr" class="text ocr">  Recognized image words  </span></div></div>`;
      const host = document.querySelector('.sheet'), selection = window.getSelection();
      const select = (startId, start, endId, end) => {
        const range = document.createRange(); range.setStart(document.getElementById(startId).firstChild, start); range.setEnd(document.getElementById(endId).firstChild, end);
        selection.removeAllRanges(); selection.addRange(range); return captureResearchSelectionRects(selection, host);
      };
      const native = select('left', 0, 'right', document.getElementById('right').textContent.length);
      const whitespace = select('space', 0, 'space', 7);
      const ocr = select('ocr', 2, 'ocr', 12);
      const before = native.rects;
      host.style.transformOrigin = '0 0'; host.style.transform = 'scale(1.7)';
      const after = select('left', 0, 'right', document.getElementById('right').textContent.length).rects;
      return {native, whitespace, ocr, before, after};
    });
    assert.equal(result.native.rects.length, 3, 'Three selected text runs stay separate across lines and columns.');
    assert.equal(result.whitespace.rects.length, 0, 'Whitespace does not create highlights.');
    assert.equal(result.ocr.rects.length, 1, 'Transparent OCR text yields real selected glyph geometry.');
    assert.ok(result.ocr.rects[0].width > .1 && result.ocr.rects[0].width < .2, 'Only the selected OCR word range is captured after its horizontal font transform.');
    result.before.forEach((rect, i) => Object.keys(rect).forEach(key => assert.ok(Math.abs(rect[key] - result.after[i][key]) < .00001, 'Browser Range normalization survives viewport transforms.')));
    fs.writeFileSync(path.join(output, 'browser-geometry.json'), JSON.stringify(result, null, 2));
    console.log('PASS: real DOM native/OCR selections, whitespace trimming, selected substring and scaled Range rectangles.');
  } finally {await browser.close();}
}
