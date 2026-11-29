# Third-party notices

Local semantic indexing: intfloat/multilingual-e5-small (Microsoft, MIT), with Xenova ONNX q8 conversion pinned at 761b726dd34fb83930e26aab4e9ac3899aa1fa78. Source model: https://huggingface.co/intfloat/multilingual-e5-small; conversion: https://huggingface.co/Xenova/multilingual-e5-small. Complete upstream license: public/vendor/licenses/multilingual-e5.txt. Downloaded weights are excluded from source control and are reproduced with `npm run embeddings:prepare`; expected sizes and SHA-256 values are in lib/local-assist/embedding-model-manifest.ts.

Transformers.js 3.8.1 (Hugging Face, Apache-2.0) and its ONNX Runtime Web backend (Microsoft, MIT) run the local embedder in an isolated Web Worker. Complete licenses: public/vendor/licenses/transformers-js.txt and public/vendor/licenses/onnxruntime.txt. No document text is sent to a model hosting service by this local embedding path.

@noble/hashes 2.4.0: Copyright (c) 2022 Paul Miller, MIT. Used for incremental SHA-256 file integrity checks in a browser Worker, avoiding whole-file copies. Complete license: public/vendor/licenses/noble-hashes.txt. Upstream: https://github.com/paulmillr/noble-hashes.

EPUB.js: Copyright (c) 2013 FuturePress, BSD-2-Clause. Complete license: public/vendor/licenses/epubjs.txt.
PDF.js: Copyright Mozilla Foundation, Apache License 2.0. Complete license: public/vendor/licenses/pdfjs.txt.
foliate-js MOBI/KF8 parser: Copyright (c) 2022 John Factotum, MIT. Source pinned at commit 78914aef4466eb960965702401634c2cb348e9b1 from https://github.com/johnfactotum/foliate-js. Complete license: lib/vendor/foliate/LICENSE and public/vendor/licenses/foliate-js.txt.
JSZip: Copyright Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso. MIT, available in the package source.
fflate 0.7.4: Copyright (c) 2020 Arjun Barrett, MIT. Used for streaming ZIP exports. Complete license: public/vendor/licenses/fflate.txt.
MDict browser parser and RIPEMD128: Copyright Feng Dihai, 2015, MIT. Attribution and notices retained in public/vendor/mdict source files.
LZO decompressor: Feng Dihai adaptation; contains copyright Markus Franz Xaver Johannes Oberhumer 1996–1999 and GPL-2.0-or-later text. Original notices retained in minilzo-decompress.js. This combined Demo is GPL-3.0-or-later; LICENSE contains GPLv3.
RequireJS: Copyright jQuery Foundation and other contributors, MIT; original notice retained in require.js.
Bluebird: Copyright Petka Antonov, MIT; original notice retained in bluebird.js.
Pako: Copyright Vitaly Puzrin and Andrey Tupitsin, MIT and Zlib; original notices retained in pako.js.
Better Auth and @better-auth/drizzle-adapter: MIT. Complete licenses: public/vendor/licenses/better-auth.txt and public/vendor/licenses/better-auth-drizzle-adapter.txt.
Tesseract.js 7.0.0 and tesseract.js-core 7.0.0: Apache-2.0. Unmodified browser worker and the LSTM-only standard/SIMD/relaxed-SIMD cores are served from public/vendor/ocr. The wasm.js core files contain the WebAssembly payload, so no duplicate external WASM files are needed. Complete licenses: public/vendor/licenses/tesseract-js.txt and public/vendor/licenses/tesseract-js-core.txt. The worker bundle's retained third-party notices are alongside it in public/vendor/ocr/worker.min.js.LICENSE.txt.
Tesseract English and Simplified Chinese language data: unmodified 4.0.0_best_int integer LSTM models from official @tesseract.js-data/eng 1.0.0 and @tesseract.js-data/chi_sim 1.0.0 packages, maintained at https://github.com/naptha/tessdata. The upstream language-data repository is Apache-2.0; its complete license is retained in public/vendor/licenses/tesseract-language-data.txt. The npm packages separately declare MIT for their packaging metadata. These are integerized traineddata models, not the larger floating-point tessdata_best distribution. Asset versions, sizes and SHA-256 hashes are recorded in public/vendor/ocr/manifest.json. The browser downloads worker, core and language files from this application's origin; browser OCR does not send document images to an external OCR service.
OCR worker bundled dependencies: buffer (Feross Aboukhadijeh, MIT), ieee754 (Feross Aboukhadijeh, BSD-3-Clause), regenerator-runtime (Facebook, MIT) and zlib.js (imaya, MIT). Retained full licenses: public/vendor/licenses/ocr-worker-buffer.txt, ocr-worker-ieee754.txt, ocr-worker-regenerator-runtime.txt and ocr-worker-zlibjs.txt. The first two were obtained from their respective official feross/buffer and feross/ieee754 repositories; the latter two are copied unmodified from the installed packages.

The source download contains the application and vendored code, with package.json and package-lock.json for reproducible dependency installation. It excludes node_modules and generated build output.
