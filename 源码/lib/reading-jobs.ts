import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';
import {analysisRequestSchema,analysisResultSchema,type AnalysisRequest,type AnalysisResult} from './analysis-types';
import {getBookManifest,assertOwnedBook,nextIndexChunk,type BookManifest} from './book-index-store';
import {hashContent,sourceId,type SourceParagraph} from './content-index';
import {resolveAccountAIConfig,assertAIConnectionRevision} from './ai-connection-config';
import {getSummaryBlock,saveSummaryBlock} from './analysis-store';
import {AIQuotaError} from './ai-usage';
import {makeSummaryNote,validSummaryNote,finishSummaryNotes,summaryPayloadReferences,type SummaryPayload} from './deepseek-analysis';
import {findPublicBook,publicSummary,type PublicLookupStatus} from './public-book-info';
import type {SummaryProgress} from './summary-progress';

export type ReadingJob={id:string;owner_id:string;book_id:string;cache_key:string;fingerprint:string;request_json:string;status:string;phase:string;cursor:number;completed:number;total:number;reused:number;state_json:string;result_json:string|null;error:string|null;attempts:number;lease_token:string|null;lease_until:number;next_at:number;updated_at:number};
type AIConfig=Awaited<ReturnType<typeof resolveAccountAIConfig>>;
type JobConnection=Pick<AIConfig,'provider'|'revision'|'model'|'cacheIdentity'>;
type SavedJobRequest={input:AnalysisRequest;connection:JobConnection;webSearch?:PublicLookupStatus};
function snapshotConnection(config:AIConfig):JobConnection{return {provider:config.provider,revision:config.revision,model:config.model,cacheIdentity:config.cacheIdentity};}
function parseJobRequest(raw:string):{input:AnalysisRequest;connection?:JobConnection;webSearch?:PublicLookupStatus}{const saved=JSON.parse(raw) as SavedJobRequest|AnalysisRequest;return 'input' in saved?{input:analysisRequestSchema.parse(saved.input),connection:saved.connection,webSearch:saved.webSearch}:{input:analysisRequestSchema.parse(saved)};}
function assertJobConnection(connection:JobConnection|undefined,config:AIConfig){
  const matches=connection?connection.provider===config.provider&&connection.revision===config.revision&&connection.model===config.model&&connection.cacheIdentity===config.cacheIdentity:config.provider==='platform';
  if(!matches)throw new AnalysisError('AI 接口设置已更改，本次后台总结已停止。请重新生成，已完成的原接口笔记会保留。',409);
}
type NoteRow={level:number;ordinal:number;chapter_index:number;payload_json:string;cache_key:string};
type ReduceState={level:number;cursor:number;output:number;chapter?:number;chapters?:number[];chapterCursor?:number};
const db=()=>{if(!env.DB)throw new AnalysisError('后台任务暂时无法保存。',503);return env.DB;};
export function shouldQueueSummary(manifest:BookManifest,input:AnalysisRequest){return input.mode==='deepseek'&&input.task==='summary'&&
  ((input.summaryScope==='book'&&manifest.characters>150000)||(input.summaryScope==='chapter'&&(manifest.chapters[input.chapter??-1]?.characters||0)>30000));}
export async function jobIdentity(manifest:BookManifest,input:AnalysisRequest,config?:AIConfig){return hashContent({version:'background-summary-1',fingerprint:manifest.fingerprint,scope:input.summaryScope,chapter:input.summaryScope==='chapter'?input.chapter:undefined,model:config?.model||input.model||'deepseek-flash',...(config?.provider==='custom'?{providerIdentity:config.cacheIdentity}:{}),characters:input.settings.summary.characters});}
async function sendJob(id:string,delaySeconds=0){if(!env.READING_QUEUE)throw new AnalysisError('后台总结尚未连接，请稍后重试。',503);try{await env.READING_QUEUE.send({jobId:id},{delaySeconds:Math.max(0,Math.min(86400,Math.ceil(delaySeconds)))});}catch{await db().prepare("UPDATE reading_analysis_jobs SET status='waiting',error=?,next_at=?,lease_until=0 WHERE id=? AND status IN ('queued','waiting')").bind('后台处理服务暂时繁忙，将自动继续；已完成的笔记会保留。',Date.now()+60000,id).run();console.warn(JSON.stringify({stage:'summary-queue-send',jobId:id,error:'unavailable'}));}}
function jobEnvelope(row:ReadingJob,cached=false){
  if(row.status==='done'&&row.result_json){const result=analysisResultSchema.parse(JSON.parse(row.result_json));return {result:{...result,cached,...(cached&&result.provenance==='public'?{range:'整部作品 · 公开剧情资料（已缓存）',webSearch:{status:'cached' as const,message:'复用已保存的公开剧情资料，本次未重新联网。'}}:{})}};}
  if(row.status==='failed'||row.status==='cancelled')throw new AnalysisError(row.error||'本次总结已停止，请重新生成。',row.status==='cancelled'?404:503);
  const phase=row.phase==='search'?'searching':row.phase==='reading'?'reading':'merging',waiting=row.status==='waiting';
  const searchStatus=parseJobRequest(row.request_json).webSearch;
  const message=row.status==='paused'?'总结已暂停，已完成的笔记会保留。':waiting?(row.error||'正在等待调用额度恢复。'):phase==='searching'?'正在查找可核对的完整剧情资料；没有合适资料时会继续总结正文。':phase==='merging'?'正文笔记已保存，正在合并章节和全书总结。':searchStatus?.status==='unavailable'?searchStatus.message:'正在后台整理正文；离开页面后仍会继续。';
  const summaryProgress:SummaryProgress={phase:waiting?'waiting':phase,completed:row.completed,total:Math.max(1,row.total),retryAfterMs:Math.min(65000,Math.max(1500,row.next_at-Date.now())),message,jobId:row.id,background:true,paused:row.status==='paused'};
  return {summaryProgress};
}
export async function startReadingJob(owner:string,manifest:BookManifest,input:AnalysisRequest){
  await assertOwnedBook(owner,manifest.id);if(!env.READING_QUEUE)throw new AnalysisError('后台总结尚未连接，请稍后重试。',503);
  if(input.summaryScope==='chapter'&&manifest.chapters[input.chapter??-1]?.kind!=='content')throw new AnalysisError('请打开正文章节后再总结。');
  const config=await resolveAccountAIConfig(owner,input.model);assertAIConnectionRevision(config,input.connectionRevision);
  const key=await jobIdentity(manifest,input,config),existing=await db().prepare('SELECT * FROM reading_analysis_jobs WHERE owner_id=? AND book_id=? AND cache_key=?').bind(owner,manifest.id,key).first<ReadingJob>();
  if(existing){assertJobConnection(parseJobRequest(existing.request_json).connection,config);if(existing.status==='paused'||existing.status==='failed'){
    await db().prepare("UPDATE reading_analysis_jobs SET status='queued',error=NULL,attempts=0,next_at=?,lease_until=0,updated_at=? WHERE id=? AND owner_id=?").bind(Date.now(),Date.now(),existing.id,owner).run();await sendJob(existing.id);return getReadingJob(owner,existing.id);}
    if(existing.status==='cancelled')throw new AnalysisError('这本书的总结任务已取消。',404);return jobEnvelope(existing,true);}
  const id=crypto.randomUUID(),now=Date.now(),total=input.summaryScope==='chapter'?manifest.chapters[input.chapter!].chunks:manifest.chunks;
  await db().prepare(`INSERT INTO reading_analysis_jobs(id,owner_id,book_id,cache_key,fingerprint,request_json,status,phase,total,next_at,updated_at)
    VALUES(?,?,?,?,?,?,'queued',?,?,?,?) ON CONFLICT(owner_id,book_id,cache_key) DO NOTHING`).bind(id,owner,manifest.id,key,manifest.fingerprint,JSON.stringify({input,connection:snapshotConnection(config)} satisfies SavedJobRequest),input.summaryScope==='book'?'search':'reading',total,now,now).run();
  const row=await db().prepare('SELECT * FROM reading_analysis_jobs WHERE owner_id=? AND book_id=? AND cache_key=?').bind(owner,manifest.id,key).first<ReadingJob>();
  if(row?.id===id)await sendJob(id);if(!row)throw new AnalysisError('总结任务暂时无法创建。',503);return jobEnvelope(row);
}
export async function getReadingJob(owner:string,id:string){const row=await db().prepare('SELECT * FROM reading_analysis_jobs WHERE id=? AND owner_id=?').bind(id,owner).first<ReadingJob>();if(!row)throw new AnalysisError('未找到总结任务。',404);await assertOwnedBook(owner,row.book_id);return jobEnvelope(row);}
export async function findReadingJob(owner:string,input:AnalysisRequest){
  const manifest=await getBookManifest(owner,input.bookId);if(!manifest)return {};
  const config=await resolveAccountAIConfig(owner,input.model);assertAIConnectionRevision(config,input.connectionRevision);
  const row=await db().prepare('SELECT * FROM reading_analysis_jobs WHERE owner_id=? AND book_id=? AND cache_key=?').bind(owner,input.bookId,await jobIdentity(manifest,input,config)).first<ReadingJob>();
  if(!row||row.status==='cancelled')return {};
  assertJobConnection(parseJobRequest(row.request_json).connection,config);
  return jobEnvelope(row);
}
export async function pauseReadingJob(owner:string,id:string){await db().prepare("UPDATE reading_analysis_jobs SET status='paused',next_at=0,updated_at=? WHERE id=? AND owner_id=? AND status IN ('queued','running','waiting')").bind(Date.now(),id,owner).run();return getReadingJob(owner,id);}
async function update(row:ReadingJob,values:Partial<ReadingJob>){
  const keys=Object.keys(values) as (keyof ReadingJob)[];if(!keys.length)return false;
  const result=await db().prepare(`UPDATE reading_analysis_jobs SET ${keys.map(k=>k+'=?').join(',')} WHERE id=? AND lease_token=? AND status='running'`).bind(...keys.map(k=>values[k]),row.id,row.lease_token).run();return !!result.meta.changes;
}
async function addNote(row:ReadingJob,level:number,ordinal:number,chapter:number,key:string,payload:SummaryPayload){
  // Pause may arrive during a provider response: preserve the completed note,
  // but never restore a removed book, or enqueue another step after a pause.
  await db().prepare(`INSERT INTO reading_job_notes(job_id,level,ordinal,chapter_index,cache_key,payload_json)
    SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM reading_analysis_jobs WHERE id=? AND lease_token=? AND status IN ('running','paused'))
      AND EXISTS(SELECT 1 FROM reading_book_indexes WHERE owner_id=? AND book_id=? AND status='ready')
    ON CONFLICT(job_id,level,ordinal) DO UPDATE SET payload_json=excluded.payload_json,cache_key=excluded.cache_key`).bind(row.id,level,ordinal,chapter,key,JSON.stringify(payload),row.id,row.lease_token,row.owner_id,row.book_id).run();
}
async function finish(row:ReadingJob,result:AnalysisResult){const webSearch=result.webSearch||parseJobRequest(row.request_json).webSearch;return update(row,{status:'done',result_json:JSON.stringify({...result,...(webSearch?{webSearch}:{}),...(result.provenance==='public'?{}:{summaryMemory:{reused:row.reused,total:row.total}})}),lease_until:0,updated_at:Date.now(),error:null});}
async function requeue(row:ReadingJob,values:Partial<ReadingJob>={},delay=4){const now=Date.now();if(await update(row,{...values,status:'queued',lease_until:0,next_at:now+delay*1000,updated_at:now,attempts:0,error:null}))await sendJob(row.id,delay);}
async function notes(row:ReadingJob,state:ReduceState,count=5){return (await db().prepare(`SELECT level,ordinal,chapter_index,payload_json,cache_key FROM reading_job_notes WHERE job_id=? AND level=? AND ordinal>?${state.chapter===undefined?'':' AND chapter_index=?'} ORDER BY ordinal LIMIT ?`).bind(row.id,state.level,state.cursor,...(state.chapter===undefined?[]:[state.chapter]),count).all<NoteRow>()).results;}
async function mergeStep(row:ReadingJob,input:AnalysisRequest,manifest:BookManifest,config:AIConfig&{owner:string;background:boolean}){
  const state:ReduceState=JSON.parse(row.state_json),group=await notes(row,state,5);
  if(!group.length){
    const count=await db().prepare(`SELECT COUNT(*) AS count FROM reading_job_notes WHERE job_id=? AND level=?${state.chapter===undefined?'':' AND chapter_index=?'}`).bind(row.id,state.level+1,...(state.chapter===undefined?[]:[state.chapter])).first<{count:number}>();
    if(!count?.count)throw new AnalysisError('没有可合并的正文笔记，请重新生成。',503);
    await requeue(row,{state_json:JSON.stringify({...state,level:state.level+1,cursor:-1,output:0})});return;
  }
  // Look one row ahead to determine whether this is the entire current level.
  const tail=await notes(row,{...state,cursor:group.at(-1)!.ordinal},1),payloads=group.map(n=>JSON.parse(n.payload_json) as SummaryPayload);
  if(!tail.length&&state.cursor===-1){
    if(state.chapter!==undefined){
      let payload=payloads[0],key=group[0].cache_key;
      if(payloads.length>1){key=await hashContent({version:'chapter-note-1',model:config.model,...(config.provider==='custom'?{providerIdentity:config.cacheIdentity}:{}),keys:group.map(n=>n.cache_key)});payload=(await getSummaryBlock(row.owner_id,row.book_id,key) as SummaryPayload|null)||await makeSummaryNote(input,config,null,payloads);await saveSummaryBlock(row.owner_id,row.book_id,key,payload);}
      await addNote(row,10000,state.chapter,state.chapter,key,payload);
      const chapters=state.chapters!,cursor=state.chapterCursor!+1;
      if(cursor<chapters.length)await requeue(row,{state_json:JSON.stringify({chapters,chapterCursor:cursor,chapter:chapters[cursor],level:0,cursor:-1,output:0})});
      else await requeue(row,{phase:'merging',state_json:JSON.stringify({level:10000,cursor:-1,output:0})});return;
    }
    const range=input.summaryScope==='chapter'?`当前章节 · ${manifest.chapters[input.chapter!].title}`:`全书正文 · ${manifest.chapters.filter(c=>c.kind==='content').length} 个章节`;
    await finish(row,{...await finishSummaryNotes(input,config,payloads,range),provenance:'original'});return;
  }
  const key=await hashContent({version:'summary-reduce-4',model:config.model,...(config.provider==='custom'?{providerIdentity:config.cacheIdentity}:{}),notes:payloads}),allowed=summaryPayloadReferences(payloads),cached=await getSummaryBlock(row.owner_id,row.book_id,key),payload=validSummaryNote(cached,input,allowed)||await makeSummaryNote(input,config,null,payloads);
  await saveSummaryBlock(row.owner_id,row.book_id,key,payload);await addNote(row,state.level+1,state.chapter===undefined?state.output:state.chapter*1000000+state.output,state.chapter??-1,key,payload);
  await requeue(row,{state_json:JSON.stringify({...state,cursor:group.at(-1)!.ordinal,output:state.output+1})});
}
export async function processReadingJob(id:string){
  const now=Date.now(),token=crypto.randomUUID();const acquired=await db().prepare(`UPDATE reading_analysis_jobs SET status='running',lease_token=?,lease_until=?,updated_at=?
    WHERE id=? AND status IN ('queued','waiting','running') AND next_at<=? AND lease_until<=?`).bind(token,now+150000,now,id,now,now).run();if(!acquired.meta.changes)return;
  const row=await db().prepare('SELECT * FROM reading_analysis_jobs WHERE id=? AND lease_token=?').bind(id,token).first<ReadingJob>();if(!row)return;
  try{
    const manifest=await getBookManifest(row.owner_id,row.book_id);if(!manifest||manifest.fingerprint!==row.fingerprint)throw new AnalysisError('书籍正文已改变或已移除，本次任务停止。',404);
    const {input,connection}=parseJobRequest(row.request_json),config={...await resolveAccountAIConfig(row.owner_id,input.model),owner:row.owner_id,background:true};
    assertJobConnection(connection,config);
    if(row.phase==='search'){
      let lookup:PublicLookupStatus|undefined;
      const info=await findPublicBook(manifest,config,{onStatus:status=>{lookup=status;}});if(info==='pending'){await requeue(row,{},15);return;}
      if(info){await finish(row,publicSummary(info,input,config.model,lookup));return;}
      await requeue(row,{phase:'reading',request_json:JSON.stringify({input,connection:snapshotConnection(config),webSearch:lookup} satisfies SavedJobRequest)});return;
    }
    if(row.phase==='reading'){
      const chunk=await nextIndexChunk(row.owner_id,row.book_id,row.cursor,input.summaryScope==='chapter'?input.chapter:undefined);
      if(!chunk){const chapters=input.summaryScope==='chapter'?[input.chapter!]:manifest.chapters.flatMap((c,i)=>c.kind==='content'&&c.chunks?[i]:[]);if(!chapters.length)throw new AnalysisError('没有可总结的正文。');
        await requeue(row,{phase:'chapter',state_json:JSON.stringify({chapters,chapterCursor:0,chapter:chapters[0],level:0,cursor:-1,output:0})});return;}
      const paragraphs=JSON.parse(chunk.payload_json) as SourceParagraph[],key=await hashContent({version:'summary-block-5',model:config.model,...(config.provider==='custom'?{providerIdentity:config.cacheIdentity}:{}),paragraphs:paragraphs.map(p=>({id:sourceId(p),text:p.text}))});
      const stored=await db().prepare('SELECT payload_json FROM reading_job_notes WHERE job_id=? AND level=0 AND ordinal=?').bind(row.id,chunk.ordinal).first<{payload_json:string}>();
      const cached=stored?JSON.parse(stored.payload_json):await getSummaryBlock(row.owner_id,row.book_id,key),valid=validSummaryNote(cached,input,new Set(paragraphs.map(sourceId))),payload=valid||await makeSummaryNote(input,config,paragraphs,[]);
      await saveSummaryBlock(row.owner_id,row.book_id,key,payload);await addNote(row,0,chunk.ordinal,chunk.chapter_index,key,payload);
      await requeue(row,{cursor:chunk.ordinal,completed:row.completed+1,reused:row.reused+(valid?1:0)});return;
    }
    await mergeStep(row,input,manifest,config);
  }catch(error){
    if(error instanceof AIQuotaError){const delay=error.kind==='minute'?Math.max(5,Math.ceil(error.retryAfterMs/1000)):Math.ceil((Date.parse(new Date(Date.now()+86400000).toISOString().slice(0,10)+'T00:00:00Z')-Date.now())/1000)+10;
      if(await update(row,{status:'waiting',error:error.kind==='minute'?'后台总结暂时让出调用额度，稍后自动继续。':'今日调用额度已用完，明天自动继续；已完成的笔记会保留。',lease_until:0,next_at:Date.now()+delay*1000,updated_at:Date.now()}))await sendJob(row.id,Math.min(86400,delay));return;}
    const status=error instanceof AnalysisError?error.status:503;
    console.warn(JSON.stringify({stage:'background-summary',jobId:row.id,phase:row.phase,status,attempt:row.attempts+1}));
    if(status===409){await update(row,{status:'failed',error:(error as AnalysisError).message,lease_until:0,updated_at:Date.now()});return;}
    if(status===404){await update(row,{status:'cancelled',error:'书籍已移除，后台总结已取消。',lease_until:0,updated_at:Date.now()});return;}
    const attempts=row.attempts+1;if(attempts<=2){const delay=30*attempts;if(await update(row,{status:'waiting',attempts,error:'本次服务响应未完成，正在自动重试；已完成的笔记会保留。',lease_until:0,next_at:Date.now()+delay*1000,updated_at:Date.now()}))await sendJob(row.id,delay);}
    else await update(row,{status:'failed',attempts,error:'总结暂时未完成。点击“继续总结”可从已保存的笔记接着处理。',lease_until:0,updated_at:Date.now()});
  }
}
export async function recoverReadingJobs(){
  // D1 is authoritative: the free queue's 24h message retention cannot lose
  // notes, daily-quota waits, or a task interrupted by a Worker restart.
  const now=Date.now(),rows=(await db().prepare("SELECT id FROM reading_analysis_jobs WHERE status IN ('queued','waiting','running') AND next_at<=? AND lease_until<=? ORDER BY next_at LIMIT 20").bind(now,now).all<{id:string}>()).results;
  for(const row of rows)await sendJob(row.id);
  // Failed index builds cannot retain a quota reservation indefinitely.
  const stale=(await db().prepare("SELECT owner_id,book_id,generation FROM reading_book_indexes WHERE status='building' AND updated_at<? LIMIT 5").bind(now-600000).all<{owner_id:string;book_id:string;generation:string}>()).results;
  if(stale.length){const {removeBookIndex}=await import('./book-index-store');for(const row of stale)await removeBookIndex(row.owner_id,row.book_id,row.generation);}
  await db().prepare('DELETE FROM reading_ai_usage WHERE created_at<?').bind(now-3*86400000).run();
}
