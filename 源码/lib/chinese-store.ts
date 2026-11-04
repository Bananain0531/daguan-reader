import {env} from 'cloudflare:workers';
import {getBook,listBooks,LibraryError} from './library-store';
import {chineseContentRevision,chineseProgress,defaultChinesePosition,defaultChinesePreferences,validateChineseAnnotations,validateChinesePosition,validateChinesePreferences,ChineseValidationError,type ChineseBookState,type ChineseBookPatch,type ChineseLibraryEntry,type ChinesePreferences} from './chinese-types';

type StateRow={content_revision:string;state_json:string;version:number;updated_at:number};
export class ChineseStateConflict extends ChineseValidationError{
  constructor(public state:ChineseBookState,message='阅读记录已在其他页面更新，请重新载入后再保存。'){super(message,409);}
}
function db(){if(!env.DB)throw new LibraryError('中文书架暂时无法连接，请稍后重试。',503);return env.DB;}
function row(owner:string,id:string){return db().prepare('SELECT content_revision,state_json,version,updated_at FROM chinese_reading_books WHERE owner_id=? AND book_id=?').bind(owner,id).first<StateRow>();}
async function current(owner:string,id:string){
  const {book,entry}=await getBook(owner,id),revision=await chineseContentRevision(book),saved=await row(owner,id);
  let state:ChineseBookState;
  if(saved){
    try{state=JSON.parse(saved.state_json) as ChineseBookState;}catch{throw new LibraryError('阅读记录暂时无法读取，请稍后重试。',503);}
    // A changed source never silently reattaches old annotations to new text.
    if(saved.content_revision!==revision)throw new ChineseStateConflict({...state,version:saved.version,updatedAt:saved.updated_at},'原文内容版本已变化，请保留笔记并核对原文后再继续。');
    state={...state,readingProfile:state.readingProfile||'chinese',bookId:id,contentRevision:revision,version:saved.version,updatedAt:saved.updated_at};
  }else state={bookId:id,contentRevision:revision,readingProfile:'chinese',readingType:'general',sourceLanguage:book.metadata?.language?.slice(0,32)||'zh',position:defaultChinesePosition(book,entry),annotations:[],version:0,updatedAt:0,progress:chineseProgress(book,defaultChinesePosition(book,entry))};
  return {state,book,entry};
}
export async function getChineseBookState(owner:string,id:string){return (await current(owner,id)).state;}
export async function saveChineseBookState(owner:string,id:string,input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new ChineseValidationError('阅读记录无效。');
  const value=input as ChineseBookPatch,{state,book}=await current(owner,id);
  if(value.contentRevision!==state.contentRevision)throw new ChineseStateConflict(state,'原文版本不一致，请重新打开书籍后保存。');
  if(value.expectedVersion!==undefined&&(!Number.isSafeInteger(value.expectedVersion)||value.expectedVersion<0))throw new ChineseValidationError('阅读记录版本无效。');
  // Destructive annotation replacement must carry a version to avoid lost updates.
  if(value.annotations!==undefined&&value.expectedVersion===undefined)throw new ChineseValidationError('保存笔记时需要当前记录版本。');
  const expected=value.expectedVersion??state.version;
  if(expected!==state.version)throw new ChineseStateConflict(state);
  if(value.readingType!==undefined&&!['general','novel','nonfiction','classic'].includes(value.readingType))throw new ChineseValidationError('阅读类型无效。');
  if(value.readingProfile!==undefined&&!['english','chinese'].includes(value.readingProfile))throw new ChineseValidationError('默认阅读方式无效。');
  if(value.sourceLanguage!==undefined&&(typeof value.sourceLanguage!=='string'||value.sourceLanguage.length>32||!value.sourceLanguage.trim()))throw new ChineseValidationError('书籍语言无效。');
  for(const key of ['title','author'] as const)if(value[key]!==undefined&&(typeof value[key]!=='string'||value[key]!.length>1000||key==='title'&&!value[key]!.trim()))throw new ChineseValidationError('书籍信息无效。');
  const position=value.position===undefined?state.position:validateChinesePosition(book,value.position);
  const now=Date.now(),next:ChineseBookState={...state,position,progress:chineseProgress(book,position),readingProfile:value.readingProfile??state.readingProfile??'chinese',annotations:value.annotations===undefined?state.annotations:validateChineseAnnotations(book,state.contentRevision,value.annotations),readingType:value.readingType??state.readingType,sourceLanguage:value.sourceLanguage?.trim()??state.sourceLanguage,...(value.title!==undefined?{title:value.title.trim()}:{}),...(value.author!==undefined?{author:value.author.trim()}:{}),version:expected+1,updatedAt:now};
  const result=await db().prepare(`INSERT INTO chinese_reading_books(owner_id,book_id,content_revision,state_json,version,updated_at)
    SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM library_books WHERE owner_id=? AND id=? AND deleted=0) OR ?=1
    ON CONFLICT(owner_id,book_id) DO UPDATE SET state_json=excluded.state_json,version=excluded.version,updated_at=excluded.updated_at
    WHERE chinese_reading_books.version=? AND chinese_reading_books.content_revision=excluded.content_revision`)
    .bind(owner,id,next.contentRevision,JSON.stringify(next),next.version,now,owner,id,id==='leafread-original'?1:0,expected).run();
  if(!result.meta.changes){const fresh=await current(owner,id);throw new ChineseStateConflict(fresh.state);}
  return next;
}
export async function listChineseBooks(owner:string){
  const available=await listBooks(owner),result=await db().prepare('SELECT c.book_id,c.state_json,c.version,c.updated_at,b.created_at FROM chinese_reading_books c LEFT JOIN library_books b ON b.owner_id=c.owner_id AND b.id=c.book_id WHERE c.owner_id=? ORDER BY c.updated_at DESC').bind(owner).all<StateRow&{book_id:string;created_at:number|null}>();
  const existing=new Map(available.map(entry=>[entry.id,entry])),entries:ChineseLibraryEntry[]=[],knownSources:Array<Pick<ChineseLibraryEntry,'id'|'contentRevision'|'format'>>=[];
  for(const saved of result.results){
    const entry=existing.get(saved.book_id);if(!entry)continue;
    let state:ChineseBookState;try{state=JSON.parse(saved.state_json) as ChineseBookState;}catch{throw new LibraryError('中文书架记录暂时无法读取。',503);}
    knownSources.push({id:entry.id,contentRevision:state.contentRevision,format:entry.format});if(state.readingProfile==='english')continue;
    entries.push({...entry,...(state.title?{title:state.title}:{}),...(state.author!==undefined?{author:state.author}:{}),readingProfile:'chinese',readingType:state.readingType,sourceLanguage:state.sourceLanguage,contentRevision:state.contentRevision,position:state.position,chapter:state.position.chapter,page:Math.floor(state.position.paragraph/3),progress:state.progress||0,version:saved.version,updatedAt:saved.updated_at,importedAt:saved.created_at||saved.updated_at});
  }
  return {entries,available,knownSources};
}
export async function listEnglishBooks(owner:string){
  const entries=await listBooks(owner),rows=await db().prepare('SELECT book_id,state_json FROM chinese_reading_books WHERE owner_id=?').bind(owner).all<{book_id:string;state_json:string}>();
  const chinese=new Set(rows.results.filter(row=>{try{return (JSON.parse(row.state_json) as ChineseBookState).readingProfile!=='english';}catch{throw new LibraryError('书架记录暂时无法读取。',503);}}).map(row=>row.book_id));return entries.filter(entry=>!chinese.has(entry.id));
}
export async function getChinesePreferences(owner:string):Promise<ChinesePreferences>{
  const saved=await db().prepare('SELECT preferences_json FROM chinese_reading_preferences WHERE owner_id=?').bind(owner).first<{preferences_json:string}>();
  if(!saved)return {...defaultChinesePreferences};
  try{return validateChinesePreferences(JSON.parse(saved.preferences_json));}catch{throw new LibraryError('阅读设置暂时无法读取，请稍后重试。',503);}
}
export async function saveChinesePreferences(owner:string,input:unknown){
  const preferences=validateChinesePreferences(input);
  await db().prepare('INSERT INTO chinese_reading_preferences(owner_id,preferences_json,updated_at) VALUES(?,?,?) ON CONFLICT(owner_id) DO UPDATE SET preferences_json=excluded.preferences_json,updated_at=excluded.updated_at').bind(owner,JSON.stringify(preferences),Date.now()).run();
  return preferences;
}
// Exported for callers that already loaded the source; no rendered page count is persisted.
export {chineseProgress};
