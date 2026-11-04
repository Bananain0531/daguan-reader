CREATE TABLE transight_skin_purchases (
 owner_id TEXT NOT NULL REFERENCES transight_auth_users(id),
 skin_id TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0),
 purchased_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,skin_id)
);

-- A successful insert owns the skin and debits only unreserved balance.
-- Replaying the same owner and skin skips this trigger entirely.
CREATE TRIGGER transight_skin_purchase_apply AFTER INSERT ON transight_skin_purchases BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=NEW.owner_id AND status!='active')
 THEN RAISE(ABORT,'account_inactive') END;
 UPDATE billing_wallets SET balance=balance-NEW.amount,updated_at=NEW.purchased_at
 WHERE owner_id=NEW.owner_id AND balance-reserved>=NEW.amount;
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'insufficient_available_balance') END;
 INSERT INTO billing_ledger(id,owner_id,idempotency_key,amount,kind,reference_id,reason,created_at)
 VALUES ('skin:'||NEW.owner_id||':'||NEW.skin_id,NEW.owner_id,'skin:'||NEW.owner_id||':'||NEW.skin_id,
  -NEW.amount,'skin_purchase',NEW.skin_id,'皮肤购买',NEW.purchased_at);
END;

CREATE TRIGGER transight_skin_purchases_no_update BEFORE UPDATE ON transight_skin_purchases
 BEGIN SELECT RAISE(ABORT,'immutable skin purchase'); END;
CREATE TRIGGER transight_skin_purchases_no_delete BEFORE DELETE ON transight_skin_purchases
 BEGIN SELECT RAISE(ABORT,'immutable skin purchase'); END;
