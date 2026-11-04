# Original account and billing bridge

The active native runtime uses this crate. It preserves the existing server-side identity, administrator roles, wallet, ledger and audited reconciliation. `identity-core` is an unused experiment; the active app does not create its database or register its commands.

Set `TRANSIGHT_ACCOUNT_ORIGIN` **at compile time** to one reviewed standalone HTTPS origin. There is no default Site URL and no renderer setting to change it. An absent or invalid origin stays unconfigured; requests return safe JSON with HTTP-style status 503. Debug builds may explicitly target `http://127.0.0.1:<port>` for local tests. No live service is selected by this repository.

IPC contracts (flat arguments):

```ts
account_service_status(): {
  configured: boolean;
  origin: string | null;
  sessionPersistence: 'process';
}
account_service_request({path, method, body?, requestId}): {
  status: number;
  body: string;
  contentType: string;
}
account_service_cancel({requestId}): {cancelled: boolean}
account_service_stream_open({path, method, body?, requestId}): {
  status: number;
  contentType: string;
}
account_service_stream_read({requestId}): {
  done: boolean;
  chunk?: number[];
}
```

Only exact existing account/auth/wallet/admin routes and GET/POST methods are permitted in the buffered bridge, plus the original `/api/analysis/provider` settings route's GET/PUT/PATCH/POST/DELETE methods. Its sole query exception is the exact DELETE `/api/analysis/provider?scope=all` clear-all action; all other query strings, traversal, encodings, other APIs and arbitrary headers are rejected. GET and DELETE accept no body. Auth JSON objects retain the original 16,000 UTF-8-byte bound; billing objects retain the original 8,000 UTF-16-unit bound. Provider settings/tests retain their original 8,000 UTF-8-byte bound. `Origin` is fixed to the configured server origin. TLS validation remains enabled; redirects and automatic retries are disabled.

Provider POST capability tests remain requests to the trusted service, not direct vendor calls. Connection/vision tests use the original server's 45-second provider timeout; only this transport operation allows up to 90 seconds rather than cutting it off with the short account timeout. The original server still selects the provider, resolves/encrypts keys, authorizes the owner and decides billing. Local `/api/analysis/settings` remains local storage, while research AI requests are rewritten by the existing research client to `/api/assist/v2`; no old cloud library/CRUD paths were opened.

Cookies live only in Rust's in-memory jar. They, Set-Cookie, auth tokens and session objects never reach the renderer. Auth responses are reconstructed with only basic user/error/code/message/success fields. `/api/account` keeps the original normalized `AccountStatus`/`ReaderAccount`; billing payloads remain unchanged except for safe QR presentation. The bridge does not infer roles or trust client owner/usage/price assertions; server checks remain authoritative.

Sign-out immediately retires the client/cookie jar, increments its generation and cancels old requests before sending the server sign-out with the old cookie. Late old sign-ins can only affect the retired jar. Cancelling an auth mutation also retires that jar because Set-Cookie may arrive before its body is read. Failed sign-in/sign-up transport, redirect, MIME, JSON, size or timeout handling retires its jar only when the original generation is still current; a failed old request cannot clear a newer session. A valid JSON 401 does not clear an existing valid session. Request cancellation drops the reqwest future. A bounded, expiring pre-cancellation registry handles AbortSignal arriving before request registration. Cancellation does not prove a server-side write was rolled back; clients must query its result and must not automatically repeat a mutation.

Wallet QR images come only from the configured service response. Allowed paths are `/payment-qr.png|jpg|jpeg` and the same filename with an 8–64-digit hexadecimal suffix. Absolute URLs must have exactly the same origin. No query, fragment, nested directory, encoded path, redirect or arbitrary renderer URL is accepted. Reads are capped at 10 MiB; PNG/JPEG MIME and actual decoding are checked with dimension/allocation bounds. Valid images become a `data:` URL. Failure sets `qrUrl:null` with an explicit instruction; it never substitutes the local QR asset or claims payment integration is complete.

The stream bridge allows only POST `/api/assist/v2`, reusing that exact process CookieJar and the original server-side AI lifecycle. It does not create another account or ledger, choose a provider, derive usage/prices, or settle money in the App. JSON bodies retain the original **26,000,000-byte** bound. Top-level owner/user/usage/price/charge assertions are rejected; the original server remains responsible for all task validation and trustworthy billing decisions.

Open returns as soon as valid JSON/NDJSON response headers arrive. The exact original `application/vnd.transight.nearby+ndjson` MIME (including charset parameters) is explicitly accepted and advertised; `application/json` and the generic `application/x-ndjson` compatibility MIME are also accepted, without a broad wildcard. The original assist route emits NDJSON/JSON, not SSE or a separate heartbeat protocol. Every HTTP status, including 401/402 JSON errors, is exposed with its readable original body. Read consumes one reqwest byte chunk per frontend pull, with no text decoding/re-encoding or full-stream buffer. One active read is allowed per stream; duplicate opens/reads are rejected. A cancelled or signed-out idle response is dropped immediately, while pending open/read futures are woken and dropped. Per-handle nonces prevent old cleanup tasks from deleting a reused ID's new handle.

Limits are fixed in Rust: 8 simultaneous opening/active streams, 128 MiB response bytes, 60 seconds between pulls or awaiting network data, and 30 minutes maximum lifetime. A watchdog closes abandoned no-pull bodies. The streaming request overrides the short account client's total timeout without disabling idle/total bounds. Neither native layer nor transport automatically retries a potentially charged request. Cancellation or timeout does not prove a provider request was uncharged; the original server's pending/unknown-usage behavior remains authoritative.

No trusted service is deployed or configured by this source. It does not create a production administrator, configure prices, or enable charging. It does not claim every existing AI route has been ported. Windows and Android package/runtime verification and the real server billing lifecycle remain separate from mock network transport tests.

```powershell
cargo test --manifest-path native-app/src-tauri/Cargo.toml -p transight-account-service
```

Tests use only 127.0.0.1 TCP fixtures with synthetic credentials; no real service or user data is contacted.

Verification on 2026-11-03: all **28 bridge/stream/settings tests passed** on Windows GNU Rust, including the original 23 account/stream tests. Coverage includes headers-only open and pull exclusivity, fragmented Unicode/arbitrary bytes, readable 401/402 JSON without retry, TCP EOF/reset after cancelling idle/pending bodies, shared original cookies/sign-out, pre-cancellation and request/response/concurrency bounds, abandoned idle cleanup, stalled network idle timeout, maximum lifetime during continuous pulls, long stream override of a short client timeout, and stream redirect/path refusal. A deterministic test pauses exactly after network EOF and before the session lock, then cancels/signs out and reuses the ID: the old reader must return cancellation and preserve the new stream. Five settings test groups additionally verify exact original methods/query, metadata preservation, the 8,000-byte limit, longer capability-test transport, cancellation/session isolation and no redirect/retry. The original `reader-source/scripts/test-ai-connections.mjs` also passed using synthetic keys, in-memory SQLite and mocked vendors, including no-secret metadata/encrypted-key/owner-isolation checks. This is not live-provider, payment or Android runtime acceptance.
