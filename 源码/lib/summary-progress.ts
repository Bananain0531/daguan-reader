import {z} from 'zod/v3';

export const summaryProgressSchema=z.object({
  phase:z.enum(['reading','merging','waiting','searching']),completed:z.number().int().min(0),total:z.number().int().min(1),
  retryAfterMs:z.number().int().min(0).max(65000),message:z.string().min(1).max(300),
  jobId:z.string().uuid().optional(),background:z.boolean().optional(),paused:z.boolean().optional(),
}).strict().refine(value=>value.completed<=value.total);
export type SummaryProgress=z.infer<typeof summaryProgressSchema>;
export class SummaryPending extends Error {
  constructor(public readonly progress:SummaryProgress){super(progress.message);}
}
export function waitForSummaryRetry(delay:number,signal:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new DOMException('已暂停总结','AbortError'));return;}
    const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(new DOMException('已暂停总结','AbortError'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},delay);
    signal.addEventListener('abort',abort,{once:true});
  });
}
