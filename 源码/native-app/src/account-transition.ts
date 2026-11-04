import {flushReaderSaveBarriers} from '@reader/lib/reader-save-lifecycle';
let pending: Promise<boolean> | null = null;
/** Keep the mounted reader alive until its registered saves have completed. */
export function withSavedReader(action: () => void | Promise<void>): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  const operation = Promise.resolve().then(async () => {if (!await flushReaderSaveBarriers()) return false;await action();return true;});
  const tracked = operation.finally(() => {if (pending === tracked) pending = null;});
  pending = tracked;
  return tracked;
}
