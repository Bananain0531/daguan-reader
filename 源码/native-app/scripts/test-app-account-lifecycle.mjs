import assert from 'node:assert/strict';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

let db, env;
const fixture = await startOriginalServiceFixture({routeFactory: async context => {
  ({db, env} = context);
  return {};
}});
const origin = fixture.origin;
const cookies = response => response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
const call = (path, body, cookie = '', from = origin) => fetch(origin + path, {
  method: body === undefined ? 'GET' : 'POST',
  headers: {Origin: from, 'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {})},
  ...(body === undefined ? {} : {body: JSON.stringify(body)}),
});
async function expect(response, status, code) {
  const actual = await response;
  assert.equal(actual.status, status);
  const payload = await actual.json();
  if (code) assert.equal(payload.errorCode, code);
  return payload;
}
const login = (username, password) => call('/api/auth/sign-in/username', {username, password});
const path = (id, action) => '/api/admin/accounts/' + id + '/' + action;
const account = async cookie => (await expect(call('/api/account', undefined, cookie), 200)).user;
const idFor = username => db.prepare('SELECT id FROM transight_auth_users WHERE username=?').get(username)?.id;
const status = id => db.prepare('SELECT status FROM transight_app_account_state WHERE user_id=?').get(id)?.status;
const complete = (username, temporaryPassword, newPassword) => call('/api/auth/complete-password-reset', {username, temporaryPassword, newPassword});
const username = 'lifecycle_reader', password = 'local-test-before-password', newPassword = 'local-test-new-password';

try {
  const adminResponse = await login(fixture.adminUsername, fixture.adminPassword);
  assert.equal(adminResponse.status, 200);
  const admin = cookies(adminResponse), adminId = idFor(fixture.adminUsername);
  const first = await call('/api/auth/sign-up/username', {username, password});
  assert.equal(first.status, 200);
  const old = cookies(first), target = idFor(username);
  const second = await login(username, password);
  assert.equal(second.status, 200);
  const otherDevice = cookies(second);
  const reset = (key, cookie = admin, from = origin) => call(path(target, 'reset-password'), {idempotencyKey: key}, cookie, from);
  const close = (key, confirmUsername = username, cookie = admin) => call(path(target, 'close'), {idempotencyKey: key, confirmUsername}, cookie);

  // Shared website retains its original API. Only the App backend exposes these.
  await expect(reset('site-reset-denied'), 404);
  await expect(complete(username, 'invalid', newPassword), 404);
  env.APP_SERVICE_MODE = 'live';
  await expect(reset('guest-reset-denied', ''), 401, 'authentication_required');
  await expect(reset('user-reset-denied', old), 403, 'forbidden');
  await expect(reset('csrf-reset-denied', admin, 'https://untrusted.example.invalid'), 403, 'invalid_origin');
  await expect(call(path(adminId, 'reset-password'), {idempotencyKey: 'self-reset-denied'}, admin), 403, 'protected_account');
  await expect(close('wrong-confirmation', 'wrong_user'), 400, 'account_confirmation_mismatch');

  // Distinct admin requests may both read the same version, but only one
  // can commit and disclose a usable temporary password.
  const originalBatch = env.DB.batch;
  let releaseBatch, reached = 0;
  const bothReached = new Promise(resolve => {releaseBatch = resolve;});
  env.DB.batch = async statements => {
    if (statements[0]?.values[0]?.startsWith?.('parallel-reset-')) {
      if (++reached === 2) releaseBatch();
      await bothReached;
    }
    return originalBatch(statements);
  };
  let responses;
  try {responses = await Promise.all([reset('parallel-reset-a'), reset('parallel-reset-b')]);}
  finally {env.DB.batch = originalBatch;}
  const winner = responses.findIndex(response => response.status === 200);
  assert.ok(winner >= 0);
  const issued = await expect(responses[winner], 200);
  await expect(responses[1 - winner], 409, 'account_revision_conflict');
  assert.equal(typeof issued.temporaryPassword, 'string');
  assert.ok(issued.expiresAt > Date.now());
  assert.deepEqual(await expect(reset(winner === 0 ? 'parallel-reset-a' : 'parallel-reset-b'), 200), {replayed: true});
  assert.equal(status(target), 'password_reset');
  const state = db.prepare('SELECT * FROM transight_app_account_state WHERE user_id=?').get(target);
  assert.ok(state.reset_hash && state.reset_hash !== issued.temporaryPassword);
  assert.equal(db.prepare('SELECT password FROM transight_auth_accounts WHERE user_id=?').get(target).password, null);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM transight_app_account_operations').all()).includes(issued.temporaryPassword));

  assert.equal(await account(old), null);
  assert.equal(await account(otherDevice), null);
  await expect(call('/api/wallet', undefined, old), 401, 'authentication_required');
  await expect(login(username, password), 401, 'invalid_credentials');
  const pending = await login(username, issued.temporaryPassword);
  assert.equal(cookies(pending), '');
  await expect(pending, 403, 'password_change_required');
  await expect(complete(username, 'incorrect-password', newPassword), 401, 'invalid_temporary_password');
  await expect(complete(username, issued.temporaryPassword, 'short'), 400, 'invalid_new_password');
  const results = await Promise.all([complete(username, issued.temporaryPassword, newPassword), complete(username, issued.temporaryPassword, newPassword)]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 401]);
  assert.equal(cookies(results.find(response => response.ok)), '');
  assert.equal(status(target), 'active');
  assert.equal(db.prepare('SELECT reset_hash FROM transight_app_account_state WHERE user_id=?').get(target).reset_hash, null);
  await expect(login(username, issued.temporaryPassword), 401);
  await expect(login(username, password), 401);
  const recovered = await login(username, newPassword);
  assert.equal(recovered.status, 200);
  const valid = cookies(recovered);
  assert.equal((await account(valid)).id, 'transight:' + target);
  const listed = await expect(call('/api/admin/accounts?q=' + username, undefined, admin), 200);
  assert.equal(listed.accountManagement, true);
  assert.equal(listed.accounts[0].status, 'active');
  assert.equal(listed.accounts[0].canResetPassword, true);
  assert.ok(listed.accounts[0].lastLoginAt > 0);
  console.log('PASS reset, roles, idempotent response, racing writes, old sessions and password consumption');

  const owner = 'transight:' + target;
  db.prepare("INSERT INTO reading_ai_connections(owner_id,endpoint,model,encrypted_key,revision,updated_at) VALUES (?,'https://synthetic.invalid','fake','fixture-secret','rev',1)").run(owner);
  db.prepare("INSERT INTO reading_ai_connection_profiles(owner_id,endpoint,model,encrypted_key,revision,updated_at) VALUES (?,'https://synthetic.invalid','fake','fixture-secret','rev',1)").run(owner);
  await expect(call(path(target, 'credit'), {amountMicros: 10000, reason: 'fixture credit', idempotencyKey: 'lifecycle-credit-001'}, admin), 200);
  const reserve = db.prepare("INSERT INTO billing_reservations(id,owner_id,request_id,model,price_json,reserved_amount,status,created_at,updated_at) VALUES (?, ?, ?, 'fixture', '{}', 1000, 'pending', 1, 1)");
  reserve.run('fixture-hold-one', target, 'fixture-request-one');
  reserve.run('fixture-hold-two', target, 'fixture-request-two');
  assert.equal((await expect(close('lifecycle-close-one'), 200)).status, 'closing');
  assert.equal((await expect(close('lifecycle-close-one'), 200)).status, 'closing');
  assert.equal(await account(valid), null);
  await expect(login(username, newPassword), 401, 'invalid_credentials');
  await expect(reset('reset-while-closing'), 409, 'account_closed');
  for (const operation of ['credit', 'revoke']) {
    await expect(call(path(target, operation), {amountMicros: 1, reason: 'fixture amount', idempotencyKey: 'blocked-' + operation}, admin), 409, 'account_closed');
  }
  assert.throws(() => reserve.run('fixture-hold-three', target, 'fixture-request-three'), /account_inactive/);
  db.prepare("UPDATE billing_reservations SET status='settled',actual_cost=100,charged_amount=100,updated_at=2 WHERE id='fixture-hold-one'").run();
  assert.equal(status(target), 'closing');
  db.prepare("UPDATE billing_reservations SET status='released',updated_at=3 WHERE id='fixture-hold-two'").run();
  assert.equal(status(target), 'closed');
  assert.equal((await expect(close('lifecycle-close-one'), 200)).status, 'closed');
  assert.equal(db.prepare('SELECT username FROM transight_auth_users WHERE id=?').get(target).username, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM transight_auth_accounts WHERE user_id=?').get(target).count, 0);
  for (const table of ['reading_ai_connections', 'reading_ai_connection_profiles']) {
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ' + table + ' WHERE owner_id=?').get(owner).count, 0);
  }
  const usage = await expect(call(path(target, 'usage'), undefined, admin), 200);
  assert.equal(usage.balanceMicros, 9900);
  assert.equal(usage.heldMicros, 0);
  assert.equal(usage.recentLedger.filter(row => row.kind === 'usage').length, 1);
  assert.deepEqual(usage.accountEvents.map(row => row.action), ['close', 'reset_password']);
  assert.equal(usage.accountEvents[0].actorName, fixture.adminUsername);
  assert.throws(() => db.prepare('DELETE FROM transight_app_account_operations WHERE target_id=?').run(target), /immutable/);

  // The old login name can be reused after anonymization. Identity and
  // financial records never follow a username to its new owner.
  const registered = await call('/api/auth/sign-up/username', {username, password});
  assert.equal(registered.status, 200);
  const replacement = cookies(registered);
  assert.notEqual((await account(replacement)).id, owner);
  assert.equal((await expect(call('/api/wallet', undefined, replacement), 200)).balanceMicros, 0);
  const replacementId = idFor(username);
  const expired = await expect(call(path(replacementId, 'reset-password'), {idempotencyKey: 'expire-test-password'}, admin), 200);
  db.prepare('UPDATE transight_app_account_state SET reset_expires_at=? WHERE user_id=?').run(Date.now() - 1, replacementId);
  await expect(login(username, expired.temporaryPassword), 401, 'invalid_credentials');
  await expect(complete(username, expired.temporaryPassword, newPassword), 401, 'invalid_temporary_password');
  await expect(call(path(replacementId, 'reset-password'), {idempotencyKey: 'renew-test-password'}, admin), 200);
  assert.equal((await expect(call(path(replacementId, 'close'), {confirmUsername: username, idempotencyKey: 'immediate-close'}, admin), 200)).status, 'closed');
  console.log('PASS closure, reservations, immutable financial history, credentials purge, and isolated username reuse');
} finally {
  await fixture.close();
}