import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/app/chatgpt-auth';
import {localLegacyEnabled} from './account-config';
import {LibraryError} from './library-store';

export async function trustedLegacyOwner() {
  if (!localLegacyEnabled()) return null;
  const legacy = await getChatGPTUser();
  return legacy?.userId === 'local_seedy' ? legacy.userId : null;
}
export async function legacyCounts(owner: string | null) {
  if (!owner || !env.DB) return null;
  const claimed = await env.DB.prepare('SELECT legacy_owner_id FROM transight_legacy_claims WHERE legacy_owner_id = ?').bind(owner).first();
  if (claimed) return null;
  const books = await env.DB.prepare('SELECT COUNT(*) AS count FROM library_books WHERE owner_id = ? AND deleted = 0').bind(owner).first<{count: number}>();
  const favorites = await env.DB.prepare('SELECT COUNT(*) AS count FROM reading_favorites WHERE owner_id = ?').bind(owner).first<{count: number}>();
  return books?.count || favorites?.count ? {books: books?.count ?? 0, favorites: favorites?.count ?? 0} : null;
}
export async function importLegacyLibrary(owner: string, target: string) {
  const db = env.DB;
  if (!db || owner !== 'local_seedy' || !target.startsWith('transight:')) throw new LibraryError('无法导入原有书架。', 403);
  const counts = await legacyCounts(owner);
  if (!counts) throw new LibraryError('原有书架已导入，或没有可导入的内容。', 409);
  // D1 batches are atomic. A unique claim prevents a second account from
  // receiving the same library. Original object keys remain stable in either store.
  try {await db.batch([
    db.prepare('INSERT INTO transight_legacy_claims (legacy_owner_id, target_owner_id, claimed_at) VALUES (?, ?, ?)').bind(owner, target, Date.now()),
    ...(env.READER_STORAGE === 'd1' ? [
      db.prepare(`INSERT INTO reading_text_objects (owner_id,object_key,version,byte_length,part_count,updated_at)
        SELECT ?,o.object_key,o.version,o.byte_length,o.part_count,o.updated_at FROM reading_text_objects o
        JOIN library_books b ON b.owner_id=o.owner_id AND b.object_key=o.object_key WHERE o.owner_id=?`).bind(target, owner),
      db.prepare(`INSERT INTO reading_text_parts (owner_id,object_key,version,part_index,content)
        SELECT ?,p.object_key,p.version,p.part_index,p.content FROM reading_text_parts p
        JOIN library_books b ON b.owner_id=p.owner_id AND b.object_key=p.object_key WHERE p.owner_id=?`).bind(target, owner),
      db.prepare('DELETE FROM reading_text_parts WHERE owner_id=?').bind(owner),
      db.prepare('DELETE FROM reading_text_objects WHERE owner_id=?').bind(owner),
    ] : []),
    db.prepare(`INSERT INTO library_books (owner_id,id,title,author,format,chapter_count,object_key,deleted,chapter_index,page_index,progress,created_at,updated_at)
      SELECT ?,id,title,author,format,chapter_count,object_key,deleted,chapter_index,page_index,progress,created_at,updated_at FROM library_books WHERE owner_id = ?
      ON CONFLICT(owner_id,id) DO UPDATE SET chapter_index=excluded.chapter_index,page_index=excluded.page_index,progress=excluded.progress,deleted=excluded.deleted,updated_at=excluded.updated_at
      WHERE excluded.updated_at > library_books.updated_at`).bind(target, owner),
    db.prepare('DELETE FROM library_books WHERE owner_id = ?').bind(owner),
    db.prepare(`INSERT INTO reading_favorites (owner_id,id,book_id,kind,book_title,chapter_title,text,meaning,context,anchor_json,created_at,details_json)
      SELECT ?,id,book_id,kind,book_title,chapter_title,text,meaning,context,anchor_json,created_at,details_json FROM reading_favorites WHERE owner_id = ?
      ON CONFLICT(owner_id,id) DO UPDATE SET meaning=CASE WHEN trim(reading_favorites.meaning)='' THEN excluded.meaning ELSE reading_favorites.meaning END,details_json=json_patch(excluded.details_json,reading_favorites.details_json)`).bind(target, owner),
    db.prepare(`INSERT OR IGNORE INTO reading_word_reviews (owner_id,favorite_id,version,stage,interval_days,due_at,last_reviewed_at,lapses,last_event_id,last_rating)
      SELECT ?,favorite_id,version,stage,interval_days,due_at,last_reviewed_at,lapses,last_event_id,last_rating FROM reading_word_reviews WHERE owner_id = ?`).bind(target, owner),
    db.prepare('DELETE FROM reading_favorites WHERE owner_id = ?').bind(owner),
    db.prepare(`INSERT INTO reading_analysis_cutoffs (owner_id,book_id,chapter_index,paragraph_index,updated_at)
      SELECT ?,book_id,chapter_index,paragraph_index,updated_at FROM reading_analysis_cutoffs WHERE owner_id = ?
      ON CONFLICT(owner_id,book_id) DO UPDATE SET chapter_index=excluded.chapter_index,paragraph_index=excluded.paragraph_index,updated_at=excluded.updated_at
      WHERE excluded.updated_at > reading_analysis_cutoffs.updated_at`).bind(target, owner),
    db.prepare('DELETE FROM reading_analysis_cutoffs WHERE owner_id = ?').bind(owner),
    db.prepare(`INSERT OR IGNORE INTO reading_summary_blocks (owner_id,book_id,block_key,payload_json,updated_at)
      SELECT ?,book_id,block_key,payload_json,updated_at FROM reading_summary_blocks WHERE owner_id = ?`).bind(target, owner),
    db.prepare('DELETE FROM reading_summary_blocks WHERE owner_id = ?').bind(owner),
    db.prepare('INSERT OR IGNORE INTO reading_analysis_settings (owner_id, settings_json, updated_at) SELECT ?, settings_json, updated_at FROM reading_analysis_settings WHERE owner_id = ?').bind(target, owner),
    db.prepare('DELETE FROM reading_analysis_settings WHERE owner_id = ?').bind(owner),
    db.prepare('DELETE FROM reading_analysis_cache WHERE owner_id = ?').bind(owner),
    db.prepare(`INSERT OR IGNORE INTO reading_book_indexes(owner_id,book_id,generation,status,manifest_json,byte_length,updated_at)
      SELECT ?,book_id,generation,status,manifest_json,byte_length,updated_at FROM reading_book_indexes WHERE owner_id=?`).bind(target,owner),
    db.prepare(`INSERT OR IGNORE INTO reading_book_chunks(owner_id,book_id,ordinal,chapter_index,first_paragraph,last_paragraph,fingerprint,payload_json,search_text)
      SELECT ?,book_id,ordinal,chapter_index,first_paragraph,last_paragraph,fingerprint,payload_json,search_text FROM reading_book_chunks WHERE owner_id=?`).bind(target,owner),
    db.prepare('DELETE FROM reading_book_chunks WHERE owner_id=?').bind(owner),
    db.prepare('DELETE FROM reading_book_indexes WHERE owner_id=?').bind(owner),
    // Revoke an in-flight lease before moving a local legacy job. The new
    // account can explicitly resume it; an old response cannot cancel/revive it.
    db.prepare("UPDATE reading_analysis_jobs SET owner_id=?,status=CASE WHEN status='done' THEN 'done' ELSE 'paused' END,lease_token=NULL,lease_until=0 WHERE owner_id=?").bind(target,owner),
  ]);} catch (error) {
    const claimed = await db.prepare('SELECT legacy_owner_id FROM transight_legacy_claims WHERE legacy_owner_id = ?').bind(owner).first();
    if (claimed) throw new LibraryError('原有书架已经归入另一个账号，请刷新页面。', 409);
    throw error;
  }
  return counts;
}
