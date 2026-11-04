# Native update source implementation — 2026-11-04

This change preserves the original reader UI and does not build EXE/APK, install an SDK, run an installer, deploy a service, or touch billing/database data.

## Signed package contract

Schema v1 remains compatible with release-page-only artifacts. Optional `downloadUrl` and `installerType` (`exe`, `msi`, `apk`) are covered by the same Ed25519 signed payload as SHA-256, exact byte length, version, app ID, channel and platform. A download URL must use HTTPS and the configured release origin; debug builds alone allow configured 127.0.0.1 HTTP fixtures. No redirect, credentials, query, fragment, proxy, cookies, renderer path, installer arguments or renderer URL are accepted. Windows and Android package extensions/types must match their explicit platform.

The existing checks retain expiry, app/channel/data/platform binding and persistent highest accepted version protection. Download checks and final activation recheck the current candidate and trust record. Native transfer locking serializes candidate invalidation and installation. A new check invalidates an older ready package. Active downloads and completed handoffs prevent replacement.

## Commands and save barrier

- `native_update_download(checkToken)` returns `{transferId,state,received,total,errorCode}` and starts one native task.
- `native_update_download_status(transferId)` polls the same fields. `ready` means exact size and SHA-256 passed; local paths are never returned.
- `native_update_cancel(transferId)` requests cancellation and drops ready files/challenges. Headers and chunks observe cancellation in 100 ms intervals; the same pinned headers future is retained. A new download is blocked until the old native task drops its partial file and releases its active slot.
- `native_update_prepare_install(transferId)` returns a random `saveBarrierToken` valid for 60 seconds and tied to that transfer. The UI must freeze editing, actually flush existing reader save barriers, then send an explicit installation confirmation.
- `native_update_install(transferId,confirmed,saved,saveBarrierToken)` consumes the challenge once, rechecks candidate/trust/expiry and hashes the retained file plus its pathname before handing it to the platform.
- `native_update_cancel_prepare(transferId,saveBarrierToken)` invalidates an abandoned save attempt.

The handshake prevents stale or wrong-transfer acknowledgements; a renderer `saved` value is not a cryptographic proof of storage completion. Correctness also depends on the UI's real save barrier integration. Installation failures retain the application and require a new save challenge to retry.

## Windows

Verified files use native-generated private cache names. After writing, the writable handle is closed and a read-only handle opened with FILE_SHARE_READ, denying write and delete sharing through launch. Unit tests verify write/delete denial. EXE uses the restricted Win32 `ShellExecuteExW` open operation with no extra arguments, allowing its signed executable manifest to trigger the Windows UAC flow. MSI uses `GetSystemDirectoryW` to resolve the system `msiexec.exe /i "<verified-path>" /norestart`, preserving system UI. No command interpreter, environment-selected executable or renderer arguments are used. Handoff closes its returned process handle, balances successful COM initialization, and keeps the app open on errors or UAC cancellation (1223). The pure launch-plan unit test never invokes the Windows handoff API. After successful process handoff the package is retained and the app exits; the UI must already have saved and frozen editing. `handed_to_system` never means installation succeeded.

Only native-generated package files older than seven days are eligible for best-effort cleanup during a later download. The code does not remove package files immediately after launch because Windows Installer may not yet have opened them.

## Android source boundary

The new `update-installer` Tauri plugin has no renderer command permission. Rust invokes its mobile bridge after the save/verification gates and passes the signed expected hash, size and version directly. Kotlin restricts input to the native app-data `update-trust/packages` directory, copies into a dedicated private cache, recomputes exact length/SHA-256, parses the APK, checks package ID, exact signed versionName, increasing versionCode, and equality with the currently installed signing certificate set. Certificate rotation is conservatively rejected. Unknown-source install capability must already be granted by the user in Android Settings.

A custom FileProvider exposes only `cache/transight-verified-updates/` through a content URI and temporary read grant. Installation uses Android's system confirmation activity. Tauri's activity-result callback rejects cancellation/failure, cleans the copied APK and lets Rust retain `ready` so a new save/confirmation attempt can retry. A successful result still reports only system handoff; the next process must establish its actual running version. Old copied APKs are cleaned on later attempts after seven days.

Android Rust target, Kotlin/Gradle and device/system installer behavior have **not** been compiled or device-validated. No Android SDK was installed. Desktop `cargo check` does not validate Android-specific branches. Windows installer execution/elevation/actual replacement have also **not** been exercised.

## Verification

`cargo check --offline --manifest-path native-app/src-tauri/Cargo.toml` passed using the existing Windows GNU toolchain. The update-service suite passes 19 tests with temporary local HTTP fixtures and mock callbacks only. Coverage includes signed Node-to-Rust compatibility and tampering, wrong signature, downgrade, expiry, redirect, length/hash failures, cancelled/stalled headers cleanup and bounded restart, one active download, stale candidates/challenges, cache substitution, Windows file locks, check/install ordering, and mocked installer/UAC cancellation with safe retry. An additional desktop unit test validates the fixed Windows launch plan with Unicode/spaces without launching it. Initial sandboxed localhost tests could not connect; the same offline fixture suite passed when authorized outside that network restriction. No real installer was executed.

Logs: `verification/native-updates-20261104/cargo-check.log`, `cargo-test.log`. Rustfmt is absent from the existing toolchain; no component was installed.

## Primary references

- Tauri mobile plugin registration and callbacks: https://v2.tauri.app/develop/plugins/develop-mobile/
- Tauri updater lifecycle: https://v2.tauri.app/plugin/updater/
- Tauri Windows handoff implementation: https://github.com/tauri-apps/plugins-workspace/blob/v2/plugins/updater/src/updater.rs
- Android package identity, signatures and install capability: https://developer.android.com/reference/android/content/pm/PackageManager
- Android FileProvider subclass and URI grants: https://developer.android.com/reference/androidx/core/content/FileProvider
- Windows Installer standard arguments: https://learn.microsoft.com/en-us/windows/win32/msi/standard-installer-command-line-options

- Win32 ShellExecuteExW/COM/error contract: https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shellexecuteexw
