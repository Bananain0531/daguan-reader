-- Historical orders, including pending orders, retain their original no-fee terms.
ALTER TABLE billing_topups ADD COLUMN fee_policy_version TEXT NOT NULL DEFAULT 'legacy-no-fee';
ALTER TABLE billing_topups ADD COLUMN fee_basis_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE billing_topups ADD COLUMN fee_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE billing_topups ADD COLUMN net_amount INTEGER NOT NULL DEFAULT 0;
UPDATE billing_topups SET net_amount=amount;
CREATE TRIGGER billing_topup_snapshot_insert BEFORE INSERT ON billing_topups BEGIN
 SELECT CASE WHEN typeof(NEW.amount)!='integer' OR NEW.amount<=0 OR NEW.amount>1000000000000
 OR NEW.status!='pending' OR NEW.confirmed_by IS NOT NULL
 OR NEW.fee_policy_version!='8%-v1' OR typeof(NEW.fee_basis_points)!='integer' OR NEW.fee_basis_points!=800
 OR NEW.amount%10000!=0 OR typeof(NEW.fee_amount)!='integer' OR NEW.fee_amount!=NEW.amount*800/10000
 OR typeof(NEW.net_amount)!='integer' OR NEW.net_amount!=NEW.amount-NEW.fee_amount
 THEN RAISE(ABORT,'invalid_topup_snapshot') END;
END;
CREATE TRIGGER billing_topup_snapshot_immutable BEFORE UPDATE ON billing_topups BEGIN
 SELECT CASE WHEN OLD.id IS NOT NEW.id OR OLD.owner_id IS NOT NEW.owner_id OR OLD.idempotency_key IS NOT NEW.idempotency_key
 OR OLD.amount IS NOT NEW.amount OR OLD.payment_reference IS NOT NEW.payment_reference OR OLD.created_at IS NOT NEW.created_at
 OR OLD.fee_policy_version IS NOT NEW.fee_policy_version OR OLD.fee_basis_points IS NOT NEW.fee_basis_points
 OR OLD.fee_amount IS NOT NEW.fee_amount OR OLD.net_amount IS NOT NEW.net_amount
 THEN RAISE(ABORT,'immutable topup snapshot') END;
 SELECT CASE WHEN OLD.status!='pending' THEN RAISE(ABORT,'topup_final') END;
END;
CREATE TRIGGER billing_topup_no_delete BEFORE DELETE ON billing_topups BEGIN SELECT RAISE(ABORT,'immutable topup'); END;
DROP TRIGGER billing_admin_apply;
CREATE TRIGGER billing_admin_apply AFTER INSERT ON billing_admin_operations BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=NEW.actor_id) THEN RAISE(ABORT,'forbidden') END;
 SELECT CASE WHEN NEW.action!='credit' AND NOT EXISTS(SELECT 1 FROM billing_topups WHERE id=NEW.target_id AND status='pending') THEN RAISE(ABORT,'topup_not_pending') END;
 SELECT CASE WHEN NEW.action='approve' AND NOT EXISTS(SELECT 1 FROM billing_topups WHERE id=NEW.target_id AND amount=NEW.amount AND typeof(NEW.amount)='integer' AND payment_reference=NEW.payment_reference) THEN RAISE(ABORT,'verification_required') END;
 -- Validate migrated historical snapshots too: corruption must fail closed.
 SELECT CASE WHEN NEW.action='approve' AND NOT EXISTS(SELECT 1 FROM billing_topups WHERE id=NEW.target_id
 AND typeof(amount)='integer' AND amount>0 AND typeof(net_amount)='integer' AND typeof(fee_amount)='integer' AND typeof(fee_basis_points)='integer'
 AND net_amount>0 AND fee_amount>=0 AND net_amount=amount-fee_amount
 AND ((fee_policy_version='legacy-no-fee' AND fee_basis_points=0 AND fee_amount=0 AND net_amount=amount)
 OR (fee_policy_version='8%-v1' AND fee_basis_points=800 AND amount<=1000000000000 AND amount%10000=0 AND fee_amount=amount*800/10000)))
 THEN RAISE(ABORT,'invalid_topup_snapshot') END;
 INSERT OR IGNORE INTO billing_wallets(owner_id,updated_at) SELECT NEW.target_id,NEW.created_at WHERE NEW.action='credit';
 INSERT INTO billing_ledger(id,owner_id,idempotency_key,amount,kind,reference_id,actor_id,reason,created_at) SELECT NEW.id,CASE WHEN NEW.action='credit' THEN NEW.target_id ELSE (SELECT owner_id FROM billing_topups WHERE id=NEW.target_id) END,'admin:'||NEW.id,CASE WHEN NEW.action='credit' THEN NEW.amount ELSE (SELECT net_amount FROM billing_topups WHERE id=NEW.target_id) END,NEW.action,NEW.target_id,NEW.actor_id,NEW.reason,NEW.created_at WHERE NEW.action IN ('credit','approve');
 UPDATE billing_wallets SET balance=balance+(SELECT amount FROM billing_ledger WHERE id=NEW.id),updated_at=NEW.created_at WHERE owner_id=(SELECT owner_id FROM billing_ledger WHERE id=NEW.id);
 UPDATE billing_topups SET status=CASE NEW.action WHEN 'approve' THEN 'confirmed' ELSE 'rejected' END,reason=NEW.reason,confirmed_by=NEW.actor_id,updated_at=NEW.created_at WHERE id=NEW.target_id AND NEW.action!='credit';
 INSERT INTO billing_audit VALUES ('operation:'||NEW.id,NEW.actor_id,NEW.target_id,NEW.action,NEW.reason,NEW.payload,NEW.created_at);
END;

-- A reservation's identity, hold and tariff are fixed before the provider call.
CREATE TRIGGER billing_reservation_snapshot_immutable
BEFORE UPDATE OF id,owner_id,request_id,model,price_json,reserved_amount,created_at ON billing_reservations
WHEN NEW.id IS NOT OLD.id OR NEW.owner_id IS NOT OLD.owner_id OR NEW.request_id IS NOT OLD.request_id
 OR NEW.model IS NOT OLD.model OR NEW.price_json IS NOT OLD.price_json
 OR NEW.reserved_amount IS NOT OLD.reserved_amount OR NEW.created_at IS NOT OLD.created_at
BEGIN
 SELECT RAISE(ABORT,'immutable_reservation_snapshot');
END;
