"use client";
import {activeLocalWorkspace} from '@/lib/local-data/database';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Sparkles, Settings2, LoaderCircle, Bookmark, BookmarkCheck} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription} from '@/components/ui/sheet';
import {defaultAnalysisSettings, analysisRequestSchema, analysisResultSchema, analysisSettingsSchema, connectionInfoSchema, type ConnectionInfo,type AnalysisSettings, type AnalysisResult, type ReadingCutoff, type TextAnchor} from '@/lib/analysis-types';
import {nearbyContext, nearbyIdentity, nearbyMaterial} from '@/lib/nearby-analysis';
import {readNearbyResponse} from '@/lib/nearby-response';
import {readingLocationLabel,bookLayout} from '@/lib/book-content';
import type {ReaderBook} from '@/lib/sample-book';
import {localReadingFetch,runLocalSummary} from '@/lib/local-assist/reading';
import {localAssistSettingsRequest} from '@/lib/local-assist/transport';
import {readerJSON} from '@/lib/reader-json';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {initialAnalysisMode} from '@/lib/analysis-mode';
import AnalysisEvidence from './analysis-evidence';
import type {FavoriteWordAnalysis} from '@/lib/favorite-types';
import {summaryProgressSchema,waitForSummaryRetry,type SummaryProgress} from '@/lib/summary-progress';
import SummaryTaskProgress from './summary-task-progress';
import PublicAnalysisSources from './public-analysis-sources';
import WebSearchNotice from './web-search-notice';
import BookPreparationStatus from './book-preparation-status';
import CharacterRelationships from './character-relationships';
import PlotConversation from './plot-conversation';
import AIWordDictionary from './ai-word-dictionary';
import AIConnectionSettings from './ai-connection-settings';
import {AI_CONNECTION_CHANGED,AI_CONNECTION_REFRESH,watchAIConnectionRevision,refreshAIConnectionOnConflict} from '@/lib/ai-connection-events';
import {wordLexemeFromAnalysis} from '@/lib/word-lexeme';
import {validPreparation,type BookPreparationProgress} from '@/lib/book-preparation-types';
import {getWorkspaceSession,setWorkspaceSession,workspaceBookRevision} from '@/lib/reading-workspace-session';
type ResponseState={identity:string;result:AnalysisResult|null;busy:boolean;error:string;primary?:string|null;summaryProgress?:SummaryProgress;indexProgress?:BookPreparationProgress};
type PanelSession={response:ResponseState|null;summaryView:'book'|'chapter'|'question'|'depth'};

type Props = {ownerId?:string;accountId?:string;panel: 'word' | 'sentence' | 'summary'; book: ReaderBook; chapter: number; page: number;
  word: string; sentence: string; anchor: TextAnchor | null; onExample: (text: string, anchor: TextAnchor) => void; onOpenExample: () => void; favoriteSentence:boolean; favoriteBusy:boolean; onFavoriteSentence:(meaning?:string)=>void; onWordMeaning:(value:{bookId:string;word:string;anchor:TextAnchor|null;meaning:string;analysis:FavoriteWordAnalysis}|null)=>void; onLocate: (point:ReadingCutoff)=>void};
function readableExplanation(text:string,book:ReaderBook){return text.replace(/\bc(\d+)p(\d+)\b/g,(_,chapter,paragraph)=>readingLocationLabel(book,{chapter:Number(chapter)-1,paragraph:Number(paragraph)-1})).replace(/第\s*(\d+)\s*章\s*·?\s*第\s*(\d+)\s*段/g,(_,chapter,paragraph)=>readingLocationLabel(book,{chapter:Number(chapter)-1,paragraph:Number(paragraph)-1}));}
function AnalysisModule({module,task,book}:{module:AnalysisResult['modules'][number];task:AnalysisResult['task'];book:ReaderBook}) {
  return <section className="analysis-module"><h4>{module.label}</h4>{module.label==='角色关系'?<CharacterRelationships items={module.items} formatText={text=>readableExplanation(text,book)}/>:<ul className={task==='word'&&module.items.some(item=>item.entry)?'dictionary-entries':undefined}>{module.items.map((item, i) => <li key={i}>{item.entry?<div className="dictionary-entry"><div className="dictionary-entry-head"><strong lang="en">{item.entry.headword}</strong>{item.entry.pos&&<span className="dictionary-pos" lang="en">{item.entry.pos}</span>}{item.entry.label&&<span className="dictionary-form-label">{item.entry.label}</span>}</div>{item.entry.gloss&&item.entry.gloss!==item.entry.label&&<p>{item.entry.gloss}</p>}</div>:readableExplanation(item.text,book)}{item.citation && task!=='question' && task!=='depth' && <small>{readableExplanation(item.citation,book)}</small>}</li>)}</ul>}</section>;
}
export default function AnalysisPanel({ownerId,accountId,panel, book, chapter, page, word, sentence, anchor, onExample, onOpenExample,onLocate,favoriteSentence,favoriteBusy,onFavoriteSentence,onWordMeaning}: Props) {
  const jsonRequest=useCallback((url:string,init?:RequestInit)=>localAssistSettingsRequest(url,init,ownerId||activeLocalWorkspace()),[ownerId]);
  const sourceRevision=useMemo(()=>workspaceBookRevision(book),[book]);
  const restored=useMemo(()=>getWorkspaceSession<PanelSession>(ownerId||'guest','english',`analysis:${book.id}`,sourceRevision),[ownerId,book.id,sourceRevision]);
  const [settings, setSettings] = useState<AnalysisSettings>(defaultAnalysisSettings), [draft, setDraft] = useState<AnalysisSettings>(defaultAnalysisSettings);
  const [open, setOpen] = useState(false), [saveBusy, setSaveBusy] = useState(false), [settingsError, setSettingsError] = useState(''), [loaded, setLoaded] = useState(false);
  const [connectionError,setConnectionError]=useState(''),[connectionReload,setConnectionReload]=useState(0);
  const [connection,setConnection]=useState<ConnectionInfo>(()=>connectionInfoSchema.parse({configured:false,model:'deepseek-flash'}));
  const mode=initialAnalysisMode(connection.configured),model=connection.model;
  const [response, setResponse] = useState<ResponseState|null>(()=>restored?.response||null);
  const [connectionNotice,setConnectionNotice]=useState('');
  const [summaryView,setSummaryView]=useState<'book'|'chapter'|'question'|'depth'>(()=>restored?.summaryView||'book');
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
  const visibleModules=result?.modules.filter(module=>result.task!=='word'||!contextLexeme||module.label!=='原形与词性')??[];
  const isWordContextModule=(module:AnalysisResult['modules'][number])=>result?.task==='word'&&['原形与词性','判断依据','使用说明'].includes(module.label);
  const contextModules=visibleModules.filter(isWordContextModule),extensionModules=visibleModules.filter(module=>!isWordContextModule(module));
  const busy = response?.identity === identity && response.busy;
  const error = response?.identity === identity ? response.error : '';
  const primaryPreview=response?.identity===identity&&!result?response.primary:null;
  const summaryProgress=response?.identity===identity?response.summaryProgress||null:null;
  const indexProgress=response?.identity===identity?response.indexProgress||null:null;
  useEffect(()=>{onWordMeaning(result?.task==='word'?{bookId:book.id,word,anchor,meaning:result.primary,analysis:{primary:result.primary,mode:result.mode,model:result.model,...(result.lexeme!==undefined?{lexeme:result.lexeme}:{}),modules:result.modules.map(module=>({label:module.label,items:module.items.map(item=>({text:item.text,...(item.entry?{entry:item.entry}:{})}))}))}}:null);},[result,book.id,word,anchor,onWordMeaning]);
  const cancelAnalysis = useCallback(() => controller.current?.abort(), []);
  const updateConnection=useCallback((info:ConnectionInfo)=>{connectionUpdates.current++;sequence.current++;controller.current?.abort();nearbyResults.current=null;setResponse(null);setConnection(info);setConnectionError('');setLoaded(true);},[setResponse]);
  useEffect(()=>{const changed=(event:Event)=>{const parsed=connectionInfoSchema.safeParse((event as CustomEvent).detail);if(parsed.success)updateConnection(parsed.data);};window.addEventListener(AI_CONNECTION_CHANGED,changed);return()=>window.removeEventListener(AI_CONNECTION_CHANGED,changed);},[updateConnection]);
  useEffect(()=>{const refresh=()=>setConnectionReload(value=>value+1);const stop=watchAIConnectionRevision(accountId,refresh);window.addEventListener(AI_CONNECTION_REFRESH,refresh);return()=>{stop();window.removeEventListener(AI_CONNECTION_REFRESH,refresh);};},[accountId]);
  useEffect(() => {
    const abort = new AbortController(),connectionVersion=connectionUpdates.current;
    setLoaded(false);setConnectionError('');
    void jsonRequest('/api/analysis/settings', {signal: abort.signal}).then(data => {
      if(abort.signal.aborted)return;
      const parsed = analysisSettingsSchema.parse(data.settings), info = connectionInfoSchema.parse(data.connection);
      setSettings(parsed); setDraft(parsed); if(connectionUpdates.current===connectionVersion)setConnection(info);
      setLoaded(true); setSettingsError('');
      if(connectionReload>0)setConnectionNotice('AI 接口已重新读取，可以继续查询。');
    }).catch(e => {if (!abort.signal.aborted&&connectionUpdates.current===connectionVersion) {setConnectionError(readerErrorMessage(e,'AI 服务暂时无法连接，请重试。'));setLoaded(false);}});
    return () => abort.abort();
  }, [jsonRequest,connectionReload]);
  useEffect(()=>{const timer=setTimeout(()=>setResponse(value=>value?.busy&&value.identity!==identity?{...value,busy:false,error:value.indexProgress?'后台检索准备仍会继续，准备完成后可以重新查询。':value.summaryProgress?.background?'后台总结仍会继续，回到相同范围即可查看进度。':JSON.parse(value.identity).task==='summary'?'总结已暂停，已完成的分段笔记会保留。点击“继续总结”接着处理。':'本次分析已取消，请重新解析。'}:value),0);return()=>{clearTimeout(timer);cancelAnalysis();};},[identity,cancelAnalysis]);
  async function pauseSummary(){sequence.current++;controller.current?.abort();setResponse({identity,result:null,busy:false,error:'总结已暂停，已完成的分段笔记保存在本机，可继续。'});}
  const analyze = useCallback(async (initial?:Record<string,unknown>) => {
    if(task==='question'||!loaded||connectionError)return;
    setConnectionNotice('');
    const id = ++sequence.current; controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
    try {
      if(mode==='demo'&&task==='depth')throw new Error('当前环境暂不支持此功能，可打开原创示例体验词句解析和内容总结。');
      const input=analysisRequestSchema.parse({task, bookId: book.id, settings,mode,model,...(connection.revision?{connectionRevision:connection.revision}:{}),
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
  async function saveSettings() {
    setSaveBusy(true); setSettingsError('');
    try {const data = await jsonRequest('/api/analysis/settings', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(draft)}); setSettings(analysisSettingsSchema.parse(data.settings)); setOpen(false);}
    catch (e) {setSettingsError(readerErrorMessage(e,'设置暂时无法保存，请重试。'));}
    finally {setSaveBusy(false);}
  }
  async function toggleCharacters(enabled:boolean){
    const next={...settings,summary:{...settings.summary,characters:enabled}};setSaveBusy(true);setSettingsError('');
    try{const data=await jsonRequest('/api/analysis/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});const saved=analysisSettingsSchema.parse(data.settings);setSettings(saved);setDraft(saved);}
    catch(error){setSettingsError(readerErrorMessage(error,'选项暂时无法保存，请重试。'));}
    finally{setSaveBusy(false);}
  }
  async function toggleSpoilers(enabled:boolean) {
    const previous=settings,next={...settings,spoilerFree:enabled};setSettings(next);setDraft(next);setSaveBusy(true);setSettingsError('');
    try{const data=await jsonRequest('/api/analysis/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});const saved=analysisSettingsSchema.parse(data.settings);setSettings(saved);setDraft(saved);}
    catch(error){setSettings(previous);setDraft(previous);setSettingsError(readerErrorMessage(error,'防剧透选项暂时无法保存，请重试。'));}
    finally{setSaveBusy(false);}
  }
  function exampleSentence() {
    const start=page*3,visible=book.chapters[chapter].paragraphs.slice(start,start+3);
    const index=visible.findIndex(text=>text.length>30&&/[.!?]/.test(text));
    const p=start+Math.max(0,index),text=book.chapters[chapter].paragraphs[p]||'',match=text.match(/^.*?[.!?](?:\s|$)/);
    const value = (match?.[0] || text).trim();
    onExample(value, {start: {chapter, paragraph: p, offset: 0}, end: {chapter, paragraph: p, offset: value.length}});
  }
  function checks(group: 'word' | 'sentence' | 'summary', fields: [string, string][]) {
    return <div className="analysis-checks">{fields.map(([key, label]) => <label key={key}><input type="checkbox" checked={Boolean((draft[group] as Record<string, boolean>)[key])} onChange={e => setDraft(v => ({...v, [group]: {...v[group], [key]: e.target.checked}}))}/>{label}</label>)}</div>;
  }
  return <section className="analysis-section" aria-label={panel === 'word' ? '上下文解析' : panel === 'sentence' ? '短语与句子解析' : '内容梳理'}>
    <div className="analysis-heading"><strong><Sparkles size={16}/>{panel === 'word' ? '上下文词义' : panel === 'sentence' ? '短语与句子解析' : '内容梳理'}</strong><Button variant="ghost" size="icon-sm" aria-label="AI 输出设置" onClick={() => {setDraft(settings); setOpen(true);}}><Settings2 size={17}/></Button></div>
    {connectionError?<div className="analysis-error" role="alert"><p>{connectionError}</p><Button variant="outline" size="sm" onClick={()=>setConnectionReload(value=>value+1)}>重新连接 AI 服务</Button></div>:!loaded&&<p className="analysis-help" role="status">正在连接 AI 服务…</p>}
    {connectionNotice&&<p className="analysis-help" role="status">{connectionNotice}</p>}
    {indexProgress&&<><BookPreparationStatus progress={indexProgress}/><p className="analysis-help">准备完成后会自动继续本次查询。你可以先阅读，或切换到单词和短语与句子。</p></>}
    {panel === 'word' && !anchor && <p className="analysis-help">手动查询没有原文，提供通用词义。点击正文中的词可分析文中含义。</p>}
    {panel === 'sentence' && <>{sentence ? <blockquote className="selected-quote">{sentence}</blockquote> : <p className="analysis-help">在正文中拖选英文短语或句子，再点击解析。</p>}<Button variant="ghost" className="analysis-example" onClick={exampleSentence}>选中当前页首句</Button>
      <p className="analysis-help">这里解释整体含义与用法，语法项目按需显示。人物动机等可在“内容梳理”的“深度解读”中查看。</p></>}
    {panel === 'summary' && <><div className="analysis-mode-choices summary-mode-choices" aria-label="内容梳理功能">{([['book','全局总结'],['chapter','局部总结'],['question','剧情提问'],['depth','深度解读']] as const).map(([id,label])=><button key={id} aria-pressed={summaryView===id} className={`setting-choice ${summaryView===id?'active':''}`} onClick={()=>setSummaryView(id)}>{label}</button>)}</div>
    {task==='summary'&&<div className="analysis-summary-scope"><strong>{summaryScope==='book'?'全局内容总结':'局部内容总结'}</strong><p>{summaryScope==='book'?`整本书正文 · ${sections.length} 个${isPdf?'阅读节':'章节'}`:`${isPdf?'当前阅读节':'当前章节'} · ${currentSection?.title||book.chapters[chapter]?.title}`}</p><label className="summary-character-option"><input type="checkbox" checked={settings.summary.characters} disabled={saveBusy||busy||!loaded} onChange={e=>void toggleCharacters(e.target.checked)}/>附带简短角色关系</label></div>}
    {task==='depth'&&<div className="analysis-context-controls">{sentence&&anchor?<blockquote className="selected-quote">{sentence}</blockquote>:<p className="analysis-help">在正文中拖选一句话，再{task==='depth'?'解读':'提问'}。</p>}<Button variant="ghost" className="analysis-example" onClick={exampleSentence}>选中当前页首句</Button>
      <p className="analysis-help">解读句子的含义与作用，仅在有依据时解释伏笔、动机或情感。</p>
      <label className="spoiler-option"><input type="checkbox" checked={settings.spoilerFree} disabled={saveBusy||busy||!loaded} onChange={e=>void toggleSpoilers(e.target.checked)}/><span>防剧透模式<small>只参考所选句及之前的正文</small></span></label>
      {loaded&&mode==='demo'&&<p className="analysis-help">当前环境仅提供内置示例。</p>}
    </div>}</>}
    {sentence&&anchor&&(panel==='sentence'||task==='question'||task==='depth')&&<Button variant="outline" size="sm" className="sentence-favorite" disabled={favoriteBusy} aria-pressed={favoriteSentence} onClick={()=>onFavoriteSentence(result?.task==='sentence'?result.primary:'')}>{favoriteSentence?<BookmarkCheck size={16}/>:<Bookmark size={16}/>} {favoriteSentence?'已收藏选文':'收藏短语或句子'}</Button>}
    {settingsError&&panel==='summary'&&<p className="analysis-error" role="alert">{settingsError}</p>}
    <PlotConversation key={book.id} ownerId={ownerId} active={task==='question'} book={book} sentence={sentence} anchor={anchor} settings={settings} mode={mode} model={model} providerRevision={connection.revision} ready={loaded} settingsBusy={saveBusy} onExample={exampleSentence} onToggleSpoilers={enabled=>void toggleSpoilers(enabled)} onLocate={onLocate}/>
    {task!=='question'&&<Button className="analysis-run" disabled={busy || !loaded || saveBusy || (panel === 'word' && !word) || (panel === 'sentence' && !sentence) || (task==='depth'&&(!anchor||!sentence)) || (task==='summary'&&(summaryScope==='chapter'?!currentSection:!sections.length))} onClick={() => void analyze()}>
      {busy ? <LoaderCircle className="animate-spin"/> : <Sparkles/>}{busy ? '正在解析…' : panel === 'word' ? (anchor ? '分析文中词义' : '分析通用词义') : panel === 'sentence' ? '解析所选内容' : task==='depth'?'解读所选句':summaryScope==='book'?'生成全局总结':'生成本章总结'}
    </Button>}
    {busy&&task==='summary'&&mode==='deepseek'&&<SummaryTaskProgress progress={summaryProgress} onPause={pauseSummary}/> }
    {task!=='question'&&error && <div className="analysis-error" role="alert"><p>{error}</p>{mode==='demo'?<Button variant="outline" size="sm" onClick={onOpenExample}>打开原创示例</Button>:<Button variant="outline" size="sm" onClick={()=>void analyze()}>{task==='summary'?'继续总结':'重试解析'}</Button>}</div>}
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
    {task!=='question'&&!result && !primaryPreview && !error && mode==='demo'&&<Button variant="outline" size="sm" onClick={onOpenExample}>打开原创示例</Button>}
    <Sheet open={open} onOpenChange={value => {if (!saveBusy) setOpen(value);}}><SheetContent className="overflow-y-auto p-6"><SheetHeader className="p-0"><SheetTitle>AI 输出设置</SheetTitle><SheetDescription>选择你希望看到的解释内容。</SheetDescription></SheetHeader>
      {open&&<AIConnectionSettings ownerId={accountId} onSaved={updateConnection}/>}
      <div className="setting-section"><h3>单词</h3><p className="analysis-help">文中意思始终显示。</p>{checks('word', [['form', '原形与词性'], ['reason', '判断依据'], ['inflections', '单词变形'], ['synonyms', '近义词'], ['antonyms', '反义词']])}<label className="analysis-auto"><input type="checkbox" checked={draft.autoWord} onChange={e => setDraft(v => ({...v, autoWord: e.target.checked}))}/>选词后自动分析</label></div>
      <div className="setting-section"><h3>短语与句子</h3><p className="analysis-help">中文意思始终显示；只输出适用的已勾选项目。</p>{checks('sentence', [['grammar', '语法结构'], ['tense', '时态'], ['clauses', '从句关系'], ['expressions', '重点表达']])}</div>
      <div className="setting-section"><h3>内容梳理</h3><p className="analysis-help">全局和局部总结默认只显示短摘要，角色关系可按需开启。</p>{checks('summary', [['characters', '附带简短角色关系']])}</div>
      <div className="setting-section"><h3>解释详细程度</h3><div className="flex gap-2">{(['concise', 'detailed'] as const).map((id, i) => <button key={id} className={`setting-choice ${draft.detail === id ? 'active' : ''}`} onClick={() => setDraft(v => ({...v, detail: id}))}>{['简洁', '详细'][i]}</button>)}</div></div>
      {settingsError && <p className="analysis-error" role="alert">{settingsError}</p>}<Button disabled={saveBusy || !loaded} onClick={() => void saveSettings()}>{saveBusy ? '保存中…' : '保存输出设置'}</Button>
    </SheetContent></Sheet>
  </section>;
}
