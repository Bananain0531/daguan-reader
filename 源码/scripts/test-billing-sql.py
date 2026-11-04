import sqlite3,pathlib
c=sqlite3.connect(':memory:');c.execute('CREATE TABLE transight_auth_users(id TEXT PRIMARY KEY)');c.executescript(pathlib.Path('drizzle/0023_billing.sql').read_text(encoding='utf-8-sig'));c.execute("INSERT INTO billing_wallets VALUES ('u',100,0,0)")
def reserve(i,n):c.execute("INSERT INTO billing_reservations VALUES (?, 'u', ?, 'm', '{}', ?, 'pending',NULL,NULL,NULL,NULL,NULL,0,0)",(i,i,n))
reserve('a',80)
try:reserve('b',80);raise AssertionError('overspend')
except sqlite3.IntegrityError:pass
assert c.execute('SELECT reserved FROM billing_wallets').fetchone()[0]==80
c.execute("UPDATE billing_reservations SET status='settled',charged_amount=30 WHERE id='a' AND status='pending'")
c.execute("UPDATE billing_reservations SET status='settled',charged_amount=30 WHERE id='a' AND status='pending'")
assert c.execute('SELECT balance,reserved FROM billing_wallets').fetchone()==(70,0)
assert c.execute('SELECT count(*) FROM billing_ledger').fetchone()[0]==1
try:c.execute('DELETE FROM billing_ledger');raise AssertionError('immutable')
except sqlite3.IntegrityError:pass
print('billing SQL atomic reserve, overspend, settlement idempotency, immutable ledger PASS')
