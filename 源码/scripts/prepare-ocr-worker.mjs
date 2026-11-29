import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// All browser OCR downloads stay on the application origin. Ship only the LSTM
// cores selected by OEM.LSTM_ONLY; each wasm.js already embeds its WASM binary.
export function prepareOcrWorker() {
  const coreNames = ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'];
  const copies = [
    ['node_modules/tesseract.js/dist/worker.min.js', 'public/vendor/ocr/worker.min.js'],
    ['node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt', 'public/vendor/ocr/worker.min.js.LICENSE.txt'],
    ...coreNames.map(name => [`node_modules/tesseract.js-core/${name}`, `public/vendor/ocr/core/${name}`]),
    ...['eng', 'chi_sim'].map(lang => [`node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`, `public/vendor/ocr/lang/${lang}.traineddata.gz`]),
    ['node_modules/tesseract.js/LICENSE.md', 'public/vendor/licenses/tesseract-js.txt'],
    ['node_modules/tesseract.js-core/LICENSE', 'public/vendor/licenses/tesseract-js-core.txt'],
    ['node_modules/regenerator-runtime/LICENSE', 'public/vendor/licenses/ocr-worker-regenerator-runtime.txt'],
    ['node_modules/zlibjs/LICENSE', 'public/vendor/licenses/ocr-worker-zlibjs.txt'],
  ];
  const files = copies.map(([source, target]) => {
    const sourceBytes = fs.readFileSync(path.join(root, source));
    const sha256 = digest(sourceBytes);
    const targetPath = path.join(root, target);
    if (!fs.existsSync(targetPath) || digest(fs.readFileSync(targetPath)) !== sha256) {
      fs.mkdirSync(path.dirname(targetPath), {recursive: true});
      fs.writeFileSync(targetPath, sourceBytes);
    }
    return {path: target.replace(/^public\//, '/'), bytes: sourceBytes.length, sha256};
  });
  const version = packageName => JSON.parse(fs.readFileSync(path.join(root, 'node_modules', packageName, 'package.json'), 'utf8')).version;
  const manifest = JSON.stringify({
    tesseractVersion: version('tesseract.js'), coreVersion: version('tesseract.js-core'),
    engine: 'LSTM_ONLY', languageVariant: '4.0.0_best_int',
    languages: Object.fromEntries(['eng', 'chi_sim'].map(lang => [lang, version(`@tesseract.js-data/${lang}`)])), files,
  }, null, 2) + '\n';
  const manifestPath = path.join(root, 'public/vendor/ocr/manifest.json');
  if (!fs.existsSync(manifestPath) || fs.readFileSync(manifestPath, 'utf8') !== manifest) fs.writeFileSync(manifestPath, manifest);
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = prepareOcrWorker();
  console.log(`Prepared ${files.length} local OCR assets and licenses.`);
}
