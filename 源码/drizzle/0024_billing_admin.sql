CREATE TABLE billing_admin_operations(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,target_id TEXT NOT NULL,action TEXT NOT NULL CHECK(action IN ('credit','approve','reject')),amount INTEGER,reason TEXT NOT NULL,payment_reference TEXT,payload TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TRIGGER billing_admin_apply AFTER INSERT ON billing_admin_operations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=NEW.actor_id) THEN RAISE(ABORT,'forbidden') END;
 SELECT CASE WHEN NEW.action!='credit' AND NOT EXISTS(SELECT 1 FROM billing_topups WHERE id=NEW.target_id AND status='pending') THEN RAISE(ABORT,'topup_not_pending') END;
 SELECT CASE WHEN NEW.action='approve' AND NOT EXISTS(SELECT 1 FROM billing_topups WHERE id=NEW.target_id AND amount=NEW.amount AND payment_reference=NEW.payment_reference) THEN RAISE(ABORT,'verification_required') END;
 INSERT OR IGNORE INTO billing_wallets(owner_id,updated_at) SELECT NEW.target_id,NEW.created_at WHERE NEW.action='credit';
 INSERT INTO billing_ledger(id,owner_id,idempotency_key,amount,kind,reference_id,actor_id,reason,created_at) SELECT NEW.id,CASE WHEN NEW.action='credit' THEN NEW.target_id ELSE (SELECT owner_id FROM billing_topups WHERE id=NEW.target_id) END,'admin:'||NEW.id,CASE WHEN NEW.action='credit' THEN NEW.amount ELSE (SELECT amount FROM billing_topups WHERE id=NEW.target_id) END,NEW.action,NEW.target_id,NEW.actor_id,NEW.reason,NEW.created_at WHERE NEW.action IN ('credit','approve');
 UPDATE billing_wallets SET balance=balance+(SELECT amount FROM billing_ledger WHERE id=NEW.id),updated_at=NEW.created_at WHERE owner_id=(SELECT owner_id FROM billing_ledger WHERE id=NEW.id);
 UPDATE billing_topups SET status=CASE NEW.action WHEN 'approve' THEN 'confirmed' ELSE 'rejected' END,reason=NEW.reason,confirmed_by=NEW.actor_id,updated_at=NEW.created_at WHERE id=NEW.target_id AND NEW.action!='credit';
 INSERT INTO billing_audit VALUES ('operation:'||NEW.id,NEW.actor_id,NEW.target_id,NEW.action,NEW.reason,NEW.payload,NEW.created_at);
END;
CREATE TRIGGER billing_credit_amount BEFORE INSERT ON billing_admin_operations WHEN NEW.action='credit' AND (NEW.amount IS NULL OR typeof(NEW.amount)!='integer' OR NEW.amount<=0 OR NEW.amount>1000000000000) BEGIN SELECT RAISE(ABORT,'invalid_credit'); END;
CREATE TRIGGER billing_operations_no_update BEFORE UPDATE ON billing_admin_operations BEGIN SELECT RAISE(ABORT,'immutable operation'); END;
CREATE TRIGGER billing_operations_no_delete BEFORE DELETE ON billing_admin_operations BEGIN SELECT RAISE(ABORT,'immutable operation'); END;
