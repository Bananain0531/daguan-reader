# Application updates

The settings page is `/settings/updates`. No checks or activation happen automatically. Configure server-side `APP_UPDATE_MANIFEST_URL`; external HTTPS origins must also appear in comma-separated `APP_UPDATE_ALLOWED_ORIGINS`. Redirects and credential-bearing URLs are rejected. No source configured is an explicit state, not a claim that the app is current.

Manifest example:
```json
{"version":"0.2.0","channel":"stable","minDataVersion":1,"maxDataVersion":1,"notes":"Release notes"}
```

Current release version/channel/data compatibility are in `lib/app-update/manifest.ts`; update these when releasing. Publish the matching web deployment before announcing it in the manifest. A manifest is a notification, not an executable payload. Activation refreshes the deployed web application and never marks a remote version as installed. No local user databases are deleted.

Service-worker installation no longer calls skipWaiting automatically. Explicit activation claims clients and the confirming tab reloads after controller change. Sensitive local operations should use `runUpdateSensitiveActivity`, which blocks activation across tabs through Web Locks. Browsers without Web Locks only have the in-tab guard and the explicit user confirmation; finish work in every tab first.

Native provider is intentionally null. Packaging must supply platform signature verification, trusted release endpoints, installation lifecycle and data compatibility checks; no arbitrary program downloader is provided.

Run `npm run test:app-update` for manifest checks and `npm run test:app-update-browser` against the local test server for UI states and cross-tab locking. The latter uses the existing Playwright / Edge installation. See project-b-handoff-20261103.md for actual checks and deployment limitations.
