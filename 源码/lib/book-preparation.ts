import {env} from 'cloudflare:workers';
import {getBook} from './library-store';
import {assertOwnedBook,getBookManifest,saveBookIndex} from './book-index-store';
import {AnalysisError} from './analysis-material';
import type {BookPreparationProgress} from './book-preparation-types';

type IndexJob={id:string;owner_id:string;book_id:string;generation:string;status:string;completed:number;total:number;attempts:number;error:string|null;lease_token:string|null;lease_until:number;next_at:number;updated_at:number};
const db=()=>{if(!env.DB)throw new AnalysisError('后台准备暂时无法连接。',503);return env.DB;};
export function preparationProgress(row:Pick<IndexJob,'status'|'completed'|'total'|'error'|'next_at'>):BookPreparationProgress {
  const status=row.status==='done'?'ready':row.status==='running'?'building':row.status as BookPreparationProgress['status'];
  return {status,completed:row.completed,total:row.total,retryAfterMs:Math.max(1500,Math.min(10000,row.next_at-Date.now())),message:status==='ready'?'正文检索已准备完成。':status==='failed'?(row.error||'正文可正常阅读，检索准备失败，请重试。'):status==='waiting'?'正文已保存，后台检索准备稍后继续；可以开始阅读。':'正文已保存，正在后台准备检索；可以开始阅读，单词和句子可照常查询。'};
}
async function send(id:string,delay=0){
  try{if(!env.READING_QUEUE)throw new Error('Queue unavailable');await env.READING_QUEUE.send({indexJobId:id},{delaySeconds:Math.ceil(delay)});}
  catch{await db().prepare("UPDATE reading_index_jobs SET status='waiting',next_at=?,error=? WHERE id=? AND status IN ('queued','waiting')").bind(Date.now()+30000,'后台准备连接暂时中断，稍后自动继续。',id).run();}
}
export async function ensureBookPreparation(owner:string,id:string,retry=false):Promise<BookPreparationProgress>{
  const manifest=await getBookManifest(owner,id);
  if(manifest)return {status:'ready',completed:manifest.chunks,total:manifest.chunks,message:'正文检索已准备完成。',retryAfterMs:0};
  let row=await db().prepare('SELECT * FROM reading_index_jobs WHERE owner_id=? AND book_id=?').bind(owner,id).first<IndexJob>();
  if(!row){
    const old=await db().prepare('SELECT generation FROM reading_book_indexes WHERE owner_id=? AND book_id=?').bind(owner,id).first<{generation:string}>(),jobId=crypto.randomUUID();
    const added=await db().prepare(`INSERT INTO reading_index_jobs(id,owner_id,book_id,generation,status,next_at,updated_at)
      SELECT ?,?,?,?,'queued',?,? WHERE EXISTS(SELECT 1 FROM library_books WHERE owner_id=? AND id=? AND deleted=0)
        OR (?='leafread-original' AND NOT EXISTS(SELECT 1 FROM library_books WHERE owner_id=? AND id=? AND deleted=1))
      ON CONFLICT(owner_id,book_id) DO NOTHING`).bind(jobId,owner,id,old?.generation||crypto.randomUUID(),Date.now(),Date.now(),owner,id,id,owner,id).run();
    if(added.meta.changes)await send(jobId);
    row=await db().prepare('SELECT * FROM reading_index_jobs WHERE owner_id=? AND book_id=?').bind(owner,id).first<IndexJob>();
  }
  if(!row)throw new AnalysisError('这本书已移除或不在你的书架中。',404);
  if(retry&&row.status==='failed'){
    const changed=await db().prepare("UPDATE reading_index_jobs SET status='queued',attempts=0,error=NULL,lease_until=0,next_at=?,updated_at=? WHERE id=? AND status='failed'").bind(Date.now(),Date.now(),row.id).run();
    if(changed.meta.changes)await send(row.id);
    row=(await db().prepare('SELECT * FROM reading_index_jobs WHERE id=?').bind(row.id).first<IndexJob>())!;
  }else if(['queued','waiting','running'].includes(row.status)&&row.lease_until<=Date.now()&&row.next_at<=Date.now()&&row.updated_at<Date.now()-30000){
    // Polling may repair a missed queue delivery, but atomically backs off so
    // multiple tabs do not create a message on every progress request.
    const claimed=await db().prepare('UPDATE reading_index_jobs SET next_at=?,updated_at=? WHERE id=? AND lease_until<=? AND next_at<=? AND updated_at<?').bind(Date.now(),Date.now(),row.id,Date.now(),Date.now(),Date.now()-30000).run();
    if(claimed.meta.changes)await send(row.id);
  }
  return preparationProgress(row);
}
export async function processBookPreparation(id:string){
  const now=Date.now(),token=crypto.randomUUID(),acquired=await db().prepare(`UPDATE reading_index_jobs SET status='running',lease_token=?,lease_until=?,updated_at=?
    WHERE id=? AND status IN ('queued','waiting','running') AND lease_until<=? AND next_at<=?`).bind(token,now+150000,now,id,now,now).run();
  if(!acquired.meta.changes)return;
  const row=await db().prepare('SELECT * FROM reading_index_jobs WHERE id=? AND lease_token=?').bind(id,token).first<IndexJob>();if(!row)return;
  try{
    const original=await getBook(row.owner_id,row.book_id);
    await saveBookIndex(row.owner_id,original.book,{jobId:id,leaseToken:token,generation:row.generation,onProgress:async(completed,total)=>{
      const changed=await db().prepare("UPDATE reading_index_jobs SET completed=?,total=?,lease_until=?,updated_at=? WHERE id=? AND lease_token=? AND status='running'").bind(completed,total,Date.now()+150000,Date.now(),id,token).run();
      if(!changed.meta.changes)throw new AnalysisError('后台准备已停止。',409);
    }});
    const manifest=await getBookManifest(row.owner_id,row.book_id);if(!manifest)throw new AnalysisError('检索准备尚未完成。',503);
    await db().prepare("UPDATE reading_index_jobs SET status='done',completed=?,total=?,error=NULL,lease_until=0,updated_at=? WHERE id=? AND lease_token=? AND status='running'").bind(manifest.chunks,manifest.chunks,Date.now(),id,token).run();
  }catch(error){
    const status=(error as {status?:number}).status;
    if(status===404||status===409){await db().prepare("DELETE FROM reading_index_jobs WHERE id=? AND lease_token=?").bind(id,token).run();return;}
    const attempts=row.attempts+1,retry=attempts<=2&&status!==413,delay=30*attempts;
    const changed=await db().prepare("UPDATE reading_index_jobs SET status=?,attempts=?,error=?,lease_until=0,next_at=?,updated_at=? WHERE id=? AND lease_token=? AND status='running'").bind(retry?'waiting':'failed',attempts,status===413?'正文可正常阅读，但检索存储额度不足。移除不需要的书籍后可重试准备。':'正文可正常阅读，检索准备暂未完成；已完成的部分会保留。',Date.now()+delay*1000,Date.now(),id,token).run();
    if(retry&&changed.meta.changes)await send(id,delay);
  }
}
export async function recoverBookPreparations(){
  const now=Date.now(),rows=(await db().prepare("SELECT id FROM reading_index_jobs WHERE status IN ('queued','waiting','running') AND next_at<=? AND lease_until<=? ORDER BY next_at LIMIT 10").bind(now,now).all<{id:string}>()).results;
  for(const row of rows)await send(row.id);
}
