import path from 'node:path';
import fs from 'node:fs';
const reader = process.env.TRANSIGHT_READER_ROOT || (fs.existsSync(path.resolve(import.meta.dirname, '../reader-source/components')) ? path.resolve(import.meta.dirname, '../reader-source') : path.resolve(import.meta.dirname, '..'));
export default {plugins: {'@tailwindcss/postcss': {base: reader}}};
