'use client';
import type {ReaderBook} from '../sample-book';
import {localGet,localSet,localList,localMutate,localSetGuarded} from '../local-data/database';
import {hashContent} from '../content-index';
import {preprocessingBatches,estimatePreprocessCost,parseSceneRecords,compareScenePoint,PREPROCESS_VERSION,type PreprocessBatch,type SceneRecord,type ScenePoint,type SceneParseIssue} from './preprocessing-core';
import {localConnectionInfo,withLocalConnection} from './connection';
import PreprocessingWorker from '../../workers/preprocessing-worker?worker';
import {readerJSON} from '../reader-json';

export type PreparedBook={batches:PreprocessBatch[];revision:string;estimate:ReturnType<typeof estimatePreprocessCost>};
export type PreprocessTask={bookId:string;title:string;revision:string;spec:string;chapters?:number[];status:'paused'|'running'|'completed'|'failed'|'budget-paused'|'uncertain'|'cancelled';completed:number;total:number;input:number;output:number;budget:number;reserved:number;connection:string;updatedAt:number;error?:string;inFlight?:string;usageEstimated?:boolean;processed?:number;failedBatches?:number;partialBatches?:number;unconfirmed?:number;needsAcknowledgement?:boolean;runId?:string;retry?:{batchId:string;batchNumber:number;attempt:number;maxAttempts:number;reason:string}};
type BatchResult={revision:string;scenes:SceneRecord[];input:number;output:number;completedAt:number;status?:'complete'|'partial'|'failed';pendingSourceIds?:string[];issues?:SceneParseIssue[];attempts?:number;error?:string};
type Lease={id:string;bookId:string;expires:number};
type Failure=Error&{status?:number;code?:string;providerOutcome?:string;usage?:Usage;preprocessRecovery?:unknown;quotaKind?:string;providerStatus?:number;retryAfterMs?:number};
type Usage={prompt_tokens?:number;input_tokens?:number;completion_tokens?:number;output_tokens?:number};
const MAX_ATTEMPTS=3,OUTPUT_LIMIT=2400,INTERVAL=4500,leaseKey='preprocess:lease:global';
const taskKey=(id:string)=>'preprocess:task:'+id;
const batchKey=(task:PreprocessTask,batch:PreprocessBatch)=>'preprocess:batch:'+task.revision+':'+task.spec+':'+batch.id;
const running=new Map<string,Promise<void>>(),launching=new Map<string,Promise<void>>(),runningOwners=new Map<string,{owner:string;bookId:string}>(),preparedCache=new WeakMap<ReaderBook,Promise<PreparedBook>>(),revisionCache=new WeakMap<ReaderBook,Promise<string>>();
const dispatch=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event('transight-preprocess-changed'));};
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,Math.max(0,ms)));
const sameScope=(a?:number[],b?:number[])=>JSON.stringify(a||null)===JSON.stringify(b||null);

/** Conservative input byte bound includes JSON IDs, prompt/envelope headroom
 * and the provider output cap; known actual usage replaces it on receipt. */
export function preprocessBatchReservation(batch:PreprocessBatch){
  return new TextEncoder().encode(JSON.stringify({sources:batch.sources.map(({id,text})=>({id,text}))})).byteLength+6000+OUTPUT_LIMIT;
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
export async function getPreprocessTask(owner:string,bookId:string){
  const task=await localGet<PreprocessTask>(owner,taskKey(bookId));
  if(task&&!running.has(owner+':'+bookId)&&(task.status==='running'||task.inFlight&&task.status!=='cancelled')&&Date.now()-task.updatedAt>1500){
    const lease=await localGet<Lease>(owner,leaseKey);
    if(!await leaseIsLive(owner,lease)||lease?.bookId!==bookId){
      const recovered={...task,status:task.inFlight?'uncertain' as const:'paused' as const,retry:undefined,error:task.inFlight?'上次请求中断，结果与费用尚未确认。':'上次后台任务已暂停，可继续。'};
      if(lease?.bookId===bookId)await localMutate<Lease>(owner,leaseKey,current=>current?.id===lease.id?undefined:current);
      const current=await localMutate<PreprocessTask>(owner,taskKey(bookId),value=>value&&value.runId===task.runId&&value.updatedAt===task.updatedAt&&value.status===task.status&&value.inFlight===task.inFlight?recovered:value);dispatch();return current;
    }
  }
  return task;
}
async function updateTask(owner:string,bookId:string,fn:(task:PreprocessTask)=>PreprocessTask,runId?:string){
  const result=await localMutate<PreprocessTask>(owner,taskKey(bookId),value=>value&&(!runId||value.runId===runId)?fn(value):value);
  dispatch();return result;
}
export async function pausePreprocessing(owner:string,bookId:string){await updateTask(owner,bookId,t=>({...t,status:'paused',retry:undefined,error:t.inFlight?'暂停已生效，正在保存当前批次结果。':undefined,updatedAt:Date.now()}));}
export async function cancelPreprocessing(owner:string,bookId:string){await updateTask(owner,bookId,t=>({...t,status:'cancelled',retry:undefined,error:undefined,updatedAt:Date.now()}));}
export async function preprocessTasks(owner:string){return (await localList<PreprocessTask>(owner,'preprocess:task:')).map(row=>row.value);}
export async function preprocessConnectionIdentity(){
  const value=await localConnectionInfo();
  if(!value.configured)throw new Error('请先登录并配置可用的 AI 接口或重新填写本机密钥。');
  return {identity:JSON.stringify([value.source||'platform',value.model,value.revision||'platform']),model:String(value.model||'deepseek-flash'),source:String(value.source||'platform')};
}
function reusable(result:BatchResult|undefined,batch:PreprocessBatch,revision:string){
  if(!result||result.revision!==revision||!Array.isArray(result.scenes)||(!result.scenes.length&&(!result.status||result.status==='complete')))return false;
  const sources=new Map(batch.sources.map(source=>[source.id,source]));
  return result.scenes.every(scene=>scene.revision===revision&&scene.batchId===batch.id&&compareScenePoint(scene.provenanceMaxAnchor,batch.maxAnchor)===0&&scene.sources.every(source=>sources.get(source.id)?.text===source.text)&&scene.quotes.length>0&&scene.quotes.every(quote=>sources.get(quote.sourceId)?.text.includes(quote.quote)));
}
function stats(states:Map<string,BatchResult>){
  let completed=0,processed=0,failedBatches=0,partialBatches=0;
  for(const value of states.values()){processed++;if(!value.status||value.status==='complete')completed++;else if(value.status==='partial')partialBatches++;else failedBatches++;}
  return {completed,processed,failedBatches,partialBatches};
}
function usageOf(usage:Usage|undefined,reserve:number){
  const input=Number(usage?.prompt_tokens??usage?.input_tokens),output=Number(usage?.completion_tokens??usage?.output_tokens);
  const known=Number.isSafeInteger(input)&&input>=0&&Number.isSafeInteger(output)&&output>=0;
  return {input:known?input:Math.max(0,reserve-OUTPUT_LIMIT),output:known?output:OUTPUT_LIMIT,estimated:!known};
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
export async function startPreprocessing(owner:string,book:ReaderBook,budget:number,chapters?:number[],acknowledgeUncertain=false){
  if(!Number.isFinite(budget)||budget<1000||budget>100_000_000)throw new Error('请输入 1,000–100,000,000 的 token 预算。');
  const key=owner+':'+book.id;
  const [initialPrepared,connection,englishPosition,chinesePosition]=await Promise.all([prepareBookPreprocessing(book,chapters),preprocessConnectionIdentity(),localGet<{chapter:number}>(owner,'english:entry:'+book.id),localGet<{position:{chapter:number}}>(owner,'chinese:state:'+book.id)]);
  if(running.has(key)){
    await launching.get(key);
    const previous=await localGet<PreprocessTask>(owner,taskKey(book.id));
    if(previous?.revision!==initialPrepared.revision||!sameScope(previous.chapters,chapters))throw new Error('当前批次尚未结束，请稍后再更换处理范围。');
    if(running.has(key))await updateTask(owner,book.id,t=>({...t,status:'running',budget,error:undefined,updatedAt:Date.now()}));return;
  }
  const current=chinesePosition?.position.chapter??englishPosition?.chapter??0,priority=(chapter:number)=>chapter===current?-2:chapter===current-1?-1:chapter;
  const prepared={...initialPrepared,batches:[...initialPrepared.batches].sort((a,b)=>priority(a.chapter)-priority(b.chapter))};
  let resolveLaunch:()=>void=()=>{},rejectLaunch:(reason:unknown)=>void=()=>{};
  const launched=new Promise<void>((resolve,reject)=>{resolveLaunch=resolve;rejectLaunch=reject;});
  launching.set(key,launched);
  const runId=crypto.randomUUID();
  runningOwners.set(key,{owner,bookId:book.id});
  const run=async()=>{
    try{
      if(navigator.locks?.request)await navigator.locks.request('transight-preprocess:'+owner,{ifAvailable:true},async lock=>{
        if(lock)await runWithLease(owner,book,prepared,budget,chapters,connection.identity,runId,acknowledgeUncertain,resolveLaunch,true);
        else{
          const live=await localGet<PreprocessTask>(owner,taskKey(book.id));
          if(!live){await localSet<PreprocessTask>(owner,taskKey(book.id),{bookId:book.id,title:book.title,revision:prepared.revision,spec:PREPROCESS_VERSION,chapters,status:'paused',completed:0,total:prepared.batches.length,input:0,output:0,budget,reserved:0,connection:connection.identity,updatedAt:Date.now(),error:'另一本书或标签页正在后台处理，完成后可继续。'});dispatch();}
          resolveLaunch();
        }
      });
      else await runWithLease(owner,book,prepared,budget,chapters,connection.identity,runId,acknowledgeUncertain,resolveLaunch);
    }catch(error){rejectLaunch(error);await updateTask(owner,book.id,t=>t.runId===runId&&t.status==='running'?{...t,status:t.inFlight?'uncertain':'failed',error:error instanceof Error?error.message:'本机进度保存失败，请稍后继续。',updatedAt:Date.now()}:t).catch(()=>{});}
  };
  const promise=run().finally(()=>{running.delete(key);launching.delete(key);runningOwners.delete(key);dispatch();});
  running.set(key,promise);void promise.catch(()=>{});await launched;
}
async function runWithLease(owner:string,book:ReaderBook,prepared:PreparedBook,budget:number,chapters:number[]|undefined,connection:string,runId:string,acknowledge:boolean,onLaunch:()=>void,exclusive=false){
  const claimed=await localMutate<Lease>(owner,leaseKey,current=>exclusive||!current||current.expires<Date.now()?{id:runId,bookId:book.id,expires:Date.now()+180_000}:current);
  if(claimed?.id!==runId){onLaunch();return;}
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  try{
    const previous=await localGet<PreprocessTask>(owner,taskKey(book.id)),compatible=previous?.revision===prepared.revision&&previous.spec===PREPROCESS_VERSION;
    if((previous?.status==='uncertain'||previous?.inFlight||previous?.needsAcknowledgement)&&!acknowledge){
      await updateTask(owner,book.id,t=>({...t,status:'uncertain',error:'上次请求中断，可能已经计费；请确认后再试。'}));
      throw new Error('上一批次结果未确认，可能已经计费。请确认后再重试。');
    }
    const states=new Map<string,BatchResult>();
    for(const batch of prepared.batches){const value=await localGet<BatchResult>(owner,batchKey({revision:prepared.revision,spec:PREPROCESS_VERSION} as PreprocessTask,batch));if(reusable(value,batch,prepared.revision))states.set(batch.id,value!);}
    const task:PreprocessTask={bookId:book.id,title:book.title,revision:prepared.revision,spec:PREPROCESS_VERSION,chapters,status:'running',...stats(states),total:prepared.batches.length,input:compatible?previous.input:0,output:compatible?previous.output:0,budget,reserved:0,unconfirmed:compatible?(previous.unconfirmed||0)+(acknowledge?previous.reserved||0:0):0,connection,runId,updatedAt:Date.now(),usageEstimated:compatible?previous.usageEstimated:undefined};
    await localSet(owner,taskKey(book.id),task);dispatch();onLaunch();
    heartbeat=setInterval(()=>{void localMutate<Lease>(owner,leaseKey,value=>value?.id===runId?{...value,expires:Date.now()+180_000}:value).catch(()=>{});},30000);
    let lastStarted=0;
    const live=()=>localGet<PreprocessTask>(owner,taskKey(book.id));
    const active=(value:PreprocessTask|undefined):value is PreprocessTask=>!!value&&value.runId===runId&&value.revision===prepared.revision&&value.status==='running';
    const checkpoint=async()=>updateTask(owner,book.id,t=>({...t,...stats(states),updatedAt:Date.now()}),runId);
    for(const [batchNumber,batch]of prepared.batches.entries()){
      let latest=await live();if(!active(latest))return;
      let result=states.get(batch.id);if(result&&(!result.status||result.status==='complete'))continue;
      let pending=result?.pendingSourceIds?.filter(id=>batch.sources.some(source=>source.id===id))||batch.sources.map(source=>source.id);
      if(!pending.length)pending=batch.sources.map(source=>source.id);
      for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
        latest=await live();if(!active(latest))return;
        while(foregroundRequests>0){await sleep(250);latest=await live();if(!active(latest))return;}
        if(!navigator.onLine){await updateTask(owner,book.id,t=>({...t,status:'paused',retry:undefined,error:'网络已断开，联网后可继续。'}),runId);return;}
        await sleep(Math.max(0,INTERVAL-(Date.now()-lastStarted)));
        latest=await live();if(!active(latest))return;
        if((await localGet<Lease>(owner,leaseKey))?.id!==runId){await updateTask(owner,book.id,t=>({...t,status:'paused',retry:undefined,error:'后台任务已由其他标签页接管，可稍后继续。'}),runId);return;}
        if((await preprocessConnectionIdentity()).identity!==latest.connection){await updateTask(owner,book.id,t=>({...t,status:'paused',retry:undefined,error:'AI 接口已更改，请核对后继续。'}),runId);return;}
        const request:PreprocessBatch={...batch,sources:batch.sources.filter(source=>pending.includes(source.id))},reserve=preprocessBatchReservation(request);
        if(latest.input+latest.output+(latest.unconfirmed||0)+latest.reserved+reserve>latest.budget){await updateTask(owner,book.id,t=>({...t,status:'budget-paused',retry:undefined,error:'本次预算不足以开始下一批，可提高预算继续。'}),runId);return;}
        const requestBody=JSON.stringify(await withLocalConnection({version:2,task:'preprocess',sources:request.sources,budget:{maxOutputTokens:OUTPUT_LIMIT}},owner));
        const reserved=await updateTask(owner,book.id,t=>{
          if(!active(t))return t;
          if(t.input+t.output+(t.unconfirmed||0)+t.reserved+reserve>t.budget)return {...t,status:'budget-paused',retry:undefined,error:'本次预算不足以开始下一批，可提高预算继续。'};
          return {...t,reserved:t.reserved+reserve,inFlight:batch.id,retry:attempt>1?{batchId:batch.id,batchNumber:batchNumber+1,attempt,maxAttempts:MAX_ATTEMPTS,reason:result?.error||'正在补全可核对的场景。'}:undefined,error:undefined,updatedAt:Date.now()};
        },runId);
        if(!active(reserved))return;
        let received=false,settled=false,usage=usageOf(undefined,reserve);
        const settle=async(raw:Usage|undefined,unknown=false)=>{
          if(settled)return;
          usage=usageOf(raw,reserve);
          await updateTask(owner,book.id,t=>({...t,reserved:Math.max(0,t.reserved-reserve),inFlight:undefined,...(unknown?{unconfirmed:(t.unconfirmed||0)+reserve,needsAcknowledgement:true}:{input:t.input+usage.input,output:t.output+usage.output,usageEstimated:t.usageEstimated||usage.estimated}),updatedAt:Date.now()}),runId);settled=true;
        };
        let issues:SceneParseIssue[]=[],added:SceneRecord[]=[];
        const timeout=new AbortController(),deadline=setTimeout(()=>timeout.abort(),90_000);lastStarted=Date.now();
        try{
          const response=await fetch('/api/assist/v2',{method:'POST',signal:timeout.signal,headers:{'Content-Type':'application/json'},body:requestBody});
          const data=await readerJSON(response,'本次预处理未完整返回。') as {scenes?:unknown;usage?:Usage;preprocessRecovery?:unknown};received=true;
          await settle(data.usage);
          const parsed=parseSceneRecords(data,request,prepared.revision);added=parsed.scenes;issues=[...parsed.issues,...responseIssues(data.preprocessRecovery,request)];
        }catch(caught){
          const error=(caught instanceof Error?caught:new Error('这一批处理未完成。')) as Failure;
          if(error.code==='preprocess_output_invalid'&&error.providerOutcome==='completed'){
            received=true;await settle(error.usage);issues=responseIssues(error.preprocessRecovery,request);
            if(!issues.length)issues=[{sceneIndex:null,code:'invalid-response',message:error.message,sourceIds:[]}];
          }else{
            const rejected=[400,401,403,413,429].includes(error.status||0)||[401,402,403,429].includes(error.providerStatus||0);
            if(rejected){
              if(!settled){await updateTask(owner,book.id,t=>({...t,reserved:Math.max(0,t.reserved-reserve),inFlight:undefined,updatedAt:Date.now()}),runId);settled=true;}
              if(error.status===429&&error.quotaKind!=='user-day'&&error.quotaKind!=='site-day'&&attempt<MAX_ATTEMPTS&&(error.retryAfterMs??60000)<=61000){
                await updateTask(owner,book.id,t=>({...t,retry:{batchId:batch.id,batchNumber:batchNumber+1,attempt,maxAttempts:MAX_ATTEMPTS,reason:'请求较多，稍后自动继续。'}}),runId);await sleep(error.retryAfterMs??60000);continue;
              }
              await updateTask(owner,book.id,t=>({...t,status:t.status==='cancelled'?'cancelled':'paused',retry:undefined,error:error.message,updatedAt:Date.now()}),runId);return;
            }
            if(received)throw error;
            await settle(undefined,true);
            await updateTask(owner,book.id,t=>({...t,status:t.status==='cancelled'?'cancelled':'uncertain',retry:undefined,error:'请求结果与用量尚未确认，已保留已完成批次。确认后可继续。',updatedAt:Date.now()}),runId);return;
          }
        }finally{clearTimeout(deadline);}
        latest=await live();if(!latest||latest.runId!==runId||latest.status==='cancelled')return;
        // A user pause drains the already-started request, saving the useful
        // result and its usage; no new batch starts until an explicit resume.
        const scenes=mergeScenes(result?.scenes||[],added,batch.id);
        pending=pendingFor(issues,request);
        result={revision:prepared.revision,scenes,status:pending.length?scenes.length?'partial':'failed':'complete',pendingSourceIds:pending,issues,attempts:(result?.attempts||0)+1,input:(result?.input||0)+usage.input,output:(result?.output||0)+usage.output,completedAt:Date.now(),error:issues[0]?.message};
        if(!await localSetGuarded<PreprocessTask>(owner,batchKey(latest,batch),result,taskKey(book.id),t=>!!t&&t.runId===runId&&t.revision===prepared.revision&&(t.status==='running'||t.status==='paused')))return;
        states.set(batch.id,result);await checkpoint();
        if(!active(await live()))return;
        if(!pending.length)break;
        if(attempt<MAX_ATTEMPTS)await sleep(Math.min(8000,1200*2**(attempt-1)));
      }
    }
    const summary=stats(states),incomplete=prepared.batches.length-summary.completed;
    await updateTask(owner,book.id,t=>active(t)?({...t,...summary,status:incomplete?'failed':'completed',reserved:0,inFlight:undefined,retry:undefined,error:incomplete?'其余批次已处理，仍有 '+incomplete+' 批待补全；继续时只处理未完成内容。':undefined,updatedAt:Date.now()}):t,runId);
  }finally{if(heartbeat)clearInterval(heartbeat);await localMutate<Lease>(owner,leaseKey,current=>current?.id===runId?undefined:current);}
}
let foregroundRequests=0;
if(typeof window!=='undefined'){
  window.addEventListener('transight-assist-start',()=>foregroundRequests++);
  window.addEventListener('transight-assist-end',()=>foregroundRequests=Math.max(0,foregroundRequests-1));
  window.addEventListener('pagehide',()=>{for(const {owner,bookId}of runningOwners.values())void pausePreprocessing(owner,bookId);});
  window.addEventListener('offline',()=>{for(const {owner,bookId}of runningOwners.values())void pausePreprocessing(owner,bookId);});
  window.addEventListener('transight-workspace-changed',event=>{const workspace=(event as CustomEvent<{workspace:string}>).detail?.workspace;for(const {owner,bookId}of runningOwners.values())if(workspace&&workspace!==owner)void pausePreprocessing(owner,bookId);});
}
export async function lookupPreprocessedScenes(owner:string,book:ReaderBook,question:string,boundary?:ScenePoint){
  const task=await getPreprocessTask(owner,book.id);if(!task)return [];
  let revision=revisionCache.get(book);if(!revision){revision=hashContent(book.chapters);revisionCache.set(book,revision);}if(await revision!==task.revision)return [];
  const rows=await localList<BatchResult>(owner,'preprocess:batch:'+task.revision+':'+task.spec+':');
  const terms=question.toLowerCase().match(/[a-z]{2,}|[\u3400-\u9fff]{1,2}/g)||[];
  const scenes=rows.flatMap(row=>row.value.scenes).filter(scene=>!boundary||compareScenePoint(scene.provenanceMaxAnchor,boundary)<=0).filter(scene=>scene.sources.every(source=>book.chapters[source.anchor.chapter]?.paragraphs[source.anchor.paragraph]?.slice(source.anchor.start,source.anchor.end)===source.text)).map(scene=>{const text=JSON.stringify([scene.summary,scene.entities,scene.locations,scene.events,scene.keywords]).toLowerCase();return {scene,score:terms.reduce((sum,term)=>sum+(text.includes(term)?1:0),0)};}).filter(row=>row.score>0).sort((a,b)=>b.score-a.score).slice(0,8);
  return [...new Map(scenes.flatMap(row=>row.scene.sources).map(source=>[source.id,source])).values()];
}

