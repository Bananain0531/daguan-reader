import {initialContentReceipt,mergeLocalArchive} from '@reader/lib/local-data/backup-archive';
import {localGet} from '@reader/lib/local-data/database';
import {getDiskLibraryState} from '@reader/lib/local-data/disk-library';

const publicEdition = import.meta.env.MODE === 'zhidu-public';
const previousEdition = 'zhidu-starter-v1';
const edition = publicEdition ? 'zhidu-public-starter-v1' : previousEdition;
const preference = 'daguan.' + edition;
const receipt = initialContentReceipt(edition);
let memoryPreference = '';
const jobs = new Map<string, Promise<void>>();

function selection() {
  try { return localStorage.getItem(preference) || memoryPreference; }
  catch { return memoryPreference; }
}

function remember(value: string) {
  memoryPreference = value;
  try { localStorage.setItem(preference, value); } catch { /* The receipt also lives in the library. */ }
}

export function starterLibraryHandled(owner: string) {
  const selected = selection();
  if (selected) return selected !== owner;
  // A public upgrade can contain a repaginated book. Only a new library gets
  // the new corpus. Opening a previous library or restoring a backup keeps its anchors.
  const library = getDiskLibraryState();
  return publicEdition && (library.id !== owner || !library.newlyCreated);
}

async function install(owner: string, report: (status: string) => void) {
  if (starterLibraryHandled(owner)) return;
  if (publicEdition && await localGet(owner, initialContentReceipt(previousEdition)) === true) return;
  remember(owner);
  if (await localGet(owner, receipt) !== true) {
    report('正在读取内置资料包…');
    const response = await fetch('/starter/library.zip');
    if (!response.ok) throw new Error('无法读取内置资料包，请重试。');
    const archive = new File([await response.blob()], 'library.zip', {type: 'application/zip'});
    await mergeLocalArchive(owner, [archive], {initialContentId: edition, progress: 'keep', onProgress: report});
  }
  remember('done:' + owner);
}

type Listener = (message: string) => void;
const subscribers = new Map<string, Set<Listener>>();

export function prepareStarterLibrary(owner: string, listener: Listener) {
  let listeners = subscribers.get(owner);
  if (!listeners) subscribers.set(owner, listeners = new Set());
  listeners.add(listener);
  let job = jobs.get(owner);
  if (!job) {
    job = install(owner, status => subscribers.get(owner)?.forEach(sub => sub(status))).finally(() => {
      jobs.delete(owner);
    });
    jobs.set(owner, job);
  }
  return {
    promise: job,
    unsubscribe() {
      listeners.delete(listener);
      if (!listeners.size) subscribers.delete(owner);
    },
  };
}
