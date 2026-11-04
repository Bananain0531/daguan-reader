// Synthetic temporary databases only; never discover or open a user database.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {Worker} from 'node:worker_threads';
import {spawnSync} from 'node:child_process';
import {hashPassword,verifyPassword} from 'better-auth/crypto';
import {ADMIN_USERNAME,createAdmin,inspectLocalAdminTarget,initializeAdminAtTarget,targetConfirmation,validateInitialPasswords} from './bootstrap-billing-admin.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const parent = path.join(root, 'tmp');fs.mkdirSync(parent, {recursive: true});
assert.equal(fs.realpathSync(parent).toLowerCase(), parent.toLowerCase());
const sandbox = fs.mkdtempSync(path.join(parent, 'transight-admin-init-'));
const moduleUrl = new URL('./bootstrap-billing-admin.mjs', import.meta.url).href;
const migrations = fs.readdirSync(path.join(root, 'drizzle')).filter(name => /^\d{4}.*\.sql$/.test(name)).sort();
const secret = 'synthetic-' + randomBytes(24).toString('base64url');
const hash = await hashPassword(secret);
const checks = [];
const expectCode = code => error => error?.code === code;
function database(name, max = 26) {
  const file = path.join(sandbox, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const db = new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON');
  for (const name of migrations.filter(name => Number(name.slice(0, 4)) <= max)) db.exec(fs.readFileSync(path.join(root, 'drizzle', name), 'utf8').replace(/^\uFEFF/, ''));
  db.prepare('INSERT INTO transight_auth_users(id,name,email,username,email_verified,created_at,updated_at) VALUES (?,?,?,?,0,1,1)').run('synthetic-existing-user', 'Synthetic reader', 'fixture@example.invalid', 'existing_reader');
  db.prepare('INSERT INTO library_books(owner_id,id,title,author,format,chapter_count,chapter_index,page_index,progress,created_at,updated_at) VALUES(?,?,?,?,?,1,0,0,37,1,1)').run('transight:synthetic-existing-user', 'synthetic-existing-book', 'Preserve this synthetic book', 'Fixture', 'TXT');
  db.close();return file;
}
function snapshot(file) {
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    const schema = db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all();
    const quote = value => '"' + value.replaceAll('"', '""') + '"';
    const data = Object.fromEntries(schema.filter(row => row.type === 'table').map(row => [row.name, db.prepare('SELECT * FROM ' + quote(row.name)).all()]));
    return {schema, data};
  } finally {db.close();}
}
async function check(name, action) {await action();checks.push(name);console.log('PASS ' + name);}

await check('read-only preflight and target confirmation preserve every existing table/value', () => {
  const file = database('preflight.sqlite'), before = snapshot(file), report = inspectLocalAdminTarget(file);
  assert.equal(report.userCount, 1);assert.equal(report.administratorCount, 0);assert.equal(report.reservedAccountExists, false);
  assert.equal(report.canonicalPath, fs.realpathSync.native(file));assert.deepEqual(snapshot(file), before);
  assert.throws(() => initializeAdminAtTarget(report, hash, 'wrong confirmation'), expectCode('target_not_confirmed'));
  assert.deepEqual(snapshot(file), before);
  const cli = spawnSync(process.execPath, [fileURLToPath(moduleUrl), '--check', '--local-db', file], {encoding: 'utf8'});
  assert.equal(cli.status, 0);assert.match(cli.stdout, /真实管理员未创建/);assert.deepEqual(snapshot(file), before);
  const nonInteractive = spawnSync(process.execPath, [fileURLToPath(moduleUrl), '--local-db', file], {encoding: 'utf8'});
  assert.equal(nonInteractive.status, 1);assert.match(nonInteractive.stderr, /本机交互终端/);assert.deepEqual(snapshot(file), before);
});
await check('foreign, incomplete and known migration-test targets are refused without migration', () => {
  const foreign = path.join(sandbox, 'foreign.sqlite');const db = new DatabaseSync(foreign);db.exec("CREATE TABLE user_material(value TEXT);INSERT INTO user_material VALUES('synthetic preserve');");db.close();
  const foreignBefore = snapshot(foreign);assert.throws(() => inspectLocalAdminTarget(foreign), expectCode('schema_mismatch'));assert.deepEqual(snapshot(foreign), foreignBefore);
  const incomplete = database('incomplete.sqlite', 22), old = snapshot(incomplete);assert.throws(() => inspectLocalAdminTarget(incomplete), expectCode('schema_mismatch'));assert.deepEqual(snapshot(incomplete), old);
  const migrationTest = database('baseline.sqlite');assert.throws(() => inspectLocalAdminTarget(migrationTest), expectCode('test_database'));
  const nonexisting = path.join(sandbox, 'missing.sqlite');assert.throws(() => inspectLocalAdminTarget(nonexisting), expectCode('target_missing'));assert.equal(fs.existsSync(nonexisting), false);
});
await check('SQL keywords inside an original trigger string cannot share the reference fingerprint', () => {
  const file = database('literal-keywords.sqlite'), db = new DatabaseSync(file);
  const original = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='billing_admin_apply'").get().sql;
  assert.ok(original.includes("'operation:'"));
  db.exec('DROP TRIGGER billing_admin_apply');db.exec(original.replace("'operation:'", "'operation:if not exists'"));db.close();
  const before = snapshot(file);assert.throws(() => inspectLocalAdminTarget(file), expectCode('schema_mismatch'));assert.deepEqual(snapshot(file), before);
});
await check('whitespace inside an original quoted literal remains semantically distinct', () => {
  const file = database('literal-spaces.sqlite'), db = new DatabaseSync(file);
  const original = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='billing_audit_no_update'").get().sql;
  assert.ok(original.includes("'immutable audit'"));
  db.exec('DROP TRIGGER billing_audit_no_update');db.exec(original.replace("'immutable audit'", "'immutable  audit'"));db.close();
  const before = snapshot(file);assert.throws(() => inspectLocalAdminTarget(file), expectCode('schema_mismatch'));assert.deepEqual(snapshot(file), before);
  // In contrast, actual SQL token spacing/case outside quotes is harmless.
  const formatted = database('outside-quote-formatting.sqlite'), edit = new DatabaseSync(formatted);
  const trigger = edit.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='billing_audit_no_update'").get().sql;
  edit.exec('DROP TRIGGER billing_audit_no_update');edit.exec(trigger.replace(/^CREATE TRIGGER/, 'create   trigger').replace(' BEFORE UPDATE ', '\n BEFORE\nUPDATE '));edit.close();
  assert.equal(inspectLocalAdminTarget(formatted).reservedAccountExists, false);
});
await check('password confirmation, Unicode bounds and mismatches fail before any writes', () => {
  for (const length of [9, 129]) {
    const value = 'x'.repeat(length);
    assert.throws(() => validateInitialPasswords(value, value), expectCode('invalid_password'));
  }
  for (const length of [10, 128]) {
    const value = 'x'.repeat(length);validateInitialPasswords(value, value);
  }
  assert.throws(() => validateInitialPasswords(secret, secret + '-different'), expectCode('passwords_differ'));
  assert.throws(() => validateInitialPasswords('x'.repeat(10) + '\0', 'x'.repeat(10) + '\0'), expectCode('invalid_password'));
  // Better Auth 1.7.7 uses String.length: each supplementary character is two UTF-16 units.
  const emoji = '\u{1F510}';
  for (const value of [emoji.repeat(5), emoji.repeat(64), 'x'.repeat(8) + emoji]) {
    validateInitialPasswords(value, value);
  }
  for (const value of [emoji.repeat(4) + 'x', emoji.repeat(64) + 'x', emoji.repeat(65)]) {
    assert.throws(() => validateInitialPasswords(value, value), expectCode('invalid_password'));
  }
});
await check('redirected and multiply-linked paths are refused before credential entry', () => {
  const target = database('link-target.sqlite');
  const alias = path.join(sandbox, 'hard-linked.sqlite');fs.linkSync(target, alias);
  const before = snapshot(target);assert.throws(() => inspectLocalAdminTarget(alias), expectCode('redirected_target'));assert.deepEqual(snapshot(target), before);
  const nested = database('real-directory/nested.sqlite');
  const directoryAlias = path.join(sandbox, 'directory-alias');fs.symlinkSync(path.dirname(nested), directoryAlias, process.platform === 'win32' ? 'junction' : 'dir');
  try {assert.throws(() => inspectLocalAdminTarget(path.join(directoryAlias, 'nested.sqlite')), expectCode('redirected_target'));}
  finally {if (process.platform === 'win32') fs.rmdirSync(directoryAlias);else fs.unlinkSync(directoryAlias);}
});
await check('initialization uses original Better Auth credential/role/audit and refuses repeats', async () => {
  const file = database('create.sqlite'), before = snapshot(file), report = inspectLocalAdminTarget(file);
  const id = initializeAdminAtTarget(report, hash, targetConfirmation(report));
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    const credential = db.prepare('SELECT password FROM transight_auth_accounts WHERE user_id=?').get(id);
    assert.notEqual(credential.password, secret);assert.equal(await verifyPassword({hash: credential.password, password: secret}), true);assert.equal(await verifyPassword({hash: credential.password, password: secret + '-wrong'}), false);
    assert.equal(db.prepare('SELECT user_id FROM billing_admin_roles').get().user_id, id);
    assert.equal(db.prepare("SELECT count(*) n FROM billing_audit WHERE action='bootstrap'").get().n, 1);
    assert.equal(db.prepare('SELECT progress FROM library_books').get().progress, 37);
    assert.equal(db.prepare('SELECT username FROM transight_auth_users WHERE id=?').get(id).username, ADMIN_USERNAME);
  } finally {db.close();}
  const completed = snapshot(file);assert.deepEqual(completed.schema, before.schema);
  assert.throws(() => inspectLocalAdminTarget(file), expectCode('reserved_account_exists'));
  assert.throws(() => initializeAdminAtTarget(report, hash, targetConfirmation(report)), expectCode('reserved_account_exists'));
  assert.deepEqual(snapshot(file), completed);
});
await check('an existing administrator or changed target/schema cannot be silently promoted/reused', () => {
  const file = database('existing-admin.sqlite'), report = inspectLocalAdminTarget(file), db = new DatabaseSync(file);
  db.prepare('INSERT INTO billing_admin_roles VALUES(?,1,?)').run('synthetic-existing-user', 'synthetic-existing-role');db.close();
  const before = snapshot(file);assert.throws(() => inspectLocalAdminTarget(file), expectCode('administrator_exists'));assert.throws(() => initializeAdminAtTarget(report, hash, targetConfirmation(report)), expectCode('administrator_exists'));assert.deepEqual(snapshot(file), before);
  const changed = database('changed.sqlite'), oldReport = inspectLocalAdminTarget(changed), edit = new DatabaseSync(changed);edit.exec('CREATE INDEX synthetic_unreviewed_auth_index ON transight_auth_users(name)');edit.close();
  const changedBefore = snapshot(changed);assert.throws(() => initializeAdminAtTarget(oldReport, hash, targetConfirmation(oldReport)), expectCode('schema_mismatch'));assert.deepEqual(snapshot(changed), changedBefore);
});
await check('an injected audit failure rolls back user, credential, role and all legacy values', () => {
  const file = database('rollback.sqlite'), db = new DatabaseSync(file);
  db.exec("CREATE TRIGGER synthetic_reject_bootstrap BEFORE INSERT ON billing_audit WHEN NEW.action='bootstrap' BEGIN SELECT RAISE(ABORT,'synthetic failure');END;");
  const before = snapshot(file);assert.throws(() => createAdmin(db, hash), /synthetic failure/);db.close();assert.deepEqual(snapshot(file), before);
});
await check('two independent connections can create at most one complete administrator', async () => {
  const file = database('concurrent.sqlite');const gate = new SharedArrayBuffer(4);const view = new Int32Array(gate);let ready = 0;
  const jobs = Array.from({length: 2}, () => new Promise((resolve, reject) => {
    const worker = new Worker(`const {parentPort,workerData}=require('node:worker_threads');(async()=>{const m=await import(workerData.moduleUrl);const report=m.inspectLocalAdminTarget(workerData.file);parentPort.postMessage({ready:true});Atomics.wait(new Int32Array(workerData.gate),0,0);try{m.initializeAdminAtTarget(report,workerData.hash,m.targetConfirmation(report));parentPort.postMessage({ok:true});}catch(e){parentPort.postMessage({ok:false,code:e.code||'unexpected'});}})().catch(()=>parentPort.postMessage({ok:false,code:'worker-failed'}));`, {eval: true, workerData: {moduleUrl, file, hash, gate}});
    worker.on('error', reject);worker.on('message', value => {if (value.ready) {if (++ready === 2) {Atomics.store(view, 0, 1);Atomics.notify(view, 0, 2);}} else resolve(value);});
  }));
  const results = await Promise.all(jobs);assert.equal(results.filter(row => row.ok).length, 1);assert.equal(results.filter(row => row.code === 'reserved_account_exists').length, 1);
  const db = new DatabaseSync(file, {readOnly: true});try {assert.equal(db.prepare('SELECT count(*) n FROM billing_admin_roles').get().n, 1);assert.equal(db.prepare("SELECT count(*) n FROM billing_audit WHERE action='bootstrap'").get().n, 1);assert.equal(db.prepare('SELECT progress FROM library_books').get().progress, 37);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');} finally {db.close();}
});
console.log(`PASS ${checks.length} synthetic administrator-bootstrap groups; original user databases were not opened.`);
