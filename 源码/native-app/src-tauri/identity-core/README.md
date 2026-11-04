# Device identity core

**Unused experiment:** the active App runtime does not depend on this crate, register these commands or create this identity database. Original business accounts, roles and billing are handled by the standalone trusted service through `account-service`. This code is retained as development work, not as a replacement business administrator.

This crate is independent of Tauri so its SQLite and password behavior can be tested without a WebView. It has no network code, remote billing authority, generic frontend SQL API, or dependency on a `.wrangler` database.

The runtime takes the trusted `app_local_data_dir()` from the OS, creates it if absent and canonicalizes that root before appending `device-identity/identity.sqlite3`. This permits Android's legitimate `/data/user/0` root redirection; custom links below the canonical AppData root remain rejected. No root or database path is an IPC argument. An application ID and schema version identify the database; foreign or future databases are refused without resetting their contents. Initialization inserts one reserved device administrator and an initialization event in one SQLite transaction. A concurrent or repeated initialization cannot replace the password hash.

Passwords are 12–128 Unicode scalar values, at most 512 UTF-8 bytes, and are not trimmed. The reserved username is `3116776691`. Argon2id stores a salted PHC password hash. The Tauri command layer wraps transient password/confirmation strings in `Zeroizing`; no credentials are logged, returned to JavaScript, or saved in reading backups. Rust and WebView transient copies are not a claim of complete memory erasure.

Authentication lasts at most 15 minutes in Rust memory. The command captures a Rust-only authentication attempt before thread-pool/mutex queueing. Logout invalidates that attempt's generation, so both active and queued old requests cannot reopen the session; process restart starts locked. Five failed attempts block further attempts for 30 seconds within that process; restarting resets this throttle. This is a device management lock, not encryption of reading files or protection against an attacker who controls the OS or modifies the SQLite file.

Commands:

- `native_status()` returns `{initialized, authenticated, username, scope:"device", schemaVersion:1}`.
- `initialize_admin({username,password,confirmation})` creates the device identity once and unlocks it. A simultaneous logout can leave initialization successful but locked.
- `login_admin({username,password})` verifies the existing hash and unlocks the in-process session.
- `logout_admin()` invalidates the session.

Errors return `{code,message,retryAfterSeconds?}`; `message` is sanitized Chinese UI text. No SQLite query, file path, hash, or password is included. Future privileged device operations must call `require_authenticated()`; a renderer Boolean is never authority.

`build.rs` registers an application command manifest, `device-identity` grants only the four operations to the `main` window, and each command also checks the invoking window label and bundled/development URL. The frontend is not granted filesystem, shell, or SQL plugin permissions. No remote capability is declared.

Run the isolated tests with:

```powershell
cargo test --manifest-path native-app/src-tauri/Cargo.toml -p transight-native-identity
```

Tests cover restart/hash preservation, Unicode and confirmation validation, failed-password throttling and session expiry, two-connection concurrent creation, injected transaction rollback, refusal of foreign/future databases, canonical AppData path construction, and logout cancelling queued login/initialization. An additional Unix-only test verifies a legitimately redirected root is allowed while a redirected private child is refused; that symlink test does not execute on Windows. All credentials in tests are synthetic. Native GUI and Android package validation remain separate checks.
