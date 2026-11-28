import {loadLocalChineseBook} from './local-data/chinese';
import {localGet,localSet,activeLocalWorkspace} from './local-data/database';
import {prepareChineseMaterial,retrieveChineseSources,chineseAnalysisHash,chineseHistoryWithinScope,sourceId} from './chinese-retrieval';
import {chineseAnalysisRequestSchema,type ChineseCitation} from './chinese-analysis-types';
import {assistFetch} from './local-assist/transport';
import {readNearbyResponse} from './nearby-response';
import {chineseStreamType,type ChineseAnalysisInput,type ChineseAnalysisResult,type ChineseAnalysisEvents,type ChineseAnalysisEnvelope,type ChineseAnalysisProgress} from './chinese-analysis-types';
import {readerJSON} from './reader-json';
import {assistSnapshotRevision,captureAssistModelSnapshot} from './local-assist/connection';
import {prepareReadingBackground} from './local-assist/reading-background';
import {backgroundCacheIdentity} from './local-assist/reading-background-evidence';
import {chineseAnalysisVersion,maxChineseEvidenceCharacters,maxChineseEvidenceSources} from './chinese-analysis-types';
import type {PreparedReading} from './local-assist/prepared-reading-context';
import {prepareQuestionReading} from './local-assist/question-reading';
import {classifyReadingQuestion} from './local-assist/reading-question-plan';
import {bookLayout} from './book-content';

function failure(message='本次中文解读未完整返回，请重试。',status=502){return Object.assign(new Error(message),{status});}
function historyPrefix(text:string,maximumBytes:number):string{
  const encoder=new TextEncoder();if(encoder.encode(text).byteLength<=maximumBytes)return text;
  let low=0,high=text.length;
  while(low<high){const mid=Math.ceil((low+high)/2);if(encoder.encode(text.slice(0,mid)).byteLength<=maximumBytes)low=mid;else high=mid-1;}
  if(low<text.length&&/[\uD800-\uDBFF]/.test(text[low-1]||''))low--;
  return text.slice(0,low);
}
/** UI answers may legitimately contain several long sections. Bound transport
 * history before schema validation, while leaving this turn's user text and
 * exact original selection untouched. The local dispatcher repeats this budget check. */
export function prepareChineseAnalysisInput(input:ChineseAnalysisInput):ChineseAnalysisInput{
  const history:NonNullable<ChineseAnalysisInput['history']>=[];let remaining=12000;
  for(const turn of (input.history||[]).slice(-6).reverse()){
    if(remaining<300)break;
    const question=historyPrefix(turn.question,Math.min(1500,remaining));
    const answer=historyPrefix(turn.answer,Math.min(4000,remaining-new TextEncoder().encode(question).byteLength));
    history.unshift({...turn,question,answer});remaining-=new TextEncoder().encode(question+answer).byteLength;
  }
  return {...input,history};
}
export async function readChineseAnalysisResponse(response:Response,events:ChineseAnalysisEvents={}):Promise<ChineseAnalysisEnvelope>{
  if(!response.ok||!response.headers.get('content-type')?.startsWith(chineseStreamType))return await readerJSON(response,'中文解读暂时无法连接。') as ChineseAnalysisEnvelope;
  const reader=response.body?.getReader();if(!reader)throw failure();
  const decoder=new TextDecoder();let buffer='',bytes=0,final:ChineseAnalysisEnvelope|null=null;
  const parse=(raw:string)=>{
    if(!raw.trim())return;
    const value=JSON.parse(raw) as Record<string,unknown>;
    if(!value||typeof value!=='object'||Array.isArray(value)||final)throw failure();
    if('error' in value)throw failure(typeof value.error==='string'?value.error:undefined,typeof value.status==='number'?value.status:502);
    if('result' in value){if(!value.result||typeof value.result!=='object')throw failure();final=value as ChineseAnalysisEnvelope;return;}
    if(value.continuation===true){final=value as ChineseAnalysisEnvelope;return;}
    if('primary' in value){if(value.primary!==null&&(typeof value.primary!=='string'||value.primary.length>6000))throw failure();events.onPrimary?.(value.primary as string|null);return;}
    if('progress' in value){const progress=value.progress as ChineseAnalysisProgress;if(!progress||!Number.isInteger(progress.completed)||!Number.isInteger(progress.total)||progress.completed<0||progress.total<progress.completed||!['reading','merging'].includes(progress.phase))throw failure();events.onProgress?.(progress);return;}
    if(value.pending!==true)throw failure();
  };
  try{
    while(true){if(events.signal?.aborted)throw failure('本次解读已取消。',504);const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>2000000)throw failure();buffer+=decoder.decode(part.value,{stream:true});let end:number;while((end=buffer.indexOf('\n'))>=0){parse(buffer.slice(0,end));buffer=buffer.slice(end+1);}}
    buffer+=decoder.decode();if(buffer.trim())parse(buffer);if(!final)throw failure();return final;
  }catch(error){events.onPrimary?.(null);if(error instanceof SyntaxError)throw failure();throw error;}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function runChineseAnalysis(input:ChineseAnalysisInput,events:ChineseAnalysisEvents={},owner=activeLocalWorkspace()):Promise<ChineseAnalysisResult>{
  events.signal?.throwIfAborted();
  const snapshot=await captureAssistModelSnapshot(owner,'chinese-chat');
  if(input.action==='question')events.onActivity?.({kind:'stage',id:'reading-retrieval',operation:'replace',text:'正在检索原文与预处理笔记…'});
  const request=chineseAnalysisRequestSchema.parse(prepareChineseAnalysisInput(input)),{book}=await loadLocalChineseBook(owner,request.bookId),full=await prepareChineseMaterial(book,request);
  const preferred=new Set<string>();
  let preparedReading:PreparedReading|undefined,matchedChapters:number[]=[],bridgeTerms:string[]=[];
  const history=request.history.filter(turn=>chineseHistoryWithinScope(turn.scopeKey,full)).slice(-6).map(({question,answer})=>({question,answer:answer.slice(0,5000)}));
  if(request.action!=='summarize'){
    try{
      const {lookupPreparedReading}=await import('./local-assist/preprocessing');
      const query=[request.question||request.selection?.text||'',...history.slice(-2).map(turn=>turn.question)].join(' ');
      const prepared=await lookupPreparedReading(owner,book,query,request.scope==='book'?undefined:full.boundary,'chinese',request.action==='question');
      preparedReading=prepared?.context;
      matchedChapters=prepared?.matchedChapters??[];
      bridgeTerms=prepared?.bridgeTerms??[];
      const byParagraph=new Map<string,Array<{start:number;end:number}>>();
      for(const {anchor} of prepared?.sources??[]){
        const key=anchor.chapter+':'+anchor.paragraph;
        const ranges=byParagraph.get(key)??[];
        ranges.push(anchor);byParagraph.set(key,ranges);
      }
      for(const source of full.sources)if(byParagraph.get(source.chapter+':'+source.paragraph)?.some(range=>range.start<source.end&&range.end>source.start))preferred.add(source.id);
    }catch{/* An unavailable derived index never blocks ordinary text retrieval. */}
  }
  events.signal?.throwIfAborted();
  const material=retrieveChineseSources(full,request,undefined,preferred),connection=assistSnapshotRevision(snapshot);
  const preprocessedPassages=material.sources.filter(source=>preferred.has(source.id));
  const preprocessedSources=preprocessedPassages.length;
  const historyQuestions=history.slice(-2).map(turn=>turn.question),plan=classifyReadingQuestion(request.question||'',historyQuestions);
  const allowedInitialSources=plan.scope==='chapter'?material.sources.filter(source=>source.chapter===request.position.chapter):material.sources;
  const allowedPreprocessed=plan.scope==='chapter'?preprocessedPassages.filter(source=>source.chapter===request.position.chapter):preprocessedPassages;
  const prioritizedInitialSources=[...allowedPreprocessed,...allowedInitialSources.filter(source=>!preferred.has(source.id))];
  const questionReading=request.action==='question'?await prepareQuestionReading({owner,bookId:book.id,title:book.title,question:request.question||'',historyQuestions,passages:plan.scope==='chapter'?full.sources.filter(source=>source.chapter===request.position.chapter):full.sources,initialSources:prioritizedInitialSources,preferredSources:allowedPreprocessed,preferredChapters:matchedChapters,bridgeTerms,chapterTitles:book.chapters.map(chapter=>chapter.title),chapterKinds:bookLayout(book).kinds,preparedReading,scope:plan.scope==='chapter'?'当前章节':request.scope==='book'?'全书':'已读范围',snapshot,signal:events.signal,onActivity:events.onActivity,localIndex:{book,shelf:'chinese'}}):undefined;
  const backgroundEvidence=request.action==='question'?await prepareReadingBackground({owner,title:book.title,author:book.author,question:request.question||'',historyQuestions:history.slice(-2).map(t=>t.question),preparedReading,spoilerFree:request.scope!=='book',signal:events.signal,onActivity:events.onActivity}):undefined;
  const meta={action:request.action,bookId:book.id,title:book.title,author:book.author.slice(0,300),scope:material.scope,scopeKey:material.scopeKey,contentRevision:material.contentRevision,question:request.question,selection:request.selection?.text,history,...(request.action==='question'?{readingProtocol:'question-reading-3',spoilerFree:request.scope!=='book',questionReading:questionReading?.context}:{}),...(request.action==='summarize'?{characters:request.characters??false,summaryScope:request.summaryScope,summaryReadOnly:request.summaryReadOnly??false}:{})};
  const call=async(sources:ChineseCitation[],summaryNotes?:string[])=>{
    if(events.signal?.aborted)throw failure('本次解读已暂停。',504);
    const payload={task:'chinese',input:{...meta,...(preparedReading?{preparedReading}:{}),...(summaryNotes?{summaryNotes}:{})},backgroundEvidence,sources,stream:true},key='assist:result:chinese:'+await chineseAnalysisHash({...payload,backgroundEvidence:backgroundCacheIdentity(backgroundEvidence),version:chineseAnalysisVersion,connection,snapshotConnection:snapshot.connection});
    const cached=await localGet<ChineseAnalysisResult>(owner,key);events.signal?.throwIfAborted();if(cached)return {...cached,cached:true,preprocessedSources};
    if(request.action==='question')events.onActivity?.({kind:'stage',id:'reading-answer',operation:'replace',text:'正在结合证据组织回答…'});
    const value=await readNearbyResponse(await assistFetch(payload,{signal:events.signal},owner,events.onActivity,{scope:'chinese-chat',snapshot}),text=>events.onPrimary?.(text),events.signal) as {result:ChineseAnalysisResult};
    if(!value.result)throw failure();events.signal?.throwIfAborted();const result={...value.result,preprocessedSources};await localSet(owner,key,result);return result;
  };
  if(request.action!=='summarize')return call(questionReading?questionReading.sources.map(source=>({...source,id:sourceId(source.chapter,source.paragraph,source.start,source.end),chapterTitle:book.chapters[source.chapter].title})):material.sources);
  const groups:ChineseCitation[][]=[];let current:ChineseCitation[]=[],size=0;
  for(const source of full.sources){if(current.length&&(size+source.text.length>20000||current.length>=350)){groups.push(current);current=[];size=0;}current.push(source);size+=source.text.length;}if(current.length)groups.push(current);
  let notes:ChineseAnalysisResult[]=[];
  for(let i=0;i<groups.length;i++){notes.push(await call(groups[i]));events.onProgress?.({completed:i+1,total:groups.length,phase:'reading'});}
  while(notes.length>1){
    const next:ChineseAnalysisResult[]=[];
    for(let i=0;i<notes.length;i+=4){
      const group=notes.slice(i,i+4);
      if(group.length===1){next.push(group[0]);continue;}
      const evidence=new Map<string,ChineseCitation>();
      let remaining=maxChineseEvidenceCharacters;
      // Give each component summary a turn before taking more from one chapter.
      const mostCitations=Math.max(...group.map(note=>note.citations.length));
      for(let rank=0;rank<mostCitations&&evidence.size<maxChineseEvidenceSources;rank++){
        for(const note of group){
          const source=note.citations[rank];
          if(!source||evidence.has(source.id)||source.text.length>remaining||evidence.size===maxChineseEvidenceSources)continue;
          evidence.set(source.id,source);remaining-=source.text.length;
        }
      }
      const summaries=group.map(note=>[note.primary,...note.sections.map(section=>section.content)].join('\n').slice(0,6000));
      next.push(await call([...evidence.values()],summaries));
    }
    notes=next;
  }
  if(!notes.length)throw failure('没有可总结的原文。');return notes[0];
}
