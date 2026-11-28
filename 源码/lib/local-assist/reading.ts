import {nearbyMaterial} from '../nearby-analysis';
import RetrievalWorker from './retrieval-worker?worker';
import type {ReaderBook} from '../sample-book';
import {bookLayout} from '../book-content';
import type {AnalysisRequest,AnalysisResult} from '../analysis-types';
import {maxSummaryParagraphs,prepareAnalysisMaterial,normalizeAnalysisReadingRequest} from '../analysis-material';
import {hashContent,type SourceParagraph} from '../content-index';
import {createLocalIndex,maxReadingSources,retrieveEvidence} from './retrieval-core';
import {cachedLocalConnection,captureAssistModelSnapshot} from './connection';
import type {ProviderActivity} from './provider-activity';
import {prepareReadingBackground} from './reading-background';
import {localGet,localSet,activeLocalWorkspace} from '../local-data/database';
import {assistFetch} from './transport';
import {readerJSON} from '../reader-json';
import type {PreparedReading} from './prepared-reading-context';
import {prepareQuestionReading} from './question-reading';
import {classifyReadingQuestion,getQuestionPassages,type QuestionPassage} from './reading-question-plan';
let worker:Worker|undefined,sequence=0;const loaded=new WeakMap<ReaderBook,string>(),waiters=new Map<number,{resolve:(value:ReturnType<typeof retrieveEvidence>)=>void;reject:(error:Error)=>void}>();
const bookSources=(book:ReaderBook)=>book.chapters.flatMap((chapter,c)=>chapter.paragraphs.map((text,p)=>({chapter:c,paragraph:p,text})));
async function retrieve(book:ReaderBook,input:AnalysisRequest,owner:string,selectedText:string){
 const end=input.anchor?.end??input.readingBoundary;
 if(!end)throw new Error('无法确定阅读位置，请重新打开书籍。');
 const question=[input.question||'',...(input.conversation||[]).filter(t=>t.role==='user').slice(-2).map(t=>t.content)].join(' ');
 let result:ReturnType<typeof retrieveEvidence>;
 try{
  if(typeof Worker==='undefined')throw new Error('fallback');
  if(!worker){worker=new RetrievalWorker({type:'module'});worker.onmessage=event=>{const pending=waiters.get(event.data.id);if(!pending)return;waiters.delete(event.data.id);if(event.data.error)pending.reject(new Error(event.data.error));else pending.resolve(event.data.result);};worker.onerror=()=>{for(const pending of waiters.values())pending.reject(new Error('worker'));waiters.clear();worker?.terminate();worker=undefined;};}
  let key=loaded.get(book);const first=!key;if(!key){key=crypto.randomUUID();loaded.set(book,key);}
  const id=++sequence;result=await new Promise((resolve,reject)=>{waiters.set(id,{resolve,reject});worker!.postMessage({id,key,...(first?{paragraphs:bookSources(book)}:{}),question,selected:selectedText,anchor:end,...(input.settings.spoilerFree?{boundary:end}:{})});});
 }catch{loaded.delete(book);const paragraphs=bookSources(book);await new Promise(resolve=>setTimeout(resolve,0));result=retrieveEvidence(createLocalIndex(paragraphs),question,selectedText,end,input.settings.spoilerFree?end:undefined);}
 let preparedReading:PreparedReading|undefined,preparedSources:Array<{anchor:{chapter:number;paragraph:number;start:number;end:number};text:string}>=[],matchedChapters:number[]=[],bridgeTerms:string[]=[];
 try{
  const {lookupPreparedReading}=await import('./preprocessing');
  const prepared=await lookupPreparedReading(owner,book,question,input.settings.spoilerFree?end:undefined,'english',input.task==='question');
  preparedReading=prepared?.context;
  const extra=prepared?.sources??[];
  preparedSources=extra;
  matchedChapters=prepared?.matchedChapters??[];
  bridgeTerms=prepared?.bridgeTerms??[];
  if(extra.length){
   const prioritized:SourceParagraph[]=[],seen=new Set<string>();
   let size=0;
   for(const source of extra){
    if(prioritized.length>=maxReadingSources)break;
    const point=source.anchor,key=`${point.chapter}:${point.paragraph}`;
    if(seen.has(key)||size+source.text.length>36000)continue;
    prioritized.push({chapter:point.chapter,paragraph:point.paragraph,text:source.text});
    size+=source.text.length;seen.add(key);
   }
   for(const p of result.paragraphs){
    if(prioritized.length>=maxReadingSources)break;
    const key=`${p.chapter}:${p.paragraph}`;
    if(seen.has(key)||size+p.text.length>36000)continue;
    prioritized.push(p);
    size+=p.text.length;seen.add(key);
   }
   result.paragraphs=prioritized;
  }
 }catch{/* A derived index never blocks ordinary reading. */}
 return {...result,preparedReading,preparedSources,matchedChapters,bridgeTerms};
}
export async function localReadingFetch(book:ReaderBook,input:AnalysisRequest,init:RequestInit={},owner=activeLocalWorkspace(),onActivity?:(activity:ProviderActivity)=>void){
 init.signal?.throwIfAborted();
 input=normalizeAnalysisReadingRequest(book,input);
 const snapshot=input.task==='question'?await captureAssistModelSnapshot(owner,'english-chat'):undefined;
 if(input.task==='question')onActivity?.({kind:'stage',id:'reading-retrieval',operation:'replace',text:'正在检索原文与预处理笔记…'});
 const material=(input.task==='word'||input.task==='sentence')&&input.nearby?nearbyMaterial(input):prepareAnalysisMaterial(book,input),retrieved=input.task==='question'||input.task==='depth'?await retrieve(book,input,owner,'selection' in material?material.selection?.text||'':''):undefined;
 if(input.mode==='demo'){if(import.meta.env?.PROD)throw new Error('请在设置中配置 AI 接口。');const {analyzeDemo}=await import('../analysis-demo');return Response.json({result:analyzeDemo(material,input)});}
 const historyQuestions=(input.conversation||[]).filter(t=>t.role==='user').slice(-2).map(t=>t.content);
 let questionReading:Awaited<ReturnType<typeof prepareQuestionReading>>|undefined;
 if(input.task==='question'&&snapshot){
  const boundary=input.anchor?.end??input.readingBoundary!,plan=classifyReadingQuestion(input.question||'',historyQuestions);
  const allowed=getQuestionPassages(book,input.settings.spoilerFree?boundary:undefined);
  const passages=plan.scope==='chapter'?allowed.filter(p=>p.chapter===boundary.chapter):allowed;
  const initialSources:QuestionPassage[]=[],preferredSources:QuestionPassage[]=[];
  for(const source of retrieved?.paragraphs??[]){
   const original=book.chapters[source.chapter]?.paragraphs[source.paragraph]??'',start=original.indexOf(source.text),end=start+source.text.length;
   if(start<0||!passages.some(p=>p.chapter===source.chapter&&p.paragraph===source.paragraph&&p.start<end&&p.end>start))continue;
   initialSources.push({...source,id:`c${source.chapter+1}p${source.paragraph+1}s${start}e${end}`,start,end});
  }
  for(const source of retrieved?.preparedSources??[]){
   const point=source.anchor,original=book.chapters[point.chapter]?.paragraphs[point.paragraph]??'';
   if(point.start<0||point.end>original.length||!passages.some(p=>p.chapter===point.chapter&&p.paragraph===point.paragraph&&p.start<point.end&&p.end>point.start))continue;
   preferredSources.push({chapter:point.chapter,paragraph:point.paragraph,start:point.start,end:point.end,text:source.text,id:`c${point.chapter+1}p${point.paragraph+1}s${point.start}e${point.end}`});
  }
  questionReading=await prepareQuestionReading({owner,bookId:book.id,title:book.title,question:input.question||'',historyQuestions,passages,initialSources,preferredSources,preferredChapters:retrieved?.matchedChapters,bridgeTerms:retrieved?.bridgeTerms,chapterTitles:book.chapters.map(chapter=>chapter.title),chapterKinds:bookLayout(book).kinds,preparedReading:retrieved?.preparedReading,scope:plan.scope==='chapter'?'当前章节':input.settings.spoilerFree?'已读范围':'全书',snapshot,signal:init.signal??undefined,onActivity,localIndex:{book,shelf:'english'}});
 }
 const backgroundEvidence=input.task==='question'?await prepareReadingBackground({owner,title:book.title,author:book.author,question:input.question||'',historyQuestions:(input.conversation||[]).filter(t=>t.role==='user').slice(-2).map(t=>t.content),preparedReading:retrieved?.preparedReading,spoilerFree:input.settings.spoilerFree,signal:init.signal??undefined,onActivity}):undefined;
 init.signal?.throwIfAborted();
 if(input.task==='question')onActivity?.({kind:'stage',id:'reading-answer',operation:'replace',text:'正在结合证据组织回答…'});
 return assistFetch({task:'reading',input,material,sources:questionReading?questionParagraphs(book,questionReading.sources):retrieved?.paragraphs||[],questionReading:questionReading?.context,completePrefix:retrieved?.completePrefix,preparedReading:retrieved?.preparedReading,...(input.task==='question'?{readingProtocol:'question-reading-3',bookIdentity:{title:book.title.slice(0,500),author:book.author.slice(0,300)}}:{}),backgroundEvidence,stream:true},init,owner,onActivity,snapshot?{snapshot,scope:'english-chat'}:undefined);
}
/** The English citation format identifies paragraphs. Rejoin contiguous chunks
 * exactly; do not overwrite one chunk with another under the same citation ID. */
export function questionParagraphs(book:ReaderBook,passages:QuestionPassage[]):SourceParagraph[]{
 const groups=new Map<string,QuestionPassage[]>();
 for(const p of passages){
  const original=book.chapters[p.chapter]?.paragraphs[p.paragraph];
  if(![p.chapter,p.paragraph,p.start,p.end].every(value=>Number.isSafeInteger(value)&&value>=0)||p.end<=p.start||typeof original!=='string'||p.end>original.length||p.end-p.start!==p.text.length||original.slice(p.start,p.end)!==p.text)throw new RangeError('原文证据与定位范围不一致。');
  const key=`${p.chapter}:${p.paragraph}`,group=groups.get(key)??[];group.push(p);groups.set(key,group);
 }
 const sources:SourceParagraph[]=[];
 for(const group of groups.values()){
  group.sort((a,b)=>a.start-b.start);const first=group[0],original=book.chapters[first.chapter].paragraphs[first.paragraph];
  const clusters:Array<{start:number;end:number}>=[];
  for(const p of group){const last=clusters.at(-1);if(last&&p.start<=last.end)last.end=Math.max(last.end,p.end);else clusters.push({start:p.start,end:p.end});}
  const pieces:Array<{start:number;end:number}>=[];
  for(const cluster of clusters)for(let start=cluster.start;start<cluster.end;){
   let end=Math.min(cluster.end,start+30000);if(end<cluster.end&&/[\uD800-\uDBFF]/.test(original[end-1]))end--;
   pieces.push({start,end});start=end;
  }
  // Disjoint pieces have different source identities. Never fill an unread or
  // whitespace-only gap, discard the tail, or label truncated text complete.
  for(const {start,end} of pieces)sources.push({chapter:first.chapter,paragraph:first.paragraph,text:original.slice(start,end),...(pieces.length>1?{start,end}:{})});
 }
 return sources;
}
export async function runLocalSummary(book:ReaderBook,input:AnalysisRequest,options:{owner?:string;signal?:AbortSignal;onPrimary?:(value:string|null)=>void;onProgress?:(value:{completed:number;total:number;phase:string;message:string})=>void}={}){
 const owner=options.owner||activeLocalWorkspace(),material=prepareAnalysisMaterial(book,input);if(material.task!=='summary')throw new Error('请选择总结范围。');
 if(input.mode==='demo'){if(import.meta.env?.PROD)throw new Error('请在设置中配置 AI 接口。');const {analyzeDemo}=await import('../analysis-demo');return {result:analyzeDemo(material,input)};}
 const connection=await cachedLocalConnection(owner,'english-chat'),groups:SourceParagraph[][]=[];let group:SourceParagraph[]=[],size=0;
 for(const paragraph of material.paragraphs){for(let start=0;start<paragraph.text.length;start+=16000){const p={...paragraph,text:paragraph.text.slice(start,start+16000)};if(group.length&&(size+p.text.length>24000||group.length>=maxSummaryParagraphs)){groups.push(group);group=[];size=0;}group.push(p);size+=p.text.length;}}if(group.length)groups.push(group);
 if(!groups.length)throw new Error('没有可总结的原文。');
 const results:AnalysisResult[]=[];
 const call=async(payload:unknown)=>{if(options.signal?.aborted)throw new DOMException('已暂停','AbortError');const response=await assistFetch(payload as Record<string,unknown>,{signal:options.signal},owner);return (await readerJSON(response,'总结未完成，已完成部分已保存。') as {result:AnalysisResult}).result;};
 window.dispatchEvent(new Event('transight-assist-start'));
 try{for(let i=0;i<groups.length;i++){const m={...material,paragraphs:groups[i]},key=`assist-summary:${await hashContent({revision:connection.revision,input:{...input,connectionRevision:undefined},material:m})}`;let value=await localGet<AnalysisResult>(owner,key);if(!value){value=await call({task:'reading',input,material:m,sources:[]});await localSet(owner,key,value);}results.push(value);options.onProgress?.({completed:i+1,total:groups.length,phase:'reading',message:'已在本机保存分段总结。'});}
  let notes=results;while(notes.length>1){const next:AnalysisResult[]=[];for(let i=0;i<notes.length;i+=6){const batch=notes.slice(i,i+6),payload={task:'summary',range:material.range,notes:batch.map(({primary,modules})=>({primary,modules}))},key=`assist-summary-merge:${await hashContent({payload,revision:connection.revision})}`;let value=await localGet<AnalysisResult>(owner,key);if(!value){value=await call({task:'reading-summary-merge',input:payload});await localSet(owner,key,value);}next.push(value);}notes=next;}options.onPrimary?.(notes[0].primary);return {result:notes[0]};
 }finally{window.dispatchEvent(new Event('transight-assist-end'));}
}
