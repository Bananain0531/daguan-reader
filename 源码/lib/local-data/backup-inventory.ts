import {legacyCacheRecords} from './cache-archive';
import {localScanPage} from './database';
import {diskRecords,isDiskLibraryWorkspace} from './disk-library';
import {flushReadingPreferences} from '../reading-preferences-client';
import {migrateLegacyLocalResearch} from '../research-storage';

// Only persisted reading schemas belong in a portable library. Unknown stores fail closed.
const readingKey = /^(?:english:(?:book|entry|file):.+|chinese:(?:book|entry|file|state|session):.+|chinese:preferences|research:(?:paper|file|session|session-image|legacy-file-only|ocr|visual|translation):.+|favorites:.+|reviews:.+|notes:.+|preferences:reading|dictionary:selection|preprocess:(?:task|batch):.+|assist:result:.+|assist-summary(?:-merge)?:.+)$/;
export function excludedFromBackup(key: string): boolean {
  if (key.startsWith('disk-conflict:')) {
    const match = /^disk-conflict:[0-9a-f-]{36}:(.+)$/.exec(key);
    return !match || excludedFromBackup(match[1]);
  }
  if (key.startsWith('restored-conflict:')) {
    const match = /^restored-conflict:\d+:(.+)$/.exec(key);
    return !match || excludedFromBackup(match[1]);
  }
  return !readingKey.test(key);
}

/** Request ownership and reservations are device-local; completed content remains portable. */
export function portableBackupValue(key: string, value: unknown): unknown {
  const conflict = /^(?:restored-conflict:\d+|disk-conflict:[0-9a-f-]{36}):(.+)$/.exec(key);
  if (conflict) return portableBackupValue(conflict[1], value);
  if (!key.startsWith('preprocess:task:') || !value || typeof value !== 'object') return value;
  const {connection, inFlight, runId, retry, ...task} = value as Record<string, unknown>;
  return {...task, connection: '', reserved: 0,
    ...(task.status === 'running' || inFlight ? {status: 'paused'} : {})};
}

export async function prepareBackupSource(owner: string) {
  await Promise.all([flushReadingPreferences(owner), migrateLegacyLocalResearch(owner)]);
}

export async function* backupRecords(owner: string) {
  if (isDiskLibraryWorkspace(owner)) {
    for await (const row of diskRecords(owner).snapshot()) {
      if (!excludedFromBackup(row.key)) yield {...row, value: portableBackupValue(row.key, row.value)};
    }
    return;
  }
  const included = new Set<string>();
  for await (const row of legacyCacheRecords(owner)) {
    if (!excludedFromBackup(row.key) && !included.has(row.key)) {
      included.add(row.key);
      yield {...row, value: portableBackupValue(row.key, row.value)};
    }
  }
  let after: string | undefined;
  for (;;) {
    const [row] = await localScanPage(owner, '', after, 1);
    if (!row) break;
    after = row.key;
    if (!excludedFromBackup(row.key) && !included.has(row.key)) yield {...row, value: portableBackupValue(row.key, row.value)};
  }
}
