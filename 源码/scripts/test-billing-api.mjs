import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const {default:ts}=await import('typescript').catch(()=>import('../../native-app/node_modules/typescript/lib/typescript.js'));
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
const out=path.resolve('.sites-runtime/billing-api-tests');fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'fixture.mjs'),`export const env={};export let current=null;export function identity(value){current=value;}export async function readerAccount(){return current;}export class AnalysisError extends Error {constructor(message,status=400){super(message);this.status=status;}}`);
fs.writeFileSync(path.join(out,'recharge.mjs'),ts.transpileModule(fs.readFileSync('lib/billing/recharge.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText);
let money=ts.transpileModule(fs.readFileSync('lib/billing/money.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;fs.writeFileSync(path.join(out,'money.mjs'),money);
fs.writeFileSync(path.join(out,'pricing.mjs'),ts.transpileModule(fs.readFileSync('lib/billing/pricing.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("from './money'","from './money.mjs'"));
const billing=ts.transpileModule(fs.readFileSync('lib/billing/index.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("from './pricing'","from './pricing.mjs'").replace("from 'cloudflare:workers'","from './fixture.mjs'").replace("from '../analysis-material'","from './fixture.mjs'").replace("from './money'","from './money.mjs'");fs.writeFileSync(path.join(out,'billing-core.mjs'),billing);
let rec=ts.transpileModule(fs.readFileSync('lib/billing/reconciliation.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("from './pricing'","from './pricing.mjs'").replace("from 'cloudflare:workers'","from './fixture.mjs'").replace("from './money'","from './money.mjs'");fs.writeFileSync(path.join(out,'reconciliation.mjs'),rec);
const lifecycle=ts.transpileModule(fs.readFileSync('lib/account-lifecycle.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("from 'cloudflare:workers'","from './fixture.mjs'");
fs.writeFileSync(path.join(out,'account-lifecycle.mjs'),lifecycle);
const code=ts.transpileModule(fs.readFileSync('lib/billing/routes.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("from './recharge'","from './recharge.mjs'").replace("from './reconciliation'","from './reconciliation.mjs'").replace("from '@/lib/billing'","from './billing-core.mjs'").replace("from '@/lib/account-lifecycle'","from './account-lifecycle.mjs'").replace(/from '(cloudflare:workers|@\/lib\/account-user)'/g,"from './fixture.mjs'");fs.writeFileSync(path.join(out,'routes.mjs'),code);
const {env,identity}=await import(pathToFileURL(path.join(out,'fixture.mjs')));const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
for(const file of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){if(file==='0026_billing_recharge_fee.sql'){db.prepare('INSERT INTO transight_auth_users(id,name,email,created_at,updated_at) VALUES (?,?,?,?,?)').run('legacy','legacy','legacy@example.invalid',1,1);db.prepare("INSERT INTO billing_wallets(owner_id,updated_at) VALUES ('legacy',1)").run();db.prepare("INSERT INTO billing_topups(id,owner_id,idempotency_key,amount,status,payment_reference,created_at,updated_at) VALUES ('legacy-micro','legacy','legacy_micro_key',101,'pending','legacy-reference',1,1)").run();}db.exec(fs.readFileSync(path.join('drizzle',file),'utf8'));}
env.DB={prepare(sql){const stmt=db.prepare(sql);let values=[];return{bind(...v){values=v;return this;},async first(){await Promise.resolve();return stmt.get(...values)||null;},async all(){return{results:stmt.all(...values)};},async run(){await Promise.resolve();return stmt.run(...values);}};}};
for(const id of ['admin','reader','other'])db.prepare('INSERT INTO transight_auth_users(id,name,email,created_at,updated_at) VALUES (?,?,?,?,?)').run(id,id,id+'@example.invalid',1,1);
db.prepare('INSERT INTO billing_admin_roles VALUES (?,?,?)').run('admin',1,'offline');
const {billingRoute}=await import(pathToFileURL(path.join(out,'routes.mjs')));const base='https://example.invalid';
const call=(route,body,origin=base)=>billingRoute(new Request(base+route,{method:body?'POST':'GET',headers:{origin,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
identity({id:'transight:legacy',provider:'transight'});const legacy=await(await call('/api/wallet/recharges',{amountMicros:101,reference:'legacy-reference',idempotencyKey:'legacy_micro_key'})).json();assert.equal(legacy.fee_amount,0);assert.equal(legacy.net_amount,101);assert.equal(legacy.fee_policy_version,'legacy-no-fee');
identity(null);assert.equal((await call('/api/admin/accounts')).status,401);
identity({id:'transight:reader',provider:'transight'});assert.equal((await call('/api/admin/accounts')).status,403);
const credit={amountMicros:100,reason:'verified',idempotencyKey:'credit_0001'};
assert.equal((await call('/api/admin/accounts/other/credit',credit)).status,403);
assert.equal((await call('/api/wallet/recharges',{amountMicros:100,reference:'payment-1',idempotencyKey:'recharge_0001'},'https://evil.invalid')).status,403);
const topup={amountMicros:100000000,fee_amount:0,net_amount:100000000,reference:'payment-1',idempotencyKey:'recharge_0001',owner_id:'other'};
let responses=await Promise.all([call('/api/wallet/recharges',topup),call('/api/wallet/recharges',topup)]);assert.ok(responses.every(r=>r.status<300));
const order=db.prepare("SELECT * FROM billing_topups WHERE owner_id='reader'").get();assert.equal(order.owner_id,'reader');assert.equal(db.prepare('SELECT count(*) n FROM billing_topups').get().n,2);
assert.equal((await call('/api/wallet/recharges',{...topup,amountMicros:200000000})).status,409);
assert.equal((await call('/api/wallet/recharges',{...topup,idempotencyKey:'recharge_0002'})).status,409);
assert.equal(order.amount,100000000);assert.equal(order.fee_amount,8000000);assert.equal(order.net_amount,92000000);assert.equal(order.fee_basis_points,800);
const feePreview=await (await call('/api/wallet/recharge-preview?amountMicros=100000000')).json();assert.equal(feePreview.net_amount,92000000);
for(const amount of [0,-1,1,9999,10001,1e12+10000,Number.MAX_SAFE_INTEGER])assert.equal((await call('/api/wallet/recharges',{amountMicros:amount,reference:'invalid-'+amount,idempotencyKey:'invalid_'+String(amount).replace('-','_')})).status,400);
for(const amount of [10000,1e12]){const q=await(await call('/api/wallet/recharge-preview?amountMicros='+amount)).json();assert.equal(q.net_amount,amount*0.92);}
identity({id:'transight:admin',provider:'transight'});
responses=await Promise.all([call('/api/admin/accounts/reader/credit',credit),call('/api/admin/accounts/reader/credit',credit)]);assert.ok(responses.every(r=>r.status===200));
assert.equal(db.prepare('SELECT balance FROM billing_wallets WHERE owner_id=?').get('reader').balance,100);
assert.equal((await call('/api/admin/accounts/reader/credit',{...credit,amountMicros:200})).status,409);
const approve={amountMicros:100000000,paymentReference:'payment-1',reason:'verified bank receipt',idempotencyKey:'approval_0001'};const route='/api/admin/recharges/'+order.id+'/approve';
assert.equal((await call(route,{...approve,amountMicros:101})).status,409);
responses=await Promise.all([call(route,approve),call(route,approve)]);assert.ok(responses.every(r=>r.status===200));
assert.equal(db.prepare('SELECT balance FROM billing_wallets WHERE owner_id=?').get('reader').balance,92000100);
assert.equal(db.prepare("SELECT status FROM billing_topups WHERE owner_id='reader'").get().status,'confirmed');
assert.equal((await call(route,{...approve,idempotencyKey:'approval_0002'})).status,409);
assert.equal((await call('/api/admin/recharges/'+order.id+'/reject',{reason:'reject',idempotencyKey:'reject_00001'})).status,409);
assert.equal(db.prepare('SELECT count(*) n FROM billing_ledger').get().n,2);assert.equal(db.prepare('SELECT count(*) n FROM billing_audit').get().n,2);
// A lost response can be retried with the same key: exactly one credit exists.
assert.equal((await call(route,approve)).status,200);assert.equal(db.prepare('SELECT balance FROM billing_wallets WHERE owner_id=?').get('reader').balance,92000100);
identity({id:'transight:reader',provider:'transight'});let rejectResponse=await call('/api/wallet/recharges',{amountMicros:100000000,reference:'reject-reference',idempotencyKey:'reject_topup_001'});const rejected=await rejectResponse.json();assert.equal(rejected.net_amount,92000000);
identity({id:'transight:admin',provider:'transight'});assert.equal((await call('/api/admin/recharges/'+rejected.id+'/reject',{reason:'unverified',idempotencyKey:'reject_order_001'})).status,200);assert.equal(db.prepare('SELECT balance FROM billing_wallets WHERE owner_id=?').get('reader').balance,92000100);assert.equal(db.prepare('SELECT count(*) n FROM billing_ledger').get().n,2);
console.log('Billing API tests passed: authentication, role, CSRF, owner isolation, concurrent replay, payload conflict, payment uniqueness and final state.');

// Unknown-usage reconciliation uses the immutable reservation price snapshot.
const p={version:'test-only',model:'test-model',maxInputTokens:100,maxOutputTokens:20,hit:1,miss:2,output:3,conversionNumerator:1,conversionDenominator:1};
db.prepare('UPDATE billing_wallets SET balance=10000 WHERE owner_id=?').run('reader');
const add=(id,unknown=true)=>db.prepare("INSERT INTO billing_reservations(id,owner_id,request_id,model,price_json,reserved_amount,status,reason,created_at,updated_at) VALUES (?,?,?,?,?,260,'pending',?,1,1)").run(id,'reader',id,'test-model',JSON.stringify(p),unknown?'usage_unknown: timeout':null);
add('unknown1');add('inflight',false);add('unknown2');add('race');
let list=await (await call('/api/admin/reconciliations')).json();assert.equal(list.reservations.length,3);assert.ok(!list.reservations.some(r=>r.id==='inflight'));
const settle={cacheHit:10,cacheMiss:10,completion:5,responseId:'response-test',responseModel:'test-model',evidence:'verified provider export 1',reason:'verified usage',idempotencyKey:'reconcile_0001'};
const recPath=id=>'/api/admin/reconciliations/'+id+'/settle';
identity({id:'transight:reader',provider:'transight'});assert.equal((await call(recPath('unknown1'),settle)).status,403);identity({id:'transight:admin',provider:'transight'});
assert.equal((await call(recPath('unknown1'),settle,'https://evil.invalid')).status,403);
assert.equal((await call(recPath('inflight'),settle)).status,409);
assert.equal((await call(recPath('unknown1'),{...settle,cacheMiss:1000})).status,409);assert.equal(db.prepare('SELECT status FROM billing_reservations WHERE id=?').get('unknown1').status,'pending');
assert.equal((await call(recPath('unknown1'),{...settle,amountMicros:1})).status,409);
const before=db.prepare('SELECT balance FROM billing_wallets WHERE owner_id=?').get('reader').balance;
const preview=await (await call('/api/admin/reconciliations/unknown1/preview',settle)).json();assert.equal(preview.amountMicros,45);
responses=await Promise.all([call(recPath('unknown1'),settle),call(recPath('unknown1'),settle)]);assert.ok(responses.every(r=>r.status===200));assert.equal(db.prepare('SELECT balance FROM billing_wallets WHERE owner_id=?').get('reader').balance,before-45);
assert.equal((await call(recPath('unknown1'),{...settle,reason:'different'})).status,409);
const release={noCharge:true,evidence:'provider confirms request unbilled',reason:'no charge verified',idempotencyKey:'release_0001'};
assert.equal((await call('/api/admin/reconciliations/unknown2/release',{...release,noCharge:false})).status,409);
responses=await Promise.all([call('/api/admin/reconciliations/unknown2/release',release),call('/api/admin/reconciliations/unknown2/release',release)]);assert.ok(responses.every(r=>r.status===200));
// A late provider response cannot charge after release.
const late=db.prepare("UPDATE billing_reservations SET status='settled',charged_amount=45 WHERE id='unknown2' AND status='pending'").run();assert.equal(Number(late.changes),0);
// Competing administrator operations: only one final transition and audit.
responses=await Promise.all([call(recPath('race'),{...settle,idempotencyKey:'race_settle_1'}),call('/api/admin/reconciliations/race/release',{...release,idempotencyKey:'race_release_1'})]);assert.equal(responses.filter(r=>r.status===200).length,1);
assert.equal(db.prepare("SELECT count(*) n FROM billing_reconciliations WHERE reservation_id='race'").get().n,1);
console.log('Reconciliation API tests passed: unknown filter, CSRF/role, preview snapshot cost, atomic settlement/release, race, replay, payload and bounds.');
add('provider-first');db.prepare("UPDATE billing_reservations SET status='settled',actual_cost=45,charged_amount=45 WHERE id='provider-first' AND status='pending'").run();assert.equal((await call(recPath('provider-first'),{...settle,idempotencyKey:'provider_first_key'})).status,409);
// A second authorized administrator cannot reuse another actor's idempotency key.
db.prepare('INSERT INTO billing_admin_roles VALUES (?,?,?)').run('other',1,'offline');identity({id:'transight:other',provider:'transight'});assert.equal((await call(recPath('unknown1'),settle)).status,409);
assert.equal(db.prepare("SELECT count(*) n FROM billing_audit WHERE target_id='unknown1' AND action='reconcile_settle'").get().n,1);
console.log('Provider-first race and cross-administrator replay tests passed.');

export {billingRoute,db,identity,env};
