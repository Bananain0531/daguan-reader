import {env} from 'cloudflare:workers';
import {getBook, getLibraryEntry} from './library-store';
import {sampleBook, type ReaderBook} from './sample-book';
import {AnalysisError, prepareAnalysisMaterial, type AnalysisMaterial} from './analysis-material';
import {analysisResultSchema, cutoffLabel, type AnalysisRequest, type AnalysisResult} from './analysis-types';
import {nearbyIdentity, nearbyMaterial} from './nearby-analysis';
import {resolveAccountAIConfig,assertAIConnectionRevision} from './ai-connection-config';
import {hashContent} from './content-index';

// A modern reader's bounded excerpt lets ownership and the exact explanation
// cache be checked in one database trip. A cache hit never bypasses liveness.
export async function ownedNearbyQuery(owner: string, input: AnalysisRequest): Promise<{material:AnalysisMaterial;preloaded?:{key:string;cached:AnalysisResult|null;config?:Awaited<ReturnType<typeof resolveAccountAIConfig>>}}> {
  if (!input.nearby && input.anchor) return {material:await ownedNearbyMaterial(owner,input)};
  if (!env.DB) throw new AnalysisError('书籍存储暂时无法连接。',503);
  const material=input.bookId===sampleBook.id&&input.anchor?prepareAnalysisMaterial(sampleBook,input):nearbyMaterial(input);
  const config=input.mode==='deepseek'?await resolveAccountAIConfig(owner,input.model):undefined;
  if(config)assertAIConnectionRevision(config,input.connectionRevision);
  const key=config?await hashContent({...nearbyIdentity(material,input),model:config.model,...(config.provider==='custom'?{providerIdentity:config.cacheIdentity}:{})}):'';
  const row=await env.DB.prepare(`SELECT b.id,b.deleted,c.result_json
    FROM (SELECT 1) seed LEFT JOIN library_books b ON b.owner_id=? AND b.id=?
    LEFT JOIN reading_analysis_cache c ON c.owner_id=? AND c.book_id=? AND c.cache_key=? AND c.expires_at>?`)
    .bind(owner,input.bookId,owner,input.bookId,key,Date.now()).first<{id:string|null;deleted:number|null;result_json:string|null}>();
  if(row?.deleted||(!row?.id&&input.bookId!==sampleBook.id))throw new AnalysisError('这本书已移除或不在你的书架中。',404);
  let cached:AnalysisResult|null=null;
  if(key&&row?.result_json)try{const parsed=analysisResultSchema.safeParse(JSON.parse(row.result_json));if(parsed.success&&parsed.data.task===input.task)cached=parsed.data;}catch{/* Recompute damaged derived data. */}
  return {material,...(key?{preloaded:{key,cached,config}}:{})};
}

export async function ownedNearbyMaterial(owner: string, input: AnalysisRequest): Promise<AnalysisMaterial> {
  // The reader already holds its authenticated source. It supplies only a
  // bounded excerpt, treated as untrusted data by the provider. Ownership is
  // checked before every server cache lookup; caches remain owner/book scoped.
  if (input.nearby || !input.anchor) {
    await getLibraryEntry(owner, input.bookId);
    if (input.bookId === sampleBook.id && input.anchor) return prepareAnalysisMaterial(sampleBook, input);
    return nearbyMaterial(input);
  }
  // Compatibility with already published clients: read just one chapter's
  // metadata and the selected/preceding source chunks, never the full manifest.
  if (!env.DB) throw new AnalysisError('书籍存储暂时无法连接。', 503);
  const row = await env.DB.prepare(`SELECT b.deleted, i.status,
    json_extract(i.manifest_json, ?) AS chapter_json
    FROM library_books b LEFT JOIN reading_book_indexes i ON i.owner_id=b.owner_id AND i.book_id=b.id
    WHERE b.owner_id=? AND b.id=?`).bind(`$.chapters[${input.anchor.start.chapter}]`, owner, input.bookId)
    .first<{deleted: number; status: string | null; chapter_json: string | null}>();
  if (row?.deleted || (!row && input.bookId !== sampleBook.id)) throw new AnalysisError('这本书已移除或不在你的书架中。', 404);
  if (input.bookId === sampleBook.id) return prepareAnalysisMaterial(sampleBook, input);
  // Old frontends cannot submit excerpts before their source index exists.
  // Keep their existing canonical-source fallback; the new reader never takes it.
  if (row?.status !== 'ready') return prepareAnalysisMaterial((await getBook(owner, input.bookId)).book, input);
  const chapter = row.chapter_json ? JSON.parse(row.chapter_json) as {title: string; paragraphs: number} : null;
  const {start, end} = input.anchor;
  if (!chapter || start.chapter !== end.chapter || start.paragraph > end.paragraph || end.paragraph >= chapter.paragraphs || end.paragraph - start.paragraph > 20)
    throw new AnalysisError('选中文字的位置无效，请重新选择。');
  const first = Math.max(0, start.paragraph - 3);
  const rows = await env.DB.prepare(`SELECT payload_json FROM reading_book_chunks
    WHERE owner_id=? AND book_id=? AND chapter_index=? AND first_paragraph<=? AND last_paragraph>=? ORDER BY ordinal`)
    .bind(owner, input.bookId, start.chapter, end.paragraph, first).all<{payload_json: string}>();
  const paragraphs = Array<string>(end.paragraph + 1).fill('');
  for (const row of rows.results) for (const p of JSON.parse(row.payload_json) as {paragraph: number; text: string}[])
    if (p.paragraph >= first && p.paragraph <= end.paragraph) paragraphs[p.paragraph] += p.text;
  if (!paragraphs[start.paragraph] || !paragraphs[end.paragraph]) throw new AnalysisError('附近正文暂时无法读取，请重新打开书籍。', 503);
  const book: ReaderBook = {id: input.bookId, title: '', author: '', format: '',
    chapters: Array.from({length: start.chapter + 1}, (_, index) => ({id: `chapter-${index}`, title: index === start.chapter ? chapter.title : '',
      kind: 'content', paragraphs: index === start.chapter ? paragraphs : []}))};
  const material = prepareAnalysisMaterial(book, input);
  if (material.task !== 'summary' && material.selection) material.selection.range = cutoffLabel(start);
  return material;
}
