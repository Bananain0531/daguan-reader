# Original AI settings route audit

R3 implementation adds only the original methods missing from the native transport:

| Method/path | Existing UI action | Body |
|---|---|---|
| GET `/api/analysis/provider` | Read active connection and saved profiles | None |
| PATCH `/api/analysis/provider` | Save vendor profile without activating | JSON object, max 8,000 UTF-8 bytes |
| PUT `/api/analysis/provider` | Activate selected connection | Same original JSON limit |
| POST `/api/analysis/provider` | `test=connection`, `search` or `vision` | Same original JSON limit; original server validates schema/test selector |
| DELETE `/api/analysis/provider` | Restore platform connection | None |
| DELETE `/api/analysis/provider?scope=all` | Clear all saved connections | None |

The query exception is literal and method-specific. Alternate case/order/encoding, extra query keys, arbitrary test subpaths, GET/DELETE bodies and every other provider URL remain rejected. Native requests retain the fixed compiled service origin, original process cookie jar, cancellation/generation semantics, TLS validation and no-redirect/no-retry policy. No renderer-provided HTTP headers, owner, key-storage authority, price or usage is trusted. The API-key input is forwarded as the original encrypted-server-settings payload, not as a native vendor destination or authorization header.

Source checks: `components/ai-connection-settings.tsx`, `lib/local-assist/connection.ts`, and `app/api/analysis/provider/route.ts`. The server's public connection/profile mapping is `publicCustom` in `lib/ai-connection-config.ts`: it returns configuration metadata/`hasKey`, not a key or encrypted key. No legitimate response fields were removed in this bridge.

Provider connection tests use `deepSeekJSON`, vision tests use `researchVisionJSON`, and search tests use `searchAIWeb`; their original server implementations pass through `billedProviderFetch`. The bridge does not bypass server policies or issue its own provider requests. A capability test may still incur the original service's cost when configured and explicitly run; these verification runs used mocks only. Because original connection/vision probes can run 45 seconds, only Provider POST receives a bounded 90-second transport allowance. Assist streaming limits were not changed.

Additional route audit: local analysis settings are already handled by `localAssistSettingsRequest` with local persistence. Research AI wrappers map their calls to `/api/assist/v2`. No old cloud research/library/favorites CRUD endpoint was added by this change.

Actual validation: `cargo test -p transight-account-service` passed 28/28 tests; original `node scripts/test-ai-connections.mjs` passed its synthetic credential/encryption/owner/public-metadata assertions. No live service, real database, real key, deployment or charge was used. The main Tauri command interface was unchanged.
