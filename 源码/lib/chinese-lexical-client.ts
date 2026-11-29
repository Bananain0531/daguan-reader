import type {ReaderBook} from './sample-book';
import type {ChineseRange} from './chinese-types';
import {validateChineseRange} from './chinese-types';
import {chineseAnalysisHash} from './chinese-retrieval';
import {localGet,localSet} from './local-data/database';
import {cachedLocalConnection} from './local-assist/connection';
import {assistFetch} from './local-assist/transport';
import {readNearbyResponse} from './nearby-response';
import {chineseLexicalVersion,chineseLexicalRequestSchema,validateChineseLexicalAnswer,type ChineseLexicalResult} from './chinese-lexical';

export async function lookupChineseLexical(owner:string,book:ReaderBook,term:string,selection:ChineseRange|null,options:{signal?:AbortSignal;onPrimary?:(text:string|null)=>void}={}):Promise<ChineseLexicalResult>{
  options.signal?.throwIfAborted();
  const clean=term.trim();let context='';
  if(selection){
    validateChineseRange(book,selection);
    if(selection.text.includes(clean)){
      const start=selection.start;
      const before=book.chapters[start.chapter].paragraphs[start.paragraph].slice(Math.max(0,start.offset-600),start.offset);
      // A word lookup must not silently include text beyond the selected end,
      // which may sit at the current page's last visible character.
      const combined=before+selection.text,index=before.length+selection.text.indexOf(clean);
      context=combined.slice(Math.max(0,index-600),index+clean.length+600);
    }
  }
  const input=chineseLexicalRequestSchema.parse({bookId:book.id,title:book.title,term:clean,context});
  const revision=(await cachedLocalConnection(owner)).revision;
  const key='assist:result:zh-lexical:'+await chineseAnalysisHash({version:chineseLexicalVersion,input,revision});
  const cached=await localGet<ChineseLexicalResult>(owner,key);options.signal?.throwIfAborted();
  if(cached){try{return {...validateChineseLexicalAnswer(cached.term?{primary:cached.primary,term:cached.term,kind:cached.kind,pinyin:cached.pinyin,senses:cached.senses,contextMeaning:cached.contextMeaning,origin:cached.origin}:cached,clean),cached:true};}catch{/* A stale cache is replaceable derived data. */}}
  const response=await assistFetch({task:'chinese-lexical',input,stream:true},{signal:options.signal},owner);
  const value=await readNearbyResponse(response,text=>options.onPrimary?.(text),options.signal) as {result:ChineseLexicalResult};
  const result=validateChineseLexicalAnswer(value.result,clean);options.signal?.throwIfAborted();
  await localSet(owner,key,result);return result;
}

export function chineseLexicalNote(value:ChineseLexicalResult){
  return [value.term+' · '+value.pinyin,value.primary,...value.senses.map(s=>(s.pinyin?s.pinyin+'：':'')+s.meaning),value.contextMeaning?'本处用法：'+value.contextMeaning:'',value.origin.status==='known'?'出处线索（AI 提供，未联网核验）：'+value.origin.source+'\n'+value.origin.explanation:value.origin.status==='uncertain'?'出处尚不能确认。'+value.origin.explanation:''].filter(Boolean).join('\n\n');
}
