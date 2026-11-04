import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {billingDeploymentVars} from './billing-deployment-config.mjs';
import {originalPriceValidator} from './service-readiness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const check = process.argv.includes('--check');
const runtime = path.join(root, '.sites-runtime', check ? 'cloudflare-dry-run' : 'cloudflare');
const targetPath = path.join(root, '.sites-runtime/cloudflare/target.json');
const target = check ? {
  accountId: '11111111111111111111111111111111',
  databaseId: '11111111-1111-4111-8111-111111111111',
  databaseName: 'transight-reader-db',
  workerName: 'transight-english-reader', origin: 'https://transight.example.invalid',
} : JSON.parse(fs.readFileSync(targetPath, 'utf8'));
if (!/^[0-9a-f]{32}$/.test(target.accountId || '')) throw new Error('Cloudflare account ID is missing or invalid.');
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(target.databaseId || '') || target.databaseId === '00000000-0000-4000-8000-000000000000') throw new Error('Use a real Cloudflare D1 database ID.');
for (const key of ['databaseName', 'workerName']) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(target[key] || '')) throw new Error(`Invalid ${key}.`);
}
const origin = new URL(target.origin);
if (origin.protocol !== 'https:' || origin.origin !== target.origin || origin.username || origin.password) throw new Error('Use the exact HTTPS production origin.');
const billingVars = billingDeploymentVars(target.billing, await originalPriceValidator(root));
const generated = JSON.parse(fs.readFileSync(path.join(root, 'dist/server/wrangler.json'), 'utf8'));
const relative = value => path.relative(runtime, path.join(root, value)).replaceAll(path.sep, '/');
const config = {
  name: target.workerName, account_id: target.accountId,
  main: relative('dist/server/index.js'),
  compatibility_date: generated.compatibility_date,
  compatibility_flags: generated.compatibility_flags,
  no_bundle: true, rules: generated.rules,
  workers_dev: true,
  placement: {mode:'smart'},
  assets: {...generated.assets, directory: relative('dist/client')},
  d1_databases: [{binding: 'DB', database_name: target.databaseName, database_id: target.databaseId, migrations_dir: relative('drizzle')}],
  queues:{producers:[{binding:'READING_QUEUE',queue:'transight-reading-jobs'}]},
  vars: {AUTH_MODE: 'transight', AUTH_ORIGIN: target.origin, DEEPSEEK_MODEL: 'deepseek-flash', ...billingVars,
    ...(target.proxyOrigin ? {AUTH_PROXY_ORIGIN: target.proxyOrigin} : {}),
    READER_STORAGE:'d1', READER_SITE_TEXT_BYTES:'300000000', READER_USER_TEXT_BYTES:'50000000',
    AI_PUBLIC_EGRESS_ONLY:'true', AI_LIMITS_ENABLED: 'true', AI_USER_DAILY_LIMIT: '2000', AI_SITE_DAILY_LIMIT: '8000', AI_USER_MINUTE_LIMIT: '20'},
  observability: {enabled: true},
};
fs.mkdirSync(runtime, {recursive: true});
fs.writeFileSync(path.join(runtime, 'wrangler.json'), JSON.stringify(config, null, 2) + '\n');
fs.writeFileSync(path.join(runtime,'background-wrangler.json'),JSON.stringify({
  name:'transight-reading-background',account_id:target.accountId,main:relative('build/reading-background-worker.ts'),
  compatibility_date:generated.compatibility_date,compatibility_flags:generated.compatibility_flags,workers_dev:false,
  d1_databases:config.d1_databases,vars:config.vars,observability:{enabled:true},
  queues:{producers:config.queues.producers,consumers:[{queue:'transight-reading-jobs',max_batch_size:1,max_batch_timeout:1,max_retries:3,max_concurrency:1}]},
  triggers:{crons:['*/5 * * * *']},
},null,2)+'\n');
if (!check) {
  const secretPath = path.join(runtime, 'secrets.json');
  const previous = fs.existsSync(secretPath) ? JSON.parse(fs.readFileSync(secretPath, 'utf8')) : {};
  const local = fs.readFileSync(path.join(root, '.dev.vars'), 'utf8');
  const match = local.match(/^DEEPSEEK_API_KEY\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\r\n#]*))/m);
  const key = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
  if (!key || key.includes('\n')) throw new Error('A server-side DeepSeek API key is required in .dev.vars.');
  const authSecret = previous.AUTH_SECRET ?? randomBytes(48).toString('base64url');
  // Keep this identical for foreground and background workers; never rotate on build.
  const aiConfigSecret=previous.AI_CONFIG_SECRET ?? previous.AUTH_SECRET ?? randomBytes(48).toString('base64url');
  if(typeof aiConfigSecret!=='string'||aiConfigSecret.length<32)throw new Error('Existing AI_CONFIG_SECRET is invalid; do not replace it silently.');
  if (typeof authSecret !== 'string' || authSecret.length < 32) throw new Error('Existing production AUTH_SECRET is invalid; do not replace it silently.');
  const gatewayPath = path.join(root, '.sites-runtime/netlify/secrets.json');
  const gateway = fs.existsSync(gatewayPath) ? JSON.parse(fs.readFileSync(gatewayPath, 'utf8')) : {};
  const proxySecret = gateway.TRANSIGHT_PROXY_SECRET ?? previous.AUTH_PROXY_SECRET;
  if (target.proxyOrigin) {
    const proxyOrigin = new URL(target.proxyOrigin);
    if (proxyOrigin.protocol !== 'https:' || proxyOrigin.origin !== target.proxyOrigin || typeof proxySecret !== 'string' || proxySecret.length < 32) throw new Error('Gateway origin or private key is invalid.');
  }
  fs.writeFileSync(secretPath, JSON.stringify({AUTH_SECRET: authSecret, AI_CONFIG_SECRET:aiConfigSecret, DEEPSEEK_API_KEY: key,
    ...(proxySecret ? {AUTH_PROXY_SECRET: proxySecret} : {})}, null, 2) + '\n', {mode: 0o600});
  fs.writeFileSync(path.join(runtime,'background-secrets.json'),JSON.stringify({DEEPSEEK_API_KEY:key,AI_CONFIG_SECRET:aiConfigSecret},null,2)+'\n',{mode:0o600});
}
console.log(check ? 'Cloudflare deployment configuration validated with placeholder test resources; no secrets or resources published.' : 'Cloudflare configuration and private server secrets prepared. Secret values were not printed.');
