# Source UI local-data portability verification

Command: `node scripts/test-source-local-data-portability.mjs` (from `native-app`). Result: PASS, eight checks, process exit 0.

The test creates its own local Vite server on an automatically allocated port, then closes it. It uses two new persistent Edge profiles under `test-results/source-local-data-portability/`; neither is a user profile. Shared production modules are bundled into a test-only fixture for synthetic seeding and assertions. Export and restore themselves run through the existing reader UI: More → 本机资料与备份 → 导出全部资料 / 导入资料包 → 恢复到浏览器.

Verified:

- Actual IndexedDB and OPFS retain original TXT/PDF bytes, book metadata, reading position, Chinese annotation, note with nested Blob attachment, and reusable AI preprocessing scenes after reload and browser process restart.
- Source UI exports a ZIP, restores it into a separate persistent profile and switches to a fresh workspace without changing that profile's existing library.
- Credentials are absent from restored data; a synthetic running preprocessing job is restored paused with connection, reserved budget and in-flight identity cleared.
- A malformed ZIP shows a visible error while retaining the active workspace and all previously restored content.
- A changed note in profile B survives process restart, then exports and restores through the original UI into profile A while A's original library remains unchanged.

Evidence: `test-results/source-local-data-portability/report.json`, `run.log`, `source-ui-exported.png`, and the two synthetic ZIP files. The report includes their SHA-256 digests and sizes. No business source or reader core changes were required.

Boundary: `showSaveFilePicker` is explicitly unavailable in this test so export covers the supported browser-download fallback. ZIP selection uses Playwright's HTML file chooser with synthetic files. This does not validate Windows native dialogs, installed R3 binaries, Android, real accounts, paid AI, payments or a real database. It does not build an EXE/APK, install SDKs, synchronize E:, or use real user data. Junction-backed dependencies require read access outside the sandbox; the test was run with the normal elevated-access review.
