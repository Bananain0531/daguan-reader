import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
const target = path.resolve(import.meta.dirname, '..', '.dev.vars');
let content = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
const defaults = {AUTH_MODE: 'transight', AUTH_ORIGIN: 'http://127.0.0.1:5173', AUTH_SECRET: randomBytes(48).toString('base64url')};
for (const [name, value] of Object.entries(defaults)) {
  const line = new RegExp('^\\s*' + name + '=([^\\r\\n]*)', 'm'), match = content.match(line);
  if (!match) content += (content.endsWith('\n') ? '' : '\n') + `${name}="${value}"\n`;
  else if (/^(?:""|''|\s*)$/.test(match[1].trim())) content = content.replace(line, `${name}="${value}"`);
}
fs.writeFileSync(target, content, {mode: 0o600});
console.log('Local Transight account configuration prepared. Secrets were not displayed.');
