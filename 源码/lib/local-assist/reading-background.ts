import type {PreparedReading} from './prepared-reading-context';
import {backgroundQuestionKinds,type ContextClueKind} from './reading-background-clues';
import type {ProviderActivity} from './provider-activity';
import type {ReadingBackground} from './reading-background-evidence';
import {searchReadingWeb,readReadingWeb,type ReadingWebSource} from '../reading-web-search';

const topics:Record<ContextClueKind,string>={author:'作者生平 创作经历 author biography',era:'创作时代 历史背景 historical context',society:'社会制度 阶层 经济 historical society',culture:'文化 宗教 风俗 cultural context',style:'文学传统 叙事方式 literary style',allusion:'典故 互文 allusions literary sources'};
const disabled:ReadingBackground={status:'disabled',message:'本题先依据书内材料回答。',sources:[]};
type BackgroundInput={owner:string;title:string;author?:string;question:string;historyQuestions?:string[];preparedReading?:PreparedReading;spoilerFree:boolean;signal?:AbortSignal;onActivity?:(event:ProviderActivity)=>void};

// Only bibliographic metadata and fixed topics leave the device. Never transmit
// the question, book passages, private reading history, or prepared quotations.
export function planReadingBackground(input:Pick<BackgroundInput,'title'|'author'|'question'|'historyQuestions'|'preparedReading'|'spoilerFree'>){
 const title=input.title.replace(/\.(epub|txt|pdf|mobi|azw3)$/i,'').trim().slice(0,100);
 if(title.length<2||/^(?:未命名|论文|书籍|新建文本文档|sample|untitled|document|test)(?:\s*\d*)$/i.test(title)||/^[a-f0-9-]{24,}$/i.test(title))return [];
 if(/(?:不|不要|无需|不用|别|不必|禁止).{0,8}(?:联网|搜索|查资料|外部|查证)|(?:只|仅).{0,6}(?:原文|本书|书内)|\b(?:do not|don't|no)\s+(?:search|browse)\b|\b(?:only|solely)\s+(?:from|use|based on)\s+(?:the\s+)?(?:book|text)\b|without\s+(?:searching|browsing)/i.test(input.question))return [];
 let kinds=backgroundQuestionKinds(input.question);
 if(!kinds.length&&input.question.length<=40&&/^(?:那|那么|再说|继续|详细|具体|还有|what about|tell me more|more details)|^(?:他|她|它)(?:呢|后来呢)[？?]?$/i.test(input.question)){
  for(const prior of (input.historyQuestions||[]).slice(-2).reverse()){
   kinds=backgroundQuestionKinds(prior).filter(kind=>kind!=='style');if(kinds.length)break;
  }
 }
 // Pure stylistic analysis usually has enough evidence in the original.
 if(kinds.length===1&&kinds[0]==='style'&&!/背景|作者|传统|流派|联网|查证|搜索|research|context/i.test(input.question))kinds=[];
 if(!kinds.length&&/含义|意义|深意|言外之意|潜台词|为什么这么写|怎么理解|如何理解|解读|深层|背后|初衷|由来|出处|原型|interpret|meaning|subtext|why did the author/i.test(input.question)){
  kinds=[...new Set((input.preparedReading?.backgroundClues||[]).filter(c=>c.kind!=='style'&&c.term.trim().length>=2&&input.question.toLowerCase().includes(c.term.toLowerCase())).map(c=>c.kind))];
 }
 if(!kinds.length&&/联网|查资料|查证|搜索|搜集|搜罗|\bsearch\b|\bbrowse\b/i.test(input.question))kinds=['era','author'];
 const author=input.author&&!/^(?:未知|佚名|unknown|anonymous)$/i.test(input.author)?input.author.trim().slice(0,50):'';
 return kinds.slice(0,2).map(kind=>({kind,query:[`"${title}"`,author,topics[kind],...(input.spoilerFree?['不含剧情梗概 no plot summary']:[])].filter(Boolean).join(' ')}));
}

function relevant(source:ReadingWebSource,title:string,author?:string){
 const normalize=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
 const hay=normalize(`${source.title} ${source.snippet} ${source.content||''}`),needles=[title,author||''].map(normalize).filter(v=>v.length>=2);
 return needles.some(v=>hay.includes(v))||title.split(/\s+/).filter(v=>v.length>=4).filter(v=>hay.includes(normalize(v))).length>=2;
}
function priority(source:ReadingWebSource){
 const host=new URL(source.url).hostname.toLowerCase().replace(/\.$/,'');
 const known=['britannica.com','bl.uk','loc.gov','wikipedia.org','gutenberg.org','poetryfoundation.org'];
 return /(?:\.edu(?:\.[a-z]{2})?|\.ac\.[a-z]{2}|\.gov(?:\.[a-z]{2})?)$/.test(host)||known.some(domain=>host===domain||host.endsWith('.'+domain))?1:0;
}
function sourceSite(url:string){
 const parts=new URL(url).hostname.toLowerCase().replace(/\.$/,'').split('.'),suffix=parts.slice(-2).join('.');
 // Preserve separate institutions under common country-code public suffixes.
 return parts.slice(/^(?:ac|edu|gov|co|com|org|net)\.[a-z]{2}$/.test(suffix)?-3:-2).join('.');
}
export const readingBackgroundBudgetMs=30_000;
export const readingBackgroundNoticeMs=10_000;
export const readingBackgroundWaitMessage='资料查证需要一些时间，请耐心等待…';

export async function prepareReadingBackground(input:BackgroundInput,dependencies={search:searchReadingWeb,read:readReadingWeb},budgetMs=readingBackgroundBudgetMs,noticeMs=readingBackgroundNoticeMs):Promise<ReadingBackground>{
 input.signal?.throwIfAborted();
 const plans=planReadingBackground(input);if(!plans.length)return disabled;
 input.onActivity?.({kind:'stage',id:'background-search',operation:'replace',text:'正在查证相关背景…'});
 const controller=new AbortController(),hits=new Map<string,ReadingWebSource>(),sourceTopics=new Map<string,Set<number>>(),reading=new Set<string>();
 let ended=false,cached=true,searchesPending=plans.length,readsPending=0,readStageShown=false;
 let resolveDone!:()=>void;
 const done=new Promise<void>(resolve=>{resolveDone=resolve;});
 // Settling the orchestrator is independent of transport cooperation: a late
 // response cannot mutate returned evidence or revive the waiting message.
 const finish=()=>{if(ended)return;ended=true;controller.abort();resolveDone();};
 const timer=setTimeout(finish,budgetMs);
 const reminder=setTimeout(()=>{
  if(!ended&&!input.signal?.aborted)input.onActivity?.({kind:'stage',id:'background-wait',operation:'replace',text:readingBackgroundWaitMessage});
 },noticeMs);
 input.signal?.addEventListener('abort',finish,{once:true});
 const ranked=()=>{
  const candidates=[...hits.values()].sort((a,b)=>Number(Boolean(b.content))-Number(Boolean(a.content))||priority(b)-priority(a));
  const selected:ReadingWebSource[]=[];
  // Reserve evidence for each topic before filling remaining slots by rank.
  // Otherwise several strong author hits could crowd out the sole era source.
  for(let topic=0;topic<plans.length;topic++){
   if(selected.some(s=>sourceTopics.get(s.url)?.has(topic)))continue;
   const match=candidates.find(s=>sourceTopics.get(s.url)?.has(topic));if(match)selected.push(match);
  }
  for(const source of candidates){if(selected.length>=4)break;if(!selected.some(s=>s.url===source.url))selected.push(source);}
  return selected;
 };
 const enough=()=>{
  const available=ranked();
  const coveredTopics=new Set(available.filter(s=>(s.content?.trim().length||0)>=500||s.snippet.trim().length>=240).flatMap(s=>[...(sourceTopics.get(s.url)||[])]));
  const independentSites=new Set(available.map(s=>sourceSite(s.url)));
  // Conservative early exit: every requested topic has a relevant hit, two
  // independent sources are available, and a preferred source has substantial
  // page text. The answer model must still verify each claim against this text.
  return coveredTopics.size===plans.length&&independentSites.size>=2&&available.some(s=>priority(s)>0&&(s.content?.trim().length||0)>=800);
 };
 const advance=()=>{
  if(ended)return;
  if(enough()){finish();return;}
  // Reserve the second page slot for another topic until both searches settle.
  const limit=searchesPending?1:2;
  const readTopics=new Set([...reading].flatMap(url=>[...(sourceTopics.get(url)||[])]));
  const candidates=ranked().sort((a,b)=>Number([...(sourceTopics.get(b.url)||[])].some(t=>!readTopics.has(t)))-Number([...(sourceTopics.get(a.url)||[])].some(t=>!readTopics.has(t))));
  for(const source of candidates){
   if(reading.size>=limit)break;
   if(reading.has(source.url))continue;
   reading.add(source.url);readsPending++;
   if(!readStageShown){readStageShown=true;input.onActivity?.({kind:'stage',id:'background-read',operation:'replace',text:'正在核对背景资料…'});}
   void (async()=>{
    try{
     const result=await dependencies.read(source,controller.signal,input.owner);
     if(ended)return;
     cached=cached&&result.status==='cached';
     for(const page of result.sources){const old=hits.get(page.url);if(old&&page.content?.trim())hits.set(page.url,{...page,title:page.title.trim()||old.title});}
    }catch{/* Keep the already collected search excerpts. */}
    finally{if(!ended){readsPending--;advance();}}
   })();
  }
  if(!searchesPending&&!readsPending)finish();
 };
 if(input.signal?.aborted)finish();
 else plans.forEach((plan,index)=>{
  void (async()=>{
   try{
    const result=await dependencies.search({query:plan.query,limit:5,owner:input.owner},controller.signal);
    if(ended)return;
    cached=cached&&result.status==='cached';
    for(const source of result.sources){
     if(!/^https?:\/\//i.test(source.url)||source.url.length>2000||!relevant(source,input.title,input.author))continue;
     if(!(source.content||source.snippet).trim()||!Number.isFinite(source.fetchedAt))continue;
     // Do not downgrade a page already read when another search finds it again.
     if(!hits.has(source.url))hits.set(source.url,source);
     const topicsForSource=sourceTopics.get(source.url)||new Set<number>();topicsForSource.add(index);sourceTopics.set(source.url,topicsForSource);
    }
   }catch{/* One failed search cannot discard the other search's evidence. */}
   finally{if(!ended){searchesPending--;advance();}}
  })();
 });
 try{await done;}
 finally{clearTimeout(timer);clearTimeout(reminder);input.signal?.removeEventListener('abort',finish);controller.abort();}
 input.signal?.throwIfAborted();
 const sources=ranked().filter(s=>Boolean((s.content||s.snippet).trim())&&Number.isFinite(s.fetchedAt)).map((s,i)=>({id:`web${i+1}`,title:(s.title.trim()||new URL(s.url).hostname).slice(0,300),url:s.url,text:(s.content||s.snippet).slice(0,4000),fetchedAt:s.fetchedAt,kind:s.content?'page' as const:'search' as const}));
 const result:ReadingBackground=sources.length?{status:cached?'cached':'searched',message:cached?'已复用近期查证的背景资料。':'已按问题查证相关背景；书内事实仍以原文为准。',sources}:{status:'unavailable',message:'本次未取得可靠的外部资料，先依据书内材料回答。',sources:[]};
 input.onActivity?.({kind:'stage',id:'background-search',operation:'replace',text:sources.length?`已取得 ${sources.length} 条背景资料`:'未取得外部资料，继续依据原文回答'});
 return result;
}
