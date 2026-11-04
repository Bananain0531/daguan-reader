-- Keep the existing grant and recharge operations intact. Revocations are
-- separate immutable operations sharing the same ledger and audit namespace.
CREATE TABLE billing_admin_revocations (
 id TEXT PRIMARY KEY,
 actor_id TEXT NOT NULL REFERENCES transight_auth_users(id),
 target_id TEXT NOT NULL REFERENCES transight_auth_users(id),
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0 AND amount<=1000000000000),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 payload TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TRIGGER billing_admin_revoke_apply AFTER INSERT ON billing_admin_revocations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=NEW.actor_id)
 THEN RAISE(ABORT,'forbidden') END;
 UPDATE billing_wallets SET balance=balance-NEW.amount,updated_at=NEW.created_at
 WHERE owner_id=NEW.target_id AND balance-reserved>=NEW.amount;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'insufficient_available_balance') END;
 INSERT INTO billing_ledger(id,owner_id,idempotency_key,amount,kind,reference_id,actor_id,reason,created_at)
 VALUES (NEW.id,NEW.target_id,'admin:'||NEW.id,-NEW.amount,'revoke',NEW.target_id,NEW.actor_id,NEW.reason,NEW.created_at);
 INSERT INTO billing_audit(id,actor_id,target_id,action,reason,details_json,created_at)
 VALUES ('operation:'||NEW.id,NEW.actor_id,NEW.target_id,'revoke',NEW.reason,NEW.payload,NEW.created_at);
END;
CREATE TRIGGER billing_revocations_no_update BEFORE UPDATE ON billing_admin_revocations
 BEGIN SELECT RAISE(ABORT,'immutable revocation'); END;
CREATE TRIGGER billing_revocations_no_delete BEFORE DELETE ON billing_admin_revocations
 BEGIN SELECT RAISE(ABORT,'immutable revocation'); END;
