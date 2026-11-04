# Source-only billing configuration review

No live environment, real database, administrator, deployment, payment collection, or E: delivery is configured by these examples. `service-config.example.json` stays explicitly `BILLING_ENABLED=false`, with empty credentials and `BILLING_PRICES_JSON=[]`. `deepseek-prices.public.example.json` is public review input only; no script automatically imports it into `.env`, `.dev.vars`, or a deployment target.

The requested recharge policy is 8% of the paid amount: CNY 100 paid, CNY 8 fee, CNY 92 wallet credit. The ledger owns the fixed 800 basis point policy and records the fee snapshot; client/service price settings cannot override it. AI calls use provider cost parity: provider rates are integer nano-CNY/token, wallet amounts integer micro-CNY, so conversion is 1/1000. This is currency-unit conversion, not a discount. Historical price snapshots remain readable under their original conversion.

## Official evidence and limits

Reviewed on 2026-11-03:

- [DeepSeek official model prices](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/): prices are CNY per million tokens. Flash offpeak hit/miss/output = 0.02/1/4 and peak = 0.04/2/8; Pro offpeak = 0.15/4.5/13.5 and peak = 0.30/9/27. Multiply each by 1000 for configured nano-CNY/token. This excludes the separately priced Search/Fetch APIs.
- [State Council notice, 国办发明电〔2025〕7号](https://www.gov.cn/zhengce/content/202511/content_7047090.htm). The original simplified page returned HTTP 403 during this review, and its Traditional Chinese gateway looped. [Wuhan government republication, attributed to the State Council General Office](https://www.wuhan.gov.cn/zwgk/tzgg/202609/t20260907_2844002.shtml) supplied the complete 2026 national schedule for cross-checking. The SCIO official search entry also identifies the notice: https://www.scio.gov.cn/zdgz/jj/202511/t20251110_938367.html (full fetch timed out).

The example calendar expands seven inclusive national holiday ranges into 33 dates: Jan 1–3, Feb 15–23, Apr 4–6, May 1–5, Jun 19–21, Sep 25–27, Oct 1–7. It covers only 2026. Regional or agency opening hours are not replacements for the national holiday calendar. Weekend makeup workdays (Jan 4, Feb 14/28, May 9, Sep 20, Oct 10) remain offpeak because DeepSeek explicitly excludes weekends.

Peak selection uses Beijing time (Asia/Shanghai, UTC+08:00), Monday–Friday outside the holiday dates, 09:00 inclusive to 12:00 exclusive and 14:00 inclusive to 18:00 exclusive. The schedule version `beijing-weekday-peak-v1` fixes those rules. Other times are offpeak.

The provider page does not publish a guaranteed future tariff expiry or an effective timestamp for this table and reserves the right to change prices. Therefore the example `validFrom=2026-11-03T00:00:00Z` and `validUntil=2026-11-10T00:00:00Z` are an illustrative local review window, not provider-effective dates or approval to charge. `verifiedAt` records the verification date at UTC midnight, not a claim about an exact fetch second. A real operator must recheck the sources and explicitly approve a new version/window before use. Expired/uncovered timestamps, missing calendars, unsupported rates, and missing evidence fail closed. Requests crossing a price window must remain pending for reconciliation rather than guessing a rate.

## Contract and offline checks

`BILLING_PRICES_JSON` contains an array. Each entry preserves the original Price fields and adds `deepseek` with `peak`, `offpeak` (hit/miss/output), half-open ISO instant `validFrom`/`validUntil`, `sourceUrl`, `verifiedAt`, `scheduleVersion`, and `calendar`. Calendar dates are inclusive `validFrom`/`validUntil`, `holidays` strings, `version`, `sourceUrl`, and `verifiedAt`. The public example contains both supported models and no credential fields. Deployment serialization copies only these explicit public fields, including nested allowlists.

`originalPriceValidator` loads only the pure math and runtime selector through Node type stripping. Readiness and deployment configuration use this same validator; no services or databases are loaded. Enabled billing requires the scheduled cost-parity contract; disabled configurations may retain historical prices. A valid report still says `operationallyVerified=false` and cannot prove a live DB, original administrator, connectivity, or installed native build.

Run from reader-source:

```powershell
node scripts/test-service-readiness.mjs
node scripts/test-billing-deployment-config.mjs
```

The deployment test uses an isolated synthetic temporary tree and fixed test clock. Its generator writes only there. It is not evidence of a real deployment or a real database. Both test scripts preserve the original security checks and add schedule, calendar, expiration, and nested field handling checks.
