import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, '.sites-runtime/research-ocr-tests');
fs.mkdirSync(output, {recursive: true});
const source = fs.readFileSync(path.join(root, 'lib/research-ocr.ts'), 'utf8');
fs.writeFileSync(path.join(output, 'research-ocr.mjs'), ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText);
const {normalizedResearchRegion, researchOcrResultFromData, mergeResearchOcrText, researchOcrRegionKey} = await import(pathToFileURL(path.join(output, 'research-ocr.mjs')).href);
assert.deepEqual(normalizedResearchRegion({x: -.2, y: .8, width: .4, height: .5}), {x: 0, y: .8, width: .4, height: 1 - .8});
assert.throws(() => normalizedResearchRegion({x: NaN, y: 0, width: 1, height: 1}));
const image = {page: 3, dataUrl: 'data:image/png;base64,fixture', width: 1000, height: 500, kind: 'region', region: {x: .2, y: .3, width: .5, height: .4}};
const result = researchOcrResultFromData(image, {text: 'Figure label\nSample group', confidence: 89, blocks: [{paragraphs: [{lines: [
  {words: [{text: 'Figure', confidence: 94, bbox: {x0: 100, y0: 50, x1: 300, y1: 100}}, {text: 'label', confidence: 92, bbox: {x0: 320, y0: 50, x1: 500, y1: 100}}]},
  {words: [{text: 'Sample group', confidence: 88, bbox: {x0: 100, y0: 150, x1: 600, y1: 210}}, {text: 'bad', bbox: {x0: 1100, y0: 1, x1: 2000, y1: 2}}]},
]}]}]});
const geometryOnly={page:image.page,width:image.width,height:image.height,region:image.region};
assert.deepEqual(researchOcrResultFromData(geometryOnly,{blocks:[{paragraphs:[{lines:[{words:[{text:'Figure',confidence:94,bbox:{x0:100,y0:50,x1:300,y1:100}}]}]}]}]}).words,[result.words[0]],'Blob-backed OCR metadata maps words identically to an existing data URL selection.');
assert.equal(result.words.length, 3, 'Invalid zero-width boxes must not be selectable.');
assert.equal(result.words[0].x, .25); assert.ok(Math.abs(result.words[0].y - .34) < .00001);
assert.equal(result.words[0].width, .1); assert.ok(Math.abs(result.words[0].height - .04) < .00001);
assert.equal(result.words[2].line, 2);
assert.equal(mergeResearchOcrText('Figure label\nOriginal body', [result]), 'Figure label\nOriginal body\n\nSample group', 'OCR must not repeat the native text.');
assert.equal(mergeResearchOcrText('', [result]), result.text);
assert.equal(researchOcrRegionKey({x: .1000001, y: .2, width: .5, height: .6}), researchOcrRegionKey({x: .1, y: .2, width: .5, height: .6}));
console.log('PASS: bounded image geometry, positioned crop-to-page OCR boxes, malformed boxes, multi-line order, native text deduplication and stable region cache identity.');
