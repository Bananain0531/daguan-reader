import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

/** Keep the browser worker paired with the installed legacy parser, including after npm ci. */
export function preparePdfWorker() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const source = path.join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');
  const target = path.join(root, 'public/vendor/pdf.worker.min.mjs');
  const sourceBytes = fs.readFileSync(source);
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  if (!fs.existsSync(target) || digest(fs.readFileSync(target)) !== digest(sourceBytes)) {
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, sourceBytes);
  }
}
