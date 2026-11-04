# Server billing configuration

Billing is disabled unless `BILLING_ENABLED=true`. Configure `BILLING_PRICES_JSON` as an array of unique model entries containing `version`, `model`, `maxInputTokens`, `maxOutputTokens`, `hit`, `miss`, `output`, `conversionNumerator`, and `conversionDenominator`. No live provider price is included. Verify official current rates before configuring a version. Rates must be safe integers in nano-CNY per token: one CNY is 1,000,000,000 nano-CNY. A quoted CNY-per-million-token rate multiplied by 1000 gives nano-CNY/token. Wallets and topups use integer micro-CNY: one CNY is 1,000,000 micro-CNY. `actual_cost` records nano-CNY; `charged_amount` records micro-CNY. Conversion 1/1000 gives parity; charging rounds up once per request. Never interpret raw wallet integers as whole yuan.

The configured maximum input context must be a genuine upper bound for that model. Each request reserves that entire input bound at the more expensive cache rate plus its requested output ceiling. This intentionally may reserve more than typical usage. Unknown models, invalid prices, and unsupported token ceilings fail closed. The price snapshot is persisted with the reservation. Missing, invalid, model-mismatched, or above-bound usage keeps the reservation pending for reconciliation and returns an error. Do not expire pending reservations automatically when provider usage is uncertain.

Lifecycle owner IDs must come from the authenticated server session. The billing core accepts a raw account ID or a `transight:` account owner and stores the raw ID. These functions are internal services and do not authorize a client-supplied owner. A request ID is single-use: replay returns 409 and must not launch another provider request.

## Offline administrator creation

Apply migrations to an explicitly selected local SQLite file first. In a local interactive terminal run:

```
node scripts/bootstrap-billing-admin.mjs --local-db C:\absolute\local\database.sqlite
```

The script requires an existing absolute local path and a TTY, prompts for a new password twice without echo, hashes it with Better Auth, and creates the new `3116776691` account, credential, explicit user-ID role and audit entry in one transaction. It refuses an existing matching name; it never promotes that account. No password is supplied via arguments, configuration, source files, or documentation. This command has not been run against a user database. Restrict filesystem access to the selected file; this offline utility does not connect to remote databases or automatically select production.

Validation: `node scripts/test-billing-core.mjs` uses isolated in-memory SQLite and synthetic test credentials. `python scripts/test-billing-sql.py` checks SQL constraints independently.

There is currently no automated supplier invoice reconciliation. Unknown usage requires controlled manual verification against provider records. Pending reasons and timestamps are retained without releasing funds. The administrator now has an audited manual reconciliation workflow at /admin for ended requests marked usage_unknown only. Verified no-charge evidence permits release; verified actual cache-hit/cache-miss/output token counts plus provider response ID and exact model permit settlement using the original stored price snapshot. Preview the computed charge and explicitly confirm before settlement. Evidence and a reason are mandatory. Never substitute estimates, local token counts, a timeout, or a QR image for provider billing evidence. See billing-administration.md and project-b-followup-20261103.md.



Before rollout: back up the database, pause AI and administrator writes, validate migrations 0023-0025 in order on a local copy with the matching code, and apply only missing migrations. Existing administrators do not need bootstrap again. Configure reviewed actual prices and the verified QR via BILLING_RECHARGE_QR_URL, then enable billing only when ready. No user or production database migration was performed in this round. See project-b-followup-20261103.md for the QR download blocker and exact operator steps.
