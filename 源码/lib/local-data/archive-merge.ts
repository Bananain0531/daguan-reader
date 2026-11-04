import type {DiskMergeSource} from './disk-records';
import {excludedFromBackup} from './backup-inventory';
import {streamingFileHash} from './file-hash';
import {bookEntry, type LibraryEntry} from '../library-types';
import type {ReaderBook} from '../sample-book';
import {chineseContentRevision, defaultChinesePosition, validateChineseAnnotations, type ChineseBookState} from '../chinese-types';
import {researchPaperIdSchema, validateResearchCloudPaper, validateResearchCloudPositions, type ResearchCloudPaper} from '../research-cloud-types';
import {favoriteSchema, type Favorite} from '../favorite-types';

type BookMode = 'english' | 'chinese';
type Annotation = {id: string};
type SavedFavorite = Favorite & {deletedAt?: number; revision?: number};
export type ArchiveMergeResult = {books: number; papers: number; annotations: number; favorites: number; skipped: number; written: number};

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (!item || Array.isArray(item) || typeof item !== 'object' || Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  }) ?? '';
}
const digest = async (value: unknown) => streamingFileHash(new Blob([stable(value)]));
function withId<T extends Annotation>(value: T, id: string): T {
  return {...value, id};
}
const bookFingerprint = (book: ReaderBook) => digest([
  book.format,
  book.chapters.map(({title, paragraphs, kind, illustrations}) => [title, paragraphs, kind, illustrations]),
  book.assets ?? [],
]);
function validateBook(book: unknown, id: string): ReaderBook {
  const value = book as ReaderBook | undefined;
  if (!value || value.id !== id || typeof value.title !== 'string' || typeof value.author !== 'string' ||
    typeof value.format !== 'string' || !Array.isArray(value.chapters) || !value.chapters.length ||
    value.chapters.some(chapter => !chapter || typeof chapter.id !== 'string' || typeof chapter.title !== 'string' ||
      !Array.isArray(chapter.paragraphs) || chapter.paragraphs.some(text => typeof text !== 'string'))) {
    throw new Error('资料包中的书籍记录无效。');
  }
  return value;
}
function noteSignature<T extends Annotation>(item: T) {
  const {id, createdAt, updatedAt, ...body} = item as T & {createdAt?: number; updatedAt?: number};
  return stable(body);
}
async function mergeAnnotations<T extends Annotation>(current: T[], incoming: T[], tombstones?: Record<string, number>) {
  const result = [...current], ids = new Set(current.map(value => value.id));
  const signatures = new Set(current.map(noteSignature));
  const added: T[] = [];
  for (const item of incoming) {
    const signature = noteSignature(item);
    if (signatures.has(signature)) continue;
    // Keep a local deletion, and keep visibly separate versions of edited notes.
    if (tombstones && Object.hasOwn(tombstones, item.id) && !ids.has(item.id)) continue;
    let id = item.id;
    if (ids.has(id)) id = 'imported-' + await digest([item.id, signature]);
    if (ids.has(id)) continue;
    const copy = withId(item, id);
    added.push(copy);
    result.push(copy);
    ids.add(id);
    signatures.add(signature);
  }
  return {result, added};
}
function portableResearch(value: unknown, id: string): ResearchCloudPaper {
  const row = value as ResearchCloudPaper;
  if (!row || row.id !== id) throw new Error('资料包中的科研记录无效。');
  return validateResearchCloudPaper(row);
}
function validatePaper(paper: ResearchCloudPaper) {
  validateResearchCloudPaper(paper);
  validateResearchCloudPositions(paper, paper.notes, paper.highlights || []);
}
function favoriteSignature(favorite: SavedFavorite) {
  return stable([favorite.bookId, favorite.kind, favorite.kind === 'word' ? favorite.text.toLowerCase() : favorite.text, favorite.anchor, favorite.meaning, favorite.details]);
}

/** Build the entire additive write set against the current library under the disk
 * lock. Identifiers within one archive never escape their own document mapping. */
export async function planArchiveMerge(source: DiskMergeSource, incoming: ReadonlyMap<string, unknown>) {
  const changes = new Map<string, unknown>();
  const consumed = new Set<string>();
  const result: ArchiveMergeResult = {books: 0, papers: 0, annotations: 0, favorites: 0, skipped: 0, written: 0};
  const take = (key: string) => {consumed.add(key);return incoming.get(key);};
  const read = async (key: string) => changes.has(key) ? changes.get(key) : source.get(key);
  async function addMissing(key: string, value: unknown) {
    if (value === undefined) return;
    if (await read(key) !== undefined) result.skipped++;
    else changes.set(key, value);
  }
  const bookIds = {english: new Map<string, string>(), chinese: new Map<string, string>()};
  const researchIds = new Map<string, string>();

  for (const mode of ['english', 'chinese'] as const satisfies readonly BookMode[]) {
    const prefix = mode + ':book:';
    const ids = [...incoming.keys()].filter(key => key.startsWith(prefix));
    if (!ids.length) continue;
    const byFingerprint = new Map<string, string>();
    for (const key of await source.keys(prefix)) {
      const id = key.slice(prefix.length);
      if (!await source.get(mode + ':entry:' + id)) continue;
      const current = validateBook(await source.get(key), id);
      byFingerprint.set(await bookFingerprint(current), id);
    }
    for (const key of ids) {
      const id = key.slice(prefix.length);
      const book = validateBook(take(key), id);
      const fingerprint = await bookFingerprint(book);
      let target = byFingerprint.get(fingerprint) ?? id;
      if (!byFingerprint.has(fingerprint) &&
        (await read(prefix + id) !== undefined || await read(mode + ':entry:' + id) !== undefined)) {
        target = 'imported-' + await digest([mode, id, fingerprint]);
      }
      bookIds[mode].set(id, target);
      const existing = await read(prefix + target) as ReaderBook | undefined;
      if (existing && await bookFingerprint(existing) !== fingerprint) throw new Error('资料包中的书籍编号冲突，请重新导出。');
      const targetBook = existing ?? withId(book, target);
      const entry = take(mode + ':entry:' + id) as LibraryEntry | undefined;
      if (!existing) {
        changes.set(prefix + target, targetBook);
        changes.set(mode + ':entry:' + target, bookEntry(targetBook, entry, entry?.updatedAt ?? Date.now()));
        byFingerprint.set(fingerprint, target);
        result.books++;
      } else result.skipped++;
      const file = take(mode + ':file:' + id);
      if (file !== undefined && !(file instanceof Blob)) throw new Error('资料包中的书籍原文件无效。');
      await addMissing(mode + ':file:' + target, file);
      if (mode === 'chinese') {
        const revision = await chineseContentRevision(targetBook);
        const restored = take('chinese:state:' + id) as ChineseBookState | undefined;
        const current = await read('chinese:state:' + target) as ChineseBookState | undefined;
        const normalized = (restored?.annotations || []).map(item => ({...item, contentRevision: revision}));
        const annotations = await mergeAnnotations(current?.annotations || [], normalized);
        result.annotations += annotations.added.length;
        if (!current || annotations.added.length) {
          const base: ChineseBookState = current || restored || {
            bookId: target, contentRevision: revision, readingType: 'general', sourceLanguage: targetBook.metadata?.language || 'zh',
            annotations: [], position: defaultChinesePosition(targetBook, entry), progress: entry?.progress || 0, version: 1, updatedAt: Date.now(),
          };
          const state: ChineseBookState = {...base, bookId: target, readingProfile: 'chinese', contentRevision: revision,
            annotations: validateChineseAnnotations(targetBook, revision, annotations.result),
            version: current ? current.version + 1 : Math.max(1, base.version || 0),
            updatedAt: current ? Date.now() : base.updatedAt};
          changes.set('chinese:state:' + target, state);
        }
        const session = take('chinese:session:' + id);
        if (session && typeof session === 'object') await addMissing('chinese:session:' + target, {...session, revision});
      }
    }
  }

  for (const key of incoming.keys()) {
    if (!key.startsWith('research:paper:')) continue;
    const id = key.slice('research:paper:'.length);
    const paper = portableResearch(take(key), id);
    const file = take('research:file:' + id);
    if (file !== undefined && !(file instanceof Blob)) throw new Error('资料包中的论文原文件无效。');
    if (file && file.size !== paper.size) throw new Error('资料包中的论文长度不一致。');
    // Research IDs are already content-addressed. Derive from the actual file
    // when present so a conflicting ID cannot attach notes to a different PDF.
    const target = file ? 'pdf-' + await streamingFileHash(file) : researchPaperIdSchema.parse(id);
    researchIds.set(id, target);
    const current = await read('research:paper:' + target) as ResearchCloudPaper | undefined;
    const notes = await mergeAnnotations(current?.notes || [], paper.notes, current?.noteVersions);
    const highlights = await mergeAnnotations(current?.highlights || [], paper.highlights || [], current?.highlightVersions);
    result.annotations += notes.added.length + highlights.added.length;
    if (!current || notes.added.length || highlights.added.length) {
      const base = current || paper;
      const next: ResearchCloudPaper = {...base, id: target, pageCount: Math.max(base.pageCount, paper.pageCount),
        notes: notes.result, highlights: highlights.result,
        noteVersions: {...base.noteVersions, ...Object.fromEntries(notes.added.map(item => [item.id, base.noteVersions[item.id] || 1]))},
        highlightVersions: {...base.highlightVersions, ...Object.fromEntries(highlights.added.map(item => [item.id, base.highlightVersions[item.id] || 1]))},
        revision: current ? current.revision + 1 : base.revision, updatedAt: current ? Date.now() : base.updatedAt,
      };
      validatePaper(next);
      changes.set('research:paper:' + target, next);
    }
    if (!current) result.papers++;else result.skipped++;
    await addMissing('research:file:' + target, file);
  }

  const favoriteIds = new Map<string, {id: string; added: boolean}>();
  const knownFavorites = new Map<string, string>();
  if ([...incoming.keys()].some(key => key.startsWith('favorites:'))) {
    for (const key of await source.keys('favorites:')) {
      const row = await source.get(key) as SavedFavorite | undefined;
      if (row && !row.deletedAt) knownFavorites.set(favoriteSignature(row), row.id);
    }
  }
  for (const key of incoming.keys()) {
    if (!key.startsWith('favorites:')) continue;
    const original = take(key) as SavedFavorite | undefined;
    if (!original || original.deletedAt) {result.skipped++;continue;}
    const row = favoriteSchema.parse(original);
    if (key !== 'favorites:' + row.id) throw new Error('资料包中的收藏编号无效。');
    const mappedBook = bookIds.english.get(row.bookId) ?? row.bookId;
    const favorite = {...row, bookId: mappedBook, available: !!await read('english:entry:' + mappedBook)};
    const signature = favoriteSignature(favorite);
    const duplicate = knownFavorites.get(signature);
    if (duplicate) {
      favoriteIds.set(row.id, {id: duplicate, added: false});result.skipped++;continue;
    }
    const current = await read(key) as SavedFavorite | undefined;
    if (current?.deletedAt && mappedBook === row.bookId) {result.skipped++;continue;}
    const id = !current && mappedBook === row.bookId ? row.id : 'imported-' + await digest([row.id, signature]);
    if (await read('favorites:' + id) !== undefined) {result.skipped++;continue;}
    changes.set('favorites:' + id, {...favorite, id, revision: 1});
    favoriteIds.set(row.id, {id, added: true});
    knownFavorites.set(signature, id);
    result.favorites++;
  }

  for (const [key, value] of incoming) {
    if (consumed.has(key) || excludedFromBackup(key)) continue;
    if (key.startsWith('reviews:')) {
      const favorite = favoriteIds.get(key.slice('reviews:'.length));
      if (favorite) await addMissing('reviews:' + favorite.id, value);
      continue;
    }
    const research = /^research:(session|legacy-file-only|ocr|visual|translation):([^:]+)(.*)$/.exec(key);
    if (research) {
      const [, type, id, suffix] = research;
      const target = researchIds.get(id);
      if (target) {
        const restored = type === 'session' && id !== target && value && typeof value === 'object' &&
          (value as {revision?: string}).revision === id ? {...value, revision: target} : value;
        await addMissing('research:' + type + ':' + target + suffix, restored);
      }
      continue;
    }
    if (key.startsWith('preprocess:task:')) {
      const id = key.slice('preprocess:task:'.length);
      const mapped = new Set([bookIds.english.get(id), bookIds.chinese.get(id)].filter((value): value is string => !!value));
      for (const target of mapped) {
        if (value && typeof value === 'object') await addMissing('preprocess:task:' + target, {...value, bookId: target});
      }
      continue;
    }
    if (/^(?:english:(?:book|entry|file)|chinese:(?:book|entry|file|state|session)|research:(?:paper|file)):/.test(key)) {
      result.skipped++;
      continue;
    }
    // Portable settings and caches have no user-visible duplicate record.
    await addMissing(key, value);
  }
  result.written = changes.size;
  return {changes, result};
}

