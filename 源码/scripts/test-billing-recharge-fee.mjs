// All databases are synthetic: no deployment, production path, or remote access.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
const {quoteRecharge}=await import('../lib/billing/recharge.ts');
assert.deepEqual(quoteRecharge(100_000_000),{fee_policy_version:'8%-v1',fee_basis_points:800,fee_amount:8_000_000,net_amount:92_000_000});
assert.equal(quoteRecharge(10_000).fee_amount,800);
assert.equal(quoteRecharge(1_000_000_000_000).net_amount,920_000_000_000);
for(const amount of [0,-1,1,9999,10001,NaN,Infinity,0.1,1_000_000_010_000,Number.MAX_SAFE_INTEGER])assert.throws(()=>quoteRecharge(amount),RangeError);
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON;CREATE TABLE transight_auth_users(id TEXT PRIMARY KEY);');
const migrate=n=>db.exec(fs.readFileSync('drizzle/'+n,'utf8').replace(/^\uFEFF/,''));
for(const n of ['0023_billing.sql','0024_billing_admin.sql','0025_billing_reconciliation.sql'])migrate(n);
db.exec("INSERT INTO transight_auth_users VALUES('u'),('admin'),('other');INSERT INTO billing_wallets VALUES('u',0,0,0);INSERT INTO billing_admin_roles VALUES('admin',0,'fixture');");
for(const [id,status] of [['old-pending','pending'],['old-confirmed','confirmed'],['old-rejected','rejected']])db.prepare('INSERT INTO billing_topups VALUES(?,?,?, ?,?,?,NULL,NULL,0,0)').run(id,'u',id,100_000_000,status,id);
migrate('0026_billing_recharge_fee.sql');
for(const row of db.prepare('SELECT * FROM billing_topups').all()){assert.equal(row.fee_policy_version,'legacy-no-fee');assert.equal(row.net_amount,row.amount);assert.equal(row.fee_amount,0);}
const topup=(id,gross=100_000_000,overrides={})=>{const q=quoteRecharge(gross),r={id,owner_id:'u',idempotency_key:id,amount:gross,status:'pending',payment_reference:'ref-'+id,created_at:1,updated_at:1,...q,...overrides};const k=Object.keys(r);db.prepare('INSERT INTO billing_topups('+k.join(',')+') VALUES('+k.map(()=>'?').join(',')+')').run(...Object.values(r));};
const operation=(id,target,action='approve',amount=100_000_000,reference='ref-'+target,actor='admin')=>db.prepare('INSERT INTO billing_admin_operations VALUES(?,?,?,?,?,?,?,?,?)').run(id,actor,target,action,amount,'fixture',reference,'{}',2);
const state=()=>JSON.stringify({wallet:db.prepare('SELECT * FROM billing_wallets').all(),ledger:db.prepare('SELECT * FROM billing_ledger').all(),audit:db.prepare('SELECT * FROM billing_audit').all(),ops:db.prepare('SELECT * FROM billing_admin_operations').all()});
const denied=(fn,pattern)=>{const before=state();assert.throws(fn,pattern);assert.equal(state(),before,'denied operation must be atomic');};
topup('new');
denied(()=>operation('wrong-gross','new','approve',92_000_000),/verification_required/);
denied(()=>operation('wrong-ref','new','approve',100_000_000,'wrong'),/verification_required/);
denied(()=>operation('forbidden','new','approve',100_000_000,'ref-new','other'),/forbidden/);
operation('approve-new','new');assert.equal(db.prepare("SELECT balance FROM billing_wallets WHERE owner_id='u'").get().balance,92_000_000);
assert.equal(db.prepare("SELECT amount FROM billing_ledger WHERE id='approve-new'").get().amount,92_000_000);
denied(()=>operation('approve-again','new'),/topup_not_pending/);
denied(()=>operation('approve-new','new'),/UNIQUE/);
operation('approve-old','old-pending','approve',100_000_000,'old-pending');
assert.equal(db.prepare("SELECT amount FROM billing_ledger WHERE id='approve-old'").get().amount,100_000_000);
operation('credit','u','credit',1,null);assert.equal(db.prepare("SELECT amount FROM billing_ledger WHERE id='credit'").get().amount,1);
topup('reject');const beforeReject=db.prepare('SELECT count(*) n FROM billing_ledger').get().n;operation('reject','reject','reject',null,null);assert.equal(db.prepare('SELECT count(*) n FROM billing_ledger').get().n,beforeReject);denied(()=>operation('rejected-approve','reject'),/topup_not_pending/);
for(const [column,value] of Object.entries({amount:200_000_000,net_amount:1,fee_amount:1,fee_basis_points:0,fee_policy_version:'bad',owner_id:'other',id:'renamed',idempotency_key:'renamed',payment_reference:'other',created_at:9}))assert.throws(()=>db.prepare('UPDATE billing_topups SET '+column+'=? WHERE id=?').run(value,'new'),/immutable/);
assert.throws(()=>db.exec("UPDATE billing_topups SET status='pending' WHERE id='new'"),/topup_final/);
assert.throws(()=>db.exec("DELETE FROM billing_topups WHERE id='new'"),/immutable/);
for(const [i,overrides] of [{fee_amount:0},{net_amount:100_000_000},{fee_basis_points:0},{fee_policy_version:'legacy-no-fee'},{status:'confirmed'},{amount:10001},{net_amount:92_000_000.1}].entries())assert.throws(()=>topup('invalid'+i,100_000_000,overrides),/invalid_topup_snapshot/);
assert.throws(()=>topup('duplicate-ref',100_000_000,{payment_reference:'ref-new'}),/UNIQUE/);
assert.throws(()=>topup('new'),/UNIQUE/);
// Two independent SQLite connections race to approve one order in a synthetic file.
topup('concurrent');
fs.mkdirSync('tmp',{recursive:true});const runDir=fs.mkdtempSync(path.resolve('tmp/billing-fee-concurrency-'));
const file=path.join(runDir,'synthetic.sqlite');await backup(db,file);
const gate=new SharedArrayBuffer(4);let ready=0;
const jobs=Array.from({length:2},(_,i)=>new Promise((resolve,reject)=>{
 const worker=new Worker(`const {parentPort,workerData}=require('node:worker_threads');const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(workerData.file);db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON');parentPort.postMessage({ready:true});Atomics.wait(new Int32Array(workerData.gate),0,0);try{db.prepare('INSERT INTO billing_admin_operations VALUES(?,?,?,?,?,?,?,?,?)').run('race-'+workerData.i,'admin','concurrent','approve',100000000,'fixture','ref-concurrent','{}',3);parentPort.postMessage({ok:true});}catch(e){parentPort.postMessage({ok:false,error:e.message});}finally{db.close();}`,{eval:true,workerData:{file,gate,i}});
 worker.on('error',reject);worker.on('message',v=>{if(v.ready){if(++ready===2){Atomics.store(new Int32Array(gate),0,1);Atomics.notify(new Int32Array(gate),0,2);}}else resolve(v);});
}));
const results=await Promise.all(jobs);assert.equal(results.filter(v=>v.ok).length,1);assert.match(results.find(v=>!v.ok).error,/topup_not_pending/);
const raced=new DatabaseSync(file,{readOnly:true});assert.equal(raced.prepare("SELECT count(*) n FROM billing_ledger WHERE reference_id='concurrent'").get().n,1);assert.equal(raced.prepare("SELECT amount FROM billing_ledger WHERE reference_id='concurrent'").get().amount,92000000);raced.close();
// Simulate persisted corruption after bypassing the immutable snapshot guard.
db.exec('DROP TRIGGER billing_topup_snapshot_immutable');topup('corrupt');db.exec("UPDATE billing_topups SET net_amount=1 WHERE id='corrupt'");denied(()=>operation('corrupt-approve','corrupt'),/invalid_topup_snapshot/);
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS recharge quote cents/limits; historical snapshots; gross verification/net ledger; no-fee credit; atomic denial/replay/final/reject; independent-connection concurrent approval; immutable snapshots; corrupted snapshot fail closed');
