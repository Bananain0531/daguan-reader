/** Shared completion barrier for native close and other whole-reader exits.
 * A resolved false means the caller must keep the current reader alive. */
export type ReaderSaveBarrier = () => boolean | void | Promise<boolean | void>;
export type ReaderSaveSnapshot = {owner: string; disabled: boolean; beforeNavigate?: () => Promise<boolean>};
export function createReaderSaveBarrier(
  readSnapshot: () => ReaderSaveSnapshot,
  flush: {preferences: (owner: string) => Promise<void>; sessions: (owner: string) => Promise<void>},
): ReaderSaveBarrier {
  return async () => {
    const snapshot = readSnapshot();
    const current = () => {
      const latest = readSnapshot();
      if (latest.disabled) throw new Error('正在导入或处理资料，请等待完成后再关闭。');
      if (latest.owner !== snapshot.owner) throw new Error('阅读资料空间已切换，请稍后再次关闭。');
    };
    current();
    if (snapshot.beforeNavigate && await snapshot.beforeNavigate() === false) return false;
    current();
    await flush.preferences(snapshot.owner);
    current();
    await flush.sessions(snapshot.owner);
    current();
    return true;
  };
}
const barriers = new Set<{run: ReaderSaveBarrier}>();
let revision = 0;
let flushing: Promise<boolean> | null = null;

export function registerReaderSaveBarrier(barrier: ReaderSaveBarrier) {
  const entry = {run: barrier};
  barriers.add(entry);
  revision++;
  let registered = true;
  return () => {
    if (!registered) return;
    registered = false;
    if (barriers.delete(entry)) revision++;
  };
}

export function flushReaderSaveBarriers(): Promise<boolean> {
  if (flushing) return flushing;
  const startedAt = revision;
  const snapshot = [...barriers];
  const run = async () => {
    for (const barrier of snapshot) {
      if (await barrier.run() === false) return false;
      // A mounted reader/workspace changed during saving. Do not attest that
      // the newly active reader has been committed by an old snapshot.
      if (revision !== startedAt) return false;
    }
    return revision === startedAt;
  };
  const operation = Promise.resolve().then(run);
  const tracked = operation.finally(() => {if (flushing === tracked) flushing = null;});
  flushing = tracked;
  return tracked;
}
