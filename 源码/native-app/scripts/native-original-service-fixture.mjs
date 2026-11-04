// Original account/billing implementation, synthetic loopback data only.
// Passwords, AUTH_SECRET, session tokens and cookies remain in process memory.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath, pathToFileURL} from 'node:url';
import ts from 'typescript';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function syntheticPng() {
  // A 64px checkerboard fixture, deliberately not a real payment code.
  const crc32 = bytes => {let crc=0xffffffff;for(const value of bytes){crc^=value;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;};
  const chunk = (name,data) => {const type=Buffer.from(name),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([length,type,data,crc]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(64,0);header.writeUInt32BE(64,4);header[8]=8;header[9]=6;
  const rows=Buffer.alloc(64*(1+64*4));
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=y*(1+64*4)+1+x*4;const color=((x>>3)+(y>>3))%2?220:50;rows[i]=color;rows[i+1]=color;rows[i+2]=color;rows[i+3]=255;}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
function readerRoot() {
  const snapshot = path.resolve(appRoot, '../reader-source');
  const root = process.env.TRANSIGHT_READER_ROOT || (fs.existsSync(path.join(snapshot, 'lib/auth.ts')) ? snapshot : path.resolve(appRoot, '..'));
  for (const file of ['lib/auth.ts', 'lib/account-user.ts', 'lib/billing/routes.ts', 'db/schema.ts', 'scripts/bootstrap-billing-admin.mjs']) {
    if (!fs.statSync(path.join(root, file)).isFile()) throw new Error('Original reader source fixture dependency is missing.');
  }
  return root;
}

export async function startOriginalServiceFixture(options = {}) {
  const reader = readerRoot();
  const requireReader = createRequire(path.join(reader, 'package.json'));
  const resolvePackage = specifier => {
    let resolved = requireReader.resolve(specifier);
    // Drizzle exposes separate require/import builds. Preserve its ESM exports.
    if (resolved.endsWith('.cjs') && fs.existsSync(resolved.slice(0, -4) + '.js')) resolved = resolved.slice(0, -4) + '.js';
    return pathToFileURL(resolved).href;
  };
  const resultRoot = path.join(appRoot, 'test-results');
  fs.mkdirSync(resultRoot, {recursive: true});
  const output = fs.mkdtempSync(path.join(resultRoot, 'original-service-'));
  fs.writeFileSync(path.join(output, 'context.mjs'), `
    import {AsyncLocalStorage} from 'node:async_hooks';
    export const env = {};
    export const requestContext = new AsyncLocalStorage();
    export async function headers() {
      const request = requestContext.getStore();
      if (!request) throw new Error('Request context is unavailable');
      return request.headers;
    }
    export async function getChatGPTUser() { return null; }
  `);
  const imports = {
    'cloudflare:workers': './context.mjs',
    'next/headers': './context.mjs',
    '@/app/chatgpt-auth': './context.mjs',
    '@/db/schema': './schema.mjs',
    '@/lib/account-user': './account-user.mjs',
    '@/lib/billing': './billing-index.mjs',
    '../analysis-material': './analysis-material.mjs',
    './analysis-material': './analysis-material.mjs',
    './book-content': './book-content.mjs',
    './account-config': './account-config.mjs',
    './account-username': './account-username.mjs',
    './account-lifecycle': './account-lifecycle.mjs',
    '@/lib/account-lifecycle': './account-lifecycle.mjs',
    './auth': './auth.mjs',
    './money': './billing-money.mjs',
    './pricing': './billing-pricing.mjs',
    './recharge': './billing-recharge.mjs',
    './reconciliation': './billing-reconciliation.mjs',
  };
  const modules = {
    schema: 'db/schema.ts',
    'account-config': 'lib/account-config.ts',
    'account-username': 'lib/account-username.ts',
    auth: 'lib/auth.ts',
    'account-auth-handler': 'lib/account-auth-handler.ts',
    'account-user': 'lib/account-user.ts',
    'account-lifecycle': 'lib/account-lifecycle.ts',
    'analysis-material': 'lib/analysis-material.ts',
    'book-content': 'lib/book-content.ts',
    'billing-money': 'lib/billing/money.ts',
    'billing-pricing': 'lib/billing/pricing.ts',
    'billing-recharge': 'lib/billing/recharge.ts',
    'billing-index': 'lib/billing/index.ts',
    'billing-reconciliation': 'lib/billing/reconciliation.ts',
    'billing-routes': 'lib/billing/routes.ts',
    bootstrap: 'scripts/bootstrap-billing-admin.mjs',
  };
  for (const [name, relative] of Object.entries(modules)) {
    let code = fs.readFileSync(path.join(reader, relative), 'utf8');
    if (relative.endsWith('.ts')) code = ts.transpileModule(code, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022}}).outputText;
    code = code.replace(/\bfrom\s+(['"])([^'"]+)\1/g, (_all, _quote, specifier) => {
      const replacement = imports[specifier] || (specifier.startsWith('.') || specifier.startsWith('node:') ? specifier : resolvePackage(specifier));
      return `from ${JSON.stringify(replacement)}`;
    }).replace(/import\.meta\.env\.DEV/g, 'true');
    fs.writeFileSync(path.join(output, name + '.mjs'), code);
  }
  const load = name => import(pathToFileURL(path.join(output, name + '.mjs')).href);
  const {env, requestContext} = await load('context');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON;');
  const migrations = fs.readdirSync(path.join(reader, 'drizzle')).filter(name => /^\d{4}.*\.sql$/.test(name)).sort();
  for (const name of migrations) db.exec(fs.readFileSync(path.join(reader, 'drizzle', name), 'utf8').replace(/^\uFEFF/, ''));
  const execute = prepared => {
    if (prepared.statement.columns().length) {
      const results = prepared.statement.all(...prepared.values);
      return {success: true, results, meta: {changes: 0}};
    }
    const result = prepared.statement.run(...prepared.values);
    return {success: true, results: [], meta: {changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid)}};
  };
  env.DB = {
    prepare(sql) {
      const statement = db.prepare(sql);
      let values = [];
      return {
        statement, get values() { return values; },
        bind(...input) { values = input; return this; },
        async first(column) { const row = statement.get(...values);return row ? (column ? row[column] : row) : null; },
        async all() { return execute(this); },
        async run() { return execute(this); },
        async raw() { statement.setReturnArrays(true);try { return statement.all(...values); } finally { statement.setReturnArrays(false); } },
      };
    },
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try { const result = statements.map(execute);db.exec('COMMIT');return result; }
      catch (error) { db.exec('ROLLBACK');throw error; }
    },
  };
  Object.assign(env, {AUTH_MODE: 'transight', AUTH_SECRET: randomBytes(48).toString('base64url'), BILLING_ENABLED: 'false', BILLING_RECHARGE_QR_URL: '/payment-qr-f00dbabe.png', BILLING_RECHARGE_INSTRUCTIONS: 'Synthetic fixture image; no real payment.'});
  const {createAdmin} = await load('bootstrap');
  const {hashPassword} = await import(resolvePackage('better-auth/crypto'));
  const adminUsername = '3116776691';
  const adminPassword = 'synthetic-' + randomBytes(24).toString('base64url');
  const adminId = createAdmin(db, await hashPassword(adminPassword));
  // An explicitly identified synthetic seed uses the original admin trigger,
  // producing the original immutable ledger and audit records.
  db.prepare('INSERT INTO billing_admin_operations(id,actor_id,target_id,action,amount,reason,payload,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('fixture-seed-' + randomUUID(), adminId, adminId, 'credit', 1_200_000, 'SYNTHETIC FIXTURE SEED; no payment', '{}', Date.now());
  const {createReaderAuth} = await load('auth');
  const {handleAccountRequest} = await load('account-auth-handler');
  const {readerAccount} = await load('account-user');
  const {billingRoute} = await load('billing-routes');
  const moduleUrls = new Map(Object.entries(modules).map(([name, relative]) => [path.resolve(reader, relative), pathToFileURL(path.join(output, name + '.mjs')).href]));
  const extension = options.routeFactory ? await options.routeFactory({reader, output, env, db, requestContext, resolvePackage, load, moduleUrls}) : null;
  const trace = [];
  const png = syntheticPng();
  let origin;
  let closed = false;
  let activeHandlers = 0;
  const server = http.createServer(async (incoming, outgoing) => {
    activeHandlers++;
    const abort = new AbortController();
    let responseReader;
    const disconnected = () => {
      if (outgoing.writableEnded) return;
      abort.abort();
      void responseReader?.cancel().catch(() => {});
    };
    incoming.once('aborted', disconnected);
    outgoing.once('close', disconnected);
    try {
      const chunks = [];let bytes = 0;
      const maximum = options.routeFactory ? 26_000_000 : 2_000_000;
      for await (const chunk of incoming) { bytes += chunk.length;if (bytes > maximum) { outgoing.writeHead(413);outgoing.end();return; }chunks.push(chunk); }
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      headers.set('cf-connecting-ip', '127.0.0.1');
      const method = incoming.method || 'GET';
      const request = new Request(new URL(incoming.url || '/', origin), {method, headers, signal: abort.signal, ...(['GET', 'HEAD'].includes(method) ? {} : {body: Buffer.concat(chunks)})});
      const url = new URL(request.url);
      const response = await requestContext.run(request, async () => {
        if (url.pathname.startsWith('/api/auth/')) return handleAccountRequest(request);
        if (url.pathname === '/api/account' && method === 'GET') return Response.json({mode: 'transight', user: await readerAccount(), emailEnabled: false, legacy: null}, {headers: {'Cache-Control': 'private, no-store'}});
        if (url.pathname === '/api/wallet' || url.pathname.startsWith('/api/wallet/') || url.pathname.startsWith('/api/admin/')) return billingRoute(request);
        if (url.pathname === '/payment-qr-f00dbabe.png' && method === 'GET') return new Response(png, {headers: {'Content-Type': 'image/png', 'Cache-Control': 'no-store'}});
        const extra = await extension?.handle?.(request);
        if (extra) return extra;
        return Response.json({error: 'Synthetic fixture route unavailable; no external provider configured.'}, {status: 404});
      });
      trace.push({method, path: url.pathname, status: response.status});
      outgoing.statusCode = response.status;
      response.headers.forEach((value, name) => { if (name !== 'set-cookie') outgoing.setHeader(name, value); });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) outgoing.setHeader('set-cookie', cookies);
      if (!response.body) {outgoing.end();return;}
      responseReader = response.body.getReader();
      if (abort.signal.aborted) {await responseReader.cancel().catch(() => {});return;}
      outgoing.flushHeaders();
      while (!abort.signal.aborted) {
        const next = await responseReader.read();
        if (next.done) break;
        if (abort.signal.aborted || outgoing.destroyed) break;
        if (!outgoing.write(Buffer.from(next.value))) await new Promise((resolve, reject) => {
          const clear = () => {outgoing.off('drain', drained);outgoing.off('close', closed);outgoing.off('error', failed);};
          const drained = () => {clear();resolve();};
          const closed = () => {clear();reject(new DOMException('Synthetic client disconnected', 'AbortError'));};
          const failed = () => {clear();reject(new Error('Synthetic response write failed'));};
          outgoing.once('drain', drained);outgoing.once('close', closed);outgoing.once('error', failed);
        });
      }
      if (!outgoing.destroyed) outgoing.end();
    } catch {
      if (!outgoing.destroyed) {
        if (!outgoing.headersSent) outgoing.writeHead(500, {'Content-Type': 'application/json'});
        outgoing.end('{"error":"Synthetic original-service fixture failed."}');
      }
    } finally {
      if (responseReader) {await responseReader.cancel().catch(() => {});responseReader.releaseLock();}
      incoming.off('aborted', disconnected);outgoing.off('close', disconnected);
      activeHandlers--;
    }
  });
  await new Promise((resolve, reject) => {server.once('error', reject);server.listen(0, '127.0.0.1', resolve);});
  const address = server.address();
  if (!address || typeof address === 'string') { server.close();db.close();throw new Error('Loopback fixture did not receive a port.'); }
  origin = `http://127.0.0.1:${address.port}`;
  env.AUTH_ORIGIN = origin;
  // Force initialization now so a broken real auth adapter fails at fixture startup.
  createReaderAuth();
  return {
    origin, adminUsername, adminPassword,
    extension,
    snapshot() {
      if (closed) throw new Error('Fixture is closed.');
      return {
        scope: 'Original account/billing code; synthetic in-memory SQLite only; no AI or payment calls',
        adminUserId: adminId,
        users: db.prepare('SELECT id,username,name FROM transight_auth_users ORDER BY id').all(),
        adminRoles: db.prepare('SELECT user_id,granted_by FROM billing_admin_roles ORDER BY user_id').all(),
        wallets: db.prepare('SELECT owner_id,balance,reserved FROM billing_wallets ORDER BY owner_id').all(),
        ledgerRows: Number(db.prepare('SELECT count(*) AS n FROM billing_ledger').get().n),
        auditRows: Number(db.prepare('SELECT count(*) AS n FROM billing_audit').get().n),
        sessionCount: Number(db.prepare('SELECT count(*) AS n FROM transight_auth_sessions').get().n),
        trace: trace.map(row => ({...row})),
        ...(extension?.snapshot ? {extension: extension.snapshot()} : {}),
      };
    },
    async close() {
      if (closed) return;closed = true;
      await new Promise((resolve, reject) => {server.close(error => error ? reject(error) : resolve());server.closeAllConnections();});
      const deadline = Date.now() + 5000;
      while (activeHandlers && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      await extension?.close?.();
      db.close();
    },
  };
}

async function selfTest() {
  const fixture = await startOriginalServiceFixture();
  const cookie = response => response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
  const call = (route, body, cookies = '') => fetch(fixture.origin + route, {method: body === undefined ? 'GET' : 'POST', headers: {Origin: fixture.origin, 'Content-Type': 'application/json', ...(cookies ? {Cookie: cookies} : {})}, ...(body === undefined ? {} : {body: JSON.stringify(body)}), redirect: 'error'});
  try {
    assert.equal((await call('/api/wallet')).status, 401);
    const login = await call('/api/auth/sign-in/username', {username: fixture.adminUsername, password: fixture.adminPassword, rememberMe: false});
    assert.equal(login.status, 200);
    const adminCookie = cookie(login);assert.ok(adminCookie);
    const account = await (await call('/api/account', undefined, adminCookie)).json();
    assert.equal(account.user.id, 'transight:' + fixture.snapshot().adminUserId);
    assert.equal(account.user.provider, 'transight');
    const wallet = await call('/api/wallet', undefined, adminCookie);assert.equal(wallet.status, 200);
    const balance = await wallet.json();assert.equal(balance.balanceMicros, 1_200_000);assert.equal(balance.billingEnabled, false);
    assert.equal((await call('/api/admin/accounts', undefined, adminCookie)).status, 200);
    const registered = await call('/api/auth/sign-up/username', {username: 'synthetic_reader', password: 'synthetic-' + randomBytes(24).toString('base64url')});
    assert.equal(registered.status, 200);
    const userCookie = cookie(registered);assert.ok(userCookie);
    assert.equal((await call('/api/admin/accounts', undefined, userCookie)).status, 403);
    assert.equal((await call('/api/wallet', undefined, userCookie)).status, 200);
    const badOrigin = await fetch(fixture.origin + '/api/wallet/recharges', {method: 'POST', headers: {Cookie: userCookie, Origin: 'https://untrusted.example.invalid', 'Content-Type': 'application/json'}, body: JSON.stringify({amountMicros: 100, reference: 'synthetic', idempotencyKey: 'synthetic_csrf_1'})});
    assert.equal(badOrigin.status, 403);
    assert.equal((await call('/payment-qr-f00dbabe.png')).headers.get('content-type'), 'image/png');
    await call('/api/auth/sign-out', {}, adminCookie);
    assert.equal((await call('/api/admin/accounts', undefined, adminCookie)).status, 401);
    console.log('PASS original-service fixture: real Better Auth cookies/session identity, original wallet/admin role checks, ordinary-user 403, CSRF and logout; synthetic in-memory data only.');
  } finally { await fixture.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  selfTest().catch(error => {console.error('FAIL original-service fixture:', error.message);process.exitCode = 1;});
}
