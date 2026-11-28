import type {DiskMergeSource} from './disk-records';
import {englishConversationKey, excludedFromBackup} from './backup-inventory';
import {streamingFileHash} from './file-hash';
import {bookEntry, type LibraryEntry} from '../library-types';
import type {ReaderBook} from '../sample-book';
import {chineseContentRevision, chineseProgress, compareChinesePosition, defaultChinesePosition, textAnnotationColor, validateChineseAnnotations, validateChinesePosition, type ChineseAnnotation, type ChineseBookState} from '../chinese-types';
import {researchPaperIdSchema, validateResearchCloudPaper, validateResearchCloudPositions, type ResearchCloudPaper} from '../research-cloud-types';
import {favoriteSchema, type Favorite} from '../favorite-types';
import {mergeResearchGuide, researchGuideKey, researchGuideSchema} from '../research-guide';
import {mergeArchivedTranslationCache} from '../research-translation-cache';

import {workspaceBookRevision} from '../reading-workspace-session';
import type {ReadingConversations} from '../reading-conversations';
import type {EnglishAnnotations} from './english-annotations';
import type {ResearchNote} from '../research-storage';
import type {ResearchHighlight} from '../research-highlight-types';

type BookMode = 'english' | 'chinese';
type Annotation = {id: string};
type SavedFavorite = Favorite & {deletedAt?: number; revision?: number};
type ArchiveMergeInput = {keys(): Iterable<string>; get(key: string): unknown | Promise<unknown>};
type MergeOptions = {progress?: 'keep' | 'import'; stage?: (key: string, value: unknown) => Promise<void>};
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
  const assets = new Set<string>();
  if (value.assets !== undefined && !Array.isArray(value.assets)) throw new Error('书籍图片附件无效。');
  for (const asset of value.assets ?? []) {
    if (!asset || typeof asset.id !== 'string' || assets.has(asset.id) || typeof asset.data !== 'string' ||
      !Number.isFinite(asset.width) || !Number.isFinite(asset.height)) throw new Error('书籍图片附件无效。');
    assets.add(asset.id);
  }
  for (const chapter of value.chapters) {
    if (chapter.illustrations !== undefined && (!Array.isArray(chapter.illustrations) ||
        chapter.illustrations.some(item => !item || !assets.has(item.imageId)))) {
      throw new Error('书内图片引用缺少对应附件。');
    }
  }
  return value;
}
function noteSignature<T extends Annotation>(item: T) {
  const {id, createdAt, updatedAt, ...body} = item as T & {createdAt?: number; updatedAt?: number};
  return stable(body);
}
type SavedMark = ChineseAnnotation | ResearchNote | ResearchHighlight;
function markSignature(mark: SavedMark) {
  // Earlier versions attached a color to standalone notes. It is not an edit.
  if ('contentRevision' in mark) return noteSignature({...mark, color: textAnnotationColor(mark)});
  if ('content' in mark) return noteSignature({...mark, color: mark.kind === 'bookmark' ? mark.color : undefined});
  return noteSignature({...mark, note: mark.note || undefined});
}

async function mergeAnnotations<T extends SavedMark>(current: T[], incoming: T[], tombstones?: Record<string, number>) {
  const result = [...current], ids = new Set(current.map(value => value.id));
  const signatures = new Set(current.map(markSignature));
  const added: T[] = [];
  for (const item of incoming) {
    const signature = markSignature(item);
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
function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function archivedConversations(value: unknown): ReadingConversations<unknown> | undefined {
  const store = objectRecord(value);
  if (!store || typeof store.activeId !== 'string' || !Array.isArray(store.threads) ||
      !store.threads.every(thread => typeof thread?.id === 'string' && typeof thread.title === 'string' && objectRecord(thread.data)) ||
      !store.threads.some(thread => thread.id === store.activeId)) return;
  return store as ReadingConversations<unknown>;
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
/** Reject mismatched portable records before publishing to any active library. */
export function validateArchivedRecord(key: string, value: unknown, sizeOf: (key: string) => number | undefined) {
  const book = /^(?:english|chinese):book:(.+)$/.exec(key);
  if (book) validateBook(value, book[1]);
  const entry = /^(?:english|chinese):entry:(.+)$/.exec(key);
  if (entry) {
    const item = value as LibraryEntry | undefined;
    if (!item || item.id !== entry[1] || typeof item.title !== 'string' || typeof item.author !== 'string' ||
        !Number.isInteger(item.chapterCount) || !Number.isFinite(item.progress) || !Number.isFinite(item.updatedAt)) {
      throw new Error('资料包中的阅读进度无效。');
    }
  }
  if (key.startsWith('research:paper:')) {
    const id = key.slice('research:paper:'.length);
    const paper = portableResearch(value, id);
    validatePaper(paper);
    if (paper.size !== sizeOf('research:file:' + id)) throw new Error('资料包中的原始 PDF 长度不一致。');
  }
  if (key.startsWith('favorites:')) {
    const favorite = favoriteSchema.parse(value);
    if (key !== 'favorites:' + favorite.id) throw new Error('资料包中的收藏编号无效。');
  }
  if (key === 'dictionary:selection') {
    const dictionary = value as {schema?: number; name?: string; size?: number; blob?: Blob} | undefined;
    if (dictionary?.schema !== 1 || typeof dictionary.name !== 'string' || !(dictionary.blob instanceof Blob) ||
        dictionary.blob.size !== dictionary.size) throw new Error('资料包中的词典文件无效。');
  }
}

function favoriteSignature(favorite: SavedFavorite) {
  return stable([favorite.bookId, favorite.kind, favorite.kind === 'word' ? favorite.text.toLowerCase() : favorite.text, favorite.anchor, favorite.meaning, favorite.details]);
}

/** Map archive IDs against the locked destination. On disk, stage each
 * record as it is resolved and read staged values through the transaction. */
export async function planArchiveMerge(source: DiskMergeSource, incoming: ArchiveMergeInput, options: MergeOptions = {}) {
  const changes = new Map<string, unknown>();
  const consumed = new Set<string>(), written = new Set<string>();
  const result: ArchiveMergeResult = {books: 0, papers: 0, annotations: 0, favorites: 0, skipped: 0, written: 0};
  const take = (key: string) => {consumed.add(key);return incoming.get(key);};
  const read = async (key: string) => changes.has(key) ? changes.get(key) : source.get(key);
  async function write(key: string, value: unknown) {
    if (options.stage) await options.stage(key, value);
    else changes.set(key, value);
    written.add(key);
  }
  async function addMissing(key: string, value: unknown) {
    if (value === undefined) return;
    if (await read(key) !== undefined) result.skipped++;
    else await write(key, value);
  }
  async function mergePreprocessingRecord(key: string, value: Record<string, unknown>) {
    const current = objectRecord(await read(key));
    if (!current) return write(key, value);
    const sameRevision = typeof current.revision === 'string' && current.revision === value.revision;
    if (sameRevision && key.startsWith('preprocess:batch:')) {
      if ((current.status === 'partial' || current.status === 'failed') &&
          (value.status === 'complete' || value.status === undefined) && Array.isArray(value.scenes) && value.scenes.length) {
        return write(key, value);
      }
    } else if (sameRevision && (current.status === 'paused' || current.status === 'failed' || current.status === 'budget-paused') &&
               value.status === 'completed' && typeof value.spec === 'string' && current.spec === value.spec &&
               typeof value.total === 'number' && value.total > 0 && current.total === value.total && value.total === value.completed &&
               stable(current.chapters) === stable(value.chapters) &&
               !current.inFlight && !current.reserved && !current.needsAcknowledgement && !current.unconfirmed) {
      return write(key, value);
    }
    result.skipped++;
  }
  async function mergeConversationRecord(key: string, incomingValue: unknown, nested: boolean) {
    if (incomingValue === undefined) return;
    const current = await read(key);
    if (current === undefined) return write(key, incomingValue);
    const localRecord = objectRecord(current), importedRecord = objectRecord(incomingValue);
    const localValue = objectRecord(localRecord?.value);
    const local = archivedConversations(nested ? localValue?.conversations : current);
    const imported = archivedConversations(nested ? objectRecord(importedRecord?.value)?.conversations : incomingValue);
    if (!local || !imported || nested && localRecord?.revision !== importedRecord?.revision) {
      result.skipped++;
      return;
    }
    // Distinct threads may legitimately have the same title and empty draft.
    // Match by identity; retain a stable second copy when both sides edited it.
    const threads = new Map(local.threads.map(thread => [thread.id, thread]));
    for (const thread of imported.threads) {
      const existing = threads.get(thread.id);
      if (!existing) {threads.set(thread.id, thread); continue;}
      const signature = noteSignature(thread);
      if (noteSignature(existing) === signature) continue;
      const id = 'imported-' + await digest([thread.id, signature]);
      if (!threads.has(id)) threads.set(id, withId(thread, id));
    }
    if (threads.size === local.threads.length) {result.skipped++; return;}
    const conversations = {...local, threads: [...threads.values()]};
    await write(key, nested ? {...localRecord, value: {...localValue, conversations}} : conversations);
  }
  const englishChatBooks = new Set<string>();
  for (const key of incoming.keys()) {
    const match = englishConversationKey.exec(key);
    if (match) englishChatBooks.add(match[1]);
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
      const book = validateBook(await take(key), id);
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
      const entry = await take(mode + ':entry:' + id) as LibraryEntry | undefined;
      if (!existing) {
        await write(prefix + target, targetBook);
        await write(mode + ':entry:' + target, bookEntry(targetBook, entry, entry?.updatedAt ?? Date.now()));
        byFingerprint.set(fingerprint, target);
        result.books++;
      } else {
        result.skipped++;
        if (mode === 'english' && options.progress === 'import' && entry) {
          const entryKey = mode + ':entry:' + target;
          const current = await read(entryKey) as LibraryEntry | undefined;
          const next = bookEntry(targetBook, entry, entry.updatedAt);
          const sameChapter = current?.chapter === next.chapter;
          const samePosition = next.paragraph !== undefined
            ? sameChapter && current?.paragraph === next.paragraph && current?.offset === next.offset
            : sameChapter && current?.paragraph === undefined && current?.page === next.page;
          if (!samePosition || current?.lastReadAt !== next.lastReadAt) {
            await write(entryKey, {...(current || next), chapter: next.chapter, page: next.page, paragraph: next.paragraph,
              offset: next.offset, pageCount: next.pageCount, progress: next.progress, updatedAt: next.updatedAt, lastReadAt: next.lastReadAt});
          }
        }
      }
      const file = await take(mode + ':file:' + id);
      if (file !== undefined && !(file instanceof Blob)) throw new Error('资料包中的书籍原文件无效。');
      await addMissing(mode + ':file:' + target, file);
      if (mode === 'english') {
        if (englishChatBooks.has(id)) {
          const oldKey = 'conversation:plot:' + id + ':' + workspaceBookRevision(book);
          const newKey = 'conversation:plot:' + target + ':' + workspaceBookRevision(targetBook);
          await mergeConversationRecord(newKey, await take(oldKey), false);
        }
        const restored=await take('english:annotations:'+id) as EnglishAnnotations|undefined;
        if(restored){
          if(restored.bookId!==id||!Array.isArray(restored.annotations))throw new Error('资料包中的英文批注无效。');
          const revision=await chineseContentRevision(targetBook),current=await read('english:annotations:'+target) as EnglishAnnotations|undefined;
          const normalized=validateChineseAnnotations(targetBook,revision,restored.annotations.map(item=>({...item,contentRevision:revision})));
          const annotations=await mergeAnnotations(validateChineseAnnotations(targetBook,revision,current?.annotations||[]),normalized);
          result.annotations+=annotations.added.length;
          if(!current||annotations.added.length)await write('english:annotations:'+target,{bookId:target,contentRevision:revision,annotations:validateChineseAnnotations(targetBook,revision,annotations.result),updatedAt:current?Date.now():restored.updatedAt});
        }
      }
      if (mode === 'chinese') {
        const revision = await chineseContentRevision(targetBook);
        const restored = await take('chinese:state:' + id) as ChineseBookState | undefined;
        const current = await read('chinese:state:' + target) as ChineseBookState | undefined;
        const normalized = (restored?.annotations || []).map(item => ({...item, contentRevision: revision}));
        const annotations = await mergeAnnotations(validateChineseAnnotations(targetBook, revision, current?.annotations || []), validateChineseAnnotations(targetBook, revision, normalized));
        result.annotations += annotations.added.length;
        const importedPosition = restored && options.progress === 'import' ? validateChinesePosition(targetBook, restored.position) : undefined;
        if (!current || annotations.added.length || importedPosition && (compareChinesePosition(current.position, importedPosition) !== 0 || current.lastReadAt !== restored?.lastReadAt)) {
          const base: ChineseBookState = current || restored || {
            bookId: target, contentRevision: revision, readingType: 'general', sourceLanguage: targetBook.metadata?.language || 'zh',
            annotations: [], position: defaultChinesePosition(targetBook, entry), progress: entry?.progress || 0, version: 1, updatedAt: Date.now(),
          };
          const state: ChineseBookState = {...base, bookId: target, readingProfile: 'chinese', contentRevision: revision,
            annotations: validateChineseAnnotations(targetBook, revision, annotations.result),
            ...(importedPosition ? {position: importedPosition, progress: chineseProgress(targetBook, importedPosition),lastReadAt:restored?.lastReadAt} : {}),
            version: current ? current.version + 1 : Math.max(1, base.version || 0),
            updatedAt: current ? Date.now() : base.updatedAt};
          await write('chinese:state:' + target, state);
        }
        const session = await take('chinese:session:' + id);
        if (session && typeof session === 'object') await mergeConversationRecord('chinese:session:' + target, {...session, revision}, true);
      }
    }
  }

  for (const key of incoming.keys()) {
    if (!key.startsWith('research:paper:')) continue;
    const id = key.slice('research:paper:'.length);
    const paper = portableResearch(await take(key), id);
    const file = await take('research:file:' + id);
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
    const importProgress = options.progress === 'import' &&
      (current?.page !== paper.page || current?.relativeTop !== paper.relativeTop);
    if (!current || notes.added.length || highlights.added.length || importProgress) {
      const base = current || paper;
      const next: ResearchCloudPaper = {...base, id: target, pageCount: Math.max(base.pageCount, paper.pageCount),
        ...(importProgress ? {page: paper.page, relativeTop: paper.relativeTop} : {}),
        notes: notes.result, highlights: highlights.result,
        noteVersions: {...base.noteVersions, ...Object.fromEntries(notes.added.map(item => [item.id, base.noteVersions[item.id] || 1]))},
        highlightVersions: {...base.highlightVersions, ...Object.fromEntries(highlights.added.map(item => [item.id, base.highlightVersions[item.id] || 1]))},
        revision: current ? current.revision + 1 : base.revision, updatedAt: current ? Date.now() : base.updatedAt,
      };
      validatePaper(next);
      await write('research:paper:' + target, next);
    }
    if (!current) result.papers++;else result.skipped++;
    await addMissing('research:file:' + target, file);
    const guideValue = await take(researchGuideKey(id));
    if (guideValue !== undefined) {
      const guide = researchGuideSchema.parse(guideValue);
      if (paper.pageCount && paper.pageCount !== guide.pageCount) throw new Error('资料包中的科研导读与原始 PDF 的页数不符。');
      const key = researchGuideKey(target);
      const stored = researchGuideSchema.safeParse(await read(key));
      const existing = stored.success ? stored.data : undefined;
      const merged = mergeResearchGuide(existing, guide);
      if (merged === existing) result.skipped++; else await write(key, merged);
    }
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
    const original = await take(key) as SavedFavorite | undefined;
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
    await write('favorites:' + id, {...favorite, id, revision: 1});
    favoriteIds.set(row.id, {id, added: true});
    knownFavorites.set(signature, id);
    result.favorites++;
  }

  for (const key of incoming.keys()) {
    if (consumed.has(key) || excludedFromBackup(key)) continue;
    if (/^research:session-image:[0-9a-f]{64}$/.test(key)) {
      // This ID addresses the image bytes, independent of the paper ID.
      await addMissing(key, await incoming.get(key));
      continue;
    }
    if (key.startsWith('reviews:')) {
      const favorite = favoriteIds.get(key.slice('reviews:'.length));
      if (favorite) await addMissing('reviews:' + favorite.id, await incoming.get(key));
      continue;
    }
    const research = /^research:(session|ocr|visual|translation):([^:]+)(.*)$/.exec(key);
    if (research) {
      const [, type, id, suffix] = research;
      const target = researchIds.get(id);
      if (target) {
        const value = await incoming.get(key);
        const restored = type === 'session' && id !== target && value && typeof value === 'object' &&
          (value as {revision?: string}).revision === id ? {...value, revision: target} : value;
        const targetKey = 'research:' + type + ':' + target + suffix;
        if (type === 'session' && !suffix) await mergeConversationRecord(targetKey, restored, true);
        else if (type === 'translation') {
          const current = await read(targetKey);
          const merged = mergeArchivedTranslationCache(suffix, current, restored);
          if (merged === current) result.skipped++; else await write(targetKey, merged);
        } else await addMissing(targetKey, restored);
      }
      continue;
    }
    if (key.startsWith('preprocess:batch:')) {
      const batch = objectRecord(await incoming.get(key));
      if (batch) await mergePreprocessingRecord(key, batch);
      continue;
    }
    if (key.startsWith('preprocess:task:')) {
      const value = await incoming.get(key) as {bookId?: string; shelf?: BookMode; revision?: string} | undefined;
      if (!value || typeof value !== 'object') continue;
      const sourceId = key.slice('preprocess:task:'.length);
      if ((value.shelf === 'english' || value.shelf === 'chinese') && value.bookId) {
        const target = bookIds[value.shelf].get(value.bookId);
        if (target) {
          const current = await read('preprocess:task:' + target) as typeof value;
          const belongsElsewhere = current && (current.shelf ? current.shelf !== value.shelf : current.revision !== value.revision);
          const scoped = sourceId === value.shelf + ':' + value.bookId || belongsElsewhere;
          const taskId = scoped ? value.shelf + ':' + target : target;
          await mergePreprocessingRecord('preprocess:task:' + taskId, {...value, bookId: target});
        }
      } else {
        const mapped = new Set([bookIds.english.get(sourceId), bookIds.chinese.get(sourceId)]);
        for (const target of mapped) if (target) await mergePreprocessingRecord('preprocess:task:' + target, {...value, bookId: target});
      }
      continue;
    }
    if (englishConversationKey.test(key) || /^(?:english:(?:book|entry|file|annotations)|chinese:(?:book|entry|file|state|session)|research:(?:paper|file|guide)):/.test(key)) {
      result.skipped++;
      continue;
    }
    // Portable settings and caches have no user-visible duplicate record.
    await addMissing(key, await incoming.get(key));
  }
  result.written = written.size;
  return {changes, result};
}
