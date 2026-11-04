CREATE TABLE billing_reconciliations (
 id TEXT PRIMARY KEY, reservation_id TEXT NOT NULL REFERENCES billing_reservations(id), actor_id TEXT NOT NULL REFERENCES transight_auth_users(id),
 action TEXT NOT NULL CHECK(action IN ('settle','release')), payload TEXT NOT NULL, evidence TEXT NOT NULL, reason TEXT NOT NULL,
 usage_json TEXT, response_id TEXT, actual_cost INTEGER, charged_amount INTEGER, created_at INTEGER NOT NULL
);
CREATE TRIGGER billing_reconcile_apply AFTER INSERT ON billing_reconciliations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=NEW.actor_id) THEN RAISE(ABORT,'forbidden') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_reservations WHERE id=NEW.reservation_id AND status='pending' AND substr(reason,1,14)='usage_unknown:') THEN RAISE(ABORT,'not_unknown_pending') END;
 UPDATE billing_reservations SET status=CASE NEW.action WHEN 'settle' THEN 'settled' ELSE 'released' END,
 usage_json=NEW.usage_json,response_id=NEW.response_id,actual_cost=NEW.actual_cost,charged_amount=NEW.charged_amount,
 reason=NEW.reason,updated_at=NEW.created_at WHERE id=NEW.reservation_id AND status='pending';
 INSERT INTO billing_audit(id,actor_id,target_id,action,reason,details_json,created_at) VALUES ('reconcile:'||NEW.id,NEW.actor_id,NEW.reservation_id,'reconcile_'||NEW.action,NEW.reason,json_object('before','pending','after',CASE NEW.action WHEN 'settle' THEN 'settled' ELSE 'released' END,'evidence',NEW.evidence,'request',NEW.payload,'chargedMicros',NEW.charged_amount),NEW.created_at);
END;
CREATE TRIGGER billing_reconcile_no_update BEFORE UPDATE ON billing_reconciliations BEGIN SELECT RAISE(ABORT,'immutable reconciliation'); END;
CREATE TRIGGER billing_reconcile_no_delete BEFORE DELETE ON billing_reconciliations BEGIN SELECT RAISE(ABORT,'immutable reconciliation'); END;
