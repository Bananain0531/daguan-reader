import {archiveMergeKey, localGet, localList, subscribeLocalData} from './database';
import {diskRecords, isDiskLibraryWorkspace} from './disk-library';
import {textAnnotationColor, type ChineseAnnotation, type ChineseBookState, type ChineseColor} from '../chinese-types';
import type {EnglishAnnotations} from './english-annotations';
import type {LibraryEntry} from '../library-types';
import type {ResearchCloudPaper} from '../research-cloud-types';

export type RecordShelf = 'english' | 'chinese' | 'research';
export type RecordMode = RecordShelf | 'all';
export type RecordKind = '笔记' | '高亮' | '书签';
export type RecordColorFilter = ChineseColor | 'none' | '';
export type ReadingRecord = {
  mode: RecordShelf; id: string; book: string; bookId: string; kind: RecordKind; color?: ChineseColor;
  location: string; text: string; quote?: string; note?: string; time: number; bookmarkPoint?: ChineseAnnotation['position'];
};
type Count = {count: number; latest: number};
export type RecordBook = {id: string; mode: RecordShelf; title: string; counts: Record<string, Count>; revision?: string};
const shelves: RecordShelf[] = ['english', 'chinese', 'research'];
const modesFor = (mode: RecordMode) => mode === 'all' ? shelves : [mode];
const entryPrefix = (mode: RecordShelf) => mode + ':entry:';
const recordPrefix = (mode: RecordShelf) => ({english:'english:annotations:', chinese:'chinese:state:', research:'research:paper:'})[mode];

function textRecords(mode: RecordShelf, book: {id: string; title: string}, annotations: ChineseAnnotation[]): ReadingRecord[] {
  return annotations.map(annotation => {
    const {id, range, position} = annotation;
    const kind = annotation.kind === 'bookmark' ? '书签' : annotation.kind === 'note' ? '笔记' : '高亮';
    const point = range?.start ?? position, note = annotation.note?.trim(), quote = range?.text.trim();
    return {mode, id, book: book.title, bookId: book.id, kind, color: textAnnotationColor(annotation),
      location: point ? '第 ' + (point.chapter + 1) + ' 章' : '', text: note || quote || '查看书签位置', note, quote,
      time: annotation.updatedAt, bookmarkPoint: annotation.kind === 'bookmark' ? position : undefined};
  });
}

function paperRecords(paper: ResearchCloudPaper): ReadingRecord[] {
  const base = {mode: 'research' as const, book: paper.userTitle || paper.title, bookId: paper.id};
  const notes: ReadingRecord[] = paper.notes.map(note => ({
    ...base, id: note.id, kind: note.kind === 'bookmark' ? '书签' : '笔记', color: note.kind === 'bookmark' ? note.color : undefined,
    location: '第 ' + note.page + ' 页', text: note.content?.trim() || note.quote || (note.kind === 'bookmark' ? '第 ' + note.page + ' 页' : '查看论文笔记'),
    quote: note.quote, note: note.content?.trim(), time: note.createdAt,
  }));
  return notes.concat((paper.highlights || []).map(mark => ({
    ...base, id: mark.id, kind: '高亮', color: mark.color, location: mark.segments?.[0] ? '第 ' + mark.segments[0].page + ' 页' : '',
    text: mark.note?.trim() || mark.quote, quote: mark.quote, note: mark.note?.trim(), time: mark.createdAt,
  })));
}

function fromBook(mode: RecordShelf, entry?: LibraryEntry, source?: EnglishAnnotations | ChineseBookState) {
  if (!entry || !source) return [];
  return textRecords(mode, {id: entry.id, title: ('title' in source && source.title) || entry.title}, source.annotations);
}

async function readBook(owner: string, mode: RecordShelf, id: string) {
  if (mode === 'research') {
    const paper = await localGet<ResearchCloudPaper>(owner, recordPrefix(mode) + id);
    return paper ? paperRecords(paper) : [];
  }
  const [entry, source] = await Promise.all([localGet<LibraryEntry>(owner, entryPrefix(mode) + id),
    localGet<EnglishAnnotations | ChineseBookState>(owner, recordPrefix(mode) + id)]);
  return fromBook(mode, entry, source);
}

function summarize(mode: RecordShelf, id: string, records: ReadingRecord[], revision?: string): RecordBook {
  // Each bucket doubles as a filtered book count and its sort key. No annotation text is written to the derived index.
  const counts: Record<string, Count> = {};
  for (const record of records) {
    const kinds = record.kind === '高亮' && record.note ? ['', '高亮', '笔记'] : ['', record.kind];
    for (const kind of kinds) for (const color of ['', record.color ?? 'none']) {
      const key = kind + '/' + color;
      const bucket = counts[key] ??= {count: 0, latest: 0};
      bucket.count++;
      bucket.latest = Math.max(bucket.latest, record.time);
    }
  }
  return {mode, id, title: records[0]?.book ?? '', counts, revision};
}

async function scanShelf(owner: string, mode: RecordShelf, revisions?: Map<string,string>) {
  const result = new Map<string, RecordBook>();
  if (mode === 'research') {
    for (const {value} of await localList<ResearchCloudPaper>(owner, recordPrefix(mode)))
      result.set(value.id, summarize(mode, value.id, paperRecords(value), revisions?.get(value.id)));
  } else {
    const [books, sources] = await Promise.all([localList<LibraryEntry>(owner, entryPrefix(mode)), localList<EnglishAnnotations | ChineseBookState>(owner, recordPrefix(mode))]);
    const entries = new Map(books.map(({value}) => [value.id, value]));
    for (const {value} of sources) {
      const entry = entries.get(value.bookId);
      if (entry) result.set(entry.id, summarize(mode, entry.id, fromBook(mode, entry, value), revisions?.get(entry.id)));
    }
  }
  return result;
}

async function bookRevisions(owner: string, mode: RecordShelf) {
  const disk = diskRecords(owner), prefix = recordPrefix(mode);
  const [rows, entries] = await Promise.all([disk.listRevisions(prefix), mode === 'research' ? undefined : disk.listRevisions(entryPrefix(mode))]);
  const titles = entries && new Map(entries.map(row => [row.key.slice(entryPrefix(mode).length), row.revision]));
  const result = new Map<string,string>();
  for (const row of rows) {
    const id = row.key.slice(prefix.length), title = titles?.get(id);
    if (!titles || title) result.set(id, row.revision + (title ?? ''));
  }
  return result;
}

// This database is a disposable list of counts, book titles and source versions. Never use it to write back to the real library.
let summaryDb: Promise<IDBDatabase> | undefined;
function openSummaryDb() {
  return summaryDb ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('daguan-record-summaries-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('shelves');
    request.onsuccess = () => {
      request.result.onversionchange = () => {request.result.close(); summaryDb = undefined;};
      resolve(request.result);
    };
    request.onblocked = request.onerror = () => reject(new Error('笔记索引暂不可用'));
  }).catch(error => {summaryDb = undefined; throw error;});
}
async function savedSummaries(owner: string, mode: RecordShelf, books?: Map<string, RecordBook>) {
  try {
    const db = await openSummaryDb(), key = [owner, mode];
    const result = await new Promise<RecordBook[] | undefined>((resolve, reject) => {
      const tx = db.transaction('shelves', books ? 'readwrite' : 'readonly'), store = tx.objectStore('shelves');
      const request = books ? store.put(Array.from(books.values()), key) : store.get(key);
      tx.oncomplete = () => resolve(books ? undefined : request.result as RecordBook[] | undefined);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    if (Array.isArray(result)) return new Map(result.filter(row => row && row.mode === mode && typeof row.id === 'string' && typeof row.title === 'string' && row.counts && typeof row.counts === 'object').map(row => [row.id, row]));
  } catch { /* Rebuild normally if the host disables or clears the derived index. */ }
}

async function reconcile(owner: string, mode: RecordShelf, previous?: Map<string,RecordBook>) {
  if (!isDiskLibraryWorkspace(owner)) return scanShelf(owner, mode);
  const [revisions, cached] = await Promise.all([bookRevisions(owner, mode), previous ?? savedSummaries(owner, mode)]);
  const changed = [...revisions.keys()].filter(id => cached?.get(id)?.revision !== revisions.get(id));
  if (cached && changed.length === 0 && cached.size === revisions.size) return cached;
  let result: Map<string,RecordBook>;
  if (!cached || (changed.length >= 8 && changed.length >= revisions.size / 2)) {
    result = await scanShelf(owner, mode, revisions);
  } else {
    result = new Map([...cached].filter(([id]) => revisions.has(id)));
    for (let i = 0; i < changed.length; i += 6) {
      await Promise.all(changed.slice(i, i + 6).map(async id => result.set(id, summarize(mode, id, await readBook(owner, mode, id), revisions.get(id)))));
    }
  }
  // A backup import or another window can publish while a slow initial rebuild is in flight.
  // Only persist a version when both sides of the read observed the same publication.
  if (result.size && changed.length) {
    const after = await bookRevisions(owner, mode);
    for (const id of changed) {
      const summary = result.get(id);
      if (summary && after.get(id) !== revisions.get(id)) result.set(id, {...summary, revision:undefined});
    }
  }
  void savedSummaries(owner, mode, result);
  return result;
}

type ShelfState = {books?: Map<string, RecordBook>; dirty: Set<string>; rebuild: boolean; readers: number; running?: Promise<void>; error: boolean};
const shelfState = (): ShelfState => ({dirty:new Set(), rebuild:true, readers:0, error:false});
export class ReadingRecordIndex {
  private cache: Record<RecordShelf,ShelfState> = {english:shelfState(), chinese:shelfState(), research:shelfState()};
  private listeners = new Set<() => void>();
  private version = 0;
  constructor(private owner: string) {}
  subscribe = (listener: () => void) => {this.listeners.add(listener); return () => {this.listeners.delete(listener);};};
  snapshot = () => this.version;
  private emit() {this.version++; for (const fn of this.listeners) fn();}
  private async refresh(mode: RecordShelf) {
    const shelf = this.cache[mode];
    while (shelf.readers && (shelf.rebuild || shelf.dirty.size)) {
      const rebuild = shelf.rebuild, ids = [...shelf.dirty];
      shelf.rebuild = false; shelf.dirty.clear();
      try {
        if (rebuild || !shelf.books || ids.length > 8) shelf.books = await reconcile(this.owner, mode, shelf.books);
        else {
          const updates = await Promise.all(ids.map(async id => summarize(mode, id, await readBook(this.owner, mode, id))));
          for (const book of updates) {
            if (book.counts['/']) shelf.books.set(book.id, book);
            else shelf.books.delete(book.id);
          }
        }
        shelf.error = false;
      } catch {
        shelf.error = true; shelf.rebuild = true;
        this.emit();
        return; // Keep the last usable screen, retry on the next visit or change.
      }
      this.emit();
    }
  }
  private start(mode: RecordShelf) {
    const shelf = this.cache[mode];
    if (!shelf.running && shelf.readers) {
      shelf.running = Promise.resolve().then(() => this.refresh(mode)).finally(() => {
        shelf.running = undefined;
        if (!shelf.error && (shelf.dirty.size || shelf.rebuild) && shelf.readers) this.start(mode);
      });
    }
  }
  observe(mode: RecordMode) {
    const modes = modesFor(mode);
    const verify = () => {
      for (const key of modes) {
        if (isDiskLibraryWorkspace(this.owner)) this.cache[key].rebuild = true;
        this.start(key);
      }
    };
    for (const key of modes) this.cache[key].readers++;
    verify();
    window.addEventListener('focus', verify);
    return () => {for (const key of modes) this.cache[key].readers--; window.removeEventListener('focus', verify);};
  }
  changed(key: string) {
    for (const mode of shelves) {
      const shelf = this.cache[mode];
      if (key === archiveMergeKey) shelf.rebuild = true;
      else {
        const prefix = [recordPrefix(mode), ...(mode === 'research' ? [] : [entryPrefix(mode)])].find(p => key.startsWith(p));
        if (!prefix || !shelf.books && !shelf.running) continue;
        shelf.dirty.add(key.slice(prefix.length));
      }
      this.start(mode);
    }
  }
  waitingForBook(key: string) {
    const mode = shelves.find(value => key.startsWith(value + ':'));
    return !!mode && !this.cache[mode].books && !this.cache[mode].error;
  }
  view(mode: RecordMode, kind: string, color: RecordColorFilter) {
    const states = modesFor(mode).map(key => this.cache[key]);
    const books = states.flatMap(state => Array.from(state.books?.values() ?? []));
    const groups = books.map(book => ({book, stat:book.counts[kind + '/' + color]}))
      .filter(group => group.stat).sort((a, b) => b.stat.latest - a.stat.latest || a.book.id.localeCompare(b.book.id));
    const error = states.some(state => state.error);
    return {groups, hasRecords:books.some(book => book.counts['/']), pending:!groups.length && states.some(state => !state.books && !state.error), error};
  }
}

const owners = new Map<string, ReadingRecordIndex>();
export function readingRecordIndex(owner: string) {
  let index = owners.get(owner);
  if (!index) {
    index = new ReadingRecordIndex(owner); owners.set(owner,index);
    if (owners.size > 4) owners.delete(owners.keys().next().value!);
  }
  return index;
}
subscribeLocalData(({workspace, key}) => owners.get(workspace)?.changed(key));


// Only recently opened titles keep their note text alive. A replaced summary object invalidates its detail cache.
const details = new Map<RecordBook, {request:Promise<ReadingRecord[]>; rows?: ReadingRecord[]}>();
export function cachedRecordDetails(book?: RecordBook) {return book && details.get(book)?.rows;}
export function readingRecordDetails(owner: string, book: RecordBook) {
  const previous = details.get(book);
  if (previous) return previous.request;
  const request = readBook(owner, book.mode, book.id).then(rows => {
    rows.sort((a,b) => b.time - a.time);
    const entry = details.get(book);
    if (entry) entry.rows = rows;
    return rows;
  }).catch(error => {details.delete(book); throw error;});
  details.set(book, {request});
  if (details.size > 4) details.delete(details.keys().next().value!);
  return request;
}
