'use client';

type BackupActivity = {
  revision: string;
  snapshot?: string;
  exported?: string;
  at?: number;
  destination?: 'file' | 'download';
};

const prefix = 'transight:backup-activity:';
export const backupActivityEvent = 'transight-backup-activity';

export function readBackupActivity(workspace: string): BackupActivity | undefined {
  try {
    const parsed = JSON.parse(localStorage.getItem(prefix + workspace) || 'null');
    return parsed && typeof parsed.revision === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function save(workspace: string, activity: BackupActivity) {
  try {
    localStorage.setItem(prefix + workspace, JSON.stringify(activity));
    window.dispatchEvent(new CustomEvent(backupActivityEvent, {detail: workspace}));
  } catch { /* Backup status is optional and does not affect the archive. */ }
}

export function noteBackupChange(workspace: string, key: string) {
  if (/^ai:|^preprocess:lease:|^credential:/.test(key)) return;
  const activity = readBackupActivity(workspace);
  if (activity && (activity.revision === activity.exported || activity.revision === activity.snapshot)) {
    save(workspace, {...activity, revision: crypto.randomUUID()});
  }
}

export function startBackupActivity(workspace: string) {
  const activity = readBackupActivity(workspace) ?? {revision: crypto.randomUUID()};
  save(workspace, {...activity, snapshot: activity.revision});
  return activity.revision;
}

export function finishBackupActivity(workspace: string, snapshot: string, destination: 'file' | 'download') {
  const activity = readBackupActivity(workspace) ?? {revision: snapshot};
  save(workspace, {...activity, exported: snapshot, at: Date.now(), destination});
}
