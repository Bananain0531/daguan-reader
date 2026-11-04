import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

const fixture = await startOriginalServiceFixture({routeFactory: async ({reader, output, load, env, db}) => {
  let source = ts.transpileModule(fs.readFileSync(path.join(reader, 'lib/skins/routes.ts'), 'utf8'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022},
  }).outputText.replace('cloudflare:workers', './context.mjs').replace('@/lib/account-user', './account-user.mjs');
  for (const id of ['jiangnan-mist', 'qinglv-mountains']) {
    const data = fs.readFileSync(path.join(reader, 'lib/skins/assets', id + '.json'), 'utf8');
    fs.writeFileSync(path.join(output, id + '.mjs'), 'export default ' + data);
    source = source.replace('./assets/' + id + '.json', './' + id + '.mjs');
  }
  fs.writeFileSync(path.join(output, 'skin-routes.mjs'), source);
  const {skinRoute} = await load('skin-routes');
  return {env, db, handle: request => new URL(request.url).pathname.startsWith('/api/skins') ? skinRoute(request) : undefined};
}});

const {db, env} = fixture.extension;
const base = '/api/skins';
const first = base + '/jiangnan-mist';
const second = base + '/qinglv-mountains';
const call = (route, cookie, body, origin = fixture.origin) => fetch(fixture.origin + route, {
  method: body === undefined ? 'GET' : 'POST',
  headers: {Origin: origin, 'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {})},
  ...(body === undefined ? {} : {body: JSON.stringify(body)}),
});
const signUp = async username => {
  const response = await call('/api/auth/sign-up/username', null, {username, password: 'test-only-skin-password'});
  assert.equal(response.status, 200);
  await response.arrayBuffer();
  return response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
};
async function expect(response, status, errorCode) {
  const result = await response;
  const body = await result.json();
  assert.equal(result.status, status, body.error);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  if (errorCode) assert.equal(body.errorCode, errorCode);
  return body;
}

try {
  const cookie = await signUp('skin_owner');
  const otherCookie = await signUp('skin_other');
  const id = db.prepare('SELECT id FROM transight_auth_users WHERE username=?').get('skin_owner').id;
  await expect(call(base), 401, 'authentication_required');
  await expect(call(first + '/download'), 401, 'authentication_required');
  await expect(call(first + '/purchase', cookie, {}, 'https://cross-site.invalid'), 403, 'invalid_origin');
  await expect(call(first + '/purchase', cookie, {priceCoins: 0}), 400, 'invalid_body');
  await expect(call(first + '/download', cookie), 403, 'skin_not_owned');
  await expect(call(base + '/unknown/download', cookie), 404, 'not_found');
  const catalog = await expect(call(base, cookie), 200);
  assert.equal(catalog.coinMicros, 1_000_000);
  assert.deepEqual(catalog.skins.map(skin => [skin.id, skin.priceCoins, skin.owned]), [
    ['jiangnan-mist', 2, false], ['qinglv-mountains', 2, false],
  ]);
  await expect(call(first + '/purchase', cookie, {}), 409, 'insufficient_available_balance');

  db.prepare('INSERT INTO billing_wallets(owner_id,balance,reserved,updated_at) VALUES (?,2500000,750000,1)').run(id);
  await expect(call(first + '/purchase', cookie, {}), 409, 'insufficient_available_balance');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transight_skin_purchases').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM billing_ledger WHERE owner_id=?').get(id).n, 0);
  db.prepare('UPDATE billing_wallets SET reserved=250000 WHERE owner_id=?').run(id);
  env.APP_SERVICE_MODE = 'setup';
  await expect(call(first + '/purchase', cookie, {}), 503, 'skin_purchase_unavailable');
  env.APP_SERVICE_MODE = 'live';

  const purchases = await Promise.all([
    expect(call(first + '/purchase', cookie, {}), 200),
    expect(call(first + '/purchase', cookie, {}), 200),
  ]);
  for (const result of purchases) {
    assert.equal(result.availableMicros, 250_000);
    assert.equal(result.skins[0].owned, true);
  }
  const ledger = db.prepare('SELECT amount,kind,reference_id FROM billing_ledger WHERE owner_id=?').all(id);
  assert.deepEqual(ledger.map(row => ({...row})), [{amount: -2_000_000, kind: 'skin_purchase', reference_id: 'jiangnan-mist'}]);
  await expect(call(second + '/purchase', cookie, {}), 409, 'insufficient_available_balance');
  await expect(call(first + '/download', otherCookie), 403, 'skin_not_owned');
  const pack = await expect(call(first + '/download', cookie), 200);
  assert.equal(pack.id, 'jiangnan-mist');
  assert.equal(pack.version, 1);
  const image = Buffer.from(pack.image, 'base64');
  assert.equal(image.toString('ascii', 0, 4), 'RIFF');
  assert.equal(image.toString('ascii', 8, 12), 'WEBP');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM billing_ledger WHERE owner_id=?').get(id).n, 1);
  console.log('Skin purchase integration passed: real login, origin checks, held balance, concurrent replay, ledger, and account-scoped WebP downloads.');
} finally {
  await fixture.close();
}
