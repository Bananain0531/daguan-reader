'use client';
import type {ReaderBook} from '../sample-book';
import {hashContent} from '../content-index';
import {localGet,localList,localMutate,localRecordsTransaction,subscribeLocalData} from '../local-data/database';
import {prepareEmbeddingModel,splitEmbeddingText,embedLocalTexts,EMBEDDING_MODEL_REVISION} from './embedding-runtime';
import {LOCAL_INDEX_FORMAT,LEXICAL_SHARD_SIZE,VECTOR_PARAGRAPH_BATCH,EMBEDDING_DIMENSIONS,lexicalSpans,lexicalEntry,normalizedVector,rankLocalKeywords,rankLocalVectors,mergeLocalEvidence,type RankedLocalSource} from './book-local-index-core';
import type {BookLocalIndexStatus,LocalIndexTask,LocalIndexShelf,LocalIndexQuery,LocalIndexEvidence,LexicalShard,LexicalEntry,VectorShard,LocalIndexSpan} from './book-local-index-types';
export type {BookLocalIndexStatus,LocalIndexShelf,LocalIndexSource,LocalIndexEvidence} from './book-local-index-types';

type Job={owner:string;book:ReaderBook;shelf:LocalIndexShelf;revision:string};
type Lease={id:string;expires:number};
type OriginalParagraph={chapter:number;paragraph:number;text:string};
const taskKey=(bookId:string,shelf:LocalIndexShelf)=>`local-index:task:${shelf}:${bookId}`;
const jobId=(owner:string,bookId:string,shelf:LocalIndexShelf)=>`${owner}\0${shelf}\0${bookId}`;
const leaseKey='local-index:lease:v1',leaseDuration=45_000;
const lexicalPrefix=(job:Job)=>`local-index:data:${job.shelf}:${job.book.id}:${LOCAL_INDEX_FORMAT}:${job.revision}`;
const vectorPrefix=(job:Job)=>`local-index:vector:${job.shelf}:${job.book.id}:${LOCAL_INDEX_FORMAT}:${EMBEDDING_MODEL_REVISION}`;
const fingerprintCache=new WeakMap<ReaderBook,Promise<string>>();
const pending=new Map<string,Job>(),starting=new Map<string,Promise<void>>(),controllers=new Map<string,AbortController>();
const awaitingModel=new Map<string,{job:Job;startedAt:number}>(),preparedJobs=new Set<string>();
const memoryLexical=new Map<string,{keys:string;entries:LexicalEntry[]}>();
const memoryVectors=new Map<string,VectorShard>();
const vectorCacheLimit=24*1024*1024;let vectorCacheBytes=0;
const listeners=new Set<()=>void>();
let pumping=false,preparingModel=false,retryTimer:ReturnType<typeof setTimeout>|undefined;
let navigationQuietUntil=0;
export function deferBookLocalIndex(milliseconds=1200){
 navigationQuietUntil=Math.max(navigationQuietUntil,Date.now()+milliseconds);
}
if(typeof window!=='undefined'){
 window.addEventListener('transight-reader-exiting',()=>deferBookLocalIndex(1200));
}
const now=()=>typeof performance!=='undefined'?performance.now():Date.now();
const yieldThread=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
async function waitForCalmNavigation(signal?:AbortSignal){
 while(Date.now()<navigationQuietUntil){
  signal?.throwIfAborted();
  await new Promise<void>(resolve=>setTimeout(resolve,Math.min(250,Math.max(16,navigationQuietUntil-Date.now()))));
 }
 signal?.throwIfAborted();
}
const aborted=()=>new DOMException('本地索引已暂停','AbortError');
const isAbort=(error:unknown)=>error instanceof Error&&error.name==='AbortError';
function publish(){for(const listener of listeners)try{listener();}catch{/* A status observer must not interrupt persisted work. */}if(typeof window!=='undefined')window.dispatchEvent(new Event('transight-local-index-changed'));}
export function subscribeBookLocalIndex(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
subscribeLocalData(({key})=>{if(key.startsWith('local-index:task:'))publish();});
function fingerprint(book:ReaderBook){let value=fingerprintCache.get(book);if(!value){value=hashContent({format:LOCAL_INDEX_FORMAT,chapters:book.chapters.map(({title,kind,paragraphs})=>({title,kind,paragraphs}))});fingerprintCache.set(book,value);}return value;}
function paragraphs(book:ReaderBook){return book.chapters.flatMap((chapter,c)=>chapter.paragraphs.flatMap((text,p)=>text.trim()?[{chapter:c,paragraph:p,text}]:[]));}
const compatible=(task:LocalIndexTask|undefined,job:Job)=>!!task&&task.version===1&&task.revision===job.revision&&task.modelRevision===EMBEDDING_MODEL_REVISION;
function initialTask(job:Job):LocalIndexTask{
 const timestamp=Date.now();return {version:1,shelf:job.shelf,bookId:job.book.id,title:job.book.title,revision:job.revision,modelRevision:EMBEDDING_MODEL_REVISION,status:'queued',lexicalReady:false,lexicalChunks:0,completed:0,total:paragraphs(job.book).length,vectorChunks:0,startedAt:timestamp,updatedAt:timestamp,timings:{lexicalMs:0,embeddingMs:0,modelMs:0,wallMs:0},lexicalKeys:[],vectorKeys:[],nextBatch:0};
}
export async function getBookLocalIndexStatus(owner:string,bookId:string,shelf:LocalIndexShelf):Promise<BookLocalIndexStatus|undefined>{return localGet<LocalIndexTask>(owner,taskKey(bookId,shelf));}
export async function listBookLocalIndexTasks(owner:string):Promise<LocalIndexTask[]>{
 const rows=await localList<LocalIndexTask>(owner,'local-index:task:').catch(()=>[]);
 return rows.map(row=>row.value).filter((task):task is LocalIndexTask=>!!task&&task.version===1);
}
const autoResumingLocalOwners=new Set<string>();
/** Resume local indexing tasks that were interrupted in-flight when the app closed.
 * Tasks explicitly paused by the user (status === 'paused') remain paused. */
export async function resumeInterruptedLocalIndexes(owner:string):Promise<number>{
 if(!owner||autoResumingLocalOwners.has(owner))return 0;
 autoResumingLocalOwners.add(owner);
 let count=0;
 try{
  const tasks=await listBookLocalIndexTasks(owner);
  for(const task of tasks){
   if(!['queued','indexing','waiting-model','embedding'].includes(task.status))continue;
   if(task.runId&&(task.leaseUntil??0)>Date.now())continue;
   const book=await localGet<ReaderBook>(owner,`${task.shelf}:book:${task.bookId}`).catch(()=>undefined);
   if(!book)continue;
   await ensureBookLocalIndex(owner,book,task.shelf);
   count++;
  }
 }finally{autoResumingLocalOwners.delete(owner);}
 return count;
}
function scheduleRetry(){if(retryTimer)return;retryTimer=setTimeout(()=>{retryTimer=undefined;void pump();},5000);(retryTimer as unknown as {unref?:()=>void}).unref?.();}
function enqueue(job:Job){pending.set(jobId(job.owner,job.book.id,job.shelf),job);queueMicrotask(()=>{void pump();});}
// Loading the shared model must not occupy the indexing queue: another imported
// book can finish its cheap keyword pass while the model is being prepared.
function awaitModel(job:Job){
 const id=jobId(job.owner,job.book.id,job.shelf);if(!awaitingModel.has(id))awaitingModel.set(id,{job,startedAt:now()});
 if(preparingModel)return;preparingModel=true;
 void (async()=>{
  let failure:unknown;try{await prepareEmbeddingModel();}catch(error){failure=error;}
  const waiting=[...awaitingModel.entries()];awaitingModel.clear();
  for(const [waitingId,{job:waitingJob,startedAt}]of waiting){
   let runnable=false;
   await localMutate<LocalIndexTask>(waitingJob.owner,taskKey(waitingJob.book.id,waitingJob.shelf),current=>{
    if(!compatible(current,waitingJob)||!['waiting-model','queued'].includes(current!.status))return current;
    const waited=now()-startedAt,timings={...current!.timings,modelMs:current!.timings.modelMs+waited,wallMs:current!.timings.wallMs+waited};
    if(failure)return {...current!,status:isAbort(failure)?'paused':'error',error:isAbort(failure)?undefined:'本地模型暂未就绪，关键词检索仍可使用。',timings,updatedAt:Date.now()};
    runnable=true;return {...current!,status:'queued',timings,updatedAt:Date.now()};
   }).catch(()=>{});
   if(runnable){preparedJobs.add(waitingId);enqueue(waitingJob);}
  }
 })().finally(()=>{preparingModel=false;const next=awaitingModel.values().next().value;if(next)awaitModel(next.job);});
}
/** Enqueues local work only. This promise never waits for embeddings or AI. */
export async function ensureBookLocalIndex(owner:string,book:ReaderBook,shelf:LocalIndexShelf):Promise<void>{
 const id=jobId(owner,book.id,shelf);if(controllers.has(id)||pending.has(id)||awaitingModel.has(id))return;
 const existing=starting.get(id);if(existing)return existing;
 const work=(async()=>{
  const job={owner,book,shelf,revision:await fingerprint(book)};
  let shouldQueue=false;
  await localMutate<LocalIndexTask>(owner,taskKey(book.id,shelf),current=>{
   if(!compatible(current,job)){shouldQueue=true;return initialTask(job);}
   if(current!.status==='ready'||current!.status==='paused')return current;
   if(current!.status==='error'&&Date.now()-current!.updatedAt<30_000)return current;
   shouldQueue=true;
   if(current!.runId&&(current!.leaseUntil??0)>Date.now())return current;
   return {...current!,status:'queued',runId:undefined,leaseUntil:undefined,error:undefined,updatedAt:Date.now()};
  });
  if(shouldQueue)enqueue(job);
 })();starting.set(id,work);
 try{await work;}finally{if(starting.get(id)===work)starting.delete(id);}
}
export async function pauseBookLocalIndex(owner:string,bookId:string,shelf:LocalIndexShelf){
 const id=jobId(owner,bookId,shelf);pending.delete(id);awaitingModel.delete(id);preparedJobs.delete(id);controllers.get(id)?.abort();
 await localMutate<LocalIndexTask>(owner,taskKey(bookId,shelf),task=>task&&task.status!=='ready'?{...task,status:'paused',updatedAt:Date.now()}:task);
}
export async function resumeBookLocalIndex(owner:string,book:ReaderBook,shelf:LocalIndexShelf){
 const id=jobId(owner,book.id,shelf);awaitingModel.delete(id);preparedJobs.delete(id);controllers.get(id)?.abort();
 const job={owner,book,shelf,revision:await fingerprint(book)};
 await localMutate<LocalIndexTask>(owner,taskKey(book.id,shelf),current=>compatible(current,job)?{...current!,status:current!.status==='ready'?'ready':'queued',error:undefined,runId:undefined,leaseUntil:undefined,updatedAt:Date.now()}:initialTask(job));
 if((await getBookLocalIndexStatus(owner,book.id,shelf))?.status!=='ready')enqueue(job);
}
async function pump(){
 if(pumping)return;pumping=true;
 try{
  while(pending.size){
   const [id,job]=pending.entries().next().value!;pending.delete(id);
   const current=await localGet<LocalIndexTask>(job.owner,taskKey(job.book.id,job.shelf)).catch(()=>undefined);
   if(!compatible(current,job)||current!.status==='paused'||current!.status==='ready'){preparedJobs.delete(id);continue;}
   let obtained=false;
   const work=async()=>{obtained=await run(job);};
   try{
    if(typeof navigator!=='undefined'&&navigator.locks)await navigator.locks.request('transight-local-book-index-v1',{ifAvailable:true},async lock=>{if(lock)await work();});
    else await work();
   }catch{/* Task-specific errors are recorded by run; storage failures never block reading. */}
   if(!obtained){pending.set(id,job);scheduleRetry();break;}
  }
 }finally{pumping=false;}
}
async function run(job:Job):Promise<boolean>{
 const leaseId=crypto.randomUUID(),id=jobId(job.owner,job.book.id,job.shelf),key=taskKey(job.book.id,job.shelf);
 const lease=await localMutate<Lease>(job.owner,leaseKey,current=>!current||current.expires<=Date.now()?{id:leaseId,expires:Date.now()+leaseDuration}:current);
 if(lease?.id!==leaseId)return false;
 const controller=new AbortController();controllers.set(id,controller);
 const {signal}=controller,runStart=now();let wallBase=0,started=false;
 const renew=setInterval(()=>{void (async()=>{
  const own=await localMutate<Lease>(job.owner,leaseKey,current=>current?.id===leaseId?{id:leaseId,expires:Date.now()+leaseDuration}:current);
  const task=await localMutate<LocalIndexTask>(job.owner,key,current=>current?.runId===leaseId&&current.status!=='paused'?{...current,leaseUntil:Date.now()+leaseDuration}:current);
  if(own?.id!==leaseId||task?.runId!==leaseId||task.status==='paused')controller.abort();
 })().catch(()=>controller.abort());},10_000);
 const commit=async(patch:Partial<LocalIndexTask>,record?:{key:string;value:unknown})=>{
  await waitForCalmNavigation(signal);
  const keys=record?[key,record.key]:[key];
  const applied=await localRecordsTransaction(job.owner,keys,rows=>{
   const current=rows.get(key) as LocalIndexTask|undefined;
   if(!compatible(current,job)||current!.runId!==leaseId||current!.status==='paused')return {changes:new Map(),result:false};
   const next={...current!,...patch,updatedAt:Date.now(),leaseUntil:Date.now()+leaseDuration,timings:{...current!.timings,...patch.timings,wallMs:wallBase+now()-runStart}};
   return {changes:new Map<string,unknown>([[key,next],...(record?[[record.key,record.value] as [string,unknown]]:[])]),result:true};
  });if(!applied)throw aborted();
 };
 try{
  const task=await localMutate<LocalIndexTask>(job.owner,key,current=>compatible(current,job)&&current!.status!=='paused'&&current!.status!=='ready'?{...current!,runId:leaseId,leaseUntil:Date.now()+leaseDuration,status:current!.lexicalReady?'waiting-model':'indexing',error:undefined,updatedAt:Date.now()}:current);
  if(task?.runId!==leaseId)return true;
  started=true;wallBase=task.timings.wallMs;
  if(!task.lexicalReady){
   const startedAt=now(),keys:string[]=[];let batch:LexicalEntry[]=[],count=0;
   const save=async()=>{if(!batch.length)return;const shardKey=`${lexicalPrefix(job)}:lex:${keys.length}`;keys.push(shardKey);count+=batch.length;await commit({lexicalKeys:[...keys],lexicalChunks:count,timings:{...task.timings,lexicalMs:now()-startedAt}}, {key:shardKey,value:{version:1,entries:batch} satisfies LexicalShard});batch=[];await yieldThread();};
   for(const span of lexicalSpans(job.book)){signal.throwIfAborted();batch.push(lexicalEntry(job.book,span));if(batch.length%32===0){await yieldThread();await waitForCalmNavigation(signal);}if(batch.length>=LEXICAL_SHARD_SIZE)await save();}
   await save();await commit({lexicalReady:true,status:'waiting-model',timings:{...task.timings,lexicalMs:now()-startedAt}});
  }
  if(!preparedJobs.delete(id)){awaitModel(job);return true;}
  let live=(await localGet<LocalIndexTask>(job.owner,key))!;
  await commit({status:'embedding'});
  const originals=paragraphs(job.book),groups:OriginalParagraph[][]=[];
  for(let start=0;start<originals.length;start+=VECTOR_PARAGRAPH_BATCH)groups.push(originals.slice(start,start+VECTOR_PARAGRAPH_BATCH));
  for(let batchIndex=live.nextBatch;batchIndex<groups.length;batchIndex++){
   signal.throwIfAborted();const group=groups[batchIndex],stepStart=now();
   const groupHash=await hashContent(group),shardKey=`${vectorPrefix(job)}:${groupHash}`;
   let shard=await localGet<VectorShard>(job.owner,shardKey);
   if(!validVectorShard(shard)){
    const spans:LocalIndexSpan[]=[],texts:string[]=[];
    for(const paragraph of group){
     const windows=await splitEmbeddingText(paragraph.text,{signal,maxTokens:400,overlap:40});
     for(const window of windows){if(window.end<=window.start)continue;spans.push({chapter:paragraph.chapter,paragraph:paragraph.paragraph,...window});texts.push(paragraph.text.slice(window.start,window.end));}
    }
    const vectors=new Float32Array(spans.length*EMBEDDING_DIMENSIONS);
    for(let offset=0;offset<texts.length;offset+=8){
     signal.throwIfAborted();const values=await embedLocalTexts(texts.slice(offset,offset+8),'passage',{signal,priority:'background'});
     if(values.length!==Math.min(8,texts.length-offset))throw new Error('本地模型返回的片段数量不一致。');
     values.forEach((vector,index)=>vectors.set(normalizedVector(vector),(offset+index)*EMBEDDING_DIMENSIONS));await yieldThread();
    }
    shard={version:1,modelRevision:EMBEDDING_MODEL_REVISION,spans,vectors:vectors.buffer,paragraphCount:group.length};
   }
   live=(await localGet<LocalIndexTask>(job.owner,key))!;
   await commit({vectorKeys:[...live.vectorKeys,shardKey],vectorChunks:live.vectorChunks+shard.spans.length,completed:Math.min(originals.length,(batchIndex+1)*VECTOR_PARAGRAPH_BATCH),nextBatch:batchIndex+1,timings:{...live.timings,embeddingMs:live.timings.embeddingMs+now()-stepStart}}, {key:shardKey,value:shard});
   await yieldThread();
   // A new import gets a keyword pass and other books get their next checkpoint
   // before this book monopolizes all background inference batches.
   if(pending.size&&batchIndex+1<groups.length){preparedJobs.add(id);enqueue(job);return true;}
  }
  await commit({status:'ready',completed:originals.length,completedAt:Date.now(),error:undefined});
 }catch(error){
  if(started)await localMutate<LocalIndexTask>(job.owner,key,current=>current?.runId===leaseId?{...current,status:current.status==='paused'||isAbort(error)?'paused':'error',error:current.status==='paused'||isAbort(error)?undefined:'本地索引暂未完成，可继续阅读或稍后重试。',updatedAt:Date.now(),timings:{...current.timings,wallMs:wallBase+now()-runStart}}:current).catch(()=>{});
 }finally{
  clearInterval(renew);if(controllers.get(id)===controller)controllers.delete(id);
  await localMutate<LocalIndexTask>(job.owner,key,current=>current?.runId===leaseId?{...current,runId:undefined,leaseUntil:undefined}:current).catch(()=>{});
  await localMutate<Lease>(job.owner,leaseKey,current=>current?.id===leaseId?undefined:current).catch(()=>{});publish();
 }
 return true;
}
function validVectorShard(value:VectorShard|undefined):value is VectorShard{
 return !!value&&value.version===1&&value.modelRevision===EMBEDDING_MODEL_REVISION&&Array.isArray(value.spans)&&value.vectors instanceof ArrayBuffer&&value.vectors.byteLength===value.spans.length*EMBEDDING_DIMENSIONS*4;
}
function rememberVector(key:string,shard:VectorShard){
 const previous=memoryVectors.get(key);if(previous)vectorCacheBytes-=previous.vectors.byteLength;
 memoryVectors.delete(key);memoryVectors.set(key,shard);vectorCacheBytes+=shard.vectors.byteLength;
 while(vectorCacheBytes>vectorCacheLimit||memoryVectors.size>512){const oldest=memoryVectors.keys().next().value!;vectorCacheBytes-=memoryVectors.get(oldest)!.vectors.byteLength;memoryVectors.delete(oldest);}
}
async function lexicalFor(job:Job,task?:LocalIndexTask){
 const id=jobId(job.owner,job.book.id,job.shelf),keys=task?.lexicalReady?JSON.stringify(task.lexicalKeys):'';
 const cached=memoryLexical.get(id);if(keys&&cached?.keys===keys)return cached.entries;
 const entries:LexicalEntry[]=[];
 if(task?.lexicalReady){
  for(const key of task.lexicalKeys){const shard=await localGet<LexicalShard>(job.owner,key);if(!shard||shard.version!==1)throw new Error('本地关键词索引不完整。');entries.push(...shard.entries);}
 }else{
  let count=0;for(const span of lexicalSpans(job.book)){entries.push(lexicalEntry(job.book,span));if(++count%128===0)await yieldThread();}
 }
 if(keys){memoryLexical.delete(id);memoryLexical.set(id,{keys,entries});while(memoryLexical.size>2)memoryLexical.delete(memoryLexical.keys().next().value!);}
 return entries;
}
async function queryEmbedding(question:string,signal?:AbortSignal){
 const controller=new AbortController(),abort=()=>controller.abort(signal?.reason);signal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>controller.abort(),3000);
 try{
  signal?.throwIfAborted();const text=question.slice(0,6000);
  const windows=await splitEmbeddingText(text,{signal:controller.signal,maxTokens:400,overlap:0,priority:'foreground'}),first=windows[0];
  if(!first)return undefined;
  const result=await embedLocalTexts([text.slice(first.start,first.end)],'query',{signal:controller.signal,priority:'foreground'});
  return result[0]?normalizedVector(result[0]):undefined;
 }
 catch(error){if(signal?.aborted)throw signal.reason??aborted();return undefined;}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
/** Partial indexes help immediately; no query waits for whole-book indexing. */
export async function retrieveBookLocalEvidence(input:LocalIndexQuery):Promise<LocalIndexEvidence>{
 const started=now(),{owner,book,shelf,question,chapter,preferredChapters,extraTerms,boundary,anchor,signal}=input;signal?.throwIfAborted();
 void ensureBookLocalIndex(owner,book,shelf).catch(()=>{});
 const job={owner,book,shelf,revision:await fingerprint(book)};
 const candidate=await localGet<LocalIndexTask>(owner,taskKey(book.id,shelf)).catch(()=>undefined),task=compatible(candidate,job)?candidate:undefined;
 let entries:LexicalEntry[];
 try{entries=await lexicalFor(job,task);}catch{entries=await lexicalFor(job);}
 const lexicalQuery=extraTerms?.length?[question,...extraTerms].join(' '):question;
 signal?.throwIfAborted();const keyword=rankLocalKeywords(book,chapter===undefined?entries:entries.filter(entry=>entry.chapter===chapter),lexicalQuery,boundary),semantic:RankedLocalSource[]=[],chapterSemantic=new Map<number,RankedLocalSource[]>();
 const wantedChapters=chapter===undefined&&preferredChapters?.length?new Set(preferredChapters.slice(0,6)):undefined;
 if(task?.vectorKeys.length){
  const query=await queryEmbedding(question,signal);
  if(query)for(const key of task.vectorKeys){
   signal?.throwIfAborted();
   const cacheKey=owner+'\0'+key;let shard=memoryVectors.get(cacheKey);
   if(!shard)shard=await localGet<VectorShard>(owner,key).catch(()=>undefined);
   if(validVectorShard(shard))rememberVector(cacheKey,shard);
   if(validVectorShard(shard)){
    const hits=rankLocalVectors(book,shard.spans,shard.vectors,query,boundary,chapter);
    semantic.push(...hits);
    if(wantedChapters)for(const ch of wantedChapters){
     const chHits=rankLocalVectors(book,shard.spans,shard.vectors,query,boundary,ch);
     if(chHits.length){const prev=chapterSemantic.get(ch)??[];prev.push(...chHits);chapterSemantic.set(ch,prev);}
    }
   }
   await yieldThread();
  }
 }
 signal?.throwIfAborted();semantic.sort((a,b)=>b.score-a.score);
 const boostedSemantic:RankedLocalSource[]=[];
 if(wantedChapters)for(const ch of preferredChapters!.slice(0,6)){
  const top=(chapterSemantic.get(ch)??[]).sort((a,b)=>b.score-a.score).slice(0,2);
  boostedSemantic.push(...top);
 }
 const mergedSemantic=boostedSemantic.length?[...boostedSemantic,...semantic]:semantic;
 const sources=mergeLocalEvidence(book,keyword,mergedSemantic.slice(0,64),{boundary,anchor,boosted:boostedSemantic});
 return {sources,semanticUsed:semantic.length>0,lexicalReady:!!task?.lexicalReady,indexReady:task?.status==='ready',elapsedMs:now()-started};
}
