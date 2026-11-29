export type BookPreparationProgress = {
  status:'queued'|'building'|'waiting'|'failed'|'ready';
  completed:number;
  total:number;
  message:string;
  retryAfterMs:number;
};
export function validPreparation(value:unknown):value is BookPreparationProgress {
  if(!value||typeof value!=='object')return false;
  const v=value as BookPreparationProgress;
  return ['queued','building','waiting','failed','ready'].includes(v.status)&&Number.isInteger(v.completed)&&v.completed>=0&&Number.isInteger(v.total)&&v.total>=v.completed&&typeof v.message==='string'&&Number.isFinite(v.retryAfterMs)&&v.retryAfterMs>=0;
}
