import {env} from 'cloudflare:workers';
import {analysisResultSchema,analysisSettingsSchema, defaultAnalysisSettings, type AnalysisResult,type AnalysisSettings, type ReadingCutoff} from './analysis-types';
import {AnalysisError} from './analysis-material';
import {sampleBook} from './sample-book';

function db() {if (!env.DB) throw new AnalysisError('阅读助手暂时无法保存，请稍后重试。', 503); return env.DB;}
export async function getAnalysisSettings(owner: string): Promise<AnalysisSettings> {
  const row = await db().prepare('SELECT settings_json FROM reading_analysis_settings WHERE owner_id = ?').bind(owner).first<{settings_json: string}>();
  if (!row) return defaultAnalysisSettings;
  const parsed = analysisSettingsSchema.safeParse(JSON.parse(row.settings_json));
  return parsed.success ? parsed.data : defaultAnalysisSettings;
}
export async function saveAnalysisSettings(owner: string, settings: AnalysisSettings) {
  await db().prepare('INSERT INTO reading_analysis_settings (owner_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at').bind(owner, JSON.stringify(settings), Date.now()).run();
  return settings;
}
export async function getReadingCutoff(owner: string, bookId: string): Promise<ReadingCutoff | null> {
  const row = await db().prepare('SELECT chapter_index, paragraph_index FROM reading_analysis_cutoffs WHERE owner_id = ? AND book_id = ?').bind(owner, bookId).first<{chapter_index: number; paragraph_index: number}>();
  return row ? {chapter: row.chapter_index, paragraph: row.paragraph_index} : null;
}
export async function saveReadingCutoff(owner: string, bookId: string, cutoff: ReadingCutoff) {
  // A delayed analysis must not restore state for an already deleted book.
  const result = await db().prepare('INSERT INTO reading_analysis_cutoffs (owner_id, book_id, chapter_index, paragraph_index, updated_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 0) OR (? = ? AND NOT EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 1)) ON CONFLICT(owner_id, book_id) DO UPDATE SET chapter_index = excluded.chapter_index, paragraph_index = excluded.paragraph_index, updated_at = excluded.updated_at')
    .bind(owner, bookId, cutoff.chapter, cutoff.paragraph, Date.now(), owner, bookId, bookId, sampleBook.id, owner, bookId).run();
  if (!result.meta.changes) throw new AnalysisError('书籍已经移除，请返回书架。', 404);
}
export async function getAnalysisCache(owner:string,bookId:string,key:string) {
  const row=await db().prepare('SELECT result_json FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ? AND cache_key = ? AND expires_at > ?').bind(owner,bookId,key,Date.now()).first<{result_json:string}>();
  if(!row)return null;
  try {const parsed=analysisResultSchema.safeParse(JSON.parse(row.result_json));return parsed.success?parsed.data:null;}catch{return null;}
}
export async function saveAnalysisCache(owner:string,bookId:string,key:string,result:AnalysisResult) {
  // Check book liveness at write time to keep delayed requests from restoring deleted state.
  await db().batch([
    db().prepare('DELETE FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ? AND expires_at <= ?').bind(owner,bookId,Date.now()),
    db().prepare('INSERT INTO reading_analysis_cache (owner_id, book_id, cache_key, result_json, expires_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 0) OR (? = ? AND NOT EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 1)) ON CONFLICT(owner_id, book_id, cache_key) DO UPDATE SET result_json = excluded.result_json, expires_at = excluded.expires_at')
      .bind(owner,bookId,key,JSON.stringify(result),Date.now()+3600000,owner,bookId,bookId,sampleBook.id,owner,bookId),
  ]);
}

export async function getSummaryBlock(owner:string,bookId:string,key:string):Promise<unknown|null>{
  const row=await db().prepare('SELECT payload_json FROM reading_summary_blocks WHERE owner_id = ? AND book_id = ? AND block_key = ?').bind(owner,bookId,key).first<{payload_json:string}>();
  if(!row)return null;try{return JSON.parse(row.payload_json);}catch{return null;}
}
export async function saveSummaryBlock(owner:string,bookId:string,key:string,payload:unknown){
  await db().prepare('INSERT INTO reading_summary_blocks (owner_id, book_id, block_key, payload_json, updated_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 0) OR (? = ? AND NOT EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 1)) ON CONFLICT(owner_id, book_id, block_key) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at')
    .bind(owner,bookId,key,JSON.stringify(payload),Date.now(),owner,bookId,bookId,sampleBook.id,owner,bookId).run();
}
