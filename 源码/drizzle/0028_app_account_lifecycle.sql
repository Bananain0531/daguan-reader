-- Independent App lifecycle. Keep billing owners as non-login tombstones.
CREATE TABLE transight_app_account_state (
 user_id TEXT PRIMARY KEY REFERENCES transight_auth_users(id),
 status TEXT NOT NULL CHECK(status IN ('active','password_reset','closing','closed')),
 revision INTEGER NOT NULL CHECK(revision>0),
 reset_hash TEXT,
 reset_expires_at INTEGER,
 updated_at INTEGER NOT NULL,
 CHECK((status='password_reset' AND reset_hash IS NOT NULL AND reset_expires_at IS NOT NULL)
 OR (status!='password_reset' AND reset_hash IS NULL AND reset_expires_at IS NULL))
);
CREATE TABLE transight_app_account_operations (
 id TEXT PRIMARY KEY,
 actor_id TEXT NOT NULL REFERENCES transight_auth_users(id),
 target_id TEXT NOT NULL REFERENCES transight_auth_users(id),
 action TEXT NOT NULL CHECK(action IN ('reset_password','close')),
 expected_revision INTEGER NOT NULL CHECK(expected_revision>=0),
 created_at INTEGER NOT NULL
);
CREATE INDEX transight_app_account_operations_target
 ON transight_app_account_operations(target_id,created_at);
CREATE TABLE transight_app_login_activity (
 user_id TEXT PRIMARY KEY REFERENCES transight_auth_users(id),
 last_login_at INTEGER NOT NULL
);
INSERT INTO transight_app_login_activity(user_id,last_login_at)
 SELECT user_id,MAX(created_at) FROM transight_auth_sessions GROUP BY user_id;

CREATE TRIGGER transight_app_account_operation_guard BEFORE INSERT ON transight_app_account_operations BEGIN
 SELECT CASE WHEN NEW.actor_id=NEW.target_id
 OR NOT EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=NEW.actor_id)
 OR EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=NEW.target_id)
 THEN RAISE(ABORT,'account_operation_forbidden') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=NEW.target_id AND status IN ('closing','closed'))
 THEN RAISE(ABORT,'account_closed') END;
 SELECT CASE WHEN NEW.expected_revision != COALESCE(
  (SELECT revision FROM transight_app_account_state WHERE user_id=NEW.target_id),0)
 THEN RAISE(ABORT,'account_revision_conflict') END;
 SELECT CASE WHEN NEW.action='reset_password' AND NOT EXISTS(
 SELECT 1 FROM transight_auth_users u JOIN transight_auth_accounts a ON a.user_id=u.id
 WHERE u.id=NEW.target_id AND u.username IS NOT NULL AND a.provider_id='credential')
 THEN RAISE(ABORT,'account_reset_unavailable') END;
END;
CREATE TRIGGER transight_app_account_operations_no_update BEFORE UPDATE ON transight_app_account_operations
 BEGIN SELECT RAISE(ABORT,'immutable account operation'); END;
CREATE TRIGGER transight_app_account_operations_no_delete BEFORE DELETE ON transight_app_account_operations
 BEGIN SELECT RAISE(ABORT,'immutable account operation'); END;

CREATE TRIGGER transight_app_active_session BEFORE INSERT ON transight_auth_sessions
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=NEW.user_id AND status!='active')
 BEGIN SELECT RAISE(ABORT,'account_inactive'); END;
CREATE TRIGGER transight_app_closed_user BEFORE UPDATE ON transight_auth_users
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=OLD.id AND status='closed')
 AND (NEW.username IS NOT NULL OR NEW.name!='已注销账号' OR NEW.email!=OLD.id||'@closed.transight.invalid'
  OR NEW.email_verified!=0 OR NEW.image IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;
CREATE TRIGGER transight_app_record_login AFTER INSERT ON transight_auth_sessions BEGIN
 INSERT INTO transight_app_login_activity(user_id,last_login_at) VALUES(NEW.user_id,NEW.created_at)
 ON CONFLICT(user_id) DO UPDATE SET last_login_at=MAX(last_login_at,excluded.last_login_at);
END;
CREATE TRIGGER transight_app_active_reservation BEFORE INSERT ON billing_reservations
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=NEW.owner_id AND status!='active')
 BEGIN SELECT RAISE(ABORT,'account_inactive'); END;
CREATE TRIGGER transight_app_closed_credit BEFORE INSERT ON billing_admin_operations
 WHEN (NEW.action='credit' AND EXISTS(SELECT 1 FROM transight_app_account_state
  WHERE user_id=NEW.target_id AND status IN ('closing','closed')))
 OR (NEW.action='approve' AND EXISTS(SELECT 1 FROM transight_app_account_state s JOIN billing_topups t ON t.owner_id=s.user_id
  WHERE t.id=NEW.target_id AND s.status IN ('closing','closed')))
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;
CREATE TRIGGER transight_app_closed_revoke BEFORE INSERT ON billing_admin_revocations
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=NEW.target_id AND status IN ('closing','closed'))
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;

-- In-flight authorized writes cannot recreate provider credentials after closure.
CREATE TRIGGER transight_app_closed_connection_insert BEFORE INSERT ON reading_ai_connections
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=substr(NEW.owner_id,11) AND substr(NEW.owner_id,1,10)='transight:' AND status IN ('closing','closed'))
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;
CREATE TRIGGER transight_app_closed_connection_update BEFORE UPDATE ON reading_ai_connections
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=substr(NEW.owner_id,11) AND substr(NEW.owner_id,1,10)='transight:' AND status IN ('closing','closed'))
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;
CREATE TRIGGER transight_app_closed_profile_insert BEFORE INSERT ON reading_ai_connection_profiles
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=substr(NEW.owner_id,11) AND substr(NEW.owner_id,1,10)='transight:' AND status IN ('closing','closed'))
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;
CREATE TRIGGER transight_app_closed_profile_update BEFORE UPDATE ON reading_ai_connection_profiles
 WHEN EXISTS(SELECT 1 FROM transight_app_account_state WHERE user_id=substr(NEW.owner_id,11) AND substr(NEW.owner_id,1,10)='transight:' AND status IN ('closing','closed'))
 BEGIN SELECT RAISE(ABORT,'account_closed'); END;

-- The existing reservation/ledger triggers still account for the final charge.
CREATE TRIGGER transight_app_finish_closure_after_settlement AFTER UPDATE OF status ON billing_reservations
 WHEN OLD.status='pending' AND NEW.status IN ('settled','released') BEGIN
 UPDATE transight_app_account_state SET status='closed',updated_at=NEW.updated_at
 WHERE user_id=NEW.owner_id AND status='closing'
 AND NOT EXISTS(SELECT 1 FROM billing_reservations WHERE owner_id=NEW.owner_id AND status='pending');
END;
CREATE TRIGGER transight_app_purge_closed_credentials AFTER UPDATE OF status ON transight_app_account_state
 WHEN OLD.status='closing' AND NEW.status='closed' BEGIN
 DELETE FROM transight_auth_verifications
 WHERE identifier IN(SELECT email FROM transight_auth_users WHERE id=NEW.user_id);
 DELETE FROM transight_auth_sessions WHERE user_id=NEW.user_id;
 DELETE FROM transight_auth_accounts WHERE user_id=NEW.user_id;
 DELETE FROM transight_app_login_activity WHERE user_id=NEW.user_id;
 DELETE FROM reading_ai_connections WHERE owner_id='transight:'||NEW.user_id;
 DELETE FROM reading_ai_connection_profiles WHERE owner_id='transight:'||NEW.user_id;
 UPDATE transight_auth_users
 SET name='已注销账号',email=NEW.user_id||'@closed.transight.invalid',email_verified=0,
     username=NULL,image=NULL,updated_at=NEW.updated_at
 WHERE id=NEW.user_id;
END;