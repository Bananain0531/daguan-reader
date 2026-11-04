import type {ResearchTranslationPage,ResearchTranslationSnapshot} from './research-translation-types';

export type ResearchTranslationPreparedPage={pages:ResearchTranslationPage[];status:'native'|'cached'|'recognized'|'no-text';warning?:string};
export type ResearchTranslationPreparationActions={preparePage:(page:number,signal:AbortSignal,onProgress?:(progress:number,stage:string)=>void)=>Promise<ResearchTranslationPreparedPage>};
export type ResearchTranslationWorkflowState={running:boolean;checked:number;total:number;page:number;progress:number;stage:string;finished:boolean;failures:Array<{page:number;message:string}>};
type TranslationJob={getSnapshot:()=>ResearchTranslationSnapshot;isDisposed?:()=>boolean;start:(page?:number,onlyIds?:ReadonlySet<string>)=>Promise<void>;pause:()=>void;notifyPreparedBlocks?:()=>void;updatePages:(pages:ResearchTranslationPage[],options?:{incremental?:boolean})=>Promise<unknown>};
type Options={job:TranslationJob;pageCount:number;preparePage:ResearchTranslationPreparationActions['preparePage'];onChange:(state:ResearchTranslationWorkflowState)=>void};

/** Prepare image text locally while the network translates earlier ready pages.
 * Only prepared pages enter the shared eligibility set, so OCR cannot replace
 * the source of an in-flight translation. No reader navigation is involved. */
export function createResearchTranslationWorkflow(options:Options){
  let generation=0,disposed=false,controller:AbortController|null=null,priority=1,wake:(()=>void)|undefined;
  const checked=new Set<number>();
  let state:ResearchTranslationWorkflowState={running:false,checked:0,total:options.pageCount,page:0,progress:0,stage:'',finished:false,failures:[]};
  const emit=(patch:Partial<ResearchTranslationWorkflowState>)=>{state={...state,...patch,checked:checked.size};if(!disposed)options.onChange({...state,failures:[...state.failures]});};
  const notify=()=>{const current=wake;wake=undefined;current?.();};
  const wait=(signal:AbortSignal)=>new Promise<void>(resolve=>{const finish=()=>{signal.removeEventListener('abort',finish);if(wake===finish)wake=undefined;resolve();};wake=finish;signal.addEventListener('abort',finish,{once:true});if(signal.aborted)finish();});
  const pause=()=>{++generation;controller?.abort();controller=null;notify();options.job.pause();emit({running:false,stage:'',progress:0});};
  const start=async(page=priority)=>{
    if(disposed||state.running||options.job.isDisposed?.())return;
    priority=page;const token=++generation,abort=new AbortController();controller=abort;
    const active=()=>!disposed&&generation===token&&!abort.signal.aborted;
    const allowed=new Set<string>(),failedIds=new Set<string>(),available=new Set(checked),attempted=new Set(checked);let preparationDone=false,translationFailed=false;
    const initial=options.job.getSnapshot(),knownPages=new Set(initial.blocks.filter(block=>!!block.text.trim()).map(block=>block.page));
    const missingContext=new Set(Array.from({length:options.pageCount},(_,i)=>i+1).filter(number=>!knownPages.has(number)&&!initial.confirmedEmptyPages.includes(number)));
    const neighbors=(number:number)=>[number-1,number+1].filter(neighbor=>neighbor>=1&&neighbor<=options.pageCount);
    // A scanned continuation must see its immediate preceding/following page
    // before being sent. Wait only for those pages' OCR attempts, never their
    // translation or their own neighbors: this is a bounded lookahead, not a
    // whole-document barrier. Native neighboring prose is already available.
    const refreshAllowed=()=>{allowed.clear();for(const block of options.job.getSnapshot().blocks)if(!failedIds.has(block.id)&&available.has(block.page)&&neighbors(block.page).every(neighbor=>!missingContext.has(neighbor)||attempted.has(neighbor)))allowed.add(block.id);};
    const stopIfDisposed=()=>{if(!options.job.isDisposed?.())return false;translationFailed=true;abort.abort();notify();return true;};
    refreshAllowed();emit({running:true,finished:false,failures:[],stage:'正在检查图片文字',progress:0});
    const producer=async()=>{
      const remaining=new Set(Array.from({length:options.pageCount},(_,i)=>i+1).filter(number=>!checked.has(number)));
      while(active()&&remaining.size){
        const number=remaining.has(priority)?priority:neighbors(priority).find(neighbor=>missingContext.has(neighbor)&&remaining.has(neighbor))??remaining.values().next().value!;remaining.delete(number);
        emit({page:number,progress:0,stage:'正在检查图片文字'});
        try{
          const prepared=await options.preparePage(number,abort.signal,(progress,stage)=>{if(active())emit({page:number,progress,stage});});
          if(!active()||stopIfDisposed())return;
          await options.job.updatePages(prepared.pages,{incremental:true});if(!active()||stopIfDisposed())return;
          const warning=prepared.warning&&!options.job.getSnapshot().confirmedEmptyPages.includes(number)?prepared.warning:undefined;
          attempted.add(number);available.add(number);if(!warning)checked.add(number);refreshAllowed();
          if(warning)emit({failures:[...state.failures,{page:number,message:warning}]});
          emit({progress:1});options.job.notifyPreparedBlocks?.();notify();
        }catch(error){
          if(!active())return;
          // Native text may still be translated; image failure remains visible
          // and is retried only on the reader's next explicit start.
          emit({failures:[...state.failures,{page:number,message:error instanceof Error?error.message:'图片文字识别未完成'}]});
          attempted.add(number);available.add(number);refreshAllowed();
          options.job.notifyPreparedBlocks?.();notify();
        }
      }
    };
    const consumer=async()=>{
      while(active()){
        if(stopIfDisposed())return;
        const snapshot=options.job.getSnapshot();
        if(snapshot.blocks.some(block=>allowed.has(block.id)&&block.status!=='complete'&&!!block.text.trim())){
          await options.job.start(priority,allowed);if(stopIfDisposed()||!active())return;
          const result=options.job.getSnapshot();
          if(result.phase==='error'){
            translationFailed=true;
            if(result.failureKind==='blocks'){
              // A bounded attempt can exhaust an individual paragraph while
              // later pages remain useful. Leave it for the next explicit
              // start, but continue preparing and translating the rest.
              const failed=result.blocks.filter(block=>block.status==='error');
              if(failed.length){for(const block of failed)failedIds.add(block.id);refreshAllowed();continue;}
            }
            abort.abort();notify();return;
          }
        }else if(preparationDone)return;else await wait(abort.signal);
      }
    };
    try{
      const preparing=producer().finally(()=>{preparationDone=true;notify();});
      await Promise.all([preparing,consumer()]);
      if(!disposed&&generation===token){const snapshot=options.job.getSnapshot();emit({running:false,finished:!translationFailed&&snapshot.phase!=='error'&&snapshot.blocks.every(block=>!block.text.trim()||block.status==='complete')&&!snapshot.blockedPages.length&&checked.size===options.pageCount&&!state.failures.length,stage:'',progress:0});}
    }catch(error){
      if(active()){abort.abort();options.job.pause();emit({running:false,finished:false,stage:'',failures:[...state.failures,{page:state.page,message:error instanceof Error?error.message:'翻译准备未完成'}]});}
    }finally{if(generation===token)controller=null;}
  };
  return {start,pause,isRunning:()=>state.running,getState:()=>({...state,failures:[...state.failures]}),prioritizePage:(page:number)=>{if(Number.isInteger(page)&&page>=1&&page<=options.pageCount)priority=page;},dispose:()=>{disposed=true;++generation;controller?.abort();controller=null;notify();options.job.pause();}};
}
