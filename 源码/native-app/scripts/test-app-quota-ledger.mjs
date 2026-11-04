// The actual auth routes, D1-compatible SQLite triggers and HTTP billing API.
// Every record is synthetic, in-memory and isolated from the running App.
import assert from 'node:assert/strict';
import {startOriginalServiceFixture} from './native-original-service-fixture.mjs';

let env, db;
const fixture = await startOriginalServiceFixture({
  routeFactory: async context => {({env, db}=context); return {};},
});
const cookie = response => response.headers.getSetCookie().map(item => item.split(';',1)[0]).join('; ');
const call = (route, body, cookies = '', origin = fixture.origin) => fetch(fixture.origin + route, {
  method: body === undefined ? 'GET' : 'POST',
  headers: {Origin: origin, 'Content-Type': 'application/json', ...(cookies ? {Cookie:cookies} : {})},
  ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  redirect: 'error',
});
const expect = async (request, status, code) => {
  const response = await request;
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  if (code) assert.equal(body.errorCode, code);
  return body;
};

try {
  const login = await call('/api/auth/sign-in/username', {username:fixture.adminUsername,password:fixture.adminPassword,rememberMe:false});
  assert.equal(login.status,200);
  const admin = cookie(login);
  const signup = await call('/api/auth/sign-up/username', {username:'quota_reader',password:'synthetic-only-quota-password'});
  assert.equal(signup.status,200);
  const user = cookie(signup);
  const {user:{id}} = await expect(call('/api/account',undefined,user),200);
  const target=id.slice('transight:'.length);
  const base='/api/admin/accounts/'+target;
  const op=(action, amountMicros, idempotencyKey, as=admin)=>call(base+'/'+action,{amountMicros,idempotencyKey,reason:'合成额度测试'},as);
  const state=()=>({
    wallets:fixture.snapshot().wallets,
    ledger:db.prepare('SELECT * FROM billing_ledger ORDER BY id').all(),
    audit:db.prepare('SELECT * FROM billing_audit ORDER BY id').all(),
    revocations:db.prepare('SELECT * FROM billing_admin_revocations ORDER BY id').all(),
    operations:db.prepare('SELECT * FROM billing_admin_operations ORDER BY id').all(),
    orders:db.prepare('SELECT * FROM billing_topups ORDER BY id').all(),
  });

  // Simulate a database with an order predating the App policy change.
  const quote=await expect(call('/api/wallet/recharge-preview?amountMicros=1000000',undefined,user),200);
  assert.equal(quote.net_amount,920000);
  const order=await expect(call('/api/wallet/recharges',{amountMicros:1000000,reference:'SYNTHETIC-OLD-PAYMENT',idempotencyKey:'old-payment-001'},user),201);
  const legacy=await expect(call('/api/admin/accounts',undefined,admin),200);
  assert.equal(legacy.recharges[0].id,order.id);
  await expect(op('revoke',1,'site-revoke-disabled'),404);

  env.APP_SERVICE_MODE='live';
  const wallet=await expect(call('/api/wallet',undefined,user),200);
  assert.equal(wallet.recharge,undefined);
  assert.equal(wallet.recharges[0].id,order.id);
  await expect(call('/api/wallet/recharge-preview?amountMicros=1000000',undefined,user),410,'recharge_closed');
  await expect(call('/api/wallet/recharges',{amountMicros:1000000,reference:'SYNTHETIC-NEW-PAYMENT',idempotencyKey:'new-payment-001'},user),410,'recharge_closed');
  assert.equal(state().orders.length,1);
  console.log('PASS App recharge closed; existing order and website policy preserved.');

  db.prepare('UPDATE transight_auth_users SET name=? WHERE id=?').run('中文读者 100%',target);
  const addUser=db.prepare('INSERT INTO transight_auth_users(id,name,username,email,created_at,updated_at) VALUES (?,?,?,?,0,0)');
  for(let i=0;i<28;i++) addUser.run('synthetic-page-'+i,'synthetic page '+i,'quota_page_'+String(i).padStart(2,'0'),'quota-page-'+i+'@example.invalid');
  const page1=await expect(call('/api/admin/accounts?page=1',undefined,admin),200);
  const page2=await expect(call('/api/admin/accounts?page=2',undefined,admin),200);
  assert.equal(page1.pageSize,25);
  assert.equal(page1.total,30);
  assert.equal(page2.page,2);
  assert.equal(page2.accounts.length,5);
  assert.equal(new Set([...page1.accounts,...page2.accounts].map(row=>row.id)).size,30);
  const search=await expect(call('/api/admin/accounts?q='+encodeURIComponent('读者 100%'),undefined,admin),200);
  assert.deepEqual(search.accounts.map(row=>row.id),[target]);
  for(const query of ['page=0','page=1&page=2','q=x&unknown=y','q=%00','q='+('x'.repeat(81))]) {
    await expect(call('/api/admin/accounts?'+query,undefined,admin),400,'invalid_account_query');
  }
  await expect(call('/api/admin/accounts?q=quota',undefined,user),403,'forbidden');
  console.log('PASS authenticated, literal nickname search and stable account pagination.');

  const before=state();
  await expect(op('credit',10000000,'unauthorized-credit',user),403,'forbidden');
  await expect(op('revoke',1,'unauthorized-revoke',user),403,'forbidden');
  await expect(call(base+'/credit',{amountMicros:10000000,reason:'合成测试',idempotencyKey:'origin-rejected'},admin,'https://untrusted.example.invalid'),403,'invalid_origin');
  await expect(call('/api/admin/accounts/missing-target/credit',{amountMicros:1,reason:'合成测试',idempotencyKey:'unknown-account'},admin),404,'account_not_found');
  await expect(op('revoke',0,'invalid-amount'),400,'invalid_amount');
  assert.deepEqual(state(),before);
  const credit=await expect(op('credit',10000000,'credit-fixture-001'),200);
  assert.deepEqual(credit,{ok:true,balanceMicros:10000000,heldMicros:0,availableMicros:10000000});
  assert.deepEqual(await expect(op('credit',10000000,'credit-fixture-001'),200),credit);
  await expect(op('revoke',10000000,'credit-fixture-001'),409,'operation_conflict');

  db.prepare("INSERT INTO billing_reservations(id,owner_id,request_id,model,price_json,reserved_amount,status,created_at,updated_at) VALUES (?,?,?,'synthetic','{}',2000000,'pending',1,1)")
    .run('synthetic-hold',target,'synthetic-request');
  const beforeExcess=state();
  await expect(op('revoke',8000001,'revoke-excess-001'),409,'insufficient_available_balance');
  assert.deepEqual(state(),beforeExcess);
  // Two competing requests may both pass authentication, but only one can
  // use the same remaining balance when the database applies each operation.
  const competing=await Promise.all([op('revoke',8000000,'revoke-fixture-001'),op('revoke',8000000,'revoke-fixture-002')]);
  assert.deepEqual(competing.map(response=>response.status).sort(),[200,409]);
  const winningKey=competing[0].status===200?'revoke-fixture-001':'revoke-fixture-002';
  const reclaimed={ok:true,balanceMicros:2000000,heldMicros:2000000,availableMicros:0};
  assert.deepEqual(await competing.find(response=>response.ok).json(),reclaimed);
  assert.deepEqual(await expect(op('revoke',8000000,winningKey),200),reclaimed);
  await expect(op('revoke',1,winningKey),409,'operation_conflict');
  const final=state();
  assert.equal(final.revocations.length,1);
  assert.deepEqual(final.ledger.filter(row=>row.owner_id===target).map(row=>[row.kind,row.amount]),[['credit',10000000],['revoke',-8000000]]);
  assert.equal(final.audit.filter(row=>row.target_id===target&&row.action==='revoke').length,1);
  assert.throws(()=>db.prepare("UPDATE billing_admin_revocations SET amount=1 WHERE id=?").run(winningKey),/immutable/);
  assert.throws(()=>db.prepare('DELETE FROM billing_admin_revocations WHERE id=?').run(winningKey),/immutable/);
  assert.throws(()=>db.prepare("INSERT INTO billing_admin_revocations VALUES('unauth-db',?,?,1,'forbidden','{}',1)").run(target,target),/forbidden/);
  db.prepare("UPDATE billing_reservations SET status='settled',actual_cost=1000000,charged_amount=1000000 WHERE id='synthetic-hold'").run();
  const settled=await expect(call('/api/wallet',undefined,user),200);
  assert.equal(settled.balanceMicros,1000000);
  assert.equal(settled.heldMicros,0);
  assert.equal(settled.availableMicros,1000000);
  console.log('PASS guarded credit/revoke, exact balances, idempotent replay, concurrency, immutable audit and AI settlement.');
} finally {
  await fixture.close();
}
