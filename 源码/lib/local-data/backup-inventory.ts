import {aiSettingsSchema} from '../local-assist/settings';
import {ledgerEntrySchema, LEDGER_PREFIX} from '../local-assist/ledger';
import {localScanPage} from './database';
import {diskRecords,isDiskLibraryWorkspace} from './disk-library';
import {flushReadingPreferences} from '../reading-preferences-client';
import {researchGuideSchema} from '../research-guide';
import {normalizeResearchReadingPreferences,researchReadingPreferenceKey} from '../research-reading-preferences';

// Only persisted reading schemas belong in a portable library. Unknown stores fail closed.
const readingKey = /^(?:english:(?:book|entry|file|annotations):.+|chinese:(?:book|entry|file|state|session):.+|chinese:preferences|research:(?:paper|file|session|session-image|ocr|visual|translation):.+|research:guide:pdf-[a-f0-9]{64}|favorites:.+|reviews:.+|notes:.+|preferences:(?:reading|skin)|ai:settings|ai:ledger:[0-9a-f-]{36}|assist:settings|dictionary:selection|preprocess:(?:task|batch):.+|assist:result:.+|assist-summary(?:-merge)?:.+)$/;
// The English reader keys drafts and answers to the exact text revision.
export const englishConversationKey = /^conversation:plot:(.+):\d+-[0-9a-f]{1,8}$/;
export function excludedFromBackup(key: string): boolean {
  if (key.startsWith('disk-conflict:')) {
    const match = /^disk-conflict:[0-9a-f-]{36}:(.+)$/.exec(key);
    return !match || excludedFromBackup(match[1]);
  }
  if (key.startsWith('restored-conflict:')) {
    const match = /^restored-conflict:\d+:(.+)$/.exec(key);
    return !match || excludedFromBackup(match[1]);
  }
  return !readingKey.test(key) && !englishConversationKey.test(key) && !/^preferences:research-reading:v1(?::pdf-[a-f0-9]{64})?$/.test(key);
}

/** Request ownership and reservations are device-local; completed content remains portable. */
export function portableBackupValue(key: string, value: unknown): unknown {
  const conflict = /^(?:restored-conflict:\d+|disk-conflict:[0-9a-f-]{36}):(.+)$/.exec(key);
  if (conflict) return portableBackupValue(conflict[1], value);
  if(key===researchReadingPreferenceKey)return normalizeResearchReadingPreferences(value);
  if(key.startsWith(researchReadingPreferenceKey+':')){const paper=value as {syncWithLibrary?:unknown;preferences?:unknown};return {syncWithLibrary:paper?.syncWithLibrary!==false,preferences:normalizeResearchReadingPreferences(paper?.preferences)};}
  if (key.startsWith('research:guide:')) {
    const guide = researchGuideSchema.safeParse(value);
    if (!guide.success) throw new Error('资料包中的科研导读或图表索引无效。');
    return guide.data;
  }
  if (key === 'ai:settings') {
    const settings = aiSettingsSchema.safeParse(value);
    if (!settings.success) throw new Error('资料包中的 AI 设置含有无效字段。');
    return settings.data;
  }
  if (key.startsWith(LEDGER_PREFIX)) {
    const entry = ledgerEntrySchema.safeParse(value);
    if (!entry.success || entry.data.entryId !== entry.data.attemptId || key !== LEDGER_PREFIX + entry.data.entryId) {
      throw new Error('资料包中的 AI 用量记录无效。');
    }
    // A live request cannot follow the exported file to another process or device.
    return entry.data.status === 'pending' ? {...entry.data, status: 'unknown' as const} : entry.data;
  }
  if (!key.startsWith('preprocess:task:') || !value || typeof value !== 'object') return value;
  const {connection, inFlight, requests, runId, retry, ...task} = value as Record<string, unknown>;
  const pending=Number(task.reserved)||0;
  return {...task, connection: '', reserved: 0,
    ...(pending>0?{unconfirmed:(Number(task.unconfirmed)||0)+pending,needsAcknowledgement:true}:{}),
    ...(task.status === 'running' || inFlight || pending>0 ? {status: pending>0?'uncertain':'paused'} : {})};
}

export async function prepareBackupSource(owner: string) {
  await flushReadingPreferences(owner);
}

export async function* backupRecords(owner: string) {
  if (isDiskLibraryWorkspace(owner)) {
    for await (const row of diskRecords(owner).snapshot()) {
      if (!excludedFromBackup(row.key)) yield {...row, value: portableBackupValue(row.key, row.value)};
    }
    return;
  }
  let after: string | undefined;
  for (;;) {
    const [row] = await localScanPage(owner, '', after, 1);
    if (!row) break;
    after = row.key;
    if (!excludedFromBackup(row.key)) yield {...row, value: portableBackupValue(row.key, row.value)};
  }
}
