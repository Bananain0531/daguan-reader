import {env} from 'cloudflare:workers';
import {getBook,LibraryError} from './library-store';
import {readSelection} from './analysis-material';
import {getBookManifest,selectiveBook} from './book-index-store';
import {defaultAnalysisSettings} from './analysis-types';
import {bookLayout,readingLocationLabel} from './book-content';
import {hashContent} from './content-index';
import {sampleBook} from './sample-book';
import {favoriteSchema,favoriteDetailsSchema,type FavoriteInput,type Favorite,type FavoriteWordAnalysis,type FavoriteDictionary} from './favorite-types';
import {decodeWordContext,encodeWordContext,type WordContext} from './favorite-context';
import {normalizeContextualWordAnalysis} from './word-lexeme';

function db(){if(!env.DB)throw new LibraryError('收藏暂时无法连接，请稍后重试。',503);return env.DB;}
type Row={id:string;book_id:string;kind:string;book_title:string;chapter_title:string;text:string;meaning:string;context:string;anchor_json:string|null;created_at:number;available:number;details_json?:string};
function favorite(row:Row):Favorite{
  const anchor=row.anchor_json?JSON.parse(row.anchor_json):null,context:WordContext=row.kind==='word'?decodeWordContext(row.context,row.text,anchor):{text:row.context};let details={};
  try{const parsed=favoriteDetailsSchema.safeParse(JSON.parse(row.details_json||'{}'));if(parsed.success)details=parsed.data;}catch{/* Legacy meanings remain readable if an optional snapshot is corrupt. */}
  const item=favoriteSchema.parse({id:row.id,bookId:row.book_id,kind:row.kind,bookTitle:row.book_title,chapterTitle:row.chapter_title,text:row.text,meaning:row.meaning,context:context.text,contextHighlight:context.highlight,details,anchor,createdAt:row.created_at,available:Boolean(row.available)});
  if(item.kind==='word'&&item.details.ai)item.details.ai=normalizeContextualWordAnalysis(item.text,item.details.ai);
  return item;
}
export async function listFavorites(owner:string){
  const result=await db().prepare('SELECT f.*, CASE WHEN b.deleted = 0 OR (f.book_id = ? AND b.id IS NULL) THEN 1 ELSE 0 END AS available FROM reading_favorites f LEFT JOIN library_books b ON b.owner_id = f.owner_id AND b.id = f.book_id WHERE f.owner_id = ? ORDER BY f.created_at DESC, f.id ASC').bind(sampleBook.id,owner).all<Row>();
  return result.results.map(favorite);
}
export async function getFavorite(owner:string,id:string){
  const row=await db().prepare('SELECT f.*, CASE WHEN b.deleted = 0 OR (f.book_id = ? AND b.id IS NULL) THEN 1 ELSE 0 END AS available FROM reading_favorites f LEFT JOIN library_books b ON b.owner_id = f.owner_id AND b.id = f.book_id WHERE f.owner_id = ? AND f.id = ?').bind(sampleBook.id,owner,id).first<Row>();
  if(!row)throw new LibraryError('这条收藏已移除或不属于当前账号。',404);
  return favorite(row);
}
export async function updateFavoriteMeaning(owner:string,id:string,meaning:string){
  await db().prepare("UPDATE reading_favorites SET meaning = ? WHERE owner_id = ? AND id = ? AND TRIM(meaning) = ''").bind(meaning,owner,id).run();
  return getFavorite(owner,id);
}
export async function updateFavoriteAI(owner:string,id:string,analysis:FavoriteWordAnalysis){
  // Add a missing lexical identity to legacy AI snapshots without replacing
  // their primary, modules or saved meaning. JSON null is an intentional
  // unresolved attempt, so subsequent requests must not overwrite it either.
  // Atomic, owner-scoped updates never recreate a cancelled favorite.
  const hasLexeme=Object.prototype.hasOwnProperty.call(analysis,'lexeme');
  await db().prepare(`UPDATE reading_favorites SET
    meaning = CASE WHEN json_type(details_json, '$.ai') IS NULL THEN ? ELSE meaning END,
    details_json = CASE
      WHEN json_type(details_json, '$.ai') IS NULL THEN json_set(details_json, '$.ai', json(?))
      ELSE json_set(details_json, '$.ai.lexeme', json(?)) END
    WHERE owner_id = ? AND id = ? AND kind = 'word'
      AND (json_type(details_json, '$.ai') IS NULL OR
        (? = 1 AND json_type(details_json, '$.ai') = 'object' AND json_type(details_json, '$.ai.lexeme') IS NULL))`)
    .bind(analysis.primary.slice(0,2000),JSON.stringify(analysis),JSON.stringify(analysis.lexeme??null),owner,id,hasLexeme?1:0).run();
  return getFavorite(owner,id);
}
export async function updateFavoriteDictionary(owner:string,id:string,dictionary:FavoriteDictionary){
  const existing=await getFavorite(owner,id);if(existing.kind!=='word')throw new LibraryError('词典释义只能添加到单词收藏。');
  // This annotates an existing snapshot and also works when its source book
  // has been removed. It never recreates a deleted favorite or changes AI.
  await db().prepare("UPDATE reading_favorites SET details_json = json_set(details_json, '$.dictionary', json(?)), meaning = CASE WHEN TRIM(meaning) = '' THEN ? ELSE meaning END WHERE owner_id = ? AND id = ? AND kind = 'word'")
    .bind(JSON.stringify(dictionary),dictionary.meaning.slice(0,2000),owner,id).run();
  return getFavorite(owner,id);
}
export async function saveFavorite(owner:string,input:FavoriteInput){
  const anchor=input.anchor||null,manifest=await getBookManifest(owner,input.bookId);
  const book=manifest?await selectiveBook(owner,manifest,{task:input.kind==='word'?'word':'sentence',bookId:input.bookId,settings:defaultAnalysisSettings,summaryScope:'read',depthScope:'auto',...(anchor?{anchor}:{})}):(await getBook(owner,input.bookId)).book;
  if(input.kind==='sentence'&&!anchor)throw new LibraryError('请先选中要收藏的短语或句子。');
  const selection=anchor?readSelection(book,anchor):null;
  if(selection&&bookLayout(book).kinds[anchor!.start.chapter]!=='content')throw new LibraryError('请收藏正文中的词句。');
  const text=selection?.text||input.word||'';
  if(input.kind==='word'&&!/^[A-Za-z]+(?:['’\-][A-Za-z]+)*$/.test(text))throw new LibraryError('请选中或输入一个英文单词。');
  const id=await hashContent({bookId:book.id,kind:input.kind,anchor,text:input.kind==='word'?text.toLowerCase():text});
  const location=anchor?readingLocationLabel(book,anchor.start):'手动查词';
  const paragraph=anchor?book.chapters[anchor.start.chapter].paragraphs[anchor.start.paragraph]:'';
  const selectedOffset=anchor?anchor.start.offset+paragraph.slice(anchor.start.offset).search(/\S/):0;
  const context=anchor?(input.kind==='word'?encodeWordContext(paragraph,selectedOffset,text.length):paragraph.slice(Math.max(0,anchor.start.offset-500),Math.max(0,anchor.start.offset-500)+2000)):'';
  const details=input.kind==='word'?input.details||{}:{},meaning=details.ai?.primary.slice(0,2000)||input.meaning;
  // Check liveness in the write itself so an in-flight save cannot recreate a
  // source attachment after book deletion. Favorites already saved are retained.
  const saved=await db().prepare(`INSERT INTO reading_favorites (owner_id,id,book_id,kind,book_title,chapter_title,text,meaning,context,anchor_json,created_at,details_json) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 0) OR (? = ? AND NOT EXISTS (SELECT 1 FROM library_books WHERE owner_id = ? AND id = ? AND deleted = 1)) ON CONFLICT(owner_id,id) DO UPDATE SET
    meaning = CASE WHEN json_type(excluded.details_json,'$.ai') IS NOT NULL THEN excluded.meaning WHEN json_type(reading_favorites.details_json,'$.ai') IS NOT NULL THEN reading_favorites.meaning WHEN excluded.meaning != '' THEN excluded.meaning ELSE reading_favorites.meaning END,
    details_json = json_patch(CASE
      WHEN json_type(excluded.details_json,'$.ai') IS NOT NULL AND json_type(excluded.details_json,'$.dictionary') IS NOT NULL THEN json_remove(reading_favorites.details_json,'$.ai','$.dictionary')
      WHEN json_type(excluded.details_json,'$.ai') IS NOT NULL THEN json_remove(reading_favorites.details_json,'$.ai')
      WHEN json_type(excluded.details_json,'$.dictionary') IS NOT NULL THEN json_remove(reading_favorites.details_json,'$.dictionary')
      ELSE reading_favorites.details_json END,excluded.details_json)`)
    .bind(owner,id,book.id,input.kind,book.title,location,text,meaning,context,anchor?JSON.stringify(anchor):null,Date.now(),JSON.stringify(details),owner,book.id,book.id,sampleBook.id,owner,book.id).run();
  if(!saved.meta.changes)throw new LibraryError('书籍已移除，请返回书架。',404);
  return (await listFavorites(owner)).find(item=>item.id===id)!;
}
export async function removeFavorite(owner:string,id:string){await db().prepare('DELETE FROM reading_favorites WHERE owner_id = ? AND id = ?').bind(owner,id).run();}
