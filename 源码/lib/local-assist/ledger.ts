import {z} from 'zod/v3';
import {localList, localMutate, localSet} from '../local-data/database';
import {ratesSchema, storedModelSchema, type AISettings} from './settings';
import type {AIConnection} from './connections';

export const LEDGER_PREFIX = 'ai:ledger:';
const tokenCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const usageSchema = z.object({
  input: tokenCount,
  output: tokenCount,
  cacheHit: tokenCount.nullable(),
  cacheMiss: tokenCount.nullable(),
}).strict().refine(({input, cacheHit, cacheMiss}) =>
  (cacheHit === null && cacheMiss === null) ||
  (cacheHit !== null && cacheMiss !== null && cacheHit + cacheMiss === input),
);
const ledgerPriceSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  version: z.string().regex(/^[a-z0-9-]{1,48}$/),
  tier: z.enum(['peak', 'off-peak', 'unconfirmed']),
  rates: ratesSchema.nullable(),
}).strict();
const safeModelName = z.string().max(120).regex(/^[A-Za-z0-9._:/+@-]+$/);
const safeId = z.string().max(120).regex(/^[A-Za-z0-9._:/+@-]+$/);

export const ledgerEntrySchema = z.object({
  entryId: z.string().uuid(),
  attemptId: z.string().uuid(),
  logicalTaskId: z.string().uuid(),
  deviceId: z.string().uuid(),
  supplier: z.enum(['deepseek','codex','kimi','openai']),
  requestedModel: z.union([storedModelSchema,safeModelName]),
  returnedModel: safeModelName.nullable(),
  task: z.string().max(40).regex(/^[a-z-]+$/),
  bookId: safeId.optional(),
  startedAt: z.number().int().min(0).max(8.64e15),
  finishedAt: z.number().int().min(0).max(8.64e15).nullable(),
  status: z.enum(['pending', 'completed', 'rejected', 'cancelled', 'unknown']),
  requestId: safeId.nullable(),
  usage: usageSchema.nullable(),
  usageSource: z.enum(['provider', 'unknown']),
  price: ledgerPriceSchema,
  estimate: z.number().finite().min(0).nullable(),
}).strict();
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type ProviderUsage = z.infer<typeof usageSchema>;
export type LedgerCompletion = Pick<LedgerEntry, 'status' | 'returnedModel' | 'requestId' | 'usage'>;

const DEVICE_KEY = 'transight-open-device-id';
let deviceId: string | undefined;
function currentDeviceId() {
  if (deviceId) return deviceId;
  const persisted = z.string().uuid().safeParse(localStorage.getItem(DEVICE_KEY));
  deviceId = persisted.success ? persisted.data : crypto.randomUUID();
  if (!persisted.success) localStorage.setItem(DEVICE_KEY, deviceId);
  return deviceId;
}

export function normalizeUsage(raw: unknown): ProviderUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const wire = raw as Record<string, unknown>;
  const input = tokenCount.safeParse(wire.prompt_tokens);
  const output = tokenCount.safeParse(wire.completion_tokens);
  if (!input.success || !output.success) return null;
  const hit = tokenCount.safeParse(wire.prompt_cache_hit_tokens);
  const miss = tokenCount.safeParse(wire.prompt_cache_miss_tokens);
  if (hit.success && miss.success && hit.data + miss.data === input.data) {
    return {input: input.data, output: output.data, cacheHit: hit.data, cacheMiss: miss.data};
  }
  return {input: input.data, output: output.data, cacheHit: null, cacheMiss: null};
}

export function snapshotPrice(settings: AISettings, startedAt: number): LedgerEntry['price'] {
  const price = settings.prices[settings.model];
  const time = new Date(startedAt);
  const weekday = time.getUTCDay() >= 1 && time.getUTCDay() <= 5;
  const hour = time.getUTCHours();
  const maybePeak = weekday && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
  // A weekday peak window still depends on the supplier's holiday calendar.
  const tier = settings.priceMode === 'auto' ? maybePeak ? 'unconfirmed' : 'off-peak' : settings.priceMode;
  return {
    currency: price.currency, version: price.version, tier,
    rates: tier === 'peak' ? price.peak : tier === 'off-peak' ? price.offPeak : null,
  };
}

export function estimateFee(usage: ProviderUsage | null, price: LedgerEntry['price']) {
  if (!usage || !price.rates || usage.cacheHit === null || usage.cacheMiss === null) return null;
  return (usage.cacheHit * price.rates.hit + usage.cacheMiss * price.rates.miss + usage.output * price.rates.output) / 1_000_000;
}

export async function beginLedgerAttempt(workspace: string, settings: AISettings, attemptId: string, logicalTaskId: string, task: string, bookId?: string, connection?:AIConnection) {
  const startedAt = Date.now();
  const safeBook = safeId.safeParse(bookId);
  const entry = ledgerEntrySchema.parse({
    entryId: attemptId, attemptId, logicalTaskId, deviceId: currentDeviceId(), supplier: connection?.kind??'deepseek',
    requestedModel: connection?.model??settings.model, returnedModel: null, task,
    ...(safeBook.success ? {bookId: safeBook.data} : {}),
    startedAt, finishedAt: null, status: 'pending', requestId: null, usage: null,
    usageSource: 'unknown', price: !connection||connection.kind==='deepseek'?snapshotPrice(settings, startedAt):{currency:'USD',version:'supplier-unconfirmed',tier:'unconfirmed',rates:null}, estimate: null,
  });
  await localSet(workspace, LEDGER_PREFIX + entry.entryId, entry);
}

export async function finishLedgerAttempt(workspace: string, attemptId: string, outcome: LedgerCompletion | null) {
  const key = LEDGER_PREFIX + attemptId;
  if (!outcome) {
    await localMutate<LedgerEntry>(workspace, key, entry => entry?.status === 'pending' ? undefined : entry);
    return;
  }
  await localMutate<LedgerEntry>(workspace, key, entry => {
    // A real terminal response can arrive after a stale-read recovery. It is
    // authoritative for this exact attempt; never replay a provider request.
    const recoverable = entry?.status === 'unknown' && (outcome.status === 'completed' || outcome.status === 'rejected');
    if (!entry || entry.status !== 'pending' && !recoverable) return entry;
    const result = {
      ...entry,
      ...outcome,
      returnedModel: safeModelName.safeParse(outcome.returnedModel).data ?? null,
      requestId: safeId.safeParse(outcome.requestId).data ?? null,
      usageSource: outcome.usage ? 'provider' as const : 'unknown' as const,
      finishedAt: Date.now(),
      estimate: estimateFee(outcome.usage, entry.price),
    };
    return ledgerEntrySchema.parse(result);
  });
}

const pendingWrites = new Map<string, {workspace: string; attemptId: string; outcome: LedgerCompletion | null}>();

export async function settleLedgerAttempt(workspace: string, attemptId: string, outcome: LedgerCompletion | null) {
  try {
    await finishLedgerAttempt(workspace, attemptId, outcome);
  } catch (error) {
    // Hold final usage in memory while the original durable pending record
    // protects against accidental replays after a crash.
    pendingWrites.set(attemptId, {workspace, attemptId, outcome});
    throw error;
  }
}

async function recoverLedgerWrites(workspace: string) {
  for (const [id, record] of pendingWrites) {
    if (record.workspace !== workspace) continue;
    try {
      await finishLedgerAttempt(workspace, record.attemptId, record.outcome);
      pendingWrites.delete(id);
    } catch {
      // Retry only the local write when the user next opens the ledger.
    }
  }
}

export async function listLedger(workspace: string) {
  await recoverLedgerWrites(workspace);
  const entries: LedgerEntry[] = [];
  for (const row of await localList(workspace, LEDGER_PREFIX)) {
    const parsed = ledgerEntrySchema.safeParse(row.value);
    if (!parsed.success) continue;
    const entry = parsed.data;
    // Preprocessing has a 300s native / 310s bridge / 350s outer deadline.
    // Leave settlement headroom; ordinary foreground recovery is unchanged.
    const staleAfter = entry.task === 'preprocess' ? 370_000 : 120_000;
    if (entry.status === 'pending' && Date.now() - entry.startedAt > staleAfter) {
      const recovered = {...entry, status: 'unknown' as const, finishedAt: Date.now()};
      const saved = await localMutate<LedgerEntry>(workspace, row.key, current => current?.status === 'pending' ? recovered : current);
      entries.push(saved ?? recovered);
    } else {
      entries.push(entry);
    }
  }
  return entries.sort((first, second) => second.startedAt - first.startedAt);
}

export function ledgerCSV(entries: LedgerEntry[]) {
  const headers = [
    'entry_id', 'logical_task_id', 'attempt_id', 'device_id', 'supplier', 'started_at', 'finished_at',
    'requested_model', 'returned_model', 'task', 'book_id', 'status', 'request_id', 'input_tokens', 'cache_hit_tokens',
    'cache_miss_tokens', 'output_tokens', 'usage_source', 'price_tier', 'price_version', 'currency',
    'hit_per_million', 'miss_per_million', 'output_per_million', 'estimated_fee',
  ];
  const cell = (value: string | number | null | undefined) => {
    const text = String(value ?? '');
    const safe = /^[=+@\-\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return [headers.join(','), ...entries.map(entry => [
    entry.entryId, entry.logicalTaskId, entry.attemptId, entry.deviceId, entry.supplier, new Date(entry.startedAt).toISOString(),
    entry.finishedAt === null ? null : new Date(entry.finishedAt).toISOString(),
    entry.requestedModel, entry.returnedModel, entry.task, entry.bookId, entry.status, entry.requestId,
    entry.usage?.input, entry.usage?.cacheHit, entry.usage?.cacheMiss, entry.usage?.output, entry.usageSource,
    entry.price.tier, entry.price.version, entry.price.currency,
    entry.price.rates?.hit, entry.price.rates?.miss, entry.price.rates?.output, entry.estimate,
  ].map(cell).join(','))].join('\r\n') + '\r\n';
}
