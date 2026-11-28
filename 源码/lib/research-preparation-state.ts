import type {ResearchPaper} from './research-storage';

export type ResearchPreparationStage='opening'|'recognition'|'translation'|'figures'|'guide'|'complete';
export type ResearchPreparationSnapshot={
  version:1;owner:string;paperId:string;phase:'idle'|'running'|'paused'|'failed'|'complete';
  running:boolean;stage:ResearchPreparationStage;status:string;failure:string;
  page:number;pageCount:number;recognizedPages:number;translatedBlocks:number;totalBlocks:number;
  visualPages:number;overviewComplete:boolean;updatedAt:number;
  reparsePendingPages?:number[];
};
export type ResearchPreparationOptions={reparse?:boolean};
export type ResearchPreparationProgress=Partial<Pick<ResearchPreparationSnapshot,'stage'|'status'|'page'|'pageCount'|'recognizedPages'|'translatedBlocks'|'totalBlocks'|'visualPages'|'overviewComplete'|'reparsePendingPages'>>;
export const researchPreparationKey=(paperId:string)=>'research:preparation:'+paperId;
const key=(owner:string,id:string)=>JSON.stringify([owner,id]);
const clone=(value:ResearchPreparationSnapshot)=>({...value,...(value.reparsePendingPages?{reparsePendingPages:[...value.reparsePendingPages]}:{})});
function empty(owner:string,paperId:string):ResearchPreparationSnapshot{
  return {version:1,owner,paperId,phase:'idle',running:false,stage:'opening',status:'',failure:'',page:0,pageCount:0,recognizedPages:0,translatedBlocks:0,totalBlocks:0,visualPages:0,overviewComplete:false,updatedAt:0};
}
export function restoreResearchPreparation(value:unknown,owner:string,paperId:string):ResearchPreparationSnapshot|undefined{
  if(!value||typeof value!=='object')return;
  const row=value as ResearchPreparationSnapshot;
  if(row.version!==1||row.owner!==owner||row.paperId!==paperId||!['idle','running','paused','failed','complete'].includes(row.phase)||!['opening','recognition','translation','figures','guide','complete'].includes(row.stage))return;
  if(!['page','pageCount','recognizedPages','translatedBlocks','totalBlocks','visualPages','updatedAt'].every(field=>Number.isSafeInteger(row[field as keyof typeof row])&&Number(row[field as keyof typeof row])>=0))return;
  if(typeof row.status!=='string'||typeof row.failure!=='string'||typeof row.overviewComplete!=='boolean')return;
  if(row.reparsePendingPages&&(!Array.isArray(row.reparsePendingPages)||row.reparsePendingPages.some(page=>!Number.isInteger(page)||page<1||page>500)))return;
  // A stored running flag is a checkpoint, not evidence of a surviving worker.
  return {...row,running:false,...(row.phase==='running'?{phase:'paused' as const,status:'处理已暂停，可继续'}:{})};
}

type Execution={owner:string;paper:ResearchPaper;signal:AbortSignal;report:(progress:ResearchPreparationProgress)=>void;context?:unknown;options:ResearchPreparationOptions;previous:ResearchPreparationSnapshot};
type Dependencies={
  load:(owner:string,paperId:string)=>Promise<unknown>;
  save:(snapshot:ResearchPreparationSnapshot)=>Promise<void>;
  execute:(execution:Execution)=>Promise<void>;
  capture?:(owner:string)=>Promise<unknown>;
  withLock?:(owner:string,paperId:string,run:()=>Promise<void>)=>Promise<boolean>;
};
type Entry={state:ResearchPreparationSnapshot;controller?:AbortController;promise?:Promise<ResearchPreparationSnapshot>;load?:Promise<void>};

/** Process lifetime owns work. Subscribers only observe it; leaving a reader
 * or closing a sheet cannot cancel a request or release its PDF lease. */
export function createResearchPreparationManager(deps:Dependencies){
  const entries=new Map<string,Entry>();
  const ownerQueues=new Map<string,Promise<void>>();
  const listeners=new Set<{owner:string;paperId?:string;notify:()=>void}>();
  function emit(entry:Entry){for(const item of listeners)if(item.owner===entry.state.owner&&(!item.paperId||item.paperId===entry.state.paperId))try{item.notify();}catch{/* A view cannot interrupt a job. */}}
  function entryFor(owner:string,paperId:string){const id=key(owner,paperId);let entry=entries.get(id);if(!entry){entry={state:empty(owner,paperId)};entries.set(id,entry);}return entry;}
  function snapshot(owner:string,paperId?:string){
    const entry=paperId?entries.get(key(owner,paperId)):[...entries.values()].filter(item=>item.state.owner===owner).sort((a,b)=>Number(b.state.running)-Number(a.state.running)||b.state.updatedAt-a.state.updatedAt)[0];
    return entry?clone(entry.state):undefined;
  }
  async function load(owner:string,paperId:string){
    const entry=entryFor(owner,paperId);
    if(!entry.load)entry.load=deps.load(owner,paperId).then(value=>{const restored=restoreResearchPreparation(value,owner,paperId);if(restored&&(!entry.state.updatedAt||entry.controller?.signal.aborted&&entry.state.status==='正在暂停')){entry.state=restored;emit(entry);}}).catch(()=>{});
    await entry.load;return clone(entry.state);
  }
  function start(owner:string,paper:ResearchPaper,options:ResearchPreparationOptions={}):Promise<ResearchPreparationSnapshot>{
    const entry=entryFor(owner,paper.id);
    if(entry.promise)return entry.promise;
    const controller=new AbortController();entry.controller=controller;
    const previous=ownerQueues.get(owner);
    // Capture at submission, before the task waits behind another PDF.
    const captured=deps.capture?.(owner);
    captured?.catch(()=>{});
    // Snapshot the paper metadata, never hold a component's mutable object.
    const source={...paper};
    const run=async()=>{
      await load(owner,paper.id);
      let storageError:unknown,pending:ResearchPreparationSnapshot|undefined,writing:Promise<void>|undefined;
      const pump=()=>{
        if(writing)return;
        writing=(async()=>{while(pending){const value=pending;pending=undefined;try{await deps.save(value);}catch(error){storageError=error;controller.abort();pending=undefined;break;}}})().finally(()=>{writing=undefined;if(pending&&!storageError)pump();});
      };
      const persist=()=>{pending=clone(entry.state);pump();};
      const flush=async()=>{while(writing)await writing;};
      const report=(progress:ResearchPreparationProgress)=>{
        if(controller.signal.aborted)return;
        entry.state={...entry.state,...progress,updatedAt:Date.now()};emit(entry);persist();
      };
      const locked=async()=>{
        entry.state={...entry.state,phase:'running',running:true,status:previous?'等待上一项处理':'正在准备',failure:'',updatedAt:Date.now()};emit(entry);persist();await flush();
        try{
          controller.signal.throwIfAborted();
          if(previous)await new Promise<void>((resolve,reject)=>{const aborted=()=>reject(new DOMException('处理已暂停','AbortError'));controller.signal.addEventListener('abort',aborted,{once:true});previous.then(resolve,reject).finally(()=>controller.signal.removeEventListener('abort',aborted));if(controller.signal.aborted)aborted();});
          controller.signal.throwIfAborted();
          const context=await captured;controller.signal.throwIfAborted();
          report({status:'正在准备'});
          await deps.execute({owner,paper:source,signal:controller.signal,report,context,options,previous:clone(entry.state)});
          controller.signal.throwIfAborted();
          entry.state={...entry.state,phase:'complete',running:false,stage:'complete',status:'处理完成',failure:'',updatedAt:Date.now()};
        }catch(error){
          const failure=storageError??error;
          const paused=controller.signal.aborted&&!storageError;
          entry.state={...entry.state,phase:paused?'paused':'failed',running:false,status:paused?'处理已暂停':'处理未完成',failure:paused?'':failure instanceof Error?failure.message:'处理未完成，可以继续。',updatedAt:Date.now()};
        }
        emit(entry);persist();await flush();
        if(storageError){entry.state={...entry.state,phase:'failed',running:false,status:'进度未保存',failure:storageError instanceof Error?storageError.message:'本机进度未保存，请检查存储空间。'};emit(entry);}
      };
      try{
        if(deps.withLock){const acquired=await deps.withLock(owner,paper.id,locked);if(!acquired){entry.state={...entry.state,phase:'paused',running:false,status:'另一窗口正在处理此文献',failure:'',updatedAt:Date.now()};emit(entry);}}
        else await locked();
      }catch(error){entry.state={...entry.state,phase:'failed',running:false,status:'处理未完成',failure:error instanceof Error?error.message:'无法开始处理。',updatedAt:Date.now()};emit(entry);}
      return clone(entry.state);
    };
    entry.promise=run().finally(()=>{entry.controller=undefined;entry.promise=undefined;});
    // Cancelled queued work must not let later work overtake the active PDF.
    const tail=Promise.all([previous,entry.promise]).then(()=>{});
    ownerQueues.set(owner,tail);
    void tail.finally(()=>{if(ownerQueues.get(owner)===tail)ownerQueues.delete(owner);});
    return entry.promise;
  }
  function pause(owner:string,paperId?:string){for(const entry of entries.values())if(entry.state.owner===owner&&(!paperId||entry.state.paperId===paperId)&&entry.promise){entry.controller?.abort();entry.state={...entry.state,running:false,phase:'paused',status:'正在暂停',updatedAt:Date.now()};emit(entry);}}
  return {start,pause,load,getSnapshot:snapshot,
    subscribe(owner:string,paperId:string|undefined,notify:()=>void){const item={owner,paperId,notify};listeners.add(item);return()=>{listeners.delete(item);};},
    activeOwners:()=>[...new Set([...entries.values()].filter(entry=>entry.promise).map(entry=>entry.state.owner))],
  };
}
