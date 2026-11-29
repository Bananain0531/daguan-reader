"use client";
import {AIConfigurationAction} from './ai-configuration-action';
import {activeLocalWorkspace} from '@/lib/local-data/database';
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Sparkles, LoaderCircle, Bookmark, BookmarkCheck, TextQuote} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {defaultAnalysisSettings, analysisRequestSchema, analysisResultSchema, analysisSettingsSchema, connectionInfoSchema, type ConnectionInfo,type AnalysisSettings, type AnalysisResult, type ReadingCutoff, type TextAnchor} from '@/lib/analysis-types';
import {nearbyContext, nearbyIdentity, nearbyMaterial} from '@/lib/nearby-analysis';
import {readNearbyResponse} from '@/lib/nearby-response';
import {readingLocationLabel,bookLayout} from '@/lib/book-content';
import type {ReaderBook} from '@/lib/sample-book';
import {localReadingFetch,runLocalSummary} from '@/lib/local-assist/reading';
import {localAssistSettingsRequest} from '@/lib/local-assist/transport';
import {readerJSON} from '@/lib/reader-json';
import {readerErrorMessage} from '@/lib/reader-error-message';
import AnalysisEvidence from './analysis-evidence';
import type {FavoriteWordAnalysis} from '@/lib/favorite-types';
import {summaryProgressSchema,waitForSummaryRetry,type SummaryProgress} from '@/lib/summary-progress';
import SummaryTaskProgress from './summary-task-progress';
import PublicAnalysisSources from './public-analysis-sources';
import WebSearchNotice from './web-search-notice';
import BookPreparationStatus from './book-preparation-status';
import CharacterRelationships from './character-relationships';
import {SpoilerOption} from './spoiler-option';
import {DepthExcerpt, excerptLocation} from './question-source';
import PlotConversation from './plot-conversation';
import AIWordDictionary from './ai-word-dictionary';
import AnalysisOutputFilter from './analysis-output-filter';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH,watchAIConnectionRevision,refreshAIConnectionOnConflict} from '@/lib/ai-connection-events';
import {wordLexemeFromAnalysis} from '@/lib/word-lexeme';
import {validPreparation,type BookPreparationProgress} from '@/lib/book-preparation-types';
import {getWorkspaceSession,setWorkspaceSession,workspaceBookRevision} from '@/lib/reading-workspace-session';
type ResponseState={identity:string;result:AnalysisResult|null;busy:boolean;error:string;primary?:string|null;summaryProgress?:SummaryProgress;indexProgress?:BookPreparationProgress};
type PanelSession={response:ResponseState|null;summaryView:'book'|'chapter'|'question'|'depth'};

type Props = {ownerId?:string;panel: 'word' | 'sentence' | 'summary'; book: ReaderBook; chapter: number; page: number; visibleRange?:TextAnchor;
  selectionRequest?:{view:'question'|'depth';id:number}|null;questionSelection?:string;readOnlyPreview?:boolean;onClearSelection:()=>void;word: string; sentence: string; anchor: TextAnchor | null; onExample: (text: string, anchor: TextAnchor) => void; favoriteSentence:boolean; favoriteBusy:boolean; onFavoriteSentence:(meaning?:string)=>void; onWordMeaning:(value:{bookId:string;word:string;anchor:TextAnchor|null;meaning:string;analysis:FavoriteWordAnalysis}|null)=>void; onLocate: (point:ReadingCutoff)=>void};
const bracketedSourceIds=/\s*(?:\[\s*(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?(?:\s*(?:[,，、;；/／~～\-—–]|以及|和|与|及|至)\s*(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?)*\s*\]|（\s*(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?(?:\s*(?:[,，、;；/／~～\-—–]|以及|和|与|及|至)\s*(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?)*\s*）|\(\s*(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?(?:\s*(?:[,，、;；/／~～\-—–]|以及|和|与|及|至)\s*(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?)*\s*\))/gi;
const emptySourceBrackets=/\s*(?:\[\s*[,，、;；:：\-—–/／.~～]*\s*\]|【\s*[,，、;；:：\-—–/／.~～]*\s*】|（\s*[,，、;；:：\-—–/／.~～]*\s*）|\(\s*[,，、;；:：\-—–/／.~～]*\s*\))[ \t]*/g;
function readableExplanation(text:string,book:ReaderBook){return text.replace(bracketedSourceIds,'').replace(/\bc(\d+)-?p(\d+)(?:-?s\d+-?e\d+)?\b/gi,(_,chapter,paragraph)=>readingLocationLabel(book,{chapter:Number(chapter)-1,paragraph:Number(paragraph)-1})).replace(emptySourceBrackets,'').replace(/第\s*(\d+)\s*章\s*·?\s*第\s*(\d+)\s*段/g,(_,chapter,paragraph)=>readingLocationLabel(book,{chapter:Number(chapter)-1,paragraph:Number(paragraph)-1}));}
function AnalysisModule({module,task,book}:{module:AnalysisResult['modules'][number];task:AnalysisResult['task'];book:ReaderBook}) {
  const displayLabel = task === 'sentence' && (module.label === '语法结构' || module.label === '从句关系' || module.label === '时态') ? '语法解析' : module.label;
  return <section className="analysis-module"><h4>{displayLabel}</h4>{module.label==='角色关系'?<CharacterRelationships items={module.items} formatText={text=>readableExplanation(text,book)}/>:<ul className={task==='word'&&module.items.some(item=>item.entry)?'dictionary-entries':undefined}>{module.items.map((item, i) => <li key={i}>{item.entry?<div className="dictionary-entry"><div className="dictionary-entry-head"><strong lang="en">{item.entry.headword}</strong>{item.entry.pos&&<span className="dictionary-pos" lang="en">{item.entry.pos}</span>}{item.entry.label&&<span className="dictionary-form-label">{item.entry.label}</span>}</div>{item.entry.gloss&&item.entry.gloss!==item.entry.label&&<span className="dictionary-entry-gloss">{item.entry.gloss}</span>}</div>:readableExplanation(item.text,book)}{item.citation && task!=='question' && task!=='depth' && <small>{readableExplanation(item.citation,book)}</small>}</li>)}</ul>}</section>;
}
export default function AnalysisPanel({ownerId,panel, book, chapter, page, visibleRange, word, sentence, anchor, onExample,onLocate,favoriteSentence,favoriteBusy,onFavoriteSentence,onWordMeaning,selectionRequest,questionSelection,readOnlyPreview=false,onClearSelection}: Props) {
  const connectionScope=panel==='summary'?'english-chat':'translation';
  const localSettings=useCallback((signal?:AbortSignal,next?:AnalysisSettings)=>localAssistSettingsRequest(ownerId||activeLocalWorkspace(),signal,next,connectionScope),[ownerId,connectionScope]);
  const sourceRevision=useMemo(()=>workspaceBookRevision(book),[book]);
  const restored=useMemo(()=>getWorkspaceSession<PanelSession>(ownerId||'guest','english',`analysis:${book.id}`,sourceRevision),[ownerId,book.id,sourceRevision]);
  const [settings, setSettings] = useState<AnalysisSettings>(defaultAnalysisSettings);
  const [saveBusy, setSaveBusy] = useState(false), [settingsError, setSettingsError] = useState(''), [loaded, setLoaded] = useState(false);
  const [connectionError,setConnectionError]=useState(''),[connectionReload,setConnectionReload]=useState(0);
  const [connection,setConnection]=useState<ConnectionInfo>(()=>connectionInfoSchema.parse({configured:false,model:'deepseek-flash'}));
  const mode: 'deepseek'|'demo'=import.meta.env?.PROD !== true && !connection.configured&&book.id==='leafread-original'?'demo':'deepseek',model=connection.model;
  const [response, setResponse] = useState<ResponseState|null>(()=>restored?.response||null);
  const [connectionNotice,setConnectionNotice]=useState('');
  const [summaryView,setSummaryView]=useState<'book'|'chapter'|'question'|'depth'>(()=>restored?.summaryView||'book');
  const summaryBody=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{summaryBody.current?.scrollTo(0,0);},[panel,summaryView]);
  useEffect(()=>{if(selectionRequest)setSummaryView(selectionRequest.view);},[selectionRequest]);
  const task=panel==='summary'?(summaryView==='question'?'question':summaryView==='depth'?'depth':'summary'):panel;
  const summaryScope=summaryView==='chapter'?'chapter':'book';
  const sections=bookLayout(book).sections,currentSection=sections.find(s=>s.index===chapter),isPdf=/^PDF/i.test(book.format);
  const sequence = useRef(0), controller = useRef<AbortController | null>(null), connectionUpdates=useRef(0);
  const nearbyResults = useRef<{book: ReaderBook; results: Map<string, {time: number; result: AnalysisResult}>} | null>(null);
  const identity = JSON.stringify({bookId: book.id,contentRevision:sourceRevision, position:task==='summary'&&summaryScope==='chapter'?chapter:undefined,panel,task,summaryScope:task==='summary'?summaryScope:undefined,word:task==='word'?word:undefined,sentence:task==='sentence'?sentence:undefined,anchor:task!=='summary'?anchor:null, settings,mode,model,providerRevision:connection.revision});
  const latestSession=useRef<PanelSession>({response:null,summaryView:'book'});
  useEffect(()=>{latestSession.current={response,summaryView};},[response,summaryView]);
  useEffect(()=>{
    const save=()=>{const current=latestSession.current,next=current.response?.busy?{...current,response:{...current.response,busy:false,error:'本次分析已停止，已收到的内容保留，可重试。'}}:current;setWorkspaceSession(ownerId||'guest','english',`analysis:${book.id}`,sourceRevision,next);};
    window.addEventListener('transight:before-mode-leave',save);return()=>{window.removeEventListener('transight:before-mode-leave',save);save();};
  },[ownerId,book.id,sourceRevision]);
  const result = response?.identity === identity ? response.result : null;
  const contextLexeme=result?.task==='word'?wordLexemeFromAnalysis(result,word):null;
  const rawModules = result?.task === 'sentence'
    ? (result.selectionKind === 'phrase'
        ? (() => {
            const usageItems = result.modules
              .filter(m => m.label === '重点表达' || m.label === '语法结构')
              .flatMap(m => m.items);
            return usageItems.length ? [{label: '用法与搭配', items: usageItems}] : [];
          })()
        : (() => {
            const grammarItems = result.modules
              .filter(m => m.label === '语法结构' || m.label === '从句关系' || m.label === '时态' || m.label === '语法解析')
              .flatMap(m => m.items);
            const otherModules = result.modules.filter(m => m.label !== '语法结构' && m.label !== '从句关系' && m.label !== '时态' && m.label !== '语法解析');
            return [...(grammarItems.length ? [{label: '语法解析', items: grammarItems}] : []), ...otherModules];
          })())
    : (result?.modules ?? []);
  const visibleModules=rawModules.filter(module=>{
    if(result?.task!=='word')return true;
    if(contextLexeme&&module.label==='原形与词性')return false;
    if(module.label==='易混淆单词'&&!module.items.some(item=>Boolean(item.entry)))return false;
    return true;
  });
  const isWordContextModule=(module:AnalysisResult['modules'][number])=>result?.task==='word'&&['原形与词性','判断依据','使用说明'].includes(module.label);
  const contextModules=visibleModules.filter(isWordContextModule),extensionModules=visibleModules.filter(module=>!isWordContextModule(module));
  const busy = response?.identity === identity && response.busy;
  const error = response?.identity === identity ? response.error : '';
  const primaryPreview=response?.identity===identity&&!result?response.primary:null;
  const summaryProgress=response?.identity===identity?response.summaryProgress||null:null;
  const indexProgress=response?.identity===identity?response.indexProgress||null:null;
  useEffect(()=>{onWordMeaning(result?.task==='word'?{bookId:book.id,word,anchor,meaning:result.primary,analysis:{primary:result.primary,mode:result.mode,model:result.model,...(result.lexeme!==undefined?{lexeme:result.lexeme}:{}),modules:result.modules.map(module=>({label:module.label,items:module.items.map(item=>({text:item.text,...(item.entry?{entry:item.entry}:{})}))}))}}:null);},[result,book.id,word,anchor,onWordMeaning]);
  const cancelAnalysis = useCallback(() => controller.current?.abort(), []);
  useEffect(()=>{
    const refresh=(event?:Event)=>{const scope=(event as CustomEvent|undefined)?.detail?.scope;if(!scope||scope===connectionScope)setConnectionReload(value=>value+1);};
    const stop=watchAIConnectionRevision(ownerId,refresh);
    window.addEventListener(AI_CONNECTION_CHANGED,refresh);window.addEventListener(AI_CONNECTION_REFRESH,refresh);window.addEventListener('storage',refresh);
    return()=>{stop();window.removeEventListener(AI_CONNECTION_CHANGED,refresh);window.removeEventListener(AI_CONNECTION_REFRESH,refresh);window.removeEventListener('storage',refresh);};
  },[ownerId,connectionScope]);
  useEffect(() => {
    const abort = new AbortController(),connectionVersion=connectionUpdates.current;
    setLoaded(false);setConnectionError('');
    void localSettings(abort.signal).then(data => {
      if(abort.signal.aborted)return;
      const parsed = analysisSettingsSchema.parse(data.settings), info = connectionInfoSchema.parse(data.connection);
      setSettings(parsed); if(connectionUpdates.current===connectionVersion)setConnection(info);
      setLoaded(true); setSettingsError('');
      if(connectionReload>0)setConnectionNotice('AI 接口已重新读取，可以继续查询。');
    }).catch(e => {if (!abort.signal.aborted&&connectionUpdates.current===connectionVersion) {setConnectionError(readerErrorMessage(e,'AI 服务暂时无法连接，请重试。'));setLoaded(false);}});
    return () => abort.abort();
  }, [localSettings,connectionReload]);
  useEffect(()=>{const timer=setTimeout(()=>setResponse(value=>value?.busy&&value.identity!==identity?{...value,busy:false,error:value.indexProgress?'后台检索准备仍会继续，准备完成后可以重新查询。':value.summaryProgress?.background?'后台总结仍会继续，回到相同范围即可查看进度。':JSON.parse(value.identity).task==='summary'?'总结已暂停，已完成的分段笔记会保留。点击“继续总结”接着处理。':'本次分析已取消，请重新解析。'}:value),0);return()=>{clearTimeout(timer);cancelAnalysis();};},[identity,cancelAnalysis]);
  async function pauseSummary(){sequence.current++;controller.current?.abort();setResponse({identity,result:null,busy:false,error:'总结已暂停，已完成的分段笔记保存在本机，可继续。'});}
  const analyze = useCallback(async (initial?:Record<string,unknown>) => {
    if(task==='question'||!loaded||connectionError)return;
    setConnectionNotice('');
    const id = ++sequence.current; controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
    try {
      if(mode==='demo'&&task==='depth')throw new Error('请先在「AI 设置」填写 DeepSeek API Key，再使用深度解读。');
      const requestSettings: AnalysisSettings = task === 'sentence'
        ? {
            ...settings,
            sentence: {
              ...settings.sentence,
              grammar: Boolean(settings.sentence.grammar || settings.sentence.tense || settings.sentence.clauses),
              tense: false,
              clauses: false,
            },
          }
        : settings;
      const input=analysisRequestSchema.parse({task, bookId: book.id, settings: requestSettings,mode,model,...(connection.revision?{connectionRevision:connection.revision}:{}),
        ...(task==='summary'?{summaryScope,...(summaryScope==='chapter'?{chapter}:{})}:task==='depth'?{anchor,depthScope:'auto'}:anchor?{anchor}:{word}),
        ...((task==='word'||task==='sentence')&&anchor?{nearby:nearbyContext(book,anchor,task)}:{})});
      const cacheKey=task==='word'||task==='sentence'?JSON.stringify({providerRevision:connection.revision,nearby:nearbyIdentity(nearbyMaterial(input),input)}):null;
      if(nearbyResults.current?.book!==book)nearbyResults.current={book,results:new Map()};
      const cache=nearbyResults.current.results, cached=cacheKey?cache.get(cacheKey):null;
      if(cached&&Date.now()-cached.time<3600000){setResponse({identity,result:{...cached.result,cached:true},busy:false,error:''});return;}
      setResponse({identity, result: null, busy: true, error: ''});
      void initial;
      const preview=(primary:string|null)=>{if(sequence.current===id&&!abort.signal.aborted)setResponse({identity,result:null,busy:true,error:'',primary});};
      const data=task==='summary'?await runLocalSummary(book,input,{owner:ownerId,signal:abort.signal,onPrimary:preview}):await readNearbyResponse(await localReadingFetch(book,input,{signal:abort.signal},ownerId),preview,abort.signal);
      if(sequence.current!==id||abort.signal.aborted)return;
      const parsed=analysisResultSchema.parse(data.result);
      if(parsed.task!==task)throw new Error('返回的解释与本次查询不一致，请重新解析。');
      if(cacheKey){cache.delete(cacheKey);cache.set(cacheKey,{time:Date.now(),result:parsed});if(cache.size>80)cache.delete(cache.keys().next().value!);}
      setResponse({identity,result:parsed,busy:false,error:''});
    } catch (e) {if(!abort.signal.aborted)refreshAIConnectionOnConflict(e);if (sequence.current === id && !abort.signal.aborted) setResponse({identity, result: null, busy: false, error: readerErrorMessage(e,'分析失败，请重试。')});}
  }, [task,summaryScope,chapter, book, settings, anchor, word, identity,mode,model,connection.revision,setResponse,setConnectionNotice,loaded,connectionError,ownerId]);
  useEffect(() => {
    if (!loaded || !settings.autoWord || panel !== 'word' || !word || !anchor || result || error || busy) return;
    const timer = setTimeout(() => void analyze(), 400); return () => clearTimeout(timer);
  }, [identity, loaded, settings.autoWord, analyze, panel, word, anchor,result,error,busy]);
  async function toggleCharacters(enabled:boolean){
    const next={...settings,summary:{...settings.summary,characters:enabled}};setSaveBusy(true);setSettingsError('');
    try{const data=await localSettings(undefined,next);const saved=analysisSettingsSchema.parse(data.settings);setSettings(saved);}
    catch(error){setSettingsError(readerErrorMessage(error,'选项暂时无法保存，请重试。'));}
    finally{setSaveBusy(false);}
  }
  async function toggleSpoilers(enabled:boolean) {
    const previous=settings,next={...settings,spoilerFree:enabled};setSettings(next);setSaveBusy(true);setSettingsError('');
    try{const data=await localSettings(undefined,next);const saved=analysisSettingsSchema.parse(data.settings);setSettings(saved);}
    catch(error){setSettings(previous);setSettingsError(readerErrorMessage(error,'防剧透选项暂时无法保存，请重试。'));}
    finally{setSaveBusy(false);}
  }
  async function updateOutputFilter(next:AnalysisSettings) {
    const previous=settings;setSettings(next);setSaveBusy(true);setSettingsError('');
    try{const data=await localSettings(undefined,next);const saved=analysisSettingsSchema.parse(data.settings);setSettings(saved);}
    catch(error){setSettings(previous);setSettingsError(readerErrorMessage(error,'筛选选项暂时无法保存，请重试。'));}
    finally{setSaveBusy(false);}
  }
  function exampleSentence() {
    const position=visibleRange?.start||{chapter,paragraph:0,offset:0},p=position.paragraph;
    const original=book.chapters[position.chapter]?.paragraphs[p]||'',end=visibleRange?.end;
    const text=original.slice(position.offset,end?.chapter===position.chapter&&end.paragraph===p?end.offset:undefined),match=text.match(/^.*?[.!?](?:\s|$)/);
    const excerpt=match?.[0]||text,value=excerpt.trim(),offset=position.offset+excerpt.indexOf(value);
    if(value)onExample(value, {start: {chapter:position.chapter, paragraph:p, offset}, end: {chapter:position.chapter, paragraph:p, offset:offset+value.length}});
  }
  if(['summary'].includes(panel))return <section className="analysis-section unified-analysis" aria-label="阅读问答">
    {connectionError&&<p className="analysis-error" role="alert">{connectionError}<AIConfigurationAction error={connectionError}/></p>}
    {settingsError&&<p className="analysis-error" role="alert">{settingsError}</p>}
    <div className="summary-view-body"><PlotConversation key={JSON.stringify([ownerId,book.id,sourceRevision,readOnlyPreview])} ownerId={ownerId} revision={sourceRevision} readOnlyPreview={readOnlyPreview} active book={book} chapter={chapter} sentence={questionSelection||sentence} anchor={anchor} quoteRequest={selectionRequest?.id} selectionIntent={selectionRequest?.view} boundary={visibleRange?.end} onClearSelection={onClearSelection} settings={settings} mode={mode} model={model} providerRevision={connection.revision} ready={loaded} settingsBusy={saveBusy} onToggleSpoilers={enabled=>void toggleSpoilers(enabled)} onLocate={onLocate}/></div>
  </section>;
  const favoriteSelection=sentence&&anchor&&<Button variant={task==='question'||task==='depth'?'ghost':'outline'}
    size={task==='question'||task==='depth'?'icon-sm':'sm'} disabled={favoriteBusy} aria-pressed={favoriteSentence}
    aria-label={favoriteSentence?'已收藏选文':'收藏短语或句子'} title={favoriteSentence?'已收藏选文':'收藏短语或句子'}
    onClick={()=>onFavoriteSentence(result?.task==='sentence'?result.primary:'')}>
    {favoriteSentence?<BookmarkCheck size={16}/>:<Bookmark size={16}/>}
    {task!=='question'&&task!=='depth'&&(favoriteSentence?'已收藏选文':'收藏短语或句子')}
  </Button>;
  return <section className={`analysis-section ${panel === 'word' && !word ? 'is-word-empty' : ''}`} aria-label={panel === 'word' ? '上下文解析' : panel === 'sentence' ? '短语与句子解析' : '内容梳理'}>
    <div className="analysis-heading"><strong><Sparkles size={16}/>{panel === 'word' ? '上下文词义' : panel === 'sentence' ? '短语与句子解析' : '梳理方式'}</strong>{(panel === 'word' || panel === 'sentence') && <AnalysisOutputFilter panel={panel} settings={settings} disabled={!loaded || saveBusy || busy} onChange={next => void updateOutputFilter(next)} />}{task==='question'&&favoriteSelection}</div>
    {panel === 'summary' && <div className="analysis-mode-choices summary-mode-choices" aria-label="内容梳理功能">{([['book','全局总结'],['chapter','局部总结'],['question','剧情提问'],['depth','深度解读']] as const).map(([id,label])=><button key={id} aria-pressed={summaryView===id} className={`setting-choice ${summaryView===id?'active':''}`} onClick={()=>setSummaryView(id)}>{label}</button>)}</div>}
    <div ref={summaryBody} className={panel === 'summary' ? 'summary-view-body' : 'contents'}>
    {connectionError?<div className="analysis-error" role="alert"><p>{connectionError}</p><Button variant="outline" size="sm" onClick={()=>setConnectionReload(value=>value+1)}>重新连接 AI 服务</Button></div>:!loaded&&<p className="analysis-help" role="status">正在连接 AI 服务…</p>}
    {connectionNotice&&<p className="analysis-help" role="status">{connectionNotice}</p>}
    {indexProgress&&<><BookPreparationStatus progress={indexProgress}/><p className="analysis-help">准备完成后继续查询。</p></>}
    {panel === 'word' && word && !anchor && <p className="analysis-help">当前查询通用词义。</p>}
    {panel === 'sentence' && (sentence ? <div className="selected-quote-card"><blockquote className="selected-quote">{sentence}</blockquote>{favoriteSelection&&<div className="selected-quote-actions">{favoriteSelection}</div>}</div> : <div className="assistant-selection-empty"><span className="assistant-selection-empty-icon"><TextQuote size={20}/></span><div className="assistant-selection-empty-copy"><strong>未选中短语或句子</strong><p>在正文中拖选短语或句子，即可查看语境翻译、长难句语法拆解与重点表达。</p></div></div>)}
    {panel === 'summary' && <>
    {task==='summary'&&<div className="analysis-summary-scope"><p>{summaryScope==='book'?`整本书正文 · ${sections.length} 个${isPdf?'阅读节':'章节'}`:`${isPdf?'当前阅读节':'当前章节'} · ${currentSection?.title||book.chapters[chapter]?.title}`}</p><label className="summary-character-option"><input type="checkbox" checked={settings.summary.characters} disabled={saveBusy||busy||!loaded} onChange={e=>void toggleCharacters(e.target.checked)}/>附带简短角色关系</label></div>}
    {task==='depth'&&<><DepthExcerpt text={anchor?sentence:undefined} location={anchor?excerptLocation(book,anchor):undefined} onExample={exampleSentence} actions={favoriteSelection}/>
      {loaded&&mode==='demo'&&<small className="depth-demo-notice">内置示例</small>}
      {loaded&&!connection.configured&&mode==='deepseek'&&!error&&<AIConfigurationAction/>}
    </>}</>}
    {settingsError&&panel==='summary'&&<p className="analysis-error" role="alert">{settingsError}</p>}
    <PlotConversation key={JSON.stringify([ownerId,book.id,sourceRevision,readOnlyPreview])} ownerId={ownerId} revision={sourceRevision} readOnlyPreview={readOnlyPreview} active={task==='question'} book={book} sentence={questionSelection||sentence} anchor={anchor} quoteRequest={selectionRequest?.view==='question'?selectionRequest.id:undefined} boundary={visibleRange?.end} onClearSelection={onClearSelection} settings={settings} mode={mode} model={model} providerRevision={connection.revision} ready={loaded} settingsBusy={saveBusy} onToggleSpoilers={enabled=>void toggleSpoilers(enabled)} onLocate={onLocate}/>
    {task!=='question'&&<div className={task==='depth'?'plot-composer-actions':undefined}>
      {task==='depth'&&<SpoilerOption checked={settings.spoilerFree} disabled={saveBusy||busy||!loaded} onChange={toggleSpoilers}/>}
      <Button className={task==='depth'?undefined:'analysis-run'} disabled={busy || !loaded || saveBusy || (panel === 'word' && !word) || (panel === 'sentence' && !sentence) || (task==='depth'&&(!anchor||!sentence)) || (task==='summary'&&(summaryScope==='chapter'?!currentSection:!sections.length))} onClick={() => void analyze()}>
      {busy ? <LoaderCircle className="animate-spin"/> : <Sparkles/>}{busy ? '正在解析…' : panel === 'word' ? (anchor ? '分析文中词义' : '分析通用词义') : panel === 'sentence' ? '解析所选内容' : task==='depth'?'解读所选句':summaryScope==='book'?'生成全局总结':'生成本章总结'}
    </Button></div>}
    {busy&&task==='summary'&&mode==='deepseek'&&<SummaryTaskProgress progress={summaryProgress} onPause={pauseSummary}/> }
    {task!=='question'&&error && <div className="analysis-error" role="alert"><p>{error}</p><AIConfigurationAction error={error}/>{mode!=='demo'&&<Button variant="outline" size="sm" onClick={()=>void analyze()}>{task==='summary'?'继续总结':'重试解析'}</Button>}</div>}
    {task!=='question'&&primaryPreview&&!result&&<div className="analysis-result analysis-preview" aria-live="polite"><h3>{panel==='word'?'文中的词义':'所选内容的意思'}</h3><p className="analysis-primary">{readableExplanation(primaryPreview,book)}</p><p className="analysis-help" role="status">{panel==='word'?'词义预览 · 正在核对并补齐详情…':'正在补充解析…'}</p></div>}
    {task!=='question'&&result&&<div className="analysis-result" aria-live="polite">
      <h3>{result.title}</h3>
      {result.task==='word'&&settings.word.form&&contextLexeme&&<div className="contextual-word-form"><strong lang="en">{contextLexeme.headword}</strong><span className="dictionary-pos" lang="en">{contextLexeme.pos}</span><small>{anchor?'本句原形与词性':'原形与词性'}</small></div>}
      <p className="analysis-primary">{readableExplanation(result.primary,book)}</p>
      {result.range&&<p className="analysis-citation">{readableExplanation(result.range,book)}</p>}
      {result.contextAnswer&&<section className="analysis-context-answer"><h4>结合前文的理解</h4><p>{readableExplanation(result.contextAnswer,book)}</p></section>}
      {contextModules.map(module=><AnalysisModule key={module.label} module={module} task={result.task} book={book}/>)}
      {result.task==='word'&&<AIWordDictionary lexeme={contextLexeme} mode={result.mode} model={model} providerRevision={connection.revision} selectionIdentity={identity}/>}
      {extensionModules.map(module=><AnalysisModule key={module.label} module={module} task={result.task} book={book}/>)}
    </div>}
    {task!=='question'&&result&&<WebSearchNotice result={result}/>}
    {task!=='question'&&result&&panel==='summary'&&<AnalysisEvidence key={identity} result={result} book={book} anchor={anchor} onLocate={onLocate}/>}
    {task!=='question'&&result&&!(task==='summary'&&summaryScope==='book')&&<PublicAnalysisSources key={`${identity}-public`} result={result}/>}
    </div>
  </section>;
}
