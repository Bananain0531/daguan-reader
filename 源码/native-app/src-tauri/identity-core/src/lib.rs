//! Device-only identity: no cloud roles, payment authority, or generic SQL API.
//! The path is selected by the native runtime, never supplied by the renderer.

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand_core::{OsRng, RngCore};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{atomic::{AtomicU64, Ordering}, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use zeroize::Zeroizing;

pub const ADMIN_USERNAME: &str = "3116776691";
const APPLICATION_ID: i64 = 0x54534944; // TSID, distinct from reader/D1 databases.
const SCHEMA_VERSION: i64 = 1;
const SESSION_LIFETIME: Duration = Duration::from_secs(15 * 60);
const MAX_FAILURES: u32 = 5;
const LOCKOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdentityStatus {
    pub initialized: bool,
    pub authenticated: bool,
    pub username: Option<String>,
    pub scope: &'static str,
    pub schema_version: u32,
}

/// Sanitized messages only. Underlying SQLite/hash errors never cross IPC.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdentityError {
    pub code: &'static str,
    pub message: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
}

impl IdentityError {
    fn new(code: &'static str, message: &'static str) -> Self {
        Self { code, message, retry_after_seconds: None }
    }

    pub fn internal() -> Self {
        Self::new("storage_unavailable", "本机账号操作未完成，请检查应用数据目录后重试。")
    }

    pub fn forbidden() -> Self {
        Self::new("forbidden", "此窗口不能操作本机管理员账号。")
    }

    fn already_initialized() -> Self {
        Self::new("already_initialized", "此设备已经设置管理员，请使用原密码登录。")
    }

    fn incorrect_credentials() -> Self {
        Self::new("incorrect_credentials", "管理员账号或密码不正确。")
    }
}

impl std::fmt::Display for IdentityError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.message)
    }
}

impl std::error::Error for IdentityError {}

#[derive(Default)]
struct Throttle {
    failures: u32,
    blocked_until: Option<Instant>,
}

impl Throttle {
    fn check(&mut self) -> Result<(), IdentityError> {
        if let Some(until) = self.blocked_until {
            if let Some(remaining) = until.checked_duration_since(Instant::now()) {
                return Err(IdentityError {
                    code: "rate_limited",
                    message: "密码错误次数较多，请稍后重试。",
                    retry_after_seconds: Some(remaining.as_secs().saturating_add(1)),
                });
            }
            self.failures = 0;
            self.blocked_until = None;
        }
        Ok(())
    }

    fn fail(&mut self) {
        self.failures = self.failures.saturating_add(1);
        if self.failures >= MAX_FAILURES {
            self.blocked_until = Some(Instant::now() + LOCKOUT);
        }
    }
}

pub struct NativeIdentity {
    connection: Mutex<Connection>,
    /// Serializes expensive auth operations and prevents concurrent guessing
    /// from bypassing the in-process rate limit or exhausting memory.
    auth_operation: Mutex<()>,
    authenticated_at: Mutex<Option<Instant>>,
    session_generation: AtomicU64,
    throttle: Mutex<Throttle>,
}

/// Captured when the native IPC request arrives, before thread-pool or mutex
/// queueing. Not serializable and never accepted from the renderer.
pub struct AuthenticationAttempt {
    generation: u64,
}

fn storage_error<T>(_: T) -> IdentityError { IdentityError::internal() }

fn password_is_valid(password: &str) -> bool {
    // Count Unicode scalar values in both layers; never trim passwords.
    let length = password.chars().count();
    (12..=128).contains(&length) && password.len() <= 512 && !password.contains('\0')
}

fn milliseconds() -> Result<i64, IdentityError> {
    let value = SystemTime::now().duration_since(UNIX_EPOCH).map_err(storage_error)?.as_millis();
    i64::try_from(value).map_err(storage_error)
}

fn random_id() -> String {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn reject_redirected(path: &Path) -> Result<(), IdentityError> {
    // Refuse redirected existing components, including Windows junctions.
    for component in path.ancestors() {
        match fs::symlink_metadata(component) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() {
                    return Err(IdentityError::new("unsafe_data_path", "应用数据目录不能使用重定向链接。"));
                }
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if metadata.file_attributes() & 0x400 != 0 {
                        return Err(IdentityError::new("unsafe_data_path", "应用数据目录不能使用重定向链接。"));
                    }
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(storage_error(error)),
        }
    }
    Ok(())
}

fn open_private_file(path: &Path) -> Result<(), IdentityError> {
    if !path.is_absolute() { return Err(IdentityError::internal()); }
    reject_redirected(path)?;
    let parent = path.parent().ok_or_else(IdentityError::internal)?;
    fs::create_dir_all(parent).map_err(storage_error)?;
    reject_redirected(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).map_err(storage_error)?;
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(path) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            if !fs::metadata(path).map_err(storage_error)?.is_file() {
                return Err(IdentityError::internal());
            }
            Ok(())
        }
        Err(error) => Err(storage_error(error)),
    }
}

/// Resolve only the trusted AppData root supplied by the native OS API.
/// Android may legitimately expose this root through /data/user/0 -> /data/data.
/// Callers must never take this root from renderer input. The device-identity
/// child is appended *after* canonicalization so custom links below the app
/// root are still refused by `open_private_file`.
pub fn identity_path_in_app_root(app_root: &Path) -> Result<PathBuf, IdentityError> {
    if !app_root.is_absolute() { return Err(IdentityError::internal()); }
    fs::create_dir_all(app_root).map_err(storage_error)?;
    let trusted_root = fs::canonicalize(app_root).map_err(storage_error)?;
    Ok(trusted_root.join("device-identity").join("identity.sqlite3"))
}

impl NativeIdentity {
    pub fn open(path: PathBuf) -> Result<Self, IdentityError> {
        open_private_file(&path)?;
        let mut connection = Connection::open(path).map_err(storage_error)?;
        connection.busy_timeout(Duration::from_secs(5)).map_err(storage_error)?;
        connection.execute_batch("PRAGMA foreign_keys=ON;").map_err(storage_error)?;
        {
            let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage_error)?;
            let app_id: i64 = transaction.query_row("PRAGMA application_id", [], |row| row.get(0)).map_err(storage_error)?;
            let version: i64 = transaction.query_row("PRAGMA user_version", [], |row| row.get(0)).map_err(storage_error)?;
            let count: i64 = transaction.query_row("SELECT count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'", [], |row| row.get(0)).map_err(storage_error)?;
            if app_id == 0 && version == 0 && count == 0 {
                transaction.execute_batch(
                    "CREATE TABLE device_admin (
                      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                      id TEXT NOT NULL UNIQUE,
                      username TEXT NOT NULL UNIQUE CHECK(username='3116776691'),
                      password_hash TEXT NOT NULL,
                      created_at INTEGER NOT NULL
                    );
                    CREATE TABLE device_identity_events (
                      id INTEGER PRIMARY KEY AUTOINCREMENT,
                      kind TEXT NOT NULL CHECK(kind='initialized'),
                      admin_id TEXT NOT NULL REFERENCES device_admin(id),
                      created_at INTEGER NOT NULL
                    );"
                ).map_err(storage_error)?;
                transaction.pragma_update(None, "application_id", APPLICATION_ID).map_err(storage_error)?;
                transaction.pragma_update(None, "user_version", SCHEMA_VERSION).map_err(storage_error)?;
            } else if app_id != APPLICATION_ID || version != SCHEMA_VERSION {
                return Err(IdentityError::new("incompatible_database", "本机账号资料版本不匹配，原文件已保留。"));
            }
            // Validate expected schema without exposing credentials to UI.
            transaction.prepare("SELECT singleton,id,username,password_hash,created_at FROM device_admin LIMIT 0").map_err(storage_error)?;
            transaction.commit().map_err(storage_error)?;
        }
        connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;").map_err(storage_error)?;
        Ok(Self {
            connection: Mutex::new(connection),
            auth_operation: Mutex::new(()),
            authenticated_at: Mutex::new(None),
            session_generation: AtomicU64::new(0),
            throttle: Mutex::new(Throttle::default()),
        })
    }

    pub fn status(&self) -> Result<IdentityStatus, IdentityError> {
        let initialized: bool = self.connection.lock().map_err(storage_error)?
            .query_row("SELECT EXISTS(SELECT 1 FROM device_admin WHERE singleton=1)", [], |row| row.get(0))
            .map_err(storage_error)?;
        let mut session = self.authenticated_at.lock().map_err(storage_error)?;
        if session.as_ref().is_some_and(|at| at.elapsed() >= SESSION_LIFETIME) { *session = None; }
        Ok(IdentityStatus {
            initialized,
            authenticated: initialized && session.is_some(),
            username: initialized.then(|| ADMIN_USERNAME.to_owned()),
            scope: "device",
            schema_version: SCHEMA_VERSION as u32,
        })
    }

    pub fn initialize(&self, username: &str, password: &str, confirmation: &str) -> Result<IdentityStatus, IdentityError> {
        self.initialize_with_attempt(self.begin_authentication(), username, password, confirmation)
    }

    pub fn begin_authentication(&self) -> AuthenticationAttempt {
        AuthenticationAttempt { generation: self.session_generation.load(Ordering::SeqCst) }
    }

    fn ensure_attempt_is_current(&self, generation: u64) -> Result<(), IdentityError> {
        if self.session_generation.load(Ordering::SeqCst) != generation {
            return Err(IdentityError::new("authentication_cancelled", "登录已取消，请重新登录。"));
        }
        Ok(())
    }

    pub fn initialize_with_attempt(&self, attempt: AuthenticationAttempt, username: &str, password: &str, confirmation: &str) -> Result<IdentityStatus, IdentityError> {
        // The generation was captured before waiting for auth_operation.
        let generation = attempt.generation;
        let _operation = self.auth_operation.lock().map_err(storage_error)?;
        self.ensure_attempt_is_current(generation)?;
        if username != ADMIN_USERNAME {
            return Err(IdentityError::new("invalid_username", "本机管理员账号固定为 3116776691。"));
        }
        if !password_is_valid(password) {
            return Err(IdentityError::new("invalid_password", "密码需要 12–128 个字符，且不能包含空字符。"));
        }
        if password != confirmation {
            return Err(IdentityError::new("passwords_differ", "两次输入的密码不一致。"));
        }
        if self.status()?.initialized { return Err(IdentityError::already_initialized()); }
        let salt = SaltString::generate(&mut OsRng);
        let hash = Zeroizing::new(Argon2::default().hash_password(password.as_bytes(), &salt).map_err(storage_error)?.to_string());
        self.ensure_attempt_is_current(generation)?;
        {
            let mut connection = self.connection.lock().map_err(storage_error)?;
            let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage_error)?;
            let exists: bool = transaction.query_row("SELECT EXISTS(SELECT 1 FROM device_admin WHERE singleton=1)", [], |row| row.get(0)).map_err(storage_error)?;
            if exists { return Err(IdentityError::already_initialized()); }
            let id = random_id();
            let now = milliseconds()?;
            transaction.execute("INSERT INTO device_admin(singleton,id,username,password_hash,created_at) VALUES(1,?,?,?,?)", params![id, username, hash.as_str(), now]).map_err(storage_error)?;
            transaction.execute("INSERT INTO device_identity_events(kind,admin_id,created_at) VALUES('initialized',?,?)", params![id, now]).map_err(storage_error)?;
            transaction.commit().map_err(storage_error)?;
        }
        {
            let mut session = self.authenticated_at.lock().map_err(storage_error)?;
            if self.session_generation.load(Ordering::SeqCst) == generation {
                *session = Some(Instant::now());
            }
        }
        self.status()
    }

    pub fn login(&self, username: &str, password: &str) -> Result<IdentityStatus, IdentityError> {
        self.login_with_attempt(self.begin_authentication(), username, password)
    }

    pub fn login_with_attempt(&self, attempt: AuthenticationAttempt, username: &str, password: &str) -> Result<IdentityStatus, IdentityError> {
        let generation = attempt.generation;
        let _operation = self.auth_operation.lock().map_err(storage_error)?;
        self.ensure_attempt_is_current(generation)?;
        self.throttle.lock().map_err(storage_error)?.check()?;
        let hash: Option<String> = self.connection.lock().map_err(storage_error)?
            .query_row("SELECT password_hash FROM device_admin WHERE singleton=1", [], |row| row.get(0))
            .optional().map_err(storage_error)?;
        let hash = Zeroizing::new(hash.ok_or_else(|| IdentityError::new("not_initialized", "请先设置此设备的管理员密码。"))?);
        let valid = username == ADMIN_USERNAME && password_is_valid(password)
            && PasswordHash::new(hash.as_str()).ok().is_some_and(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok());
        if !valid {
            self.throttle.lock().map_err(storage_error)?.fail();
            return Err(IdentityError::incorrect_credentials());
        }
        *self.throttle.lock().map_err(storage_error)? = Throttle::default();
        {
            let mut session = self.authenticated_at.lock().map_err(storage_error)?;
            if self.session_generation.load(Ordering::SeqCst) != generation {
                return Err(IdentityError::new("authentication_cancelled", "登录已取消，请重新登录。"));
            }
            *session = Some(Instant::now());
        }
        self.status()
    }

    pub fn logout(&self) -> Result<IdentityStatus, IdentityError> {
        {
            let mut session = self.authenticated_at.lock().map_err(storage_error)?;
            self.session_generation.fetch_add(1, Ordering::SeqCst);
            *session = None;
        }
        self.status()
    }

    /// All future device-administration commands must call this method.
    pub fn require_authenticated(&self) -> Result<(), IdentityError> {
        if !self.status()?.authenticated {
            return Err(IdentityError::new("authentication_required", "请先登录本机管理员账号。"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};
    use tempfile::TempDir;

    const TEST_PASSWORD: &str = "synthetic-device-password-2026";

    fn fixture() -> (TempDir, PathBuf, NativeIdentity) {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("identity.sqlite3");
        let identity = NativeIdentity::open(path.clone()).unwrap();
        (directory, path, identity)
    }

    #[test]
    fn initialize_restart_login_and_logout_preserve_hash() {
        let (_directory, path, identity) = fixture();
        assert!(!identity.status().unwrap().initialized);
        assert_eq!(identity.require_authenticated().unwrap_err().code, "authentication_required");
        let state = identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD).unwrap();
        assert!(state.initialized && state.authenticated);
        assert_eq!(state.scope, "device");
        let before: String = identity.connection.lock().unwrap().query_row("SELECT password_hash FROM device_admin", [], |row| row.get(0)).unwrap();
        assert!(before.starts_with("$argon2id$"));
        assert_ne!(before, TEST_PASSWORD);
        drop(identity);
        let reopened = NativeIdentity::open(path).unwrap();
        assert!(reopened.status().unwrap().initialized);
        assert!(!reopened.status().unwrap().authenticated);
        assert_eq!(reopened.initialize(ADMIN_USERNAME, "different-test-password", "different-test-password").unwrap_err().code, "already_initialized");
        let after: String = reopened.connection.lock().unwrap().query_row("SELECT password_hash FROM device_admin", [], |row| row.get(0)).unwrap();
        assert_eq!(before, after);
        assert!(reopened.login(ADMIN_USERNAME, TEST_PASSWORD).unwrap().authenticated);
        assert!(reopened.require_authenticated().is_ok());
        assert!(!reopened.logout().unwrap().authenticated);
        assert!(reopened.require_authenticated().is_err());
    }

    #[test]
    fn validates_unicode_confirmation_and_reserved_username() {
        let (_directory, _path, identity) = fixture();
        assert_eq!(identity.initialize("someone_else", TEST_PASSWORD, TEST_PASSWORD).unwrap_err().code, "invalid_username");
        assert_eq!(identity.initialize(ADMIN_USERNAME, "short", "short").unwrap_err().code, "invalid_password");
        assert_eq!(identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, "different").unwrap_err().code, "passwords_differ");
        assert!(!identity.status().unwrap().initialized);
        let unicode = "密🔒码😊测📖试🌱文🚀字🦊";
        assert_eq!(unicode.chars().count(), 12);
        assert!(identity.initialize(ADMIN_USERNAME, unicode, unicode).unwrap().authenticated);
        identity.logout().unwrap();
        assert!(identity.login(ADMIN_USERNAME, unicode).unwrap().authenticated);
    }

    #[test]
    fn wrong_password_is_throttled_and_session_expires() {
        let (_directory, _path, identity) = fixture();
        identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD).unwrap();
        identity.logout().unwrap();
        for _ in 0..MAX_FAILURES {
            assert_eq!(identity.login(ADMIN_USERNAME, "wrong-synthetic-password").unwrap_err().code, "incorrect_credentials");
        }
        let denied = identity.login(ADMIN_USERNAME, TEST_PASSWORD).unwrap_err();
        assert_eq!(denied.code, "rate_limited");
        assert!(denied.retry_after_seconds.unwrap() <= 31);
        identity.throttle.lock().unwrap().blocked_until = Some(Instant::now() - Duration::from_secs(1));
        assert!(identity.login(ADMIN_USERNAME, TEST_PASSWORD).unwrap().authenticated);
        *identity.authenticated_at.lock().unwrap() = Some(Instant::now() - SESSION_LIFETIME - Duration::from_secs(1));
        assert!(!identity.status().unwrap().authenticated);
    }

    #[test]
    fn concurrent_initialization_has_one_complete_winner() {
        let (_directory, path, first) = fixture();
        let second = NativeIdentity::open(path.clone()).unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let mut threads = Vec::new();
        for identity in [first, second] {
            let barrier = Arc::clone(&barrier);
            threads.push(std::thread::spawn(move || {
                barrier.wait();
                identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD)
            }));
        }
        let results: Vec<_> = threads.into_iter().map(|thread| thread.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(results.iter().filter(|result| result.as_ref().is_err_and(|error| error.code == "already_initialized")).count(), 1);
        let connection = Connection::open(path).unwrap();
        assert_eq!(connection.query_row::<i64, _, _>("SELECT count(*) FROM device_admin", [], |row| row.get(0)).unwrap(), 1);
        assert_eq!(connection.query_row::<i64, _, _>("SELECT count(*) FROM device_identity_events", [], |row| row.get(0)).unwrap(), 1);
        assert_eq!(connection.query_row::<String, _, _>("PRAGMA integrity_check", [], |row| row.get(0)).unwrap(), "ok");
    }

    #[test]
    fn transaction_failure_does_not_leave_partial_administrator() {
        let (_directory, _path, identity) = fixture();
        identity.connection.lock().unwrap().execute_batch("CREATE TRIGGER reject_init BEFORE INSERT ON device_identity_events BEGIN SELECT RAISE(ABORT,'synthetic injected failure'); END;").unwrap();
        assert_eq!(identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD).unwrap_err().code, "storage_unavailable");
        assert!(!identity.status().unwrap().initialized);
        identity.connection.lock().unwrap().execute_batch("DROP TRIGGER reject_init").unwrap();
        assert!(identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD).unwrap().authenticated);
    }

    #[test]
    fn refuses_foreign_and_future_databases_without_resetting_them() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("foreign.sqlite3");
        let connection = Connection::open(&path).unwrap();
        connection.execute_batch("CREATE TABLE user_data(value TEXT); INSERT INTO user_data VALUES('preserve me');").unwrap();
        drop(connection);
        assert_eq!(NativeIdentity::open(path.clone()).err().unwrap().code, "incompatible_database");
        let connection = Connection::open(&path).unwrap();
        assert_eq!(connection.query_row::<String, _, _>("SELECT value FROM user_data", [], |row| row.get(0)).unwrap(), "preserve me");
        drop(connection);
        let (_directory, future, identity) = fixture();
        identity.connection.lock().unwrap().pragma_update(None, "user_version", 2).unwrap();
        drop(identity);
        assert_eq!(NativeIdentity::open(future).err().unwrap().code, "incompatible_database");
    }

    #[test]
    fn app_root_is_created_and_resolved_before_private_child_is_appended() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("new-app-data").join(".");
        let path = identity_path_in_app_root(&root).unwrap();
        assert_eq!(path, fs::canonicalize(&root).unwrap().join("device-identity").join("identity.sqlite3"));
        assert!(!path.exists());
        let identity = NativeIdentity::open(path.clone()).unwrap();
        assert!(path.is_file());
        assert!(!identity.status().unwrap().initialized);
    }

    #[test]
    fn logout_cancels_old_login_queued_behind_another_auth_operation() {
        let (_directory, _path, identity) = fixture();
        identity.initialize(ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD).unwrap();
        identity.logout().unwrap();
        let identity = Arc::new(identity);
        let occupied = identity.auth_operation.lock().unwrap();
        let queued_attempt = identity.begin_authentication();
        let worker_identity = Arc::clone(&identity);
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            worker_identity.login_with_attempt(queued_attempt, ADMIN_USERNAME, TEST_PASSWORD)
        });
        started_rx.recv().unwrap();
        identity.logout().unwrap();
        drop(occupied);
        assert_eq!(worker.join().unwrap().unwrap_err().code, "authentication_cancelled");
        assert!(!identity.status().unwrap().authenticated);
        // A new request captured after logout remains usable.
        assert!(identity.login(ADMIN_USERNAME, TEST_PASSWORD).unwrap().authenticated);
    }

    #[test]
    fn logout_cancels_queued_initialization_without_creating_an_account() {
        let (_directory, _path, identity) = fixture();
        let identity = Arc::new(identity);
        let occupied = identity.auth_operation.lock().unwrap();
        let queued_attempt = identity.begin_authentication();
        let worker_identity = Arc::clone(&identity);
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let worker = std::thread::spawn(move || {
            started_tx.send(()).unwrap();
            worker_identity.initialize_with_attempt(queued_attempt, ADMIN_USERNAME, TEST_PASSWORD, TEST_PASSWORD)
        });
        started_rx.recv().unwrap();
        identity.logout().unwrap();
        drop(occupied);
        assert_eq!(worker.join().unwrap().unwrap_err().code, "authentication_cancelled");
        assert!(!identity.status().unwrap().initialized);
    }

    #[cfg(unix)]
    #[test]
    fn redirected_os_root_works_but_linked_identity_child_is_rejected() {
        use std::os::unix::fs::symlink;
        let directory = tempfile::tempdir().unwrap();
        let real_root = directory.path().join("physical-app-data");
        let logical_root = directory.path().join("os-app-data-link");
        fs::create_dir_all(&real_root).unwrap();
        symlink(&real_root, &logical_root).unwrap();
        let path = identity_path_in_app_root(&logical_root).unwrap();
        assert!(path.starts_with(fs::canonicalize(&real_root).unwrap()));
        let identity = NativeIdentity::open(path.clone()).unwrap();
        assert!(!identity.status().unwrap().initialized);
        drop(identity);
        // A fresh AppData root whose private child is a custom link must fail.
        let other_root = directory.path().join("other-app-data");
        let external = directory.path().join("outside-private-directory");
        fs::create_dir_all(&other_root).unwrap();
        fs::create_dir_all(&external).unwrap();
        symlink(&external, other_root.join("device-identity")).unwrap();
        let redirected_child = identity_path_in_app_root(&other_root).unwrap();
        assert_eq!(NativeIdentity::open(redirected_child).err().unwrap().code, "unsafe_data_path");
        assert!(!external.join("identity.sqlite3").exists());
    }
}
