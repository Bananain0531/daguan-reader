import type {ReaderBook} from './sample-book';
import {analysisResultSchema, type AnalysisRequest} from './analysis-types';
import {analyzeDemo} from './analysis-demo';
import {AnalysisError, prepareAnalysisMaterial, bookThroughSelection, type AnalysisMaterial} from './analysis-material';
import {getEmbeddingConfig} from './deepseek-config';
import {resolveAccountAIConfig,assertAIConnectionRevision} from './ai-connection-config';
import {analyzeDeepSeek,type AnalysisResources} from './deepseek-analysis';
import {getAnalysisCache,saveAnalysisCache,getSummaryBlock,saveSummaryBlock} from './analysis-store';
import {getContentIndex,getVectors,saveVectors} from './context-store';
import {retrievePrevious,chooseDepthScope} from './context-retrieval';
import {hashContent} from './content-index';
import {retrieveIndexed,type BookManifest} from './book-index-store';
import {cachedPublicBook,findPublicBook,type PublicBookInfo,type PublicLookupStatus} from './public-book-info';
import {AIQuotaError} from './ai-usage';
import {nearbyIdentity} from './nearby-analysis';
import {plotConversationForRequest,plotRetrievalQuestion} from './plot-conversation';

// The future server-side provider implements this contract. Secrets stay out of the client.
export interface ReadingAnalysisProvider {analyze(material: AnalysisMaterial, request: AnalysisRequest): Promise<unknown>}
const demoProvider: ReadingAnalysisProvider = {async analyze(material, request) {return analyzeDemo(material, request);}};
export type NearbyAnalysisOptions={metrics?:Record<string,number>;preloaded?:{key:string;cached:import('./analysis-types').AnalysisResult|null;config?:Awaited<ReturnType<typeof resolveAccountAIConfig>>};onPrimary?:(text:string|null)=>void;defer?:(work:()=>Promise<void>)=>void};
export async function runNearbyAnalysis(material: AnalysisMaterial, request: AnalysisRequest, owner: string, signal?: AbortSignal, options:NearbyAnalysisOptions={}) {
  if (material.task !== 'word' && material.task !== 'sentence') throw new AnalysisError('请使用词句查询入口。');
  const text = material.selection?.text || request.word || '';
  if (request.task === 'word' && !/^[A-Za-z]+(?:['’\-][A-Za-z]+)*$/.test(text)) throw new AnalysisError('请选中或输入一个英文单词。');
  if (request.task === 'sentence' && !material.selection) throw new AnalysisError('请先选中短语或句子。');
  if (request.mode !== 'deepseek') return analysisResultSchema.parse(await demoProvider.analyze(material, request));
  const metrics=options.metrics,onTiming=(phase:string,ms:number)=>{if(metrics)metrics[phase]=(metrics[phase]||0)+ms;};
  const config = {...(options.preloaded?.config||await resolveAccountAIConfig(owner,request.model)), owner,onTiming,...(options.onPrimary?{onPrimary:options.onPrimary}:{})};
  assertAIConnectionRevision(config,request.connectionRevision);
  let timed=performance.now();
  const key = options.preloaded?.key||await hashContent({...nearbyIdentity(material, request), model: config.model,...(config.provider==='custom'?{providerIdentity:config.cacheIdentity}:{})});
  onTiming('cache_key_ms',performance.now()-timed);timed=performance.now();
  const cached = options.preloaded?options.preloaded.cached:await getAnalysisCache(owner, request.bookId, key);
  onTiming('cache_read_ms',performance.now()-timed);
  if (cached?.task === request.task) return {...cached, cached: true};
  timed=performance.now();
  const result = analysisResultSchema.parse({...await analyzeDeepSeek(material, request, config, signal), provenance: 'original'});
  onTiming('analysis_ms',performance.now()-timed);timed=performance.now();
  const save=async()=>{await saveAnalysisCache(owner,request.bookId,key,result);onTiming('cache_write_ms',performance.now()-timed);};
  if(options.defer){onTiming('cache_deferred',1);options.defer(save);}else await save();
  return result;
}
export type ReadingAnalysisOptions={onPrimary?:(text:string|null)=>void;defer?:(work:()=>Promise<void>)=>void};
function canLookUpPlotBackground(manifest:BookManifest){
  // Short books already provide their full original text. A missing title or
  // generic import label cannot identify a work reliably enough for web search.
  const title=manifest.title.trim(),author=manifest.author.trim();
  return manifest.characters>30000&&manifest.id!=='leafread-original'&&/\p{L}/u.test(title)&&/\p{L}/u.test(author)
    && !/^(?:untitled|unknown|imported(?: book)?|book|document|未命名|未知|导入书籍)(?:[\s_-]*\d+)?(?:\.(?:txt|epub|pdf))?$/i.test(title)
    && !/^(?:unknown(?: author)?|anonymous|未知(?:作者)?|佚名|导入书籍)$/i.test(author);
}
export async function runReadingAnalysis(book: ReaderBook, request: AnalysisRequest, owner:string, signal?:AbortSignal, manifest?:BookManifest, options:ReadingAnalysisOptions={}) {
  // Questions search the owned book in full; deep interpretation can instead
  // use nearby context. Every cache key includes the exact scope and source.
  if(request.task==='question')request={...request,conversation:plotConversationForRequest(request)};
  let material=prepareAnalysisMaterial(book,request);
  if(request.task==='word'||request.task==='sentence')return runNearbyAnalysis(material,request,owner,signal);
  if(request.mode!=='deepseek')return analysisResultSchema.parse(await demoProvider.analyze(material,request));
  const config={...await resolveAccountAIConfig(owner,request.model),owner};
  assertAIConnectionRevision(config,request.connectionRevision);
  const embeddingConfig=config.provider==='custom'?undefined:getEmbeddingConfig(),embedding=embeddingConfig?{...embeddingConfig,owner}:undefined,previous=request.task==='question'||request.task==='depth';
  let publicContext=manifest&&previous&&!request.settings.spoilerFree?await cachedPublicBook(manifest,config):null;
  let searchStatus:PublicLookupStatus|undefined=publicContext?{status:'cached',message:'复用已保存的公开剧情资料，本次未重新联网。'}:undefined;
  const evidenceBook=previous&&request.settings.spoilerFree&&request.anchor?bookThroughSelection(book,request.anchor):book;
  const cacheIdentity={version:request.task==='question'?17:16,model:config.model,...(config.provider==='custom'?{providerIdentity:config.cacheIdentity}:{}),material,word:request.word,settings:request.settings,question:previous?request.question:undefined,
    previousFingerprint:previous?(manifest?.fingerprint||await hashContent(evidenceBook.chapters)):undefined};
  const cacheKey=async(context:PublicBookInfo|null)=>hashContent({...cacheIdentity,publicFingerprint:context?await hashContent(context):undefined,
    embedding:previous&&embedding?{url:embedding.url,model:embedding.model}:undefined,...(request.task==='question'?{conversation:request.conversation}:{})});
  let key=await cacheKey(publicContext);
  const cached=await getAnalysisCache(owner,book.id,key);if(cached?.task===request.task)return {...cached,cached:true};
  if(material.task==='depth'&&material.scope==='auto')material={...material,scope:await chooseDepthScope(material.selection,config,signal)};
  const resources:AnalysisResources={summary:{get:key=>getSummaryBlock(owner,book.id,key),save:(key,payload)=>saveSummaryBlock(owner,book.id,key,payload)}};
  if(request.task==='summary')resources.summaryStep={maxRequests:8,timeBudgetMs:65000};
  // Public work metadata can complement original evidence. Reuse the existing
  // verified-source cache and lease; a first lookup has one short attempt and
  // runs alongside original-book retrieval, never a separate query rewrite.
  const publicLookup=async()=>{
    if(publicContext||!manifest||request.task!=='question'||request.settings.spoilerFree||!canLookUpPlotBackground(manifest))return publicContext;
    try{const found=await findPublicBook(manifest,{...config,background:true},{signal,maxRounds:1,timeoutMs:4000,onStatus:status=>{searchStatus=status;}});return found==='pending'?null:found;}
    catch(error){if(signal?.aborted||error instanceof AIQuotaError||(error instanceof AnalysisError&&error.status===409))throw error;return null;}
  };
  const retrieve=async()=>{
    if((material.task!=='question'&&material.task!=='depth')||(material.scope!=='book'&&material.scope!=='read'))return;
    if(manifest)return retrieveIndexed(owner,manifest,book,request,config,signal);
    const index=await getContentIndex(owner,evidenceBook);
    return retrievePrevious(index,material.selection,plotRetrievalQuestion(request),config,signal,{scope:material.scope,embedding,vectors:{get:(provider,fingerprint)=>getVectors(owner,book.id,provider,fingerprint),save:(provider,value)=>saveVectors(owner,book.id,provider,value)}});
  };
  const [retrieved,foundPublic]=await Promise.all([retrieve(),publicLookup()]);
  if(retrieved)resources.retrieved=retrieved;
  if(foundPublic){resources.publicContext=foundPublic;if(!publicContext){publicContext=foundPublic;key=await cacheKey(publicContext);}}
  // Only the answer request streams text; keyword planning keeps its JSON path.
  const answerConfig=request.task==='question'&&options.onPrimary?{...config,onPrimary:options.onPrimary}:config;
  const result=analysisResultSchema.parse({...await analyzeDeepSeek(material,request,answerConfig,signal,undefined,resources),provenance:'original',...(searchStatus?{webSearch:searchStatus}:{})});
  const save=()=>saveAnalysisCache(owner,book.id,key,result);
  if(options.defer)options.defer(save);else await save();return result;
}
