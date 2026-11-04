# Native signed release notices

This module checks a signed release notice and, after explicit confirmation, returns its trusted release-page URL to the native host. It does not download or verify an installer and cannot install or execute an update. The original Web manifest route is unchanged.

Root integration:

- Construct `RunningRelease` from the actual Tauri package version, identifier and compiled OS/architecture, plus the selected channel and readable data version.
- Construct `UpdateService::new(running, manifest_url, public_key_base64, release_origin, native_app_data_dir, debug_loopback)`.
- The three public build settings are `TRANSIGHT_UPDATE_MANIFEST_URL`, `TRANSIGHT_UPDATE_PUBLIC_KEY` and `TRANSIGHT_UPDATE_RELEASE_ORIGIN`. All are required together; no publishing private key belongs in these settings or in the App.
- An unconfigured instance performs no network request and creates no trust-state directory. A partially configured or invalid instance returns an error; the host may keep updates disabled without stopping local reading.
- Restrict `native_update_status`, `native_update_check` and `native_update_open_release` to the bundled `main` window with AppManifest permissions and host URL checks.
- `native_update_open_release({checkToken, confirmed})` calls `confirmed_release_url()` and opens only its returned URL using the native OS opener. It must not accept an arbitrary renderer URL or grant generic opener permissions to the renderer.
- UI: `src/update-panel.tsx` exports `NativeUpdatePanel`; its check button is explicit, and its release-page button requires user confirmation.

Production URLs require HTTPS, no credentials, query or fragment. Redirects are rejected. A debug build can explicitly allow `http://127.0.0.1:<port>` for synthetic testing only. The check client has no account cookie jar or authorization headers.

The JSON envelope is:

```json
{"schemaVersion":1,"payload":"BASE64_OF_EXACT_UTF8_JSON_BYTES","signature":"BASE64_OF_64_BYTE_ED25519_SIGNATURE"}
```

The pinned public key is the Base64 encoding of the raw 32-byte Ed25519 verifying key. Signature verification covers the exact decoded payload bytes; the parser does not reserialize JSON before verification.

Payload example (placeholders, not a real published release):

```json
{
  "schemaVersion": 1,
  "appId": "com.transight.reader.app",
  "version": "0.2.0",
  "channel": "stable",
  "notes": "Release notes",
  "minDataVersion": 1,
  "maxDataVersion": 1,
  "publishedAt": 1793664000,
  "expiresAt": 1793750400,
  "platforms": {
    "windows-x86_64": {
      "releasePageUrl": "https://releases.example.invalid/transight/windows",
      "fileName": "Transight-0.2.0.exe",
      "sha256": "64_HEXADECIMAL_CHARACTERS",
      "sizeBytes": 1234567
    },
    "android-aarch64": {
      "releasePageUrl": "https://releases.example.invalid/transight/android",
      "fileName": "Transight-0.2.0.apk",
      "sha256": "64_HEXADECIMAL_CHARACTERS",
      "sizeBytes": 2345678
    }
  }
}
```

The payload binds app identifier, platform, channel, strict semantic version and data compatibility. Validity is limited to 31 days; expired/future notices fail closed. A verified, compatible upgrade is recorded in a private monotonic trust file using an interprocess lock and atomic replacement. Lower installed or previously verified versions are refused. A fresh check invalidates the previous open token; accepted tokens expire after ten minutes or the signed notice expiry. Corrupt state or a changed signing key/channel is not silently reset.

The signed installer filename, size and SHA-256 are publisher declarations only: `packageVerified` and `installationSupported` remain false. Real Windows signing, Android APK signing, installer verification, publisher key management/rotation and an actual release endpoint remain release prerequisites.

Tests use ephemeral signing keys, temporary trust files and loopback servers. `fixtures/signed-update-fixture.mjs` exports `startSignedUpdateFixture()` for installed-WebView tests; its private key stays in process memory, and its release page has no installer. Never embed its test public key or loopback address into a production build.
