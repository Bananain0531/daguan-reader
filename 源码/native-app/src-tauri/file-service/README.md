# Native backup file boundary

This crate supplies file selection and byte transfer only. The original reader's
ZIP v1/v2/v3 archive validation, sensitive-record exclusions and restore-to-new-
workspace policy remain in `reader-source/lib/local-data`.

Integration requires the official dialog 2.8.4 and fs 2.7.1 plugins, a managed
`FileService::new(app_private_cache)` instance, and the seven `native_files_*`
commands. Register `installNativeFiles()` before rendering the reader. Do not
grant renderer permissions for the plugins' generic path-based filesystem APIs.
Every custom command verifies the main bundled window (or the debug loopback
development origin). No command accepts or returns a path or content URI.

Save protocol: the system dialog selects a **new** ZIP filename; the renderer
receives an opaque ID. Writes are sequential, at most 256 KiB each, and checked
against an explicit offset and a 32 GiB transfer ceiling. Finish checks expected
byte count, the renderer's incremental SHA256, and a fresh hash of the staged
file. Windows stages in the selected directory, closes the stage and uses an
atomic no-replace rename, then reads the saved file back for verification.
Existing files, links and reparse paths are rejected; an old backup is never
truncated. Failure/abort drops the stage; at most two write handles may coexist.

Imports use the system multi-select dialog, at most 128 ZIPs and 32 GiB total.
Rust copies each selected source into a private immutable snapshot; the renderer
can read bounded ranges using its ID. `native-files.ts` stages those ranges into
OPFS File snapshots, retaining compatibility with the older JSZip readers. When
OPFS does not support writable files, memory materialization is capped at 192
MiB for the entire selection. Import handles and OPFS staging are released after
selection failure, cancellation, restore completion or unmount. Each transferred
file is checked against the Rust snapshot's SHA256.

Android uses the official fs plugin to open the system-selected content URI,
instead of treating it as an ordinary path. Generation finishes in an App
scratch file before document bytes are written. The document is flushed, closed,
reopened and hashed before success is returned. A document provider cannot be
promised an atomic replacement; a failed provider write may leave a newly created
empty/partial document that the user can remove. Android code is implemented but
has not been built or device-tested in this environment. Windows core tests do
not constitute system-dialog or Android acceptance.

Validation:

- `cargo test -p transight-file-service --lib`: synthetic temporary files only;
  chunk ordering/limits, byte/hash preservation, old-file conflict/race, cancel,
  damaged staging and import snapshot/range/release checks.
- `node scripts/test-native-files.mjs`: renderer IPC mock with real isolated
  files and the original ZIP codec; distinct from native dialog acceptance.
- Windows GNU bare unit-test executables need Common-Controls v6 because rfd
  imports `TaskDialogIndirect`; the crate build script embeds that activation
  manifest using the toolchain's existing `windres`. This changes no system DLL,
  registry value or installation.
