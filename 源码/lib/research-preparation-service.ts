import {localGet,localList,localRecordsTransaction,subscribeLocalData} from './local-data/database';
import {researchPaperKey} from './local-data/research';
import {getResearchPaper,readResearchFile,updateResearchPaper,type ResearchPaper} from './research-storage';
import {captureAssistModelSnapshot,type AssistModelSnapshot} from './local-assist/connection';
import {assistResearchFetch} from './local-assist/research-client';
import {createResearchPreparationManager,researchPreparationKey,type ResearchPreparationProgress,type ResearchPreparationOptions,type ResearchPreparationSnapshot} from './research-preparation-state';
export {researchPreparationKey,type ResearchPreparationSnapshot,type ResearchPreparationOptions} from './research-preparation-state';

async function execute({owner,paper,signal,report,context,options,previous}:{owner:string;paper:ResearchPaper;signal:AbortSignal;report:(value:ResearchPreparationProgress)=>void;context?:unknown;options:ResearchPreparationOptions;previous:ResearchPreparationSnapshot}){
  const preparation=context as AssistModelSnapshot;
  signal.throwIfAborted();
  const [{retainResearchTextDocument},{readPdfTextContent},{researchTranslationPageText,mergeResearchTranslationPage},{createResearchTranslationJob},{createResearchTranslationWorkflow},{prepareResearchGuide}]=await Promise.all([
    import('./research-import-recognition'),import('./pdf-text-content'),import('./research-translation-layout'),import('./research-translation-client'),import('./research-translation-workflow'),import('./research-guide-client'),
  ]);
  const file=await readResearchFile(owner,paper.id,{signal});signal.throwIfAborted();
  const lease=retainResearchTextDocument(file,owner,paper.id);
  let released=false;
  const release=()=>{if(!released){released=true;lease.doc.releaseIdleWorker();lease.release();}};
  let job:ReturnType<typeof createResearchTranslationJob>|undefined,workflow:ReturnType<typeof createResearchTranslationWorkflow>|undefined;
  const stop=()=>{workflow?.pause();job?.pause();};signal.addEventListener('abort',stop,{once:true});
  try{
    const {pdf}=await lease.doc.ready;await lease.doc.cache;signal.throwIfAborted();
    const count=pdf.numPages;
    const reparsePages=new Set(options.reparse?Array.from({length:count},(_,index)=>index+1):previous.reparsePendingPages??[]);
    const reparsePending=new Set(reparsePages),reparsed=new Set<number>();
    const checkpointReparse=(value:import('./research-translation-types').ResearchTranslationSnapshot)=>{
      if(value.cacheWarning)return;
      let changed=false;
      for(const page of reparsePending){
        if(!reparsed.has(page))continue;
        const blocks=value.blocks.filter(block=>block.page===page&&block.text.trim());
        if((blocks.length&&blocks.every(block=>block.status==='complete'))||value.confirmedEmptyPages.includes(page)){reparsePending.delete(page);changed=true;}
      }
      if(changed)report({reparsePendingPages:[...reparsePending]});
    };
    report({reparsePendingPages:[...reparsePending]});
    report({stage:'recognition',pageCount:count,status:'正在读取文献'});
    if(paper.pageCount!==count){await updateResearchPaper(owner,paper.id,{pageCount:count});signal.throwIfAborted();}
    const nativePages=new Map<number,string>();
    for(let page=1;page<=count;page++){
      signal.throwIfAborted();
      const sheet=await pdf.getPage(page),content=await readPdfTextContent(sheet);
      signal.throwIfAborted();
      nativePages.set(page,researchTranslationPageText(content.items.filter(item=>'str' in item),sheet.getViewport({scale:1,rotation:0}).width));
      report({page,status:`读取正文 · 第 ${page} / ${count} 页`});
      if(page%8===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    const pages=()=>[...nativePages].map(([page,text])=>mergeResearchTranslationPage(page,text,lease.doc.results));
    job=createResearchTranslationJob({owner,paperId:paper.id,title:paper.userTitle||paper.title,pages:pages(),pageCount:count,
      fetcher:(url,init)=>assistResearchFetch(url,init,undefined,{scope:'research-preprocess',snapshot:preparation,background:true}),
      onChange:value=>{if(!signal.aborted){checkpointReparse(value);report({translatedBlocks:value.completed,totalBlocks:value.total,...(value.phase==='translating'?{stage:'translation' as const,status:value.retrying||`全文翻译 · ${value.completed} / ${value.total} 段`}:{})});}},
    });
    await job.load();signal.throwIfAborted();
    if(job.getSnapshot().phase==='error')throw new Error(job.getSnapshot().error||'翻译模型暂不可用。');
    workflow=createResearchTranslationWorkflow({job,pageCount:count,reparsePages,
      onPrepared:(page,reparsedPage)=>{if(reparsedPage){reparsed.add(page);checkpointReparse(job!.getSnapshot());}},
      preparePage:async(page,currentSignal,onProgress,recheck)=>{
        const prepared=await lease.doc.preparePage(page,currentSignal,onProgress,recheck);
        const preparedPages=pages();
        return {pages:preparedPages,status:prepared.status,...(!preparedPages.find(item=>item.page===page)?.text.trim()?{warning:'此页没有识别到可译文字，请核对原页。'}:{})};
      },
      onChange:value=>{if(!signal.aborted)report({page:value.page,recognizedPages:value.checked,...(value.stage?{status:`${value.stage} · 第 ${value.page} / ${count} 页`}:{})});},
    });
    if(reparsePages.size)await workflow.reparseDocument(1);else await workflow.start(1);
    signal.throwIfAborted();
    const translated=job.getSnapshot(),prepared=workflow.getState();
    if(translated.cacheWarning)throw new Error(translated.cacheWarning);
    if(!lease.doc.saved)throw new Error('识别结果尚未保存，请检查本机存储后继续。');
    if(!prepared.finished)throw new Error(translated.error||prepared.failures[0]?.message||'部分页面尚未处理完成，可以继续。');
    workflow.dispose();workflow=undefined;job.dispose();job=undefined;release();
    report({stage:'figures',status:'正在整理全文图文',recognizedPages:count});
    await prepareResearchGuide(owner,{...paper,pageCount:count},signal,status=>report({status,stage:status.includes('汇总')?'guide':'figures'}),{
      scope:'research-preprocess',snapshot:preparation,background:true,
      onCheckpoint:guide=>report({visualPages:guide.pageEvidence?.length??0,overviewComplete:!!guide.overviewIncludesPageEvidence}),
    });
    signal.throwIfAborted();
  }finally{signal.removeEventListener('abort',stop);workflow?.dispose();job?.dispose();release();}
}

const manager=createResearchPreparationManager({
  capture:owner=>captureAssistModelSnapshot(owner,'research-preprocess'),
  load:(owner,paperId)=>localGet(owner,researchPreparationKey(paperId)),
  save:async snapshot=>{
    const parent=researchPaperKey(snapshot.paperId),stateKey=researchPreparationKey(snapshot.paperId);
    await localRecordsTransaction(snapshot.owner,[parent,stateKey],records=>{
      if(!records.get(parent))throw new Error('文献已从当前资料库移除。');
      return {changes:new Map([[stateKey,snapshot]]),result:undefined};
    });
  },execute,
  withLock:async(owner,paperId,run)=>{
    if(typeof navigator==='undefined'||!navigator.locks){await run();return true;}
    return navigator.locks.request('transight-research-preparation:'+owner+':'+paperId,{ifAvailable:true},async lock=>{if(!lock)return false;await run();return true;});
  },
});

/** Explicit user action only. Importing a PDF alone never starts an AI call. */
export const startResearchPreparation=manager.start;
export const resumeResearchPreparation=manager.start;
export const pauseResearchPreparation=manager.pause;
export const getResearchPreparationSnapshot=manager.getSnapshot;
export const loadResearchPreparationSnapshot=manager.load;
export const subscribeResearchPreparation=manager.subscribe;
export async function loadResearchPreparationHistory(owner:string){
  const saved=await localList(owner,'research:preparation:');
  await Promise.all(saved.map(item=>manager.load(owner,item.key.slice('research:preparation:'.length))));
  return manager.getSnapshot(owner);
}

if(typeof window!=='undefined'){
  window.addEventListener('transight-workspace-changed',event=>{const current=(event as CustomEvent<{workspace?:string}>).detail?.workspace;if(current)for(const owner of manager.activeOwners())if(owner!==current)manager.pause(owner);});
  // Deleting a paper cancels work before another checkpoint can recreate it.
  subscribeLocalData(({workspace,key})=>{if(key.startsWith('research:paper:')){const id=key.slice('research:paper:'.length);if(manager.getSnapshot(workspace,id)?.running)void getResearchPaper(workspace,id).catch(()=>manager.pause(workspace,id));}});
}
