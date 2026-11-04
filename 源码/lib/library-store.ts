import {validateBookImages} from './book-images';
import {env} from 'cloudflare:workers';
import {sampleBook, type ReaderBook} from './sample-book';
import {bookEntry, type LibraryEntry, type ReadingPosition} from './library-types';
import {annotateBook,bookLayout} from './book-content';
import {saveContentIndex,removeContextIndex} from './context-store';
import {readerTextStorage,d1TextStorageEnabled,textTransferManifest,textTransferPart} from './text-storage';
import {removeBookIndex} from './book-index-store';
import {ensureBookPreparation} from './book-preparation';
import {preparationProgress} from './book-preparation';

type BookRow = {id: string; title: string; author: string; format: string; chapter_count: number;
  object_key: string | null; deleted: number; chapter_index: number; page_index: number; progress: number; updated_at: number;
  preparation_status?:string;preparation_completed?:number;preparation_total?:number;preparation_error?:string|null;preparation_next?:number};

export class LibraryError extends Error {
  constructor(message: string, public status = 400) {super(message);}
}
function bindings() {
  if (!env.DB) throw new LibraryError('书架暂时无法连接，请稍后重试。', 503);
  return {db: env.DB};
}
function entry(row: BookRow): LibraryEntry {
  return {id: row.id, title: row.title, author: row.id === sampleBook.id ? sampleBook.author : row.author, format: row.format,
    chapterCount: row.chapter_count, chapter: row.chapter_index, page: row.page_index,
    progress: row.progress, updatedAt: row.updated_at, isSample: row.id === sampleBook.id,
    ...(row.preparation_status?{preparation:preparationProgress({status:row.preparation_status,completed:row.preparation_completed||0,total:row.preparation_total||0,error:row.preparation_error||null,next_at:row.preparation_next||0})}:{})};
}
export async function listBooks(owner: string) {
  const {db} = bindings();
  const result = await db.prepare(`SELECT b.*,j.status AS preparation_status,j.completed AS preparation_completed,j.total AS preparation_total,j.error AS preparation_error,j.next_at AS preparation_next
    FROM library_books b LEFT JOIN reading_index_jobs j ON j.owner_id=b.owner_id AND j.book_id=b.id
    WHERE b.owner_id=? AND (b.deleted=0 OR b.id=?) ORDER BY b.updated_at DESC,b.id ASC`).bind(owner, sampleBook.id).all<BookRow>();
  const entries = result.results.filter(row => !row.deleted).map(entry);
  return result.results.some(row => row.id === sampleBook.id) ? entries : [bookEntry(sampleBook), ...entries];
}
async function ownedRow(owner: string, id: string) {
  return bindings().db.prepare('SELECT * FROM library_books WHERE owner_id = ? AND id = ?').bind(owner, id).first<BookRow>();
}
export async function getLibraryEntry(owner:string,id:string){
  const row=await ownedRow(owner,id);if(!row&&id===sampleBook.id)return {entry:bookEntry(sampleBook)};
  if(!row||row.deleted)throw new LibraryError('这本书不在你的书架中。',404);
  return {entry:entry(row)};
}
export async function getLibraryTransfer(owner:string,id:string){
  const row=await ownedRow(owner,id);
  if(row?.deleted||(!row&&id!==sampleBook.id))throw new LibraryError('这本书不在你的书架中。',404);
  if(id===sampleBook.id||!d1TextStorageEnabled())return getBook(owner,id);
  if(!row?.object_key)throw new LibraryError('这本书不在你的书架中。',404);
  return {entry:entry(row),transfer:await textTransferManifest(owner,row.object_key)};
}
export async function getLibraryTransferPart(owner:string,id:string,version:string,part:number,segment:number){
  const row=await ownedRow(owner,id);if(!row?.object_key||row.deleted)throw new LibraryError('这本书不在你的书架中。',404);
  if(!d1TextStorageEnabled())throw new LibraryError('当前书籍不使用分块读取。',400);
  return textTransferPart(owner,row.object_key,version,part,segment);
}
export async function getBook(owner: string, id: string) {
  const row = await ownedRow(owner, id);
  if (row?.deleted) throw new LibraryError('这本书已从书架移除。', 404);
  if (id === sampleBook.id) return {book: sampleBook, entry: row ? entry(row) : bookEntry(sampleBook)};
  if (!row?.object_key) throw new LibraryError('这本书不在你的书架中。', 404);
  const object = await readerTextStorage(owner).get(row.object_key);
  if (!object) throw new LibraryError('书籍内容暂时无法读取，请稍后重试。', 503);
  const book=annotateBook(await object.json<ReaderBook>());return {book,entry:{...entry(row),chapterCount:bookLayout(book).sections.length}};
}
export function validateBook(input: unknown): ReaderBook {
  if (!input || typeof input !== 'object') throw new LibraryError('书籍内容无效。');
  const value = input as Record<string, unknown>;
  if (typeof value.title !== 'string' || !value.title.trim() || value.title.length > 1000 ||
      typeof value.author !== 'string' || value.author.length > 1000 ||
      typeof value.format !== 'string' || value.format.length > 80 ||
      !Array.isArray(value.chapters) || !value.chapters.length || value.chapters.length > 1500)
    throw new LibraryError('书籍格式或章节数量无效。');
  let size = 0;
  const chapters = value.chapters.map((item: unknown, index: number) => {
    if (!item || typeof item !== 'object') throw new LibraryError('章节内容无效。');
    const chapter = item as Record<string, unknown>;
    if (typeof chapter.title !== 'string' || chapter.title.length > 2000 ||
        !Array.isArray(chapter.paragraphs) || chapter.paragraphs.length > 100000 ||
        !chapter.paragraphs.every((p: unknown) => typeof p === 'string')) throw new LibraryError('章节内容无效。');
    const paragraphs = chapter.paragraphs as string[];
    for (const paragraph of paragraphs) size += paragraph.length;
    if (size > 8_000_000) throw new LibraryError('书籍文字过多，请选择较小的文件。', 413);
    return {id: `chapter-${index + 1}`, title: chapter.title, paragraphs,...(chapter.kind==='information'?{kind:'information' as const}:{})};
  });
  const metadata:NonNullable<ReaderBook['metadata']>={};
  if(value.metadata&&typeof value.metadata==='object')for(const key of ['identifier','language','publisher','translator'] as const){const field=(value.metadata as Record<string,unknown>)[key];if(typeof field==='string'&&field.length<=500)metadata[key]=field.trim();}
  let images:ReturnType<typeof validateBookImages>;
  try{images=validateBookImages(value,chapters);}catch(error){throw new LibraryError(error instanceof Error?error.message:'插图数据无效。');}
  return annotateBook({id: crypto.randomUUID(), title: value.title.trim(), author: value.author, format: value.format, chapters:chapters.map((chapter,index)=>({...chapter,...(images.illustrations[index]?.length?{illustrations:images.illustrations[index]}:{})})),...(images.assets?.length?{assets:images.assets}:{}),...(Object.keys(metadata).length?{metadata}:{})});
}
export async function addBook(owner: string, input: unknown, importId?:string) {
  if(importId&&!/^[a-f0-9-]{36}$/i.test(importId))throw new LibraryError('导入标识无效，请重新选择书籍。');
  const validated=validateBook(input),book=importId?{...validated,id:importId}:validated, now = Date.now(), metadata = bookEntry(book, undefined, now);
  if(importId){const previous=await ownedRow(owner,importId);if(previous){
    if(previous.deleted)throw new LibraryError('这次导入的书籍已移除，请重新选择文件。',409);
    if(previous.title!==book.title||previous.author!==book.author||previous.format!==book.format||previous.chapter_count!==metadata.chapterCount)throw new LibraryError('导入标识与书籍不一致，请重新选择文件。',409);
    return getBook(owner,importId);
  }}
  const {db} = bindings(), bucket = readerTextStorage(owner), key = importId?`reader-books/${encodeURIComponent(owner)}/${book.id}.json`:`reader-books/${book.id}.json`;
  if (d1TextStorageEnabled()) {
    const count = await db.prepare('SELECT COUNT(*) AS count FROM library_books WHERE owner_id=? AND deleted=0 AND object_key IS NOT NULL').bind(owner).first<{count:number}>();
    if ((count?.count ?? 0) >= 20) throw new LibraryError('当前每个账号最多保存 20 本导入书籍，请先移除不需要的书籍。', 413);
  }
  const version=await bucket.put(key, JSON.stringify(book));
  try {
    const inserted = await db.prepare(`INSERT INTO library_books (owner_id, id, title, author, format, chapter_count, object_key, chapter_index, page_index, progress, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ?=0 OR
      (SELECT COUNT(*) FROM library_books WHERE owner_id=? AND deleted=0 AND object_key IS NOT NULL)<20
      ON CONFLICT(owner_id,id) DO NOTHING`)
      .bind(owner, book.id, book.title, book.author, book.format, metadata.chapterCount, key, metadata.chapter, metadata.page, 0, now, now, d1TextStorageEnabled()?1:0, owner).run();
    if (!inserted.meta.changes) {if(importId&&(await ownedRow(owner,importId))?.deleted===0)return getBook(owner,importId);throw new LibraryError('当前每个账号最多保存 20 本导入书籍，请先移除不需要的书籍。', 413);}
  } catch (error) {await bucket.delete(key).catch(() => {}); throw error;}
  // The original is authoritative. A failed derived-index write can be safely
  // rebuilt on first use and must not discard an already imported book.
  if (!d1TextStorageEnabled()) await saveContentIndex(owner,book).catch(()=>console.warn('Reader content index deferred until first use'));
  const preparation=await ensureBookPreparation(owner,book.id).catch(()=>{console.warn('Reader background preparation deferred until opening');return undefined;});
  return {book, entry: {...metadata, progress: 0,...(preparation?{preparation}:{})},...(version?{version}:{})};
}
export async function savePosition(owner: string, id: string, input: unknown) {
  if (!input || typeof input !== 'object') throw new LibraryError('阅读位置无效。');
  const position = input as ReadingPosition;
  const {book} = await getBook(owner, id);
  const chapter = position.chapter, page = position.page;
  if (!Number.isInteger(chapter) || chapter < 0 || chapter >= book.chapters.length ||
      !Number.isInteger(page) || page < 0 || page >= Math.max(1, Math.ceil(book.chapters[chapter].paragraphs.length / 3)))
    throw new LibraryError('阅读位置超出书籍范围。');
  const metadata = bookEntry(book, position, Date.now());
  if (id === sampleBook.id) {
    const saved = await bindings().db.prepare('INSERT INTO library_books (owner_id, id, title, author, format, chapter_count, object_key, chapter_index, page_index, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, id) DO UPDATE SET chapter_index = excluded.chapter_index, page_index = excluded.page_index, progress = excluded.progress, updated_at = excluded.updated_at WHERE library_books.deleted = 0')
      .bind(owner, id, book.title, book.author, book.format, book.chapters.length, chapter, page, metadata.progress, metadata.updatedAt, metadata.updatedAt).run();
    if (!saved.meta.changes) throw new LibraryError('这本书已从书架移除。', 404);
  } else {
    const saved = await bindings().db.prepare('UPDATE library_books SET chapter_index = ?, page_index = ?, progress = ?, updated_at = ?, chapter_count = ? WHERE owner_id = ? AND id = ? AND deleted = 0')
      .bind(chapter, page, metadata.progress, metadata.updatedAt, metadata.chapterCount, owner, id).run();
    if (!saved.meta.changes) throw new LibraryError('这本书已从书架移除。', 404);
  }
  return metadata;
}

export async function removeBook(owner: string, id: string) {
  const {db} = bindings(), bucket = readerTextStorage(owner);
  await db.prepare('DELETE FROM reading_index_jobs WHERE owner_id=? AND book_id=?').bind(owner,id).run();
  await db.prepare("UPDATE reading_analysis_jobs SET status='cancelled',lease_until=0,updated_at=? WHERE owner_id=? AND book_id=? AND status<>'done'").bind(Date.now(),owner,id).run();
  const clearJobs=()=>db.batch([
    db.prepare('DELETE FROM reading_job_notes WHERE job_id IN (SELECT id FROM reading_analysis_jobs WHERE owner_id=? AND book_id=?)').bind(owner,id),
    db.prepare('DELETE FROM reading_analysis_jobs WHERE owner_id=? AND book_id=?').bind(owner,id),
  ]);
  if (id === sampleBook.id) {
    const now = Date.now();
    // Keep a per-user marker so the default example stays off the shelf after refresh.
    await db.prepare('INSERT INTO library_books (owner_id, id, title, author, format, chapter_count, object_key, deleted, chapter_index, page_index, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 1, 0, 0, 0, ?, ?) ON CONFLICT(owner_id, id) DO UPDATE SET deleted = 1, chapter_index = 0, page_index = 0, progress = 0, updated_at = excluded.updated_at')
      .bind(owner, id, sampleBook.title, sampleBook.author, sampleBook.format, sampleBook.chapters.length, now, now).run();
    await db.prepare('DELETE FROM reading_analysis_cutoffs WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
    await db.prepare('DELETE FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
    await db.prepare('DELETE FROM reading_summary_blocks WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
    await db.prepare('DELETE FROM chinese_reading_books WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
    await removeContextIndex(owner,id);
    await removeBookIndex(owner,id);
    await clearJobs();
    return;
  }
  const row = await ownedRow(owner, id);
  if (!row) throw new LibraryError('这本书不在你的书架中。', 404);
  // Hide while cleaning up, and block late progress writes from reviving the book.
  await db.prepare('UPDATE library_books SET deleted = 1 WHERE owner_id = ? AND id = ?').bind(owner, id).run();
  try {if (row.object_key) await bucket.delete(row.object_key);}
  catch (error) {
    if (!row.deleted) await db.prepare('UPDATE library_books SET deleted = 0 WHERE owner_id = ? AND id = ?').bind(owner, id).run();
    throw error;
  }
  await db.prepare('DELETE FROM reading_analysis_cutoffs WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
  await db.prepare('DELETE FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
  await db.prepare('DELETE FROM reading_summary_blocks WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
  await db.prepare('DELETE FROM chinese_reading_books WHERE owner_id = ? AND book_id = ?').bind(owner, id).run();
  await removeContextIndex(owner,id);
  await removeBookIndex(owner,id);
  await clearJobs();
  await db.prepare('DELETE FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 1').bind(owner, id).run();
}

export async function restoreSample(owner: string, id: string) {
  if (id !== sampleBook.id) throw new LibraryError('只能重新打开内置示例。', 404);
  const row = await ownedRow(owner, id);
  if (row && !row.deleted) return getBook(owner, id);
  const now = Date.now();
  await bindings().db.prepare('INSERT INTO library_books (owner_id, id, title, author, format, chapter_count, object_key, deleted, chapter_index, page_index, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, 0, ?, 0) ON CONFLICT(owner_id, id) DO UPDATE SET deleted = 0, chapter_index = 0, page_index = 0, progress = 0, updated_at = 0')
    .bind(owner, id, sampleBook.title, sampleBook.author, sampleBook.format, sampleBook.chapters.length, now).run();
  return {book: sampleBook, entry: {...bookEntry(sampleBook), progress: 0}};
}
