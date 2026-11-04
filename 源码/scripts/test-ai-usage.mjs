import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';

const output = path.resolve('.sites-runtime/ai-usage-tests');
fs.mkdirSync(output, {recursive: true});
const compiled = ts.transpileModule(fs.readFileSync('lib/ai-usage.ts', 'utf8'), {
  compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022},
}).outputText.replace("from 'cloudflare:workers'", "from './fixture.mjs'")
  .replace("from './analysis-material'", "from './error.mjs'");
fs.writeFileSync(path.join(output, 'ai-usage.mjs'), compiled);
fs.writeFileSync(path.join(output, 'fixture.mjs'), 'export const env = {};');
fs.writeFileSync(path.join(output, 'error.mjs'), 'export class AnalysisError extends Error {constructor(message,status){super(message);this.status=status;}}');
const {env} = await import(pathToFileURL(path.join(output, 'fixture.mjs')));
const {reserveAIRequest} = await import(pathToFileURL(path.join(output, 'ai-usage.mjs')));
await reserveAIRequest(); // Existing deployments without limits remain compatible.
env.AI_LIMITS_ENABLED = 'true';
await assert.rejects(() => reserveAIRequest('A'), error => error.status === 503);

const sqlite = new DatabaseSync(':memory:');
for (const file of fs.readdirSync('drizzle').filter(file => file.endsWith('.sql')).sort()) {
  sqlite.exec(fs.readFileSync(path.join('drizzle', file), 'utf8'));
}
env.DB = {prepare(sql) {
  const statement = sqlite.prepare(sql); let values = [];
  return {
    bind(...args) {values = args; return this;},
    async run() {return {meta: {changes: Number(statement.run(...values).changes)}};},
    async first() {return statement.get(...values) || null;},
  };
}};
await assert.rejects(() => reserveAIRequest(), error => error.status === 503);
env.AI_USER_DAILY_LIMIT = '0';
await assert.rejects(() => reserveAIRequest('A'), error => error.status === 503);
Object.assign(env, {AI_USER_DAILY_LIMIT: '3', AI_SITE_DAILY_LIMIT: '5', AI_USER_MINUTE_LIMIT: '2'});
const now = Date.parse('2026-10-08T12:00:00Z');
await reserveAIRequest('A', now);
await reserveAIRequest('A', now);
await assert.rejects(() => reserveAIRequest('A', now), error => error.status === 429 && /一分钟/.test(error.message));
await reserveAIRequest('A', now + 61_000);
await assert.rejects(() => reserveAIRequest('A', now + 122_000), error => error.status === 429 && /你今日/.test(error.message));
await reserveAIRequest('B', now + 122_000);
await reserveAIRequest('B', now + 122_000);
await assert.rejects(() => reserveAIRequest('C', now + 122_000), error => error.status === 429 && /站点今日/.test(error.message));
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_ai_usage').get().n, 5);
await reserveAIRequest('A', now + 86_400_000);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_ai_usage').get().n, 6);

sqlite.exec('DELETE FROM reading_ai_usage');
Object.assign(env, {AI_USER_DAILY_LIMIT: '20', AI_USER_MINUTE_LIMIT: '20'});
const batch = await Promise.allSettled(Array.from({length: 12}, (_, i) => reserveAIRequest(`parallel-${i}`, now)));
assert.equal(batch.filter(result => result.status === 'fulfilled').length, 5);
assert.equal(batch.filter(result => result.status === 'rejected' && result.reason.status === 429).length, 7);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_ai_usage').get().n, 5);
// Production defaults must enforce 2,000 per account and 8,000 across the site.
sqlite.exec('DELETE FROM reading_ai_usage');
delete env.AI_USER_DAILY_LIMIT;
delete env.AI_SITE_DAILY_LIMIT;
delete env.AI_USER_MINUTE_LIMIT;
const seed = sqlite.prepare('INSERT INTO reading_ai_usage (id, owner_id, day, created_at) VALUES (?, ?, ?, ?)');
const day = new Date(now).toISOString().slice(0, 10);
for (let i = 0; i < 1999; i++) seed.run(`user-${i}`, 'default-user', day, now - 120_000);
await reserveAIRequest('default-user', now);
await assert.rejects(() => reserveAIRequest('default-user', now), error => error.status === 429 && /你今日/.test(error.message));
for (let i = 0; i < 5_999; i++) seed.run(`site-${i}`, `other-${i}`, day, now - 120_000);
await reserveAIRequest('last-site-request', now);
await assert.rejects(() => reserveAIRequest('new-account', now), error => error.status === 429 && /站点今日/.test(error.message));
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM reading_ai_usage').get().n, 8_000);
sqlite.close();
console.log('PASS: atomic shared AI budgets, per-account daily/minute limits, site limit, UTC day reset, concurrent reservations, disabled compatibility and fail-closed configuration.');
