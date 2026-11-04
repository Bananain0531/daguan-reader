import {env} from 'cloudflare:workers';
import {LibraryError} from './library-store';
import {getFavorite, listFavorites} from './favorite-store';
import {initialWordReview, scheduleWordReview, wordReviewStateSchema, type WordReviewState, type ReviewInput} from './word-review';

function db() {if (!env.DB) throw new LibraryError('单词复习暂时无法连接，请稍后重试。', 503); return env.DB;}
type Row = {favorite_id: string; version: number; stage: number; interval_days: number; due_at: number; last_reviewed_at: number; lapses: number; last_event_id: string; last_rating: string};
function state(row: Row | null): WordReviewState {
  return row ? wordReviewStateSchema.parse({version: row.version, stage: row.stage, intervalDays: row.interval_days, dueAt: row.due_at, lastReviewedAt: row.last_reviewed_at, lapses: row.lapses}) : initialWordReview();
}
async function rowFor(owner: string, id: string) {
  return db().prepare('SELECT * FROM reading_word_reviews WHERE owner_id = ? AND favorite_id = ?').bind(owner, id).first<Row>();
}
export async function listWordReviews(owner: string, bookId?: string) {
  const favorites = (await listFavorites(owner)).filter(f => f.kind === 'word' && f.meaning.trim() && (!bookId || f.bookId === bookId));
  const rows = await db().prepare('SELECT * FROM reading_word_reviews WHERE owner_id = ?').bind(owner).all<Row>();
  const byId = new Map(rows.results.map(row => [row.favorite_id, row]));
  return favorites.map(favorite => ({favorite, review: state(byId.get(favorite.id) || null)}));
}
export async function saveWordReview(owner: string, input: ReviewInput) {
  const favorite = await getFavorite(owner, input.favoriteId);
  if (favorite.kind !== 'word') throw new LibraryError('目前仅支持收藏单词的复习。');
  if (!favorite.meaning.trim()) throw new LibraryError('请先在收藏中补充这个单词的意思，再开始复习。');
  const old = await rowFor(owner, input.favoriteId);
  if (old?.last_event_id === input.eventId) {
    if (old.last_rating !== input.rating) throw new LibraryError('同一次复习不能提交不同评价。');
    return state(old);
  }
  const previous = state(old);
  if (previous.version !== input.expectedVersion) throw new LibraryError('这个单词的进度已在其他页面更新，请重新读取复习列表。', 409);
  const next = scheduleWordReview(previous, input.rating, Date.now());
  // Guard both concurrent ratings and deletion while a review is in flight.
  const result = await db().prepare(`INSERT INTO reading_word_reviews
    (owner_id,favorite_id,version,stage,interval_days,due_at,last_reviewed_at,lapses,last_event_id,last_rating)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS
      (SELECT 1 FROM reading_favorites WHERE owner_id = ? AND id = ? AND kind = 'word' AND TRIM(meaning) != '')
    ON CONFLICT(owner_id,favorite_id) DO UPDATE SET
      version=excluded.version,stage=excluded.stage,interval_days=excluded.interval_days,due_at=excluded.due_at,
      last_reviewed_at=excluded.last_reviewed_at,lapses=excluded.lapses,last_event_id=excluded.last_event_id,last_rating=excluded.last_rating
    WHERE reading_word_reviews.version = ?`)
    .bind(owner,input.favoriteId,next.version,next.stage,next.intervalDays,next.dueAt,next.lastReviewedAt,next.lapses,input.eventId,input.rating,owner,input.favoriteId,input.expectedVersion).run();
  if (!result.meta.changes) {
    const current = await rowFor(owner, input.favoriteId);
    if (current?.last_event_id === input.eventId && current.last_rating === input.rating) return state(current);
    throw new LibraryError('收藏或复习进度已变化，请重新读取复习列表。', 409);
  }
  return next;
}
