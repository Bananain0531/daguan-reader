import {env} from 'cloudflare:workers';

export class TextStorageError extends Error {
  constructor(message: string, public status = 503) {super(message);}
}
export function d1TextStorageEnabled() {return env.READER_STORAGE === 'd1';}
const TRANSFER_CHARACTERS=100_000;
export async function textTransferManifest(owner:string,key:string){
  if(!owner)throw new TextStorageError('请先登录，再读取书籍。',401);
  if(!env.DB)throw new TextStorageError('书籍存储暂时无法连接。');
  const result=await env.DB.prepare(`SELECT o.version,o.part_count,p.part_index,length(p.content) AS characters
    FROM reading_text_objects o JOIN reading_text_parts p ON p.owner_id=o.owner_id AND p.object_key=o.object_key AND p.version=o.version
    WHERE o.owner_id=? AND o.object_key=? ORDER BY p.part_index`).bind(owner,key).all<{version:string;part_count:number;part_index:number;characters:number}>();
  const rows=result.results;if(!rows.length)throw new TextStorageError('书籍内容暂时无法读取，请稍后重试。');
  if(rows.length!==rows[0].part_count||rows.some((row,i)=>row.part_index!==i))throw new TextStorageError('书籍内容不完整，请稍后重试。');
  return {version:rows[0].version,parts:rows.map(row=>({index:row.part_index,segments:Math.max(1,Math.ceil(row.characters/TRANSFER_CHARACTERS))}))};
}
export async function textTransferPart(owner:string,key:string,version:string,part:number,segment:number){
  if(!owner)throw new TextStorageError('请先登录，再读取书籍。',401);
  if(!/^[a-f0-9-]{36}$/i.test(version)||!Number.isInteger(part)||part<0||part>31||!Number.isInteger(segment)||segment<0||segment>4)throw new TextStorageError('书籍分块参数无效。',400);
  if(!env.DB)throw new TextStorageError('书籍存储暂时无法连接。');
  const row=await env.DB.prepare(`SELECT substr(p.content,?,?) AS content,length(p.content) AS characters
    FROM reading_text_parts p JOIN reading_text_objects o ON o.owner_id=p.owner_id AND o.object_key=p.object_key AND o.version=p.version
    WHERE p.owner_id=? AND p.object_key=? AND p.version=? AND p.part_index=?`).bind(segment*TRANSFER_CHARACTERS+1,TRANSFER_CHARACTERS,owner,key,version,part).first<{content:string;characters:number}>();
  if(!row)throw new TextStorageError('书籍版本已更新，请重新打开。',409);
  if(segment>=Math.max(1,Math.ceil(row.characters/TRANSFER_CHARACTERS)))throw new TextStorageError('书籍分块不存在。',404);
  return {version,part,segment,content:row.content};
}
function quota(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d{0,9}$/.test(value)) throw new TextStorageError('书籍存储额度配置无效。');
  return Number(value);
}
type TextObject = {json<T>(): Promise<T>};
type TextStore = {
  get(key: string): Promise<TextObject | null>;
  put(key: string, text: string): Promise<string|void>;
  delete(key: string | string[]): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
};

export function readerTextStorage(owner: string): TextStore {
  if (!owner) throw new TextStorageError('请先登录，再读取书籍。', 401);
  if (!d1TextStorageEnabled()) {
    if (env.READER_STORAGE && env.READER_STORAGE !== 'r2') throw new TextStorageError('书籍存储方式配置无效。');
    const bucket = env.BUCKET;
    if (!bucket) throw new TextStorageError('书籍存储暂时无法连接。');
    return {
      async get(key) {return bucket.get(key);},
      async put(key, text) {await bucket.put(key, text, {httpMetadata: {contentType: 'application/json'}});},
      async delete(keys) {if (!Array.isArray(keys) || keys.length) await bucket.delete(keys);},
      async deletePrefix(prefix) {
        let cursor: string | undefined;
        do {
          const page = await bucket.list({prefix, cursor});
          if (page.objects.length) await bucket.delete(page.objects.map(object => object.key));
          cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
      },
    };
  }
  const db = env.DB;
  if (!db) throw new TextStorageError('书籍存储暂时无法连接。');
  return {
    async get(key) {
      // One joined query gives a complete version, even while another request
      // replaces the object. Ownership is part of every primary key and query.
      const result = await db.prepare(`SELECT p.part_index, p.content, o.part_count
        FROM reading_text_parts p JOIN reading_text_objects o
          ON o.owner_id=p.owner_id AND o.object_key=p.object_key AND o.version=p.version
        WHERE p.owner_id=? AND p.object_key=? ORDER BY p.part_index`).bind(owner, key)
        .all<{part_index: number; content: string; part_count: number}>();
      if (!result.results.length) return null;
      const rows = result.results;
      if (rows.length !== rows[0].part_count || rows.some((row, index) => row.part_index !== index))
        throw new TextStorageError('书籍内容不完整，请稍后重试。');
      const text = rows.map(row => row.content).join('');
      return {async json<T>() {return JSON.parse(text) as T;}};
    },
    async put(key, text) {
      const bytes = new TextEncoder().encode(text).byteLength;
      if (bytes > 16_000_000) throw new TextStorageError('书籍或索引过大，请选择较小的书籍。', 413);
      const parts: string[] = [];
      for (let start = 0; start < text.length;) {
        // At most 1.5 MB of UTF-8 per part, below D1's 2 MB row limit.
        // Never split a UTF-16 surrogate pair at a part boundary.
        let end = Math.min(start + 500_000, text.length);
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--;
        parts.push(text.slice(start, end)); start = end;
      }
      if (!parts.length) parts.push('');
      const version = crypto.randomUUID();
      const siteLimit = quota(env.READER_SITE_TEXT_BYTES, 300_000_000);
      const userLimit = quota(env.READER_USER_TEXT_BYTES, 50_000_000);
      // The reservation and all parts commit together. Every later statement
      // requires the new version, so a rejected quota leaves the old object intact.
      const results = await db.batch([
        db.prepare(`INSERT INTO reading_text_objects (owner_id,object_key,version,byte_length,part_count,updated_at)
          SELECT ?,?,?,?,?,? WHERE
            (SELECT COALESCE(SUM(byte_length),0) FROM reading_text_objects) + (SELECT COALESCE(SUM(byte_length),0) FROM reading_book_indexes) + ?
              - COALESCE((SELECT byte_length FROM reading_text_objects WHERE owner_id=? AND object_key=?),0) <= ?
            AND (SELECT COALESCE(SUM(byte_length),0) FROM reading_text_objects WHERE owner_id=?) + (SELECT COALESCE(SUM(byte_length),0) FROM reading_book_indexes WHERE owner_id=?) + ?
              - COALESCE((SELECT byte_length FROM reading_text_objects WHERE owner_id=? AND object_key=?),0) <= ?
          ON CONFLICT(owner_id,object_key) DO UPDATE SET version=excluded.version,byte_length=excluded.byte_length,
            part_count=excluded.part_count,updated_at=excluded.updated_at`)
          .bind(owner, key, version, bytes, parts.length, Date.now(), bytes, owner, key, siteLimit, owner, owner, bytes, owner, key, userLimit),
        db.prepare(`DELETE FROM reading_text_parts WHERE owner_id=? AND object_key=?
          AND EXISTS (SELECT 1 FROM reading_text_objects WHERE owner_id=? AND object_key=? AND version=?)`)
          .bind(owner, key, owner, key, version),
        ...parts.map((part, index) => db.prepare(`INSERT INTO reading_text_parts (owner_id,object_key,version,part_index,content)
          SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM reading_text_objects WHERE owner_id=? AND object_key=? AND version=?)`)
          .bind(owner, key, version, index, part, owner, key, version)),
      ]);
      if (!results[0].meta.changes) throw new TextStorageError('书籍存储额度已满，请移除不需要的书籍后重试。', 413);
      return version;
    },
    async delete(input) {
      const keys = typeof input === 'string' ? [input] : input;
      if (!keys.length) return;
      await db.batch(keys.flatMap(key => [
        db.prepare('DELETE FROM reading_text_parts WHERE owner_id=? AND object_key=?').bind(owner, key),
        db.prepare('DELETE FROM reading_text_objects WHERE owner_id=? AND object_key=?').bind(owner, key),
      ]));
    },
    async deletePrefix(prefix) {
      // Avoid LIKE/GLOB: D1 limits pattern length and keys contain escaped IDs.
      await db.batch([
        db.prepare('DELETE FROM reading_text_parts WHERE owner_id=? AND substr(object_key,1,length(?))=?').bind(owner, prefix, prefix),
        db.prepare('DELETE FROM reading_text_objects WHERE owner_id=? AND substr(object_key,1,length(?))=?').bind(owner, prefix, prefix),
      ]);
    },
  };
}
