import {assistResearchFetch} from './local-assist/research-client';
import {buildResearchTranslationBlocks} from './research-translation-blocks';
import {selectResearchTranslationBatch} from './research-translation-batching';
import {isResearchTranslationUntranslated} from './research-translation-quality';
import {buildResearchTranslationContinuity,getResearchTranslationContinuation,getResearchTranslationLinkedPassage,getResearchTranslationCitationContinuationIds,researchTranslationContinuityVersion} from './research-translation-continuity';
import {loadResearchTranslationCache,saveResearchTranslationCache,loadResearchTranslationEmptyPages,saveResearchTranslationEmptyPages,loadResearchTranslationIdentity,saveResearchTranslationIdentity,type CachedResearchTranslation} from './research-translation-cache';
import {matchResearchTranslationCache} from './research-translation-cache-matching';
import {RESEARCH_TRANSLATION_INCOMPLETE,researchTranslationAnswerSchema,researchTranslationLimits,type ResearchTranslationPage,type ResearchTranslationRequestBlock,type ResearchTranslationIdentity,type ResearchTranslationResponse,type ResearchTranslationSnapshot} from './research-translation-types';
import {readerJSON} from './reader-json';

export type ResearchTranslationJobOptions={owner:string;paperId:string;title:string;pages:ResearchTranslationPage[];pageCount:number;onChange:(snapshot:ResearchTranslationSnapshot)=>void;fetcher?:typeof fetch;minimumIntervalMs?:number;maximumConcurrency?:1|2;maximumBatchBlocks?:number;recoveryIntervalMs?:number};
const emptySnapshot=():ResearchTranslationSnapshot=>({phase:'idle',blocks:[],completed:0,total:0,blockedPages:[],confirmedEmptyPages:[],model:'',providerRevision:''});
function identity(value:unknown):ResearchTranslationIdentity{const row=value as ResearchTranslationIdentity;if(!row||typeof row.model!=='string'||!row.model||row.model.length>200||typeof row.providerRevision!=='string'||!row.providerRevision||row.providerRevision.length>200||typeof row.cacheKey!=='string'||!/^research-translation-v1:[a-f0-9]{64}$/.test(row.cacheKey))throw new Error('无法确认翻译模型，请重新连接 AI 接口。');return {model:row.model,providerRevision:row.providerRevision,cacheKey:row.cacheKey};}
async function responseJSON(response:Response){return readerJSON(response,'翻译响应无法读取，请重试。');}
function incompleteTranslation(error:unknown){return !!error&&typeof error==='object'&&'code' in error&&error.code===RESEARCH_TRANSLATION_INCOMPLETE;}
type TranslationFailure=Error&{status?:number;code?:string;quotaKind?:string;retryAfterMs?:number;providerStatus?:number};
function recoverableTranslation(error:TranslationFailure){return incompleteTranslation(error)||error instanceof TypeError||[408,425,429,500,502,503,504].includes(error.status||0);}
function terminalTranslation(error:TranslationFailure){return [401,402,403].includes(error.providerStatus||0)||error.quotaKind==='user-day'||error.quotaKind==='site-day'||(error.status===429&&((error.retryAfterMs||0)>61_000||/今日|明天|余额|欠费|insufficient|balance|daily/i.test(error.message)))||!recoverableTranslation(error);}
function wait(ms:number,signal:AbortSignal){if(signal.aborted)return Promise.reject(new DOMException('翻译已暂停。','AbortError'));return new Promise<void>((resolve,reject)=>{const cancel=()=>{clearTimeout(timer);reject(new DOMException('翻译已暂停。','AbortError'));};const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},ms);signal.addEventListener('abort',cancel,{once:true});});}
function abortable<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{
  if(signal.aborted)return Promise.reject(new DOMException('翻译已暂停。','AbortError'));
  return new Promise((resolve,reject)=>{const cancel=()=>reject(new DOMException('翻译已暂停。','AbortError'));signal.addEventListener('abort',cancel,{once:true});work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));});
}
let lastBatchStarted=0,startQueue:Promise<void>=Promise.resolve();
/** Overlap provider latency without increasing the existing request-start rate. */
function scheduleBatchStart(minimumIntervalMs:number,signal:AbortSignal,notBefore:()=>number=()=>0){
  const turn=startQueue.then(async()=>{do{await wait(Math.max(0,lastBatchStarted+minimumIntervalMs-Date.now(),notBefore()-Date.now()),signal);}while(notBefore()>Date.now());if(signal.aborted)throw new DOMException('翻译已暂停。','AbortError');lastBatchStarted=Date.now();});
  startQueue=turn.catch(()=>{});return abortable(turn,signal);
}
export class ResearchTranslationJob{
  private snapshot=emptySnapshot();private config:ResearchTranslationIdentity|null=null;private generation=0;private controller:AbortController|null=null;private disposed=false;private loading:Promise<void>|null=null;private priorityPage=0;private loadStarted=false;private singleRetryIds=new Set<string>();
  private pages:ResearchTranslationPage[];
  private continuityValidatedIds=new Set<string>();
  private sourceUpdateEpoch=0;private sourceUpdateSerial=0;private updating:Promise<{interrupted:boolean}>|null=null;
  private workListeners=new Set<()=>void>();
  constructor(private options:ResearchTranslationJobOptions){this.pages=options.pages.map(({page,text,imageTextStart})=>({page,text,...(imageTextStart!==undefined?{imageTextStart}:{})})).sort((a,b)=>a.page-b.page);if(typeof window!=='undefined')window.addEventListener('transight:translation-cache-deleted',this.onDeleted);}
  private onDeleted=(event:Event)=>{const value=(event as CustomEvent<{owner?:string;paperId?:string}>).detail;if(value?.owner===this.options.owner&&value.paperId===this.options.paperId)this.dispose();};
  getSnapshot=()=>structuredClone(this.snapshot);
  isDisposed=()=>this.disposed;
  notifyPreparedBlocks=()=>{for(const wake of [...this.workListeners])wake();};
  private emit(patch:Partial<ResearchTranslationSnapshot>={}){this.snapshot={...this.snapshot,...patch};this.snapshot.total=this.snapshot.blocks.filter(block=>!!block.text.trim()).length;this.snapshot.completed=this.snapshot.blocks.filter(block=>!!block.text.trim()&&block.status==='complete').length;this.notifyPreparedBlocks();if(!this.disposed)this.options.onChange(this.getSnapshot());}
  private waitForWork(signal:AbortSignal){return new Promise<void>(resolve=>{const wake=()=>{this.workListeners.delete(wake);signal.removeEventListener('abort',wake);resolve();};this.workListeners.add(wake);signal.addEventListener('abort',wake,{once:true});if(signal.aborted)wake();});}
  private allComplete(){return this.snapshot.blocks.every(block=>block.status==='complete')&&!this.snapshot.blockedPages.length;}
  private refreshLegacyContinuity(){const critical=getResearchTranslationCitationContinuationIds(this.snapshot.blocks);this.snapshot.blocks=this.snapshot.blocks.map(block=>block.status==='complete'&&((critical.has(block.id)&&!this.continuityValidatedIds.has(block.id))||isResearchTranslationUntranslated(block.text,block.translation||''))?{...block,status:'pending'}:block);}
  private fetcher=(...args:Parameters<typeof fetch>)=>(this.options.fetcher||assistResearchFetch)(...args);
  load=():Promise<void>=>{
    if(this.disposed)return Promise.resolve();
    this.sourceUpdateEpoch++;
    this.loadStarted=true;
    this.controller?.abort();const generation=++this.generation,abort=new AbortController();this.controller=abort;this.emit({phase:'loading',error:undefined,readOnly:false});
    const run=async()=>{
      try{
        const document=await buildResearchTranslationBlocks(this.pages,this.options.pageCount);if(generation!==this.generation||this.disposed)return;
        const prior=new Map(this.snapshot.blocks.map(block=>[block.id,block]));
        this.emit({blocks:document.blocks.map(block=>{const old=prior.get(block.id);return {...block,...(old?.sourceHash===block.sourceHash&&old.page===block.page&&old.index===block.index&&old.status==='complete'?{translation:old.translation,status:'complete' as const}:{status:!block.text.trim()?'complete' as const:'pending' as const,...(!block.text.trim()?{translation:block.text}:{})})};}),blockedPages:document.blockedPages,confirmedEmptyPages:[]});
        let selected:ResearchTranslationIdentity|null=null,connectionError:Error|null=null,confirmed:number[]=[];
        try{selected=identity(await responseJSON(await this.fetcher('/api/research/translation',{headers:{'X-Reading-Owner':this.options.owner},signal:abort.signal,cache:'no-store'})));}
        catch(error){if(abort.signal.aborted)throw error;const status=(error as {status?:number}).status;if(status===401||status===403||status===409)throw error;connectionError=error instanceof Error?error:new Error('翻译服务暂时离线。');selected=this.config;try{selected=selected||await loadResearchTranslationIdentity(this.options.owner,this.options.paperId);}catch{}}
        if(generation!==this.generation||this.disposed)return;
        if(!selected)throw connectionError||new Error('翻译模型暂不可用，请检查 AI 接口。');
        const sameConfig=this.config?.cacheKey===selected.cacheKey;this.config=selected;
        // Never reuse a prior model's in-memory result for a newly selected model.
        if(!sameConfig){this.singleRetryIds.clear();this.continuityValidatedIds.clear();this.snapshot.blocks=this.snapshot.blocks.map(block=>({...block,translation:!block.text.trim()?block.text:undefined,status:!block.text.trim()?'complete':'pending',error:undefined}));}
        else this.continuityValidatedIds=new Set(this.snapshot.blocks.filter(block=>block.status==='complete'&&this.continuityValidatedIds.has(block.id)).map(block=>block.id));
        try{
          const [cached,empty]=await Promise.all([loadResearchTranslationCache(this.options.owner,this.options.paperId,selected.cacheKey),loadResearchTranslationEmptyPages(this.options.owner,this.options.paperId)]);if(generation!==this.generation||this.disposed)return;confirmed=empty.filter(page=>document.blockedPages.includes(page));
          const matched=matchResearchTranslationCache(document.blocks,cached);this.snapshot.blocks=this.snapshot.blocks.map(block=>{const saved=matched.byId.get(block.id);if(!saved)return block;const freshMemory=this.continuityValidatedIds.has(block.id)&&block.status==='complete';if(saved.continuityVersion===researchTranslationContinuityVersion)this.continuityValidatedIds.add(block.id);return {...block,translation:freshMemory&&saved.continuityVersion!==researchTranslationContinuityVersion?block.translation:saved.translation,status:'complete'};});
          for(let at=0;at<matched.aliases.length;at+=researchTranslationLimits.batchBlocks){if(generation!==this.generation||this.disposed)return;await saveResearchTranslationCache(this.options.owner,this.options.paperId,selected.cacheKey,matched.aliases.slice(at,at+researchTranslationLimits.batchBlocks));}
          if(generation!==this.generation||this.disposed)return;
          if(!connectionError&&cached.length)await saveResearchTranslationIdentity(this.options.owner,this.options.paperId,selected);
          if(confirmed.length!==empty.length)await saveResearchTranslationEmptyPages(this.options.owner,this.options.paperId,confirmed);
        }catch(error){if(generation!==this.generation||this.disposed)return;this.snapshot.cacheWarning=error instanceof Error?error.message:'译文缓存暂不可用。';}
        if(generation!==this.generation||this.disposed)return;
        this.refreshLegacyContinuity();
        this.emit({...selected,confirmedEmptyPages:confirmed,blockedPages:document.blockedPages.filter(page=>!confirmed.includes(page)),readOnly:!!connectionError,error:connectionError?'AI 接口暂不可连接，已恢复本机译文供只读查看；重新连接后可继续翻译。':undefined,phase:connectionError?'error':this.snapshot.blocks.every(block=>block.status==='complete')&&document.blockedPages.every(page=>confirmed.includes(page))?'complete':'idle'});
      }catch(error){if(generation===this.generation&&!this.disposed){if([401,403,409].includes((error as {status?:number}).status||0))this.config=null;this.emit({phase:abort.signal.aborted?'paused':'error',error:abort.signal.aborted?undefined:error instanceof Error?error.message:'译文载入失败，请重试。'});}}
      finally{if(generation===this.generation)this.controller=null;}
    };
    this.loading=run().finally(()=>{if(generation===this.generation)this.loading=null;});return this.loading;
  };
  start=async(priorityPage?:number,onlyIds?:ReadonlySet<string>):Promise<void>=>{
    if(priorityPage!==undefined)this.prioritizePage(priorityPage);
    if(this.disposed||this.snapshot.phase==='translating')return;
    if(this.loading){const generation=this.generation;await this.loading;if(this.disposed||generation!==this.generation)return;}
    if(this.disposed)return;
    if(!this.config||this.snapshot.readOnly){const pending=this.load(),generation=this.generation;await pending;if(this.disposed||generation!==this.generation||!this.config||this.snapshot.readOnly||this.snapshot.phase==='error')return;}
    const selected=this.config,generation=++this.generation,abort=new AbortController();this.controller=abort;
    this.snapshot.blocks=this.snapshot.blocks.map(block=>block.status==='error'&&(!onlyIds||onlyIds.has(block.id))?{...block,status:'pending',error:undefined}:block);this.emit({phase:'translating',error:undefined,failureKind:undefined,retrying:undefined});
    const outcome:{error?:TranslationFailure}={},current=()=>generation===this.generation&&!this.disposed;
    const concurrency=this.options.maximumConcurrency===1?1:2,interval=Number.isFinite(this.options.minimumIntervalMs)?Math.max(0,this.options.minimumIntervalMs!):4500;
    const recoveryInterval=Number.isFinite(this.options.recoveryIntervalMs)?Math.max(0,this.options.recoveryIntervalMs!):1200;
    let batchBlockLimit=Number.isFinite(this.options.maximumBatchBlocks)?Math.max(1,Math.min(researchTranslationLimits.batchBlocks,Math.floor(this.options.maximumBatchBlocks!))):researchTranslationLimits.batchBlocks;
    let firstBatchReserved=this.snapshot.completed>0;
    // Every source ID has a finite request budget. A damaged batch becomes
    // single-block work; a persistently bad block cannot stop unrelated pages.
    const attempts=new Map<string,number>(),readyAt=new Map<string,number>();let rateLimitedUntil=0;
    const recover=(ids:ReadonlySet<string>,error:TranslationFailure)=>{
      const incomplete=incompleteTranslation(error),message=error.message||'此段翻译暂未完成。';
      if(ids.size>3&&(incomplete||error.status===504))batchBlockLimit=Math.max(3,Math.floor(batchBlockLimit/2));
      for(const id of ids){
        this.singleRetryIds.add(id);
        const count=attempts.get(id)||1;
        const delay=error.status===429?Math.max(0,error.retryAfterMs??(this.options.recoveryIntervalMs===undefined?60_000:recoveryInterval)):recoveryInterval*2**Math.max(0,count-1);
        if(error.status===429)rateLimitedUntil=Math.max(rateLimitedUntil,Date.now()+delay);
        readyAt.set(id,Date.now()+delay);
      }
      this.snapshot.blocks=this.snapshot.blocks.map(block=>!ids.has(block.id)||block.status==='complete'?block:{...block,status:(attempts.get(block.id)||1)<3?'pending':'error',error:message});
      this.emit({retrying:error.status===429?'请求较多，稍后自动继续翻译。':incomplete?'正在逐段补译未完整返回的内容…':'正在重试暂未完成的段落…'});
    };
    const worker=async()=>{
      while(current()&&!abort.signal.aborted){
        const pending=this.snapshot.blocks.filter(block=>block.status==='pending'&&!!block.text.trim()&&(!onlyIds||onlyIds.has(block.id)));
        const missing=pending.filter(block=>(readyAt.get(block.id)||0)<=Date.now()).sort((a,b)=>Number(b.page===this.priorityPage)-Number(a.page===this.priorityPage)||a.page-b.page||a.index-b.index);
        if(!missing.length){if(pending.length){await wait(Math.max(0,Math.min(...pending.map(block=>readyAt.get(block.id)||0))-Date.now()),abort.signal);continue;}if(this.snapshot.blocks.some(block=>block.status==='translating')){await this.waitForWork(abort.signal);continue;}return;}
        const continuity=buildResearchTranslationContinuity(this.snapshot.blocks);
        // Keep the continuation of the prioritized paragraph together, even
        // when a page footer separates its physical source blocks.
        const linked=new Set(getResearchTranslationLinkedPassage(continuity,missing[0].id)?.blockIds||[]);
        missing.sort((a,b)=>Number(linked.has(b.id))-Number(linked.has(a.id))||(linked.has(a.id)&&linked.has(b.id)?a.page-b.page||a.index-b.index:0));
        const candidates:ResearchTranslationRequestBlock[]=missing.slice(0,batchBlockLimit).map(({id,page,index,text,sourceHash})=>{const continuation=getResearchTranslationContinuation(continuity,id);return {id,page,index,text,sourceHash,...(continuation&&(continuation.previous.length||continuation.next.length)?{continuation}:{})};});
        // A small first result becomes readable promptly. Subsequent short
        // paragraphs share a request while keeping their individual anchors.
        const batch=selectResearchTranslationBatch(candidates,{maxBlocks:firstBatchReserved?batchBlockLimit:Math.min(3,batchBlockLimit),isolateIds:this.singleRetryIds});firstBatchReserved=true;
        const ids=new Set(batch.map(block=>block.id));this.snapshot.blocks=this.snapshot.blocks.map(block=>ids.has(block.id)?{...block,status:'translating'}:block);this.emit();
        try{
          await scheduleBatchStart(interval,abort.signal,()=>rateLimitedUntil);
          if(!current()||abort.signal.aborted)return;
          for(const id of ids)attempts.set(id,(attempts.get(id)||0)+1);
          const response=await abortable(this.fetcher('/api/research/translation',{method:'POST',headers:{'Content-Type':'application/json','X-Reading-Owner':this.options.owner,'X-Research-Translation-Key':selected.cacheKey},signal:abort.signal,body:JSON.stringify({documentId:this.options.paperId,title:this.options.title,targetLanguage:'zh-CN',providerRevision:selected.providerRevision,blocks:batch})}).then(responseJSON),abort.signal);
          if(!current()||abort.signal.aborted)return;
          const received=response as ResearchTranslationResponse,receivedIdentity=identity(received),parsed=researchTranslationAnswerSchema.safeParse({translations:received.translations});
          if(receivedIdentity.cacheKey!==selected.cacheKey||receivedIdentity.providerRevision!==selected.providerRevision||receivedIdentity.model!==selected.model)throw Object.assign(new Error('AI 接口已切换，请重新载入译文。'),{status:409});
          if(!parsed.success||new Set(parsed.data.translations.map(item=>item.id)).size!==parsed.data.translations.length||parsed.data.translations.some(item=>!ids.has(item.id)))throw Object.assign(new Error('本批译文段落不完整，请重试。'),{code:RESEARCH_TRANSLATION_INCOMPLETE});
          const supplied=new Map(parsed.data.translations.map(item=>[item.id,item.translation])),declaredMissing=new Set(batch.filter(block=>!supplied.has(block.id)).map(block=>block.id));
          if(declaredMissing.size&&(!Array.isArray(received.missingBlockIds)||new Set(received.missingBlockIds).size!==declaredMissing.size||received.missingBlockIds.length!==declaredMissing.size||received.missingBlockIds.some(id=>!declaredMissing.has(id))))throw Object.assign(new Error('本批译文段落不完整，请重试。'),{code:RESEARCH_TRANSLATION_INCOMPLETE});
          if(!declaredMissing.size&&received.missingBlockIds?.length)throw Object.assign(new Error('本批译文段落标记不一致，请重试。'),{code:RESEARCH_TRANSLATION_INCOMPLETE});
          // A schema-valid response can still copy ordinary English instead of
          // translating it. Never persist that as a successful Chinese result.
          const translations=new Map(batch.flatMap(block=>{const text=supplied.get(block.id);return text!==undefined&&!isResearchTranslationUntranslated(block.text,text)?[[block.id,text] as const]:[];})),missingIds=new Set(batch.filter(block=>!translations.has(block.id)).map(block=>block.id)),copiedEnglish=translations.size<supplied.size;
          for(const id of translations.keys()){this.singleRetryIds.delete(id);readyAt.delete(id);}
          for(const id of translations.keys())this.continuityValidatedIds.add(id);
          this.snapshot.blocks=this.snapshot.blocks.map(block=>translations.has(block.id)?{...block,translation:translations.get(block.id)!,status:'complete',error:undefined}:block);
          if(generation!==this.generation||this.disposed)return;
          try{if(translations.size){await saveResearchTranslationCache(this.options.owner,this.options.paperId,selected.cacheKey,batch.filter(block=>translations.has(block.id)).map(block=>({...block,translation:translations.get(block.id)!,continuityVersion:researchTranslationContinuityVersion})));if(generation!==this.generation||this.disposed)return;await saveResearchTranslationIdentity(this.options.owner,this.options.paperId,selected);}}catch(error){if(generation!==this.generation||this.disposed)return;this.snapshot.cacheWarning=error instanceof Error?error.message:'译文未保存到浏览器，当前会话仍可查看。';}
          if(generation!==this.generation||this.disposed)return;
          if(missingIds.size)recover(missingIds,Object.assign(new Error(copiedEnglish?'AI 仍原样返回了英文，正在补译。':'部分段落未完整返回。'),{code:RESEARCH_TRANSLATION_INCOMPLETE}));
          else this.emit({retrying:undefined});
        }catch(error){if(!current()||abort.signal.aborted)return;const failure:TranslationFailure=error instanceof Error?error:new Error('本批翻译失败，请重试。');if(!terminalTranslation(failure)){recover(ids,failure);continue;}if(failure.status===409)this.config=null;this.snapshot.blocks=this.snapshot.blocks.map(block=>ids.has(block.id)&&block.status!=='complete'?{...block,status:'error',error:failure.message}:block);outcome.error=failure;abort.abort();return;}
      }
    };
    try{await Promise.all(Array.from({length:concurrency},()=>worker()));if(current()){this.snapshot.blocks=this.snapshot.blocks.map(block=>block.status==='translating'?{...block,status:'pending'}:block);const failed=this.snapshot.blocks.filter(block=>block.status==='error'),error=outcome.error?.message||(failed.length?'已继续处理其余内容，仍有 '+failed.length+' 段未完成：'+failed[0].error+' 已完成译文保留，可重试未完成内容。':undefined);this.emit({phase:error?'error':this.allComplete()?'complete':'paused',error,retrying:undefined,failureKind:outcome.error?'fatal':failed.length?'blocks':undefined});}}
    catch(error){abort.abort();if(current()){this.snapshot.blocks=this.snapshot.blocks.map(block=>block.status==='translating'?{...block,status:'pending'}:block);this.emit({phase:'error',error:error instanceof Error?error.message:'翻译未完成，请重试。',retrying:undefined,failureKind:'fatal'});}}
    finally{if(generation===this.generation)this.controller=null;}
  };
  pause=()=>{++this.generation;this.sourceUpdateEpoch++;this.controller?.abort();this.controller=null;this.loading=null;this.snapshot.blocks=this.snapshot.blocks.map(block=>block.status==='translating'?{...block,status:'pending'}:block);this.emit({phase:this.allComplete()?'complete':'paused',retrying:undefined});};
  retry=async()=>{await this.start();};
  retranslatePassage=async(blockId:string)=>{
    if(this.disposed||this.snapshot.phase==='translating')return;
    if(this.loading){const generation=this.generation;await this.loading;if(this.disposed||generation!==this.generation)return;}
    if(!this.config||this.snapshot.readOnly){const pending=this.load(),generation=this.generation;await pending;if(this.disposed||generation!==this.generation||this.snapshot.phase==='error')return;}
    if(this.disposed||!this.config||this.snapshot.readOnly)return;
    const passage=getResearchTranslationLinkedPassage(this.snapshot.blocks,blockId);if(!passage)return;
    const ids=new Set(passage.blockIds);
    // An explicit reader action repairs only this passage. Existing readable
    // translations and durable cache survive until replacement succeeds.
    this.snapshot.blocks=this.snapshot.blocks.map(block=>ids.has(block.id)?{...block,status:'pending',error:undefined}:block);
    this.emit();await this.start(undefined,ids);
  };
  prioritizePage=(page:number)=>{if(Number.isInteger(page)&&page>=1&&page<=this.options.pageCount)this.priorityPage=page;};
  updatePages=async(pages:ResearchTranslationPage[],options?:{incremental?:boolean}):Promise<{interrupted:boolean}>=>{
    if(this.disposed)return {interrupted:false};
    const next=pages.map(({page,text,imageTextStart})=>({page,text,...(imageTextStart!==undefined?{imageTextStart}:{})})).sort((a,b)=>a.page-b.page);
    if(this.loadStarted&&next.length===this.pages.length&&next.every((page,index)=>page.page===this.pages[index].page&&page.text===this.pages[index].text&&page.imageTextStart===this.pages[index].imageTextStart)){if(this.loading)await this.loading;if(this.updating)return this.updating;return {interrupted:false};}
    if(!options?.incremental||!this.config||this.loading){this.pages=next;await this.load();return {interrupted:true};}
    const selected=this.config,epoch=this.sourceUpdateEpoch,serial=++this.sourceUpdateSerial;
    const live=()=>!this.disposed&&epoch===this.sourceUpdateEpoch&&serial===this.sourceUpdateSerial&&this.config?.cacheKey===selected.cacheKey;
    const run=async():Promise<{interrupted:boolean}>=>{
      const document=await buildResearchTranslationBlocks(next,this.options.pageCount);if(!live())return {interrupted:false};
      const source=new Map(document.blocks.map(block=>[block.id,block]));
      // OCR for a later page can be added while prepared pages translate. A
      // changed in-flight anchor is a replacement, not an additive update.
      if(this.snapshot.blocks.some(block=>block.status==='translating'&&source.get(block.id)?.sourceHash!==block.sourceHash)){this.pages=next;await this.load();return {interrupted:true};}
      let cached:Awaited<ReturnType<typeof loadResearchTranslationCache>>=[];
      try{cached=await loadResearchTranslationCache(this.options.owner,this.options.paperId,selected.cacheKey);}catch(error){if(live())this.snapshot.cacheWarning=error instanceof Error?error.message:'译文缓存暂不可用。';}
      if(!live())return {interrupted:false};
      // A second check covers work reserved while IndexedDB was opening.
      if(this.snapshot.blocks.some(block=>block.status==='translating'&&source.get(block.id)?.sourceHash!==block.sourceHash)){this.pages=next;await this.load();return {interrupted:true};}
      const prior=new Map(this.snapshot.blocks.map(block=>[block.id,block])),positions=new Map(this.snapshot.blocks.map(block=>[block.page+':'+block.index,block])),matched=matchResearchTranslationCache(document.blocks,cached),aliasIds=new Set(matched.aliases.map(block=>block.id));
      const aliases:CachedResearchTranslation[]=[],validated=new Set<string>();
      const blocks=document.blocks.map(block=>{
        const old=prior.get(block.id);if(old?.sourceHash===block.sourceHash&&old.page===block.page&&old.index===block.index){if(this.continuityValidatedIds.has(block.id))validated.add(block.id);return {...old,...block,flow:block.flow};}
        const saved=matched.byId.get(block.id);if(saved){if(saved.continuityVersion===researchTranslationContinuityVersion)validated.add(block.id);if(aliasIds.has(block.id))aliases.push(saved);return {...block,translation:saved.translation,status:'complete' as const};}
        const same=positions.get(block.page+':'+block.index);if(same?.status==='complete'&&same.translation&&same.text.trim()===block.text.trim()){if(this.continuityValidatedIds.has(same.id))validated.add(block.id);aliases.push({...block,translation:same.translation,...(validated.has(block.id)?{continuityVersion:researchTranslationContinuityVersion}:{})});return {...block,translation:same.translation,status:'complete' as const};}
        return {...block,status:!block.text.trim()?'complete' as const:'pending' as const,...(!block.text.trim()?{translation:block.text}:{})};
      });
      const confirmed=this.snapshot.confirmedEmptyPages.filter(page=>document.blockedPages.includes(page)),emptyChanged=confirmed.length!==this.snapshot.confirmedEmptyPages.length;
      this.pages=next;this.snapshot.blocks=blocks;this.continuityValidatedIds=validated;this.refreshLegacyContinuity();
      const blockedPages=document.blockedPages.filter(page=>!confirmed.includes(page)),complete=this.snapshot.blocks.every(block=>block.status==='complete')&&!blockedPages.length;
      // Filtering old OCR duplicates can leave only validated cached blocks.
      // Settle that zero-request task too, while an active worker/load or a
      // provider error retains ownership of its own phase transition.
      const phase=this.snapshot.phase==='translating'||this.snapshot.phase==='loading'||this.snapshot.phase==='error'?this.snapshot.phase:complete?'complete':this.snapshot.phase==='complete'?'idle':this.snapshot.phase;
      this.emit({blockedPages,confirmedEmptyPages:confirmed,phase});
      try{for(let at=0;at<aliases.length;at+=researchTranslationLimits.batchBlocks){if(!live())return {interrupted:false};await saveResearchTranslationCache(this.options.owner,this.options.paperId,selected.cacheKey,aliases.slice(at,at+researchTranslationLimits.batchBlocks));}if(emptyChanged&&live())await saveResearchTranslationEmptyPages(this.options.owner,this.options.paperId,confirmed);}catch(error){if(live())this.emit({cacheWarning:error instanceof Error?error.message:'补充文字的译文暂未保存。'});}
      return {interrupted:false};
    };
    const pending=run().finally(()=>{if(this.updating===pending)this.updating=null;});this.updating=pending;return pending;
  };
  confirmEmptyPage=async(page:number)=>{if(this.disposed||!this.snapshot.blockedPages.includes(page))return;const confirmed=[...new Set([...this.snapshot.confirmedEmptyPages,page])].sort((a,b)=>a-b);this.emit({confirmedEmptyPages:confirmed,blockedPages:this.snapshot.blockedPages.filter(value=>value!==page)});try{await saveResearchTranslationEmptyPages(this.options.owner,this.options.paperId,confirmed);}catch(error){if(!this.disposed)this.emit({cacheWarning:error instanceof Error?error.message:'无文字页记录未保存。'});}if(!this.disposed&&this.allComplete())this.emit({phase:'complete'});};
  dispose=()=>{this.disposed=true;++this.generation;this.sourceUpdateEpoch++;this.controller?.abort();this.controller=null;this.notifyPreparedBlocks();if(typeof window!=='undefined')window.removeEventListener('transight:translation-cache-deleted',this.onDeleted);};
}
export function createResearchTranslationJob(options:ResearchTranslationJobOptions){return new ResearchTranslationJob(options);}
