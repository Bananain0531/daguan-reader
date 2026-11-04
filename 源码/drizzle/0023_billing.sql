CREATE TABLE billing_wallets (owner_id TEXT PRIMARY KEY REFERENCES transight_auth_users(id), balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0), reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved >= 0 AND reserved <= balance), updated_at INTEGER NOT NULL);
CREATE TABLE billing_reservations (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES billing_wallets(owner_id), request_id TEXT NOT NULL, model TEXT NOT NULL, price_json TEXT NOT NULL, reserved_amount INTEGER NOT NULL CHECK(reserved_amount > 0), status TEXT NOT NULL CHECK(status IN ('pending','settled','released')), usage_json TEXT, response_id TEXT, actual_cost INTEGER, charged_amount INTEGER, reason TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id, request_id));
CREATE TABLE billing_ledger (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES billing_wallets(owner_id), idempotency_key TEXT NOT NULL UNIQUE, amount INTEGER NOT NULL, kind TEXT NOT NULL, reference_id TEXT NOT NULL, actor_id TEXT, reason TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TRIGGER billing_ledger_no_update BEFORE UPDATE ON billing_ledger BEGIN SELECT RAISE(ABORT, 'immutable ledger'); END;
CREATE TRIGGER billing_ledger_no_delete BEFORE DELETE ON billing_ledger BEGIN SELECT RAISE(ABORT, 'immutable ledger'); END;
CREATE TABLE billing_topups (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES billing_wallets(owner_id), idempotency_key TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), status TEXT NOT NULL CHECK(status IN ('pending','confirmed','rejected')), payment_reference TEXT UNIQUE, reason TEXT, confirmed_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id,idempotency_key));
CREATE TABLE billing_admin_roles (user_id TEXT PRIMARY KEY REFERENCES transight_auth_users(id), granted_at INTEGER NOT NULL, granted_by TEXT NOT NULL);
CREATE TABLE billing_audit (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, target_id TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL, details_json TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TRIGGER billing_audit_no_update BEFORE UPDATE ON billing_audit BEGIN SELECT RAISE(ABORT, 'immutable audit'); END;
CREATE TRIGGER billing_audit_no_delete BEFORE DELETE ON billing_audit BEGIN SELECT RAISE(ABORT, 'immutable audit'); END;
CREATE INDEX billing_usage_owner_created ON billing_reservations(owner_id,created_at);
CREATE TRIGGER billing_reserve BEFORE INSERT ON billing_reservations BEGIN
 UPDATE billing_wallets SET reserved=reserved+NEW.reserved_amount,updated_at=NEW.created_at WHERE owner_id=NEW.owner_id AND balance-reserved>=NEW.reserved_amount;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'insufficient_balance') END;
END;
CREATE TRIGGER billing_transition BEFORE UPDATE ON billing_reservations WHEN OLD.status!='pending' BEGIN SELECT RAISE(ABORT,'reservation_final'); END;
CREATE TRIGGER billing_finalize AFTER UPDATE OF status ON billing_reservations WHEN OLD.status='pending' AND NEW.status IN ('settled','released') BEGIN
 SELECT CASE WHEN NEW.status='settled' AND (NEW.charged_amount IS NULL OR NEW.charged_amount<0 OR NEW.charged_amount>OLD.reserved_amount) THEN RAISE(ABORT,'invalid_charge') END;
 UPDATE billing_wallets SET reserved=reserved-OLD.reserved_amount,balance=balance-CASE WHEN NEW.status='settled' THEN NEW.charged_amount ELSE 0 END,updated_at=NEW.updated_at WHERE owner_id=OLD.owner_id;
 INSERT INTO billing_ledger(id,owner_id,idempotency_key,amount,kind,reference_id,reason,created_at) SELECT NEW.id,NEW.owner_id,'usage:'||NEW.id,-NEW.charged_amount,'usage',NEW.id,'provider usage',NEW.updated_at WHERE NEW.status='settled';
END;
