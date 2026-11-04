'use client';
import {localGet,localSet,localList,localMutate,activeLocalWorkspace} from './database';
import {getLocalBook} from './library';
import {readSelection} from '../analysis-material';
import {wordSentenceContext} from '../favorite-context';
import {favoriteSchema,favoriteInputSchema,favoriteDictionarySchema,type Favorite,type FavoriteInput} from '../favorite-types';
import {initialWordReview,scheduleWordReview,reviewInputSchema,type ReviewInput,type WordReviewState} from '../word-review';
import {assistFetch} from '../local-assist/transport';
import {readerJSON} from '../reader-json';
import {wordLexemeSchema} from '../analysis-types';

const favoriteKey=(id:string)=>'favorites:'+id;
type SavedFavorite=Favorite&{revision?:number;deletedAt?:number};
export async function listLocalFavorites(owner:string){const [rows,books]=await Promise.all([localList<SavedFavorite>(owner,'favorites:'),localList<{id:string}>(owner,'english:entry:')]);const available=new Set(books.map(row=>row.value.id));return rows.map(row=>row.value).filter(row=>!row.deletedAt).map(row=>({...row,available:available.has(row.bookId)})).sort((a,b)=>b.createdAt-a.createdAt);}
async function getFavorite(owner:string,id:string){const value=await localGet<SavedFavorite>(owner,favoriteKey(id));if(!value||value.deletedAt)throw new Error('收藏已移除，请重新读取。');return value;}
export async function saveLocalFavorite(owner:string,raw:FavoriteInput){
  const input=favoriteInputSchema.parse(raw),book=await getLocalBook(owner,input.bookId),anchor=input.anchor||null;
  const selection=anchor?readSelection(book,anchor):null,text=selection?.text||input.word||'';
  if(!text.trim()||input.kind==='sentence'&&!anchor)throw new Error('请先选中要收藏的词句。');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([book.id,input.kind,anchor,input.kind==='word'?text.toLowerCase():text]))),id=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  const paragraph=anchor?book.chapters[anchor.start.chapter]?.paragraphs[anchor.start.paragraph]||'':'';
  const context=anchor&&input.kind==='word'?wordSentenceContext(paragraph,anchor.start.offset,text.length):{text:paragraph.slice(Math.max(0,(anchor?.start.offset||0)-500),Math.max(0,(anchor?.start.offset||0)-500)+2000)};
  const item=await localMutate<SavedFavorite>(owner,favoriteKey(id),old=>{
    const details={...old?.details,...input.details},meaning=input.details?.ai?.primary.slice(0,2000)||input.meaning||old?.meaning||'';
    return {...favoriteSchema.parse({id,bookId:book.id,kind:input.kind,bookTitle:book.title,chapterTitle:anchor?book.chapters[anchor.start.chapter].title:'手动查词',text,meaning,context:context.text,...('highlight' in context&&context.highlight?{contextHighlight:context.highlight}:{}),anchor,createdAt:old?.createdAt||Date.now(),available:true,details}),revision:(old?.revision||0)+1};
  });return item!;
}
export async function removeLocalFavorite(owner:string,id:string){await localMutate<SavedFavorite>(owner,favoriteKey(id),old=>old?{...old,deletedAt:Date.now(),revision:(old.revision||0)+1}:undefined);}
const enriching=new Map<string,Promise<Favorite>>();
export function enrichLocalFavorite(owner:string,id:string){const key=owner+':'+id,existing=enriching.get(key);if(existing)return existing;
  const pending=(async()=>{const item=await getFavorite(owner,id);if(item.meaning.trim()&&(item.kind!=='word'||item.details.ai))return item;
    const response=await readerJSON(await assistFetch({task:'favorite',input:{kind:item.kind,text:item.text,context:item.context}},{},owner),'收藏释义暂时无法补充。');
    if(typeof response.meaning!=='string'||!response.meaning.trim())throw new Error('AI 未返回完整释义，原文已保存。');
    const lexical=wordLexemeSchema.safeParse(response.lexeme);
    const changed=await localMutate<SavedFavorite>(owner,favoriteKey(id),current=>{
      if(!current||current.deletedAt||current.revision!==item.revision)return current;
      const meaning=current.meaning||response.meaning as string,ai=item.kind==='word'?{primary:response.meaning as string,mode:'deepseek' as const,modules:[],lexeme:lexical.success?lexical.data:null}:undefined;
      return {...current,meaning:meaning.slice(0,2000),details:{...current.details,...(ai?{ai}: {})},revision:(current.revision||0)+1};
    });if(!changed||changed.deletedAt)throw new Error('收藏已移除。');return favoriteSchema.parse(changed);
  })().finally(()=>enriching.delete(key));enriching.set(key,pending);return pending;
}
export async function localFavoriteRequest(url:string,init?:RequestInit,owner=activeLocalWorkspace()):Promise<Record<string,unknown>>{
  const path=new URL(url,'http://local'),parts=path.pathname.split('/'),id=decodeURIComponent(parts[3]||'');
  if(!id&&init?.method==='PUT'){const favorite=await saveLocalFavorite(owner,JSON.parse(String(init.body)));if(!favorite.meaning.trim())void enrichLocalFavorite(owner,favorite.id).catch(error=>{if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('transight-favorite-enrichment-error',{detail:{id:favorite.id,workspace:owner,error:error instanceof Error?error.message:'释义暂未补充'}}));});return {favorite};}
  if(!id)return {favorites:await listLocalFavorites(owner)};
  if(init?.method==='DELETE'){await removeLocalFavorite(owner,id);return {};}
  if(parts[4]==='translate')return {favorite:await enrichLocalFavorite(owner,id)};
  if(init?.method==='PATCH'){const dictionary=favoriteDictionarySchema.parse(JSON.parse(String(init.body))),favorite=await localMutate<SavedFavorite>(owner,favoriteKey(id),current=>{if(!current||current.deletedAt)throw new Error('收藏已移除。');return {...current,meaning:current.meaning||dictionary.meaning.slice(0,2000),details:{...current.details,dictionary},revision:(current.revision||0)+1};});return {favorite};}
  return {favorite:await getFavorite(owner,id)};
}
type ReviewRecord={state:WordReviewState;events:Record<string,{rating:string;state:WordReviewState}>};
export async function listLocalReviews(owner:string,bookId?:string){const favorites=(await listLocalFavorites(owner)).filter(item=>item.kind==='word'&&item.meaning.trim()&&(!bookId||item.bookId===bookId));return Promise.all(favorites.map(async favorite=>({favorite,review:(await localGet<ReviewRecord>(owner,'reviews:'+favorite.id))?.state||initialWordReview()})));}
export async function saveLocalReview(owner:string,raw:ReviewInput){const input=reviewInputSchema.parse(raw),favorite=await getFavorite(owner,input.favoriteId);if(favorite.kind!=='word'||!favorite.meaning.trim())throw new Error('请先补充这个单词的释义。');let result:WordReviewState|undefined;
  await localMutate<ReviewRecord>(owner,'reviews:'+input.favoriteId,old=>{const previous=old?.state||initialWordReview(),event=old?.events[input.eventId];if(event){if(event.rating!==input.rating)throw new Error('同一次复习不能提交不同评价。');result=event.state;return old;}if(previous.version!==input.expectedVersion)throw new Error('复习进度已在其他标签页变化，请重新读取。');result=scheduleWordReview(previous,input.rating,Date.now());return {state:result,events:{...old?.events,[input.eventId]:{rating:input.rating,state:result}}};});return result!;
}
export async function migrateCloudCollections(owner:string){let count=0;const errors:string[]=[];
  for(const [url,kind]of [['/api/favorites','favorites'],['/api/reviews','reviews'],['/api/reading-preferences','preferences']] as const){try{const data=await readerJSON(await fetch(url,{cache:'no-store'}),'旧资料暂时无法读取。');if(kind==='favorites'){for(const favorite of data.favorites as Favorite[]){if(!await localGet(owner,favoriteKey(favorite.id))){await localSet(owner,favoriteKey(favorite.id),favoriteSchema.parse(favorite));count++;}}}else if(kind==='reviews'){for(const item of data.items as {favorite:Favorite;review:WordReviewState}[])if(!await localGet(owner,'reviews:'+item.favorite.id)){await localSet(owner,'reviews:'+item.favorite.id,{state:item.review,events:{}});count++;}}else if(!await localGet(owner,'preferences:reading')){await localSet(owner,'preferences:reading',data);count++;}}catch(error){errors.push(kind+'：'+(error instanceof Error?error.message:'读取失败'));}}
  return {count,errors};
}
