'use client';
import type {ReaderBook} from '../sample-book';
import {localGet,localSet,localList,localMutate,localSetGuarded} from '../local-data/database';
import {missingAIKeyMessage} from '../analysis-material';
import {hashContent} from '../content-index';
import {preprocessingBatches,isTitleOnlyPreprocessChapter,estimateTokens,estimatePreprocessCost,parseSceneRecords,compareScenePoint,PREPROCESS_VERSION,type PreprocessBatch,type SceneRecord,type ScenePoint,type SceneParseIssue} from './preprocessing-core';
import {preprocessingTarget, preprocessTaskKey as taskKey, type TextShelf} from './preprocessing-target';
import {localConnectionInfo,captureAssistModelSnapshot,type AssistModelSnapshot} from './connection';
import {preprocessingSelectionScope} from './selection-scope';
import {assistFetch} from './transport';
import PreprocessingWorker from '../../workers/preprocessing-worker?worker';
import {readerJSON} from '../reader-json';
import {notifyPreparationSettled} from '../ai-connection-events';
import {buildPreparedReading} from './prepared-reading-context';
import {indexTokens} from './retrieval-core';
import {backgroundQuestionKinds,backgroundClueScore,sceneBackgroundClues} from './reading-background-clues';
import {preprocessFailureDiagnostic,type PreprocessFailureDiagnostic} from './preprocessing-diagnostic';

export type PreparedBook={batches:PreprocessBatch[];revision:string;estimate:ReturnType<typeof estimatePreprocessCost>};
type ImportedPreprocessing={owner:string;book:ReaderBook;shelf:TextShelf;taskId:string;queueId:string;snapshot:AssistModelSnapshot;epoch:number};
const importQueues=new Map<string,ImportedPreprocessing[]>(),importPumps=new Map<string,Promise<void>>(),queuedImportIds=new Set<string>();
export type PreprocessTask={autoResume?:boolean;pauseReason?:'user'|'offline'|'pagehide'|'recovered';lastFailure?:PreprocessFailureDiagnostic;queueId?:string;queueUntil?:number;bookId:string;shelf?:TextShelf;title:string;revision:string;spec:string;chapters?:number[];status:'paused'|'running'|'completed'|'failed'|'budget-paused'|'uncertain'|'cancelled';completed:number;total:number;input:number;output:number;reserved:number;connection:string;updatedAt:number;error?:string;inFlight?:string;requests?:Record<string,PreprocessRequest>;timings?:{preparationMs:number;requestMs:number;validationMs:number;saveMs:number;requests:number;activeWallMs?:number;startedAt?:number;completedAt?:number};usageEstimated?:boolean;processed?:number;failedBatches?:number;partialBatches?:number;unconfirmed?:number;needsAcknowledgement?:boolean;runId?:string;retry?:{batchId:string;batchNumber:number;attempt:number;maxAttempts:number;reason:string}};
export type PreprocessRequest={batchId:string;reserved:number;startedAt:number};
type BatchResult={revision:string;scenes:SceneRecord[];input:number;output:number;completedAt:number;status?:'complete'|'partial'|'failed';pendingSourceIds?:string[];issues?:SceneParseIssue[];attempts?:number;error?:string};
type Lease={id:string;bookId:string;expires:number};
type Failure=Error&{status?:number;code?:string;providerOutcome?:string;usage?:Usage;preprocessRecovery?:unknown;quotaKind?:string;providerStatus?:number;retryAfterMs?:number};
type Usage={prompt_tokens?:number;input_tokens?:number;completion_tokens?:number;output_tokens?:number};
const MAX_ATTEMPTS=3,ESTIMATED_OUTPUT_RESERVE=2400,leaseKey='preprocess:lease:global';
const activeRequests=new Map<string,Map<string,AbortController>>();
const switchingOwners=new Set<string>(),ownerEpochs=new Map<string,number>();
const ownerEpoch=(owner:string)=>ownerEpochs.get(owner)||0;
function abortRequests(key:string){for(const controller of activeRequests.get(key)?.values()||[])controller.abort();}
function requestState(requests:Record<string,PreprocessRequest>){return {requests,inFlight:Object.keys(requests).length?Object.values(requests).map(value=>value.batchId).join(','):undefined};}
const batchKey=(task:Pick<PreprocessTask,'revision'|'spec'>,batch:PreprocessBatch)=>'preprocess:batch:'+task.revision+':'+task.spec+':'+batch.id;
const running=new Map<string,Promise<void>>(),launching=new Map<string,Promise<void>>(),runningOwners=new Map<string,{owner:string;bookId:string}>(),preparedCache=new WeakMap<ReaderBook,Promise<PreparedBook>>(),revisionCache=new WeakMap<ReaderBook,Promise<string>>();
const dispatch=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event('transight-preprocess-changed'));};
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,Math.max(0,ms)));
const sameScope=(a?:number[],b?:number[])=>JSON.stringify(a||null)===JSON.stringify(b||null);

/** Conservative input byte bound includes JSON IDs, prompt/envelope headroom
 * and an allowance for an unknown response; provider usage replaces it on receipt. */
export function preprocessBatchReservation(batch:PreprocessBatch){
  return new TextEncoder().encode(JSON.stringify({sources:batch.sources.map(({id,text})=>({id,text}))})).byteLength+6000+ESTIMATED_OUTPUT_RESERVE;
}
export function prepareBookPreprocessing(book:ReaderBook,chapters?:number[]):Promise<PreparedBook>{
  if(!chapters&&preparedCache.has(book))return preparedCache.get(book)!;
  const pending=(async()=>{
    if(typeof Worker!=='undefined')return await new Promise<PreparedBook>((resolve,reject)=>{
      const worker=new PreprocessingWorker({type:'module'});
      worker.onmessage=event=>{worker.terminate();if(event.data.error)reject(new Error(event.data.error));else resolve(event.data);};
      worker.onerror=()=>{worker.terminate();reject(new Error('后台索引准备失败。'));};
      worker.postMessage({book:{id:book.id,title:book.title,author:book.author,format:book.format,chapters:book.chapters},chapters});
    });
    const batches:PreprocessBatch[]=[];
    for(let c=0;c<book.chapters.length;c++){if(chapters&&!chapters.includes(c))continue;await sleep(0);batches.push(...preprocessingBatches(book,[c]));}
    return {batches,revision:await hashContent(book.chapters),estimate:estimatePreprocessCost(batches)};
  })();
  if(!chapters)preparedCache.set(book,pending);
  return pending;
}
async function leaseIsLive(owner:string,lease:Lease|undefined){
  if(!lease||lease.expires<=Date.now())return false;
  if(typeof navigator!=='undefined'&&navigator.locks?.query)try{return (await navigator.locks.query()).held?.some(lock=>lock.name==='transight-preprocess:'+owner)||false;}catch{}
  return true;
}
export async function getPreprocessTask(owner:string,bookId:string,book?:ReaderBook){
  const task=await localGet<PreprocessTask>(owner,taskKey(bookId));
  if(task?.queueId&&!queuedImportIds.has(task.queueId)&&(task.queueUntil||0)<Date.now()&&!await leaseIsLive(owner,await localGet<Lease>(owner,leaseKey))){
    return await updateTask(owner,bookId,value=>value.queueId===task.queueId?{...value,queueId:undefined,status:'paused',error:'上次导入的后台任务已暂停，可继续处理。'}:value);
  }
  if(task&&!running.has(owner+':'+bookId)&&(task.status==='running'||task.inFlight&&task.status!=='cancelled')&&Date.now()-task.updatedAt>1500){
    const lease=await localGet<Lease>(owner,leaseKey);
    if(!await leaseIsLive(owner,lease)||lease?.bookId!==bookId){
      const recovered={...task,status:task.inFlight?'uncertain' as const:'paused' as const, ...(task.inFlight?{autoResume:false}:{}), ...(task.autoResume&&!task.inFlight?{pauseReason:'recovered' as const}:{}),retry:undefined,error:task.inFlight?'上次请求中断，结果与费用尚未确认。':'上次后台任务已暂停，可继续。'};
      if(lease?.bookId===bookId)await localMutate<Lease>(owner,leaseKey,current=>current?.id===lease.id?undefined:current);
      const current=await localMutate<PreprocessTask>(owner,taskKey(bookId),value=>value&&value.runId===task.runId&&value.updatedAt===task.updatedAt&&value.status===task.status&&value.inFlight===task.inFlight?recovered:value);dispatch();return current;
    }
  }
  if(task&&book)return reconcileTitleOnlyPreprocessing(owner,book,bookId);
  // Old task records can be resumed with their saved checkpoints.
  if (task?.status === 'budget-paused') return {...task, status: 'paused' as const, error: undefined};
  return task;
}
async function updateTask(owner:string,bookId:string,fn:(task:PreprocessTask)=>PreprocessTask,runId?:string){
  const result=await localMutate<PreprocessTask>(owner,taskKey(bookId),value=>value&&(!runId||value.runId===runId)?fn(value):value);
  dispatch();return result;
}
export async function pausePreprocessing(owner:string,bookId:string,reason:'user'|'offline'|'pagehide'='user'){await updateTask(owner,bookId,t=>({...t,status:'paused',autoResume:reason!=='user',pauseReason:reason,queueId:undefined,retry:undefined,error:reason==='offline'?'网络已断开，联网后自动继续。':t.inFlight?'暂停已生效，正在保存当前批次结果。':undefined,updatedAt:Date.now()}));}
export async function cancelPreprocessing(owner:string,bookId:string){await updateTask(owner,bookId,t=>({...t,status:'cancelled',autoResume:false,pauseReason:undefined,queueId:undefined,retry:undefined,error:undefined,updatedAt:Date.now()}));abortRequests(owner+':'+bookId);}
/** Stops new dispatch immediately, drains useful replies briefly, then cancels.
 * A failed local save rejects the switch; no timeout may activate another library. */
export async function preparePreprocessingLibrarySwitch(owner:string):Promise<void>{
  switchingOwners.add(owner);ownerEpochs.set(owner,ownerEpoch(owner)+1);
  const entries=[...runningOwners].filter(([,value])=>value.owner===owner);
  try{
    await Promise.all((importQueues.get(owner)||[]).map(item=>pausePreprocessing(owner,item.taskId)));
    await Promise.all(entries.map(([,value])=>pausePreprocessing(value.owner,value.bookId)));
    const pending=entries.map(([key])=>running.get(key)).filter((value):value is Promise<void>=>!!value);
    if(!pending.length)return;
    let drainTimer:ReturnType<typeof setTimeout>|undefined,deadline:ReturnType<typeof setTimeout>|undefined;
    const done=Promise.all(pending);
    try{
      await Promise.race([done,new Promise<void>(resolve=>{drainTimer=setTimeout(resolve,1200);})]);
      for(const [key]of entries)abortRequests(key);
      await Promise.race([done,new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(new Error('AI 任务尚未完成本机保存，已停止切换。请稍后重试。')),5000);})]);
    }finally{if(drainTimer)clearTimeout(drainTimer);if(deadline)clearTimeout(deadline);}
  }finally{switchingOwners.delete(owner);}
}
export async function preprocessTasks(owner:string){return (await localList<PreprocessTask>(owner,'preprocess:task:')).map(row=>row.value);}
export async function preprocessConnectionIdentity(owner?:string,shelf:TextShelf='english',snapshot?:AssistModelSnapshot){
  const value=await localConnectionInfo(owner,undefined,preprocessingSelectionScope(shelf),snapshot);
  if(!value.configured)throw new Error(missingAIKeyMessage);
  return {identity:JSON.stringify([value.source||'platform',value.model,value.revision||'platform']),model:String(value.model||'deepseek-flash'),source:String(value.source||'platform')};
}

/** File saving finishes before entering this queue. Keep pending books durable,
 * and process one at a time with the same owner lease used by manual tasks. */
export async function enqueueImportedPreprocessing(owner:string,book:ReaderBook,shelf:TextShelf,snapshot:AssistModelSnapshot){
  if(snapshot.workspace!==owner||snapshot.scope!==preprocessingSelectionScope(shelf))throw new Error('预处理配置与书架不一致。');
  const epoch=ownerEpoch(owner),prepared=await prepareBookPreprocessing(book),taskId=await preprocessingTarget(owner,shelf,book.id,book);
  if(switchingOwners.has(owner)||epoch!==ownerEpoch(owner))throw new Error('资料库已切换，书籍已保存，可稍后启动预处理。');
  const current=await getPreprocessTask(owner,taskId);
  if(current?.status==='running'||current?.queueId)return;
  if(current?.inFlight||current?.needsAcknowledgement||current?.status==='uncertain')throw new Error('之前的处理结果尚未确认，请到 AI 深度预处理中核对后继续。');
  const compatible=current?.revision===prepared.revision&&current.spec===PREPROCESS_VERSION;
  if(compatible&&current.status==='completed'&&!current.chapters?.length)return;
  const queueId=crypto.randomUUID(),item={owner,book,shelf,taskId,queueId,snapshot,epoch};
  queuedImportIds.add(queueId);
  try{
    const saved=await localMutate<PreprocessTask>(owner,taskKey(taskId),known=>{
      if(known?.status==='running'||known?.queueId)return known;
      if(known?.inFlight||known?.needsAcknowledgement||known?.status==='uncertain')throw new Error('之前的处理结果尚未确认，请到 AI 深度预处理中核对后继续。');
      const same=known?.revision===prepared.revision&&known.spec===PREPROCESS_VERSION;
      if(same&&known.status==='completed'&&!known.chapters?.length)return known;
      return {...(same?known:{}),bookId:book.id,shelf,title:book.title,revision:prepared.revision,spec:PREPROCESS_VERSION,chapters:undefined,status:'paused',autoResume:true,pauseReason:undefined,completed:same?known.completed:0,total:prepared.batches.length,input:same?known.input:0,output:same?known.output:0,reserved:0,connection:same?known.connection:'',updatedAt:Date.now(),queueId,queueUntil:Date.now()+90_000,error:'已加入后台处理队列。'};
    });
    if(saved?.queueId!==queueId){queuedImportIds.delete(queueId);return;}
    dispatch();
  }catch(error){queuedImportIds.delete(queueId);throw error;}
  const queue=importQueues.get(owner)||[];importQueues.set(owner,queue);queue.push(item);
  if(!importPumps.has(owner)){
    const queueHeartbeat=setInterval(()=>{for(const queued of queue)void localMutate<PreprocessTask>(owner,taskKey(queued.taskId),task=>task?.queueId===queued.queueId?{...task,queueUntil:Date.now()+90_000}:task).catch(()=>{});},30000);
    const pump=(async()=>{
      while(queue.length){
        const next=queue[0];
        try{
          for(;;){
            const pending=await localGet<PreprocessTask>(owner,taskKey(next.taskId));
            if(pending?.queueId!==next.queueId)break;
            if(switchingOwners.has(owner)||next.epoch!==ownerEpoch(owner)){await pausePreprocessing(owner,next.taskId);break;}
            if(await leaseIsLive(owner,await localGet<Lease>(owner,leaseKey))){await sleep(250);continue;}
            await startPreprocessing(owner,next.book,undefined,false,{shelf:next.shelf,chapter:0,snapshot:next.snapshot});
            const started=await localGet<PreprocessTask>(owner,taskKey(next.taskId));
            if(started?.queueId===next.queueId){await sleep(250);continue;}
            const work=running.get(owner+':'+next.taskId);if(work)await work;
            break;
          }
        }catch(error){
          await updateTask(owner,next.taskId,t=>({...t,queueId:undefined,status:t.status==='uncertain'?'uncertain':'paused',error:error instanceof Error?error.message:'书籍已保存，后台处理未启动，可稍后继续。',updatedAt:Date.now()})).catch(()=>{});
        }finally{queue.shift();queuedImportIds.delete(next.queueId);}
      }
    })().finally(()=>{clearInterval(queueHeartbeat);importPumps.delete(owner);if(!queue.length)importQueues.delete(owner);});
    importPumps.set(owner,pump);void pump.catch(()=>{});
  }
}
function reusable(result:BatchResult|undefined,batch:PreprocessBatch,revision:string){
  if(!result||result.revision!==revision||!Array.isArray(result.scenes)||(!result.scenes.length&&(!result.status||result.status==='complete')))return false;
  const sources=new Map(batch.sources.map(source=>[source.id,source]));
  return result.scenes.every(scene=>scene.revision===revision&&scene.batchId===batch.id&&compareScenePoint(scene.provenanceMaxAnchor,batch.maxAnchor)===0&&scene.sources.every(source=>sources.get(source.id)?.text===source.text)&&scene.quotes.length>0&&scene.quotes.every(quote=>sources.get(quote.sourceId)?.text.includes(quote.quote)));
}
async function savedBatches(owner: string, prepared: PreparedBook) {
  const states = new Map<string, BatchResult>();
  const prefix = {revision: prepared.revision, spec: PREPROCESS_VERSION};
  for (const batch of prepared.batches) {
    const value = await localGet<BatchResult>(owner, batchKey(prefix, batch));
    if (value && reusable(value, batch, prepared.revision)) states.set(batch.id, value);
  }
  return states;
}

/** Recount a finished legacy plan after excluding exact title leaves. This
 * only reads verified existing batches; it never contacts a provider, deletes
 * paid results, changes source anchors, or clears an uncertain request. */
export async function reconcileTitleOnlyPreprocessing(owner:string,book:ReaderBook,taskId=book.id){
  const task=await localGet<PreprocessTask>(owner,taskKey(taskId));
  const idle=(value:PreprocessTask|undefined):value is PreprocessTask=>!!value
    &&!running.has(owner+':'+taskId)&&!value.queueId&&!value.inFlight&&!value.needsAcknowledgement
    &&!value.reserved&&!Object.keys(value.requests||{}).length
    &&['failed','paused','budget-paused','completed'].includes(value.status);
  if(!idle(task)||task.bookId!==book.id||task.spec!==PREPROCESS_VERSION)return task;
  const excluded=book.chapters.some((_,chapter)=>(!task.chapters||task.chapters.includes(chapter))&&isTitleOnlyPreprocessChapter(book,chapter));
  if(!excluded)return task;
  const prepared=await prepareBookPreprocessing(book,task.chapters);
  if(prepared.revision!==task.revision||prepared.batches.length===task.total)return task;
  const lease=await localGet<Lease>(owner,leaseKey);
  if(lease?.bookId===taskId&&await leaseIsLive(owner,lease))return task;
  const states=await savedBatches(owner,prepared),summary=stats(states),complete=summary.completed===prepared.batches.length;
  let changed=false;
  const reconciled=await localMutate<PreprocessTask>(owner,taskKey(taskId),current=>{
    if(!idle(current)||current.updatedAt!==task.updatedAt||current.runId!==task.runId
      ||current.revision!==task.revision||current.spec!==task.spec||!sameScope(current.chapters,task.chapters))return current;
    changed=true;
    return {...current,...summary,total:prepared.batches.length,status:complete?'completed':current.status==='completed'?'failed':current.status,
      retry:undefined,error:complete?undefined:current.error,updatedAt:Date.now()};
  });
  if(changed)dispatch();return reconciled;
}

export async function remainingPreprocessEstimate(owner: string, prepared: PreparedBook) {
  const states = await savedBatches(owner, prepared);
  const remaining = prepared.batches.flatMap(batch => {
    const result = states.get(batch.id);
    if (!result) return [batch];
    if (!result.status || result.status === 'complete') return [];
    const ids = new Set(result.pendingSourceIds);
    const sources = batch.sources.filter(source => ids.has(source.id));
    return sources.length ? [{...batch, tokens: sources.reduce((sum, source) => sum + estimateTokens(source.text), 0)}] : [batch];
  });
  return estimatePreprocessCost(remaining);
}
function stats(states:Map<string,BatchResult>){
  let completed=0,processed=0,failedBatches=0,partialBatches=0;
  for(const value of states.values()){processed++;if(!value.status||value.status==='complete')completed++;else if(value.status==='partial')partialBatches++;else failedBatches++;}
  return {completed,processed,failedBatches,partialBatches};
}
function usageOf(usage:Usage|undefined,reserve:number){
  const input=Number(usage?.prompt_tokens??usage?.input_tokens),output=Number(usage?.completion_tokens??usage?.output_tokens);
  const known=Number.isSafeInteger(input)&&input>=0&&Number.isSafeInteger(output)&&output>=0;
  return {input:known?input:Math.max(0,reserve-ESTIMATED_OUTPUT_RESERVE),output:known?output:ESTIMATED_OUTPUT_RESERVE,estimated:!known};
}
function responseIssues(value:unknown,request:PreprocessBatch):SceneParseIssue[]{
  if(!value||typeof value!=='object')return [];
  const recovery=value as {issues?:unknown;truncated?:unknown},allowed=new Set(request.sources.map(source=>source.id));
  const issues:Array<SceneParseIssue>=[];
  if(Array.isArray(recovery.issues))for(const item of recovery.issues.slice(0,40)){
    if(!item||typeof item!=='object')continue;
    const row=item as {sceneIndex?:unknown;code?:unknown;message?:unknown;sourceIds?:unknown};
    const codes:SceneParseIssue['code'][]=['invalid-response','empty-scenes','too-many-scenes','invalid-scene','invalid-summary','invalid-source','missing-quotes','invalid-quote'];
    issues.push({sceneIndex:Number.isInteger(row.sceneIndex)?Number(row.sceneIndex):null,code:codes.includes(row.code as SceneParseIssue['code'])?row.code as SceneParseIssue['code']:'invalid-response',message:typeof row.message==='string'?row.message.slice(0,200):'部分场景尚待核对。',sourceIds:Array.isArray(row.sourceIds)?row.sourceIds.filter((id):id is string=>typeof id==='string'&&allowed.has(id)).slice(0,400):[]});
  }
  if(recovery.truncated===true&&!issues.length)issues.push({sceneIndex:null,code:'invalid-response',message:'本批部分结果未完整返回。',sourceIds:[]});
  return issues;
}
function mergeScenes(old:SceneRecord[],added:SceneRecord[],batchId:string){
  const values=new Map<string,SceneRecord>();
  for(const scene of [...old,...added]){
    const key=JSON.stringify([scene.sourceIds,scene.quotes]);
    if(!values.has(key))values.set(key,scene);
  }
  return [...values.values()].map((scene,index)=>({...scene,id:batchId+':s'+index}));
}
function pendingFor(issues:SceneParseIssue[],request:PreprocessBatch){
  if(!issues.length)return [];
  const all=request.sources.map(source=>source.id),allowed=new Set(all);
  if(issues.some(issue=>!issue.sourceIds.length))return all;
  const ids=[...new Set(issues.flatMap(issue=>issue.sourceIds).filter(id=>allowed.has(id)))];
  return ids.length?ids:all;
}
export async function startPreprocessing(owner:string,book:ReaderBook,chapters?:number[],acknowledgeUncertain=false, selection?:{shelf:TextShelf;chapter:number;snapshot?:AssistModelSnapshot}){
  if(switchingOwners.has(owner))throw new Error('正在切换资料库，请稍后再启动处理。');
  const epoch=ownerEpoch(owner),preparationStarted=performance.now();
  const taskId=selection?await preprocessingTarget(owner,selection.shelf,book.id,book):book.id;
  const key=owner+':'+taskId;
  const [initialPrepared,englishPosition,chinesePosition]=await Promise.all([prepareBookPreprocessing(book,chapters),selection?undefined:localGet<{chapter:number}>(owner,'english:entry:'+book.id),selection?undefined:localGet<{position:{chapter:number}}>(owner,'chinese:state:'+book.id)]);
  const shelf=selection?.shelf??(chinesePosition?'chinese':'english');
  const reconciled=await reconcileTitleOnlyPreprocessing(owner,book,taskId);
  if(reconciled?.status==='completed'&&reconciled.revision===initialPrepared.revision&&reconciled.spec===PREPROCESS_VERSION
    &&sameScope(reconciled.chapters,chapters)&&!reconciled.inFlight&&!reconciled.needsAcknowledgement&&!reconciled.queueId&&!running.has(key))return;
  const modelSnapshot=selection?.snapshot??await captureAssistModelSnapshot(owner,preprocessingSelectionScope(shelf));
  if(modelSnapshot.scope!==preprocessingSelectionScope(shelf))throw new Error('预处理配置与书架不一致。');
  const connection=await preprocessConnectionIdentity(owner,shelf,modelSnapshot);
  if(switchingOwners.has(owner)||epoch!==ownerEpoch(owner))throw new Error('资料库已切换，本次预处理未启动。');
  const preparationMs=performance.now()-preparationStarted;
  if(running.has(key)){
    await launching.get(key);
    const previous=await localGet<PreprocessTask>(owner,taskKey(taskId));
    if(previous?.revision!==initialPrepared.revision||!sameScope(previous.chapters,chapters))throw new Error('当前批次尚未结束，请稍后再更换处理范围。');
    if(previous.status==='uncertain'||previous.needsAcknowledgement)throw new Error('仍有批次正在收尾，结果与费用尚未确认，请稍后核对后继续。');
    if(previous.status!=='running')throw new Error('当前批次正在收尾，请稍后再继续。');
    return;
  }
  const current=selection?.chapter??chinesePosition?.position.chapter??englishPosition?.chapter??0,priority=(chapter:number)=>chapter===current?-2:chapter===current-1?-1:chapter;
  const prepared={...initialPrepared,batches:[...initialPrepared.batches].sort((a,b)=>priority(a.chapter)-priority(b.chapter))};
  let resolveLaunch:()=>void=()=>{},rejectLaunch:(reason:unknown)=>void=()=>{};
  const launched=new Promise<void>((resolve,reject)=>{resolveLaunch=resolve;rejectLaunch=reject;});
  launching.set(key,launched);
  const runId=crypto.randomUUID();
  runningOwners.set(key,{owner,bookId:taskId});
  const run=async()=>{
    try{
      if(navigator.locks?.request)await navigator.locks.request('transight-preprocess:'+owner,{ifAvailable:true},async lock=>{
        if(lock)await runWithLease(owner,book,taskId,shelf,prepared,chapters,connection.identity,runId,acknowledgeUncertain,resolveLaunch,true,preparationMs,epoch,modelSnapshot);
        else{
          const live=await localGet<PreprocessTask>(owner,taskKey(taskId));
          if(!live){await localSet<PreprocessTask>(owner,taskKey(taskId),{bookId:book.id,shelf,title:book.title,revision:prepared.revision,spec:PREPROCESS_VERSION,chapters,status:'paused',completed:0,total:prepared.batches.length,input:0,output:0,reserved:0,connection:connection.identity,updatedAt:Date.now(),error:'另一本书或标签页正在后台处理，完成后可继续。'});dispatch();}
          resolveLaunch();
        }
      });
      else await runWithLease(owner,book,taskId,shelf,prepared,chapters,connection.identity,runId,acknowledgeUncertain,resolveLaunch,false,preparationMs,epoch,modelSnapshot);
    }catch(error){rejectLaunch(error);await updateTask(owner,taskId,t=>t.runId===runId&&t.status==='running'?{...t,status:t.inFlight?'uncertain':'failed',error:error instanceof Error?error.message:'本机进度保存失败，请稍后继续。',updatedAt:Date.now()}:t).catch(()=>{});throw error;}
  };
  const promise=run().finally(()=>{running.delete(key);launching.delete(key);runningOwners.delete(key);dispatch();});
  running.set(key,promise);void promise.catch(()=>{});await launched;
}
async function runWithLease(owner:string,book:ReaderBook,taskId:string,shelf:TextShelf,prepared:PreparedBook,chapters:number[]|undefined,connection:string,runId:string,acknowledge:boolean,onLaunch:()=>void,exclusive=false,preparationMs=0,epoch=ownerEpoch(owner),modelSnapshot?:AssistModelSnapshot){
  const claimed=await localMutate<Lease>(owner,leaseKey,current=>exclusive||!current||current.expires<Date.now()?{id:runId,bookId:taskId,expires:Date.now()+180_000}:current);
  if(claimed?.id!==runId){onLaunch();return;}
  let requested = false;
  // Union of active batch intervals: parallel calls count once, and pauses,
  // foreground priority waits, retry cooldowns and time between runs count zero.
  let activeTimingCount=0,activeTimingStarted=0,activeWallMs=0;
  const beginTiming=()=>{if(activeTimingCount++===0)activeTimingStarted=performance.now();};
  const endTiming=()=>{if(--activeTimingCount===0)activeWallMs+=performance.now()-activeTimingStarted;};
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  const key=owner+':'+taskId;
  try{
    const previous=await localGet<PreprocessTask>(owner,taskKey(taskId)),compatible=previous?.revision===prepared.revision&&previous.spec===PREPROCESS_VERSION;
    if((previous?.status==='uncertain'||previous?.inFlight||previous?.needsAcknowledgement)&&!acknowledge){
      await updateTask(owner,taskId,t=>({...t,status:'uncertain',error:'上次请求中断，可能已经计费；请确认后再试。'}));
      throw new Error('上一批次结果未确认，可能已经计费。请确认后再重试。');
    }
    const states = await savedBatches(owner, prepared);
    const priorTimings=compatible?previous.timings:undefined;
    const task:PreprocessTask={bookId:book.id,shelf,title:book.title,revision:prepared.revision,spec:PREPROCESS_VERSION,chapters,status:switchingOwners.has(owner)?'paused':'running',autoResume:true,pauseReason:undefined,...stats(states),total:prepared.batches.length,input:compatible?previous.input:0,output:compatible?previous.output:0,reserved:0,requests:{},unconfirmed:compatible?(previous.unconfirmed||0)+(acknowledge?previous.reserved||0:0):0,connection,runId,updatedAt:Date.now(),usageEstimated:compatible?previous.usageEstimated:undefined,timings:{preparationMs:(priorTimings?.preparationMs||0)+preparationMs,requestMs:priorTimings?.requestMs||0,validationMs:priorTimings?.validationMs||0,saveMs:priorTimings?.saveMs||0,requests:priorTimings?.requests||0,activeWallMs:priorTimings?.activeWallMs||0,startedAt:Date.now()}};
    await localSet(owner,taskKey(taskId),task);dispatch();onLaunch();
    heartbeat=setInterval(()=>{void localMutate<Lease>(owner,leaseKey,value=>value?.id===runId?{...value,expires:Date.now()+180_000}:value).catch(()=>{});},30000);
    const live=()=>localGet<PreprocessTask>(owner,taskKey(taskId));
    const active=(value:PreprocessTask|undefined):value is PreprocessTask=>!!value&&value.runId===runId&&value.revision===prepared.revision&&value.status==='running'&&!switchingOwners.has(owner)&&epoch===ownerEpoch(owner);
    const checkpoint=async()=>updateTask(owner,taskId,t=>({...t,...stats(states),updatedAt:Date.now()}),runId);
    let nextBatch=0,slots=0,concurrency=2,cooldownUntil=0;
    // Reservations are persisted atomically per attempt before dispatch. A slot
    // covers the full attempt, so foreground traffic always has native capacity.
    async function claimSlot(){
      for(;;){
        if(!active(await live()))return false;
        if(!foregroundRequests&&Date.now()>=cooldownUntil&&slots<concurrency){slots++;return true;}
        await sleep(50);
      }
    }
    async function processBatch(batch:PreprocessBatch,batchNumber:number){
      let result=states.get(batch.id);if(result&&(!result.status||result.status==='complete'))return;
      let pending=result?.pendingSourceIds?.filter(id=>batch.sources.some(source=>source.id===id))||batch.sources.map(source=>source.id);
      if(!pending.length)pending=batch.sources.map(source=>source.id);
      for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
        if(!await claimSlot())return;
        let timingActive=false;
        try{
          let latest=await live();if(!active(latest))return;
          if(!navigator.onLine){await updateTask(owner,taskId,t=>({...t,status:'paused',autoResume:true,pauseReason:'offline',retry:undefined,error:'网络已断开，联网后自动继续。'}),runId);return;}
          if((await localGet<Lease>(owner,leaseKey))?.id!==runId){await updateTask(owner,taskId,t=>({...t,status:'paused',retry:undefined,error:'后台任务已由其他标签页接管，可稍后继续。'}),runId);return;}
          if(foregroundRequests){attempt--;continue;}
          const request:PreprocessBatch={...batch,sources:batch.sources.filter(source=>pending.includes(source.id))},reserve=preprocessBatchReservation(request),attemptId=crypto.randomUUID();
          const requestBody={version:2,task:'preprocess',shelf,bookId:book.id,sources:request.sources};
          let applied=false;
          await updateTask(owner,taskId,t=>{
            if(!active(t))return t;
            applied=true;
            return {...t,reserved:t.reserved+reserve,...requestState({...t.requests,[attemptId]:{batchId:batch.id,reserved:reserve,startedAt:Date.now()}}),retry:attempt>1?{batchId:batch.id,batchNumber:batchNumber+1,attempt,maxAttempts:MAX_ATTEMPTS,reason:result?.error||'正在补全可核对的场景。'}:undefined,error:undefined,updatedAt:Date.now()};
          },runId);
          if(!applied)return;
          let received=false,settled=false,usage=usageOf(undefined,reserve);
          const settle=async(raw:Usage|undefined,unknown=false)=>{
            if(settled)return;
            usage=usageOf(raw,reserve);
            await updateTask(owner,taskId,t=>{
              if(!t.requests?.[attemptId])return t;
              const requests={...t.requests};delete requests[attemptId];
              return {...t,reserved:Math.max(0,t.reserved-reserve),...requestState(requests),...(unknown?{unconfirmed:(t.unconfirmed||0)+reserve,needsAcknowledgement:true}:{input:t.input+usage.input,output:t.output+usage.output,usageEstimated:t.usageEstimated||usage.estimated}),updatedAt:Date.now()};
            },runId);settled=true;
          };
          let issues:SceneParseIssue[]=[],added:SceneRecord[]=[],validationMs=0;
          // Native preprocessing gets 300 seconds; allow its terminal event and
          // ledger settlement to arrive before the outer cancellation fallback.
          let deadlineExpired=false;
          const timeout=new AbortController(),deadline=setTimeout(()=>{deadlineExpired=true;timeout.abort();},350_000),requestStarted=performance.now();
          let controllers=activeRequests.get(key);if(!controllers)activeRequests.set(key,controllers=new Map());controllers.set(attemptId,timeout);
          try{
            // A switch/pause during reservation must not turn into a paid call.
            if(!active(await live())){await settle({prompt_tokens:0,completion_tokens:0});return;}
            requested = true;
            beginTiming();timingActive=true;
            const response=await assistFetch(requestBody,{signal:timeout.signal},owner,undefined,{scope:preprocessingSelectionScope(shelf),snapshot:modelSnapshot,background:true});
            const data=await readerJSON(response,'本次预处理未完整返回。') as {scenes?:unknown;usage?:Usage;preprocessRecovery?:unknown};received=true;
            await settle(data.usage);
            const validationStarted=performance.now(),parsed=parseSceneRecords(data,request,prepared.revision);added=parsed.scenes;issues=[...parsed.issues,...responseIssues(data.preprocessRecovery,request)];validationMs=performance.now()-validationStarted;
          }catch(caught){
            const error=(caught instanceof Error?caught:new Error('这一批处理未完成。')) as Failure;
            const lastFailure=preprocessFailureDiagnostic(error,performance.now()-requestStarted,deadlineExpired);
            await updateTask(owner,taskId,t=>({...t,lastFailure}),runId);
            if(error.code==='preprocess_output_invalid'&&error.providerOutcome==='completed'){
              received=true;await settle(error.usage);issues=responseIssues(error.preprocessRecovery,request);
              if(!issues.length)issues=[{sceneIndex:null,code:'invalid-response',message:error.message,sourceIds:[]}];
            }else{
              const rejected=[400,401,403,413,429].includes(error.status||0)||[401,402,403,429].includes(error.providerStatus||0);
              if(rejected){
                await settle({prompt_tokens:0,completion_tokens:0});
                if((error.status===429||error.providerStatus===429)&&error.quotaKind!=='user-day'&&error.quotaKind!=='site-day'&&attempt<MAX_ATTEMPTS&&(error.retryAfterMs??60000)<=61000){
                  concurrency=1;cooldownUntil=Math.max(cooldownUntil,Date.now()+(error.retryAfterMs??60000));
                  await updateTask(owner,taskId,t=>({...t,retry:{batchId:batch.id,batchNumber:batchNumber+1,attempt,maxAttempts:MAX_ATTEMPTS,reason:'请求较多，已降低并发，稍后自动继续。'}}),runId);continue;
                }
                await updateTask(owner,taskId,t=>({...t,status:t.status==='cancelled'||t.status==='uncertain'?t.status:'paused',retry:undefined,error:error.message,updatedAt:Date.now()}),runId);return;
              }
              if(received)throw error;
              await settle(undefined,true);
              await updateTask(owner,taskId,t=>({...t,status:t.status==='cancelled'?'cancelled':'uncertain',retry:undefined,error:'请求结果与用量尚未确认，已保留已完成批次。确认后可继续。',updatedAt:Date.now()}),runId);return;
            }
          }finally{clearTimeout(deadline);controllers.delete(attemptId);if(!controllers.size)activeRequests.delete(key);}
          latest=await live();if(!latest||latest.runId!==runId||latest.status==='cancelled')return;
          const saveStarted=performance.now(),scenes=mergeScenes(result?.scenes||[],added,batch.id);
          pending=pendingFor(issues,request);
          result={revision:prepared.revision,scenes,status:pending.length?scenes.length?'partial':'failed':'complete',pendingSourceIds:pending,issues,attempts:(result?.attempts||0)+1,input:(result?.input||0)+usage.input,output:(result?.output||0)+usage.output,completedAt:Date.now(),error:issues[0]?.message};
          if(!await localSetGuarded<PreprocessTask>(owner,batchKey(latest,batch),result,taskKey(taskId),t=>!!t&&t.runId===runId&&t.revision===prepared.revision&&t.status!=='cancelled'))return;
          states.set(batch.id,result);await checkpoint();
          const saveMs=performance.now()-saveStarted,requestMs=Math.max(0,saveStarted-requestStarted-validationMs);
          await updateTask(owner,taskId,t=>({...t,timings:{...t.timings,preparationMs:t.timings?.preparationMs||preparationMs,requestMs:(t.timings?.requestMs||0)+requestMs,validationMs:(t.timings?.validationMs||0)+validationMs,saveMs:(t.timings?.saveMs||0)+saveMs,requests:(t.timings?.requests||0)+1}}),runId);
          if(!active(await live())||!pending.length)return;
        }finally{if(timingActive)endTiming();slots--;}
        // Only repair attempts wait. Ordinary successful batches dispatch at once.
        if(attempt<MAX_ATTEMPTS){const until=Date.now()+Math.min(8000,1200*2**(attempt-1));while(Date.now()<until){if(!active(await live()))return;await sleep(Math.min(50,until-Date.now()));}}
      }
    }
    async function worker(){
      while(active(await live())){
        const index=nextBatch++;if(index>=prepared.batches.length)return;
        await processBatch(prepared.batches[index],index);
      }
    }
    // allSettled drains every worker even if one persistence operation fails.
    // That prevents releasing a library switch while another worker still writes.
    const workers=await Promise.allSettled([worker(),worker()]);
    const failed=workers.find((value):value is PromiseRejectedResult=>value.status==='rejected');if(failed)throw failed.reason;
    const summary=stats(states),incomplete=prepared.batches.length-summary.completed;
    await updateTask(owner,taskId,t=>active(t)?({...t,...summary,status:incomplete?'failed':'completed',autoResume:false,pauseReason:undefined,reserved:0,...requestState({}),retry:undefined,error:incomplete?'其余批次已处理，仍有 '+incomplete+' 批待补全；继续时只处理未完成内容。':undefined,updatedAt:Date.now()}):t,runId);
  }finally{
    if(heartbeat)clearInterval(heartbeat);
    abortRequests(key);
    if (requested) notifyPreparationSettled();
    try{
      await updateTask(owner,taskId,t=>t.timings?({...t,timings:{...t.timings,activeWallMs:(t.timings.activeWallMs||0)+activeWallMs,completedAt:Date.now()}}):t,runId);
    }finally{
      await localMutate<Lease>(owner,leaseKey,current=>current?.id===runId?undefined:current);
    }
  }
}
let foregroundRequests=0;
if(typeof window!=='undefined'){
  window.addEventListener('transight-assist-start',()=>foregroundRequests++);
  window.addEventListener('transight-assist-end',()=>foregroundRequests=Math.max(0,foregroundRequests-1));
  window.addEventListener('pagehide',()=>{for(const {owner,bookId}of runningOwners.values())void pausePreprocessing(owner,bookId,'pagehide');for(const [owner,queue]of importQueues)for(const item of queue)void pausePreprocessing(owner,item.taskId,'pagehide');});
  window.addEventListener('offline',()=>{for(const {owner,bookId}of runningOwners.values())void pausePreprocessing(owner,bookId,'offline');});
  window.addEventListener('transight-workspace-changed',event=>{const workspace=(event as CustomEvent<{workspace:string}>).detail?.workspace;for(const {owner,bookId}of runningOwners.values())if(workspace&&workspace!==owner)void pausePreprocessing(owner,bookId,'pagehide');});
}
const autoResumingOwners=new Set<string>();
/** Automatically resume tasks that were interrupted by network loss or closing
 * the application, while never auto-resuming user-paused or uncertain tasks. */
export async function resumeInterruptedPreprocessing(owner:string):Promise<number>{
  if(!owner||switchingOwners.has(owner)||autoResumingOwners.has(owner)||(typeof navigator!=='undefined'&&navigator.onLine===false))return 0;
  autoResumingOwners.add(owner);
  let resumed=0;
  try{
    const rows=await localList<PreprocessTask>(owner,'preprocess:task:');
    for(const {key,value:raw}of rows){
      if(switchingOwners.has(owner)||(typeof navigator!=='undefined'&&navigator.onLine===false))break;
      const taskId=key.slice('preprocess:task:'.length);
      const task=await getPreprocessTask(owner,taskId);
      if(!task||task.status!=='paused'||!task.autoResume||task.pauseReason==='user'||task.needsAcknowledgement||task.inFlight||task.queueId||running.has(owner+':'+taskId))continue;
      const shelf:TextShelf=task.shelf??(taskId.startsWith('chinese:')?'chinese':'english');
      const book=await localGet<ReaderBook>(owner,`${shelf}:book:${task.bookId}`);
      if(!book)continue;
      try{
        await startPreprocessing(owner,book,task.chapters,false,{shelf,chapter:0});
        resumed++;
      }catch{/* Missing credentials or active leases leave the task safely paused. */}
    }
  }finally{autoResumingOwners.delete(owner);}
  return resumed;
}
const zhStopWords=new Set(['请问','为什么','为什','怎么','怎样','如何','哪里','哪儿','什么','哪些','哪个','是谁','到底','究竟','是不是','有没有','没有','这本','本书','书中','文中','原文','全书','整本','小说','故事','作品','这个','那个','这里','那里','自己','他们','她们','我们','出来','起来','下来','进来','回来','过去','过来','可以','能够','应该','因为','所以','如果','但是','而且','或者','解读','一下','说说','讲讲','介绍','分析','解释','说明','告诉','问题']);
const enStopWords=new Set(['what','where','when','why','how','who','whom','whose','which','this','that','these','those','from','into','with','about','does','did','was','were','have','has','had','been','being','book','novel','story','work','chapter','tell','explain']);
const zhSplitParticles=/[的是了着过在有和与及或把被让给向从到于上下里中外前后去那这哪怎什吗呢吧啊？?！!。，、；：“”‘’（）()《》〈〉【】\[\]\s]+/gu;
const synonymGroups:Array<[RegExp,string[]]>=[
  [/伤疤|疤痕|伤痕|闪电伤|额头.*伤|\bscar\b/i,['伤疤','疤痕','伤痕','伤口','印记','闪电','scar','lightning','forehead','cut','curse']],
  [/父母|爸妈|母亲|父亲|\bparents?\b/i,['父母','母亲','父亲','莉莉','詹姆','parents','mother','father','mum','dad']],
];
function preparedQueryTerms(question:string):string[]{
  const normalized=question.normalize('NFKC').toLocaleLowerCase('zh-CN');
  const out=new Set<string>();
  for(const token of indexTokens(normalized)){
    if(/^[a-z0-9]/.test(token)){if(token.length>1&&!enStopWords.has(token))out.add(token);}
  }
  if(typeof Intl!=='undefined'&&typeof Intl.Segmenter==='function'){
    for(const {segment,isWordLike} of new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(normalized)){
      if(!isWordLike||!/[\u3400-\u9fff]/.test(segment))continue;
      const clean=segment.replace(zhSplitParticles,'');
      if(clean.length>=2&&clean.length<=8&&!zhStopWords.has(clean))out.add(clean);
    }
  }
  for(const chunk of normalized.split(zhSplitParticles)){
    const han=chunk.match(/[\u3400-\u9fff]+/g)||[];
    for(const word of han){
      if(zhStopWords.has(word))continue;
      if(word.length>=2&&word.length<=6)out.add(word);
      for(let i=0;i+1<word.length;i++){
        const bi=word.slice(i,i+2);
        if(!zhStopWords.has(bi))out.add(bi);
      }
    }
  }
  return [...out];
}
export async function lookupPreparedReading(owner:string,book:ReaderBook,question:string,boundary?:ScenePoint,shelf:TextShelf='english',includeOverview=true){
  const task=await getPreprocessTask(owner,await preprocessingTarget(owner,shelf,book.id,book),book);if(!task)return;
  const plan=includeOverview ? await prepareBookPreprocessing(book) : undefined;
  let revision=revisionCache.get(book);
  if(!revision){revision=plan?Promise.resolve(plan.revision):hashContent(book.chapters);revisionCache.set(book,revision);}
  if(await revision!==task.revision)return;
  const mergedList=plan?preprocessingBatches(book):[];
  const perChapterList=plan?book.chapters.flatMap((_,c)=>preprocessingBatches(book,[c])):[];
  const mergedExpected=new Map(mergedList.map(batch=>[batchKey(task,batch),batch]));
  const perChapterExpected=new Map(perChapterList.map(batch=>[batchKey(task,batch),batch]));
  const rows=await localList<BatchResult>(owner,'preprocess:batch:'+task.revision+':'+task.spec+':');
  const scenes:SceneRecord[]=[],overviewScenes:SceneRecord[]=[];
  const completeBatches=new Set<string>();
  for(const {key,value} of rows){
    if(value?.revision!==task.revision||!Array.isArray(value.scenes))continue;
    const batch=mergedExpected.get(key)??perChapterExpected.get(key);
    const originalSources=batch&&new Map(batch.sources.map(source=>[source.id,source]));
    const verified:SceneRecord[]=[];
    for(const scene of value.scenes){
      if(!scene||typeof scene.summary!=='string'||!scene.summary.trim()||!Array.isArray(scene.sources)||!scene.sources.length)continue;
      if(scene.revision&&scene.revision!==task.revision||batch&&scene.batchId&&scene.batchId!==batch.id)continue;
      const max=batch?.maxAnchor??scene.provenanceMaxAnchor;
      if(max&&isTitleOnlyPreprocessChapter(book,max.chapter))continue;
      if(!max||![max.chapter,max.paragraph,max.offset].every(n=>Number.isSafeInteger(n)&&n>=0))continue;
      if(!scene.sources.every(source=>{
        if(!source?.anchor||typeof source.text!=='string'||!source.text.length)return false;
        const {anchor,text}=source,original=originalSources?.get(source.id);
        return (!batch||original&&original.text===text&&original.anchor.chapter===anchor.chapter&&original.anchor.paragraph===anchor.paragraph&&original.anchor.start===anchor.start&&original.anchor.end===anchor.end)
          &&Number.isInteger(anchor.chapter)&&anchor.chapter>=0&&anchor.chapter<=max.chapter&&Number.isInteger(anchor.start)&&anchor.start>=0&&anchor.end>anchor.start
          &&book.chapters[anchor.chapter]?.paragraphs[anchor.paragraph]?.slice(anchor.start,anchor.end)===text
          &&compareScenePoint({chapter:anchor.chapter,paragraph:anchor.paragraph,offset:anchor.end},max)<=0;
      }))continue;
      const safe={...scene,provenanceMaxAnchor:max,status:scene.status==='inferred'||scene.status==='unresolved'?scene.status:'explicit'} as SceneRecord;
      verified.push(safe);
      if(boundary&&compareScenePoint(max,boundary)>0)continue;
      scenes.push(safe);
      // Noncanonical legacy keys can still rank verified original text. Only
      // an actual current batch proves how far the model read for these notes.
      if(batch||!boundary)overviewScenes.push(safe);
    }
    if(batch&&verified.length&&verified.length===value.scenes.length&&!value.pendingSourceIds?.length&&(!value.status||value.status==='complete')){
      completeBatches.add(key);
    }
  }
  if(!scenes.length)return;
  const fullMerged=mergedExpected.size>0&&[...mergedExpected.keys()].every(k=>completeBatches.has(k));
  const fullPerChapter=perChapterExpected.size>0&&[...perChapterExpected.keys()].every(k=>completeBatches.has(k));
  const full=fullMerged||fullPerChapter;
  const terms=preparedQueryTerms(question);
  const expandedSynonyms=synonymGroups.filter(([pattern])=>pattern.test(question)).flatMap(([,words])=>words.map(w=>w.toLowerCase()));
  const asksOrigin=/怎么来|哪里来|哪来|怎么留下|怎么造成|怎么形成|由来|来历|起因|成因|原因|为什么|为何|怎么会|\b(?:how did|where did|why did|origin of)\b/i.test(question);
  const originCues=/留下|造成|由来|来历|成因|起因|真相|告知|告诉|揭晓|解释|讲述|交代|杀害|袭击|反弹|施咒|失败|当年|\b(?:killed|curse|explained|told|truth|left|rebounded|attacked)\b/i;
  const backgroundKinds=backgroundQuestionKinds(question);
  const chapterNumbers=new Set([...question.matchAll(/第\s*(\d+)\s*[章回]|\bchapter\s+(\d+)/gi)].map(match=>Number(match[1]||match[2])));
  const docs=scenes.map(scene=>{
    const clues=sceneBackgroundClues(scene,backgroundKinds);
    const sceneChapter=scene.sources[0]?.anchor.chapter??scene.provenanceMaxAnchor.chapter;
    const text=JSON.stringify([scene.summary,scene.entities,scene.locations,scene.events,scene.keywords,(scene.quotes||[]).map(q=>q.quote),clues.map(clue=>clue.term)]).normalize('NFKC').toLowerCase();
    return {scene,clues,sceneChapter,text};
  });
  const df=new Map<string,number>();
  for(const term of [...terms,...expandedSynonyms]){
    if(df.has(term))continue;
    df.set(term,docs.reduce((count,doc)=>count+(doc.text.includes(term)?1:0),0));
  }
  const idf=(term:string)=>{const freq=df.get(term)||0;return freq>0?Math.log(1+(docs.length-freq+0.5)/(freq+0.5))+0.35:0;};
  const matches=docs.map(({scene,clues,sceneChapter,text})=>{
    const termScore=terms.reduce((sum,term)=>sum+(text.includes(term)?idf(term)*(term.length>=3?1.25:1):0),0);
    const synScore=expandedSynonyms.reduce((sum,term)=>sum+(!terms.includes(term)&&text.includes(term)?idf(term)*0.55:0),0);
    const baseScore=termScore+synScore;
    const causalBonus=asksOrigin&&baseScore>0.8&&originCues.test(text)?baseScore*0.35+1.2:0;
    const chapterBonus=chapterNumbers.has(sceneChapter+1)||chapterNumbers.has(scene.provenanceMaxAnchor.chapter+1)?Math.max(4,terms.length*2+2):0;
    return {scene,sceneChapter,score:baseScore+causalBonus+chapterBonus+backgroundClueScore(backgroundKinds,clues)};
  }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score).slice(0,10);
  const eligibleNotes=new Set(overviewScenes);
  const overview=includeOverview?buildPreparedReading(book,overviewScenes,!full?'部分预处理':boundary?'已读范围':'全书',matches.map(hit=>hit.scene).filter(scene=>eligibleNotes.has(scene)),backgroundKinds):undefined;
  const matchedChapters=[...new Set(matches.slice(0,6).map(row=>row.sceneChapter))];
  const bridgeTerms=[...new Set(matches.slice(0,6).flatMap(({scene})=>[...(scene.entities||[]),...(scene.locations||[]),...(scene.keywords||[])]).map(item=>item.trim()).filter(item=>item.length>=2&&item.length<=48))].slice(0,24);
  const sources=[...matches.flatMap(row=>row.scene.sources),...(overview?.examples??[])];
  return {context:overview?.context,sources:[...new Map(sources.map(source=>[source.id,source])).values()],matchedChapters,bridgeTerms};
}
