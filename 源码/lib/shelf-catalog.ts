import {archiveMergeKey, localGet, subscribeLocalData} from './local-data/database';
import {getLocalChineseEntry, listLocalChineseBooks} from './local-data/chinese';
import {listLocalBooks} from './local-data/library';
import {fetchResearchCloudLibrary, fetchResearchCloudPaper} from './research-cloud-client';
import type {ResearchCloudPaper} from './research-cloud-types';
import type {LibraryEntry} from './library-types';

type Snapshot<T> = {
  rows?: T[];
  dirty: Set<string>;
  full: boolean;
  pending?: Promise<T[]>;
};
type Row = {id: string; updatedAt: number};

/** An immutable, per-library view of shelf metadata. While a shelf is closed,
 * writes only mark the affected IDs. Reopening a clean shelf requires no I/O. */
function createCatalog<T extends Row>(prefixes: string[], list: (owner: string) => Promise<T[]>, one: (owner: string, id: string) => Promise<T | undefined>) {
  const workspaces = new Map<string, Snapshot<T>>();
  subscribeLocalData(({workspace, key}) => {
    const state = workspaces.get(workspace);
    if (!state) return;
    if (key === archiveMergeKey) {
      state.rows = undefined;
      state.full = true;
      state.dirty.clear();
      return;
    }
    const prefix = prefixes.find(value => key.startsWith(value));
    if (prefix && !state.full) state.dirty.add(key.slice(prefix.length));
  });
  if (typeof window !== 'undefined') {
    // A restored external folder or a writer in a different app process does
    // not necessarily share our BroadcastChannel. Reconcile on the next visit.
    const recheck = () => {for (const state of workspaces.values()) state.full = true;};
    window.addEventListener('focus', recheck);
    window.addEventListener('transight-workspace-changed', () => workspaces.clear());
  }
  function read(owner: string, force = false): Promise<T[]> {
    let state = workspaces.get(owner);
    if (!state) {
      state = {dirty: new Set(), full: true};
      workspaces.set(owner, state);
      if (workspaces.size > 3) workspaces.delete(workspaces.keys().next().value!);
    }
    if (force) state.full = true;
    if (state.pending) return state.pending;
    if (state.rows && !state.full && !state.dirty.size) return Promise.resolve(state.rows);
    const snapshot = state;
    const reload = async () => {
      do {
        const full = snapshot.full || !snapshot.rows;
        snapshot.full = false;
        const ids = [...snapshot.dirty];
        snapshot.dirty.clear();
        if (full) {
          const rows = await list(owner);
          if (!snapshot.full) snapshot.rows = rows;
        } else {
          const values = await Promise.all(ids.map(id => one(owner, id)));
          if (!snapshot.full) {
            const changed = new Set(ids);
            const rows = snapshot.rows!.filter(row => !changed.has(row.id));
            for (const value of values) if (value) rows.push(value);
            snapshot.rows = rows.sort((a, b) => b.updatedAt - a.updatedAt);
          }
        }
      } while (snapshot.full || snapshot.dirty.size);
      return snapshot.rows!;
    };
    snapshot.pending = reload().catch(error => {
      snapshot.full = true;
      throw error;
    }).finally(() => {snapshot.pending = undefined;});
    return snapshot.pending;
  }
  return {peek: (owner: string) => workspaces.get(owner)?.rows, read};
}

export const englishShelf = createCatalog(['english:entry:'], listLocalBooks,
  (owner, id) => localGet<LibraryEntry>(owner, 'english:entry:' + id));
export const chineseShelf = createCatalog(['chinese:state:', 'chinese:entry:'], listLocalChineseBooks, getLocalChineseEntry);
// Stored/previous-host availability can outlive the PDF. The visible shelf
// checks its actual files after paint, while opening always verifies the source.
function shelfPaper(paper: ResearchCloudPaper): ResearchCloudPaper {
  return {...paper, fileAvailable: undefined, localFileAvailable: undefined};
}
export const researchShelf = createCatalog(['research:paper:', 'research:file:'],
  async owner => (await fetchResearchCloudLibrary(owner)).map(shelfPaper), async (owner, id) => {
  try {return shelfPaper(await fetchResearchCloudPaper(owner, id));}
  catch (error) {
    if ((error as {status?: number}).status === 404) return undefined;
    throw error;
  }
});
