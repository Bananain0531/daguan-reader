"use client";
import {AIConfigurationAction} from './ai-configuration-action';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {LoaderCircle,Send,Square,Trash2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {excerptLocation,ComposerQuote,chatQuoteLabel,type ChatQuote} from './question-source';
import {ReasoningSelect} from './reasoning-select';
import {ChatHistory,ChatTurnQuoteButton} from './chat-history';
import {ChatInput, keepChatInputFocus} from './chat-input';
import {SpoilerOption} from './spoiler-option';
import {ReadingConversationMenu} from './reading-conversation-menu';
import {activeReadingConversation,addReadingConversation,createReadingConversations,deleteReadingConversation,renameReadingConversation,selectReadingConversation,updateReadingConversation,type ReadingConversations} from '@/lib/reading-conversations';
import {analysisRequestSchema,analysisResultSchema,anchorSchema,pointSchema,type AnalysisSettings,type AnalysisResult,type ReadingCutoff,type TextAnchor} from '@/lib/analysis-types';
import {boundPlotConversation,plotConversationAnswer} from '@/lib/plot-conversation';
import {refreshAIConnectionOnConflict} from '@/lib/ai-connection-events';
import {localReadingFetch,runLocalSummary} from '@/lib/local-assist/reading';
import {normalizeAnalysisReadingBoundary} from '@/lib/analysis-material';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {readNearbyResponse} from '@/lib/nearby-response';
import type {ReaderBook} from '@/lib/sample-book';
import AnalysisEvidence from './analysis-evidence';
import PublicAnalysisSources from './public-analysis-sources';
import {ReadingAnswerActivity,appendReadingActivity,restoreReadingActivity,type ReadingActivityEntry} from './reading-answer-activity';
import type {ProviderActivity} from '@/lib/local-assist/provider-activity';
import {getWorkspaceSession,setWorkspaceSession} from '@/lib/reading-workspace-session';
import {activeLocalWorkspace,localGet,localSet} from '@/lib/local-data/database';
import {registerReaderSaveBarrier} from '@/lib/reader-save-lifecycle';

type Point=TextAnchor['end'];
type Excerpt={quote:string;anchor:TextAnchor;stamp:string};
type Turn={id:number;question:string;quote:string;anchor:TextAnchor|null;chatQuote?:ChatQuote|null;readingBoundary?:Point;summaryScope?:'book'|'chapter';spoilerFree:boolean;status:'pending'|'complete'|'error';result:AnalysisResult|null;preview:string|null;error:string;activity?:ReadingActivityEntry[]};
type Conversation={turns:Turn[];draft:string;source:Excerpt|null;chatQuote?:ChatQuote|null};
type Store=ReadingConversations<Conversation>;
type Props={ownerId?:string;active:boolean;book:ReaderBook;chapter?:number;revision:string;readOnlyPreview:boolean;sentence:string;anchor:TextAnchor|null;quoteRequest?:number;selectionIntent?:'question'|'depth';boundary?:Point;settings:AnalysisSettings;mode:'demo'|'deepseek';model:string;providerRevision?:string;ready:boolean;settingsBusy:boolean;onClearSelection:()=>void;onToggleSpoilers:(enabled:boolean)=>void;onLocate:(point:ReadingCutoff)=>void};
const stopped='本次回答已停止，已收到的内容保留，可重试。';
const singlePlotId=String.raw`c\d+-?p\d+(?:-?(?:s|o)\d+(?:-?e\d+)?)?`;
const plotIdPrefix=String.raw`(?:(?:原文|片段|证据|依据|引文|引用|出处|来源|参见|见)\s*[：:#]?\s*)?`;
const plotIdList=String.raw`${plotIdPrefix}${singlePlotId}(?:\s*(?:[,，、;；/／~～\-—–]|以及|和|与|及|至)\s*${plotIdPrefix}${singlePlotId})*`;
const plotInlineIdRegex=new RegExp(String.raw`\s*(?:\[\s*${plotIdList}\s*\]|（\s*${plotIdList}\s*）|\(\s*${plotIdList}\s*\)|\b${singlePlotId}(?:\s*[,，、;；]\s*${singlePlotId})*\b)[ \t]*`,'gi');
const plotEmptyBracketsRegex=/\s*(?:\[\s*[,，、;；:：\-—–/／.~～]*\s*\]|【\s*[,，、;；:：\-—–/／.~～]*\s*】|（\s*[,，、;；:：\-—–/／.~～]*\s*）|\(\s*[,，、;；:：\-—–/／.~～]*\s*\))[ \t]*/g;
const cleanInlineIds=(text:string)=>text.replace(plotInlineIdRegex,'').replace(plotEmptyBracketsRegex,'').replace(/([。！？；，]) +/g,'$1');
const validChatQuote=(v:unknown):ChatQuote|null=>v&&typeof v==='object'&&(v as ChatQuote).role&&((v as ChatQuote).role==='user'||(v as ChatQuote).role==='assistant')&&typeof (v as ChatQuote).text==='string'&&(v as ChatQuote).text.trim()?{role:(v as ChatQuote).role,text:(v as ChatQuote).text.trim().slice(0,1000)}:null;
const empty=():Conversation=>({turns:[],draft:'',source:null,chatQuote:null});
function restoreData(data:Partial<Conversation>|null|undefined):Conversation{
  const turns=(Array.isArray(data?.turns)?data.turns:[]).slice(-80).filter(turn=>turn&&Number.isInteger(turn.id)&&typeof turn.question==='string'&&
    (anchorSchema.safeParse(turn.anchor).success||pointSchema.safeParse(turn.readingBoundary).success)&&(!turn.result||analysisResultSchema.safeParse(turn.result).success));
  const source=data?.source;
  return {turns:turns.map(turn=>({...turn,chatQuote:validChatQuote(turn.chatQuote),activity:restoreReadingActivity(turn.activity),...(turn.status==='pending'?{status:'error' as const,error:stopped}:{})})),draft:typeof data?.draft==='string'?data.draft.slice(0,400):'',
    source:source&&typeof source.quote==='string'&&anchorSchema.safeParse(source.anchor).success?source:null,
    chatQuote:validChatQuote(data?.chatQuote)};
}
function restoreStore(saved:Store|Partial<Conversation>|undefined):Store{
  if(saved&&'threads' in saved&&Array.isArray(saved.threads)){
    const threads=saved.threads.filter(thread=>thread&&typeof thread.id==='string'&&typeof thread.title==='string').map(thread=>({...thread,data:restoreData(thread.data)}));
    if(threads.length)return {threads,activeId:threads.some(item=>item.id===saved.activeId)?saved.activeId:threads[0].id};
  }
  const old=restoreData(saved as Partial<Conversation>|undefined);
  return createReadingConversations(old,old.turns[0]?.question);
}
function withinBoundary(turn:Turn,end:Point){
  const point=turn.anchor?.end??turn.readingBoundary;
  return !!point&&(point.chapter<end.chapter||point.chapter===end.chapter&&(point.paragraph<end.paragraph||point.paragraph===end.paragraph&&point.offset<=end.offset));
}

export default function PlotConversation({ownerId,active,book,chapter=0,revision,readOnlyPreview,sentence,anchor,quoteRequest,selectionIntent,boundary,settings,mode,model,providerRevision,ready,settingsBusy,onClearSelection,onToggleSpoilers,onLocate}:Props){
  const workspace=ownerId||activeLocalWorkspace(),storageKey=`conversation:plot:${book.id}:${revision}`;
  const initial=useMemo(()=>restoreStore(readOnlyPreview?undefined:getWorkspaceSession<Store|Conversation>(workspace,'english',`plot:${book.id}`,revision)),[workspace,book.id,revision,readOnlyPreview]);
  const [store,setStore]=useState(initial),[historyReady,setHistoryReady]=useState(false),[historyError,setHistoryError]=useState('');
  const latest=useRef(initial),loaded=useRef(false),writes=useRef(Promise.resolve()),requests=useRef(new Map<string,AbortController>());
  const lastQueued=useRef<Store|null>(null);
  const lastQuoteRequest=useRef(0),mounted=useRef(true);
  const thread=activeReadingConversation(store),{turns,draft,source,chatQuote}=thread.data;
  const readingBoundary=useMemo(()=>boundary?normalizeAnalysisReadingBoundary(book,boundary):undefined,[book,boundary]);
  const cutoff=source?.anchor.end??readingBoundary;
  const busy=turns.some(turn=>turn.status==='pending');
  const visibleTurns=turns.filter(turn=>!settings.spoilerFree||turn.spoilerFree&&!!cutoff&&withinBoundary(turn,cutoff));
  const change=useCallback((apply:(snapshot:Store)=>Store)=>{
    const next=apply(latest.current);
    latest.current=next;
    if(mounted.current)setStore(next);
  },[]);
  function edit(id:string,update:(data:Conversation)=>Conversation,firstQuestion?:string){
    change(current=>updateReadingConversation(current,id,update,firstQuestion));
  }
  const persist=useCallback(()=>{
    if(!loaded.current||readOnlyPreview)return Promise.resolve();
    const snapshot=latest.current;
    if(lastQueued.current===snapshot)return writes.current;
    lastQueued.current=snapshot;
    setWorkspaceSession(workspace,'english',`plot:${book.id}`,revision,snapshot);
    const next=writes.current.catch(()=>{}).then(()=>localSet(workspace,storageKey,snapshot)).then(()=>{if(mounted.current)setHistoryError('');});
    writes.current=next;
    void next.catch(()=>{
      if(lastQueued.current===snapshot)lastQueued.current=null;
      if(mounted.current)setHistoryError('本次对话暂未保存在本机，请检查存储空间。');
    });
    return next;
  },[workspace,book.id,revision,storageKey,readOnlyPreview]);
  function saveChange(apply:(snapshot:Store)=>Store){
    change(apply);
    void persist().catch(()=>{});
  }
  useEffect(()=>{
    let live=true;mounted.current=true;
    (async()=>{
      try{
        const saved=readOnlyPreview?undefined:await localGet<Store|Conversation>(workspace,storageKey);
        if(live){const restored=saved?restoreStore(saved):initial;lastQueued.current=restored;change(()=>restored);loaded.current=true;setHistoryReady(true);}
      }catch{if(live)setHistoryError('暂时无法读取本机对话，请检查资料库后重新打开书籍。');}
    })();
    return ()=>{live=false;mounted.current=false;for(const request of requests.current.values())request.abort();requests.current.clear();void persist().catch(()=>{});};
  },[workspace,storageKey,initial,change,readOnlyPreview,persist]);
  useEffect(()=>{
    if(!historyReady||busy)return;
    const timer=setTimeout(()=>{void persist().catch(()=>{});},350);
    return ()=>clearTimeout(timer);
  },[store,historyReady,busy,persist]);
  useEffect(()=>{
    const save=()=>{void persist().catch(()=>{});};
    const abortAll=()=>{for(const request of requests.current.values())request.abort();requests.current.clear();void persist().catch(()=>{});};
    window.addEventListener('pagehide',save);
    window.addEventListener('transight-reader-exiting',abortAll);
    const unregister=registerReaderSaveBarrier(async()=>{for(const request of requests.current.values())request.abort();requests.current.clear();await persist();return true;});
    return ()=>{window.removeEventListener('pagehide',save);window.removeEventListener('transight-reader-exiting',abortAll);unregister();};
  },[persist]);
  useLayoutEffect(()=>{
    if(!historyReady||!quoteRequest||lastQuoteRequest.current===quoteRequest||!sentence||!anchor)return;
    lastQuoteRequest.current=quoteRequest;
    const excerpt={quote:sentence,anchor,stamp:crypto.randomUUID()};
    change(current=>updateReadingConversation(current,current.activeId,data=>({...data,source:excerpt,...(selectionIntent==='depth'?{draft:'请结合上下文，深入解读这段原文的含义与作用。'}:{})})));
  },[quoteRequest,sentence,anchor,historyReady,change,selectionIntent]);
  useEffect(()=>()=>{for(const request of requests.current.values())request.abort();},[settings.spoilerFree,mode,model,providerRevision]);
  function clear(){
    requests.current.get(thread.id)?.abort();
    saveChange(current=>updateReadingConversation(current,thread.id,empty));onClearSelection();
  }
  function attachChatQuote(quote:ChatQuote){
    edit(thread.id,data=>({...data,chatQuote:quote}));
    setTimeout(()=>document.getElementById('plot-question')?.focus(),0);
  }
  async function send(retry?:Turn,shortcut?:'book'|'chapter'){
    const threadId=thread.id;
    if(requests.current.has(threadId)||!ready||!historyReady||settingsBusy||mode!=='deepseek')return;
    const summaryScope=retry?.summaryScope??shortcut;
    const question=(retry?.question??(shortcut==='book'?'请总结全书的主要内容。':shortcut==='chapter'?`请总结当前章节：${book.chapters[chapter]?.title||'当前章节'}。`:draft)).trim();
    const attached=summaryScope?null:retry?(retry.anchor?{quote:retry.quote,anchor:retry.anchor}:null):source;
    const attachedChat=summaryScope?null:retry?(retry.chatQuote??null):(chatQuote??null);
    // A saved retry can predate a book re-import. Repair only progress, never
    // a quoted anchor, and keep valid earlier retry boundaries unchanged.
    const progress=retry?.readingBoundary?normalizeAnalysisReadingBoundary(book,retry.readingBoundary):readingBoundary;
    const end=attached?.anchor.end??progress;
    if(!question||!end)return;
    const previous=retry?turns.slice(0,turns.findIndex(turn=>turn.id===retry.id)):turns;
    const conversation=boundPlotConversation(previous.filter(turn=>turn.status==='complete'&&turn.result&&(!settings.spoilerFree||turn.spoilerFree&&withinBoundary(turn,end))).flatMap(turn=>[
      {role:'user' as const,content:[turn.question,turn.chatQuote?`当时引用的${turn.chatQuote.role==='user'?'提问':'回答'}：${turn.chatQuote.text}`:'',turn.quote?`当时引用的原文：${turn.quote}`:''].filter(Boolean).join('\n')},
      {role:'assistant' as const,content:plotConversationAnswer(turn.result!)},
    ]));
    const id=retry?.id??Math.max(0,...turns.map(turn=>turn.id))+1;
    const turn:Turn={id,question,quote:attached?.quote||'',anchor:attached?.anchor??null,chatQuote:attachedChat,readingBoundary:end,summaryScope,spoilerFree:settings.spoilerFree,status:'pending',result:null,preview:null,error:''};
    const abort=new AbortController();
    requests.current.set(threadId,abort);
    saveChange(current=>updateReadingConversation(current,threadId,data=>({...data,draft:retry||shortcut?data.draft:'',chatQuote:retry||shortcut?data.chatQuote:null,turns:retry?data.turns.map(old=>old.id===id?turn:old):[...data.turns,turn].slice(-80)}),question));
    const originalStamp=source?.stamp;
    const patch=(fields:Partial<Turn>,completed=false)=>{
      if(requests.current.get(threadId)!==abort||!mounted.current)return;
      edit(threadId,data=>({...data,source:completed&&!retry&&!summaryScope&&data.source?.stamp===originalStamp?null:data.source,
        turns:data.turns.map(old=>old.id===id?{...old,...fields}:old)}));
      if(!readOnlyPreview)setWorkspaceSession(workspace,'english',`plot:${book.id}`,revision,latest.current);
      if(fields.status==='complete'||fields.status==='error')void persist().catch(()=>{});
    };
    let timedOut=false;
    // Question answering can read several batches before composing an answer.
    // Each provider call owns its timeout; a healthy batch sequence has no UI total limit.
    const timer=summaryScope?setTimeout(()=>{timedOut=true;abort.abort();},600000):undefined;
    let activity:ReadingActivityEntry[]=[];
    const onActivity=(event:ProviderActivity)=>{if(abort.signal.aborted)return;activity=appendReadingActivity(activity,event);patch({activity});};
    const modelQuestion=attachedChat?`【引用此前${attachedChat.role==='user'?'我的提问':'AI的回答'}】：“${attachedChat.text.slice(0,800)}”\n追问：${question}`.slice(0,2000):question;
    try{
      const input=analysisRequestSchema.parse({task:summaryScope?'summary':'question',bookId:book.id,settings,mode,model,
        ...(providerRevision?{connectionRevision:providerRevision}:{}),...(summaryScope?{summaryScope,chapter:end.chapter,...(settings.spoilerFree?{summaryBoundary:end}:{})}:{...(attached?{anchor:attached.anchor}:{readingBoundary:end}),question:modelQuestion,conversation})});
      const data=summaryScope?await runLocalSummary(book,input,{owner:ownerId,signal:abort.signal,onPrimary:primary=>patch({preview:primary}),onProgress:progress=>patch({preview:`正在整理 ${progress.completed} / ${progress.total}…`})}):await readNearbyResponse(await localReadingFetch(book,input,{signal:abort.signal},ownerId,onActivity),primary=>patch({preview:primary}),abort.signal);
      if(abort.signal.aborted)throw new DOMException('已停止','AbortError');
      const result=analysisResultSchema.parse(data.result);
      if(result.task!==(summaryScope?'summary':'question'))throw new Error('返回内容与本次问题不一致，请重试。');
      patch({status:'complete',result,preview:null,error:''},true);
    }catch(error){
      if(!abort.signal.aborted)refreshAIConnectionOnConflict(error);
      patch({status:'error',error:timedOut?'本次回答超时，可以重试。':abort.signal.aborted?stopped:readerErrorMessage(error,'回答暂时未完成，请重试。')});
    }finally{clearTimeout(timer);if(requests.current.get(threadId)===abort)requests.current.delete(threadId);}
  }
  if(!active)return null;
  return <section className="plot-conversation" aria-label="剧情多轮对话">
    <div className="conversation-reading-area">
    <div className="chat-thread-heading">{historyReady&&<ReadingConversationMenu conversations={store} getPreview={data=>{const visible=data.turns.filter(turn=>!settings.spoilerFree||turn.spoilerFree&&!!readingBoundary&&withinBoundary(turn,readingBoundary));return data.draft||visible.at(-1)?.question||'';}}
      onCreate={()=>{onClearSelection();saveChange(value=>addReadingConversation(value,empty()));}}
      onSelect={id=>{onClearSelection();saveChange(value=>selectReadingConversation(value,id));}}
      onRename={(id,title)=>saveChange(value=>renameReadingConversation(value,id,title))}
      onDelete={id=>{requests.current.get(id)?.abort();if(id===thread.id)onClearSelection();saveChange(value=>deleteReadingConversation(value,id,empty));}}/>}
    {turns.length>0&&<div className="plot-conversation-toolbar"><Button variant="ghost" size="sm" onClick={clear} title="清空这段对话" aria-label="清空剧情对话"><Trash2 size={14}/></Button></div>}</div>
    {historyError&&<p className="analysis-error" role="alert">{historyError}</p>}

    <ChatHistory key={thread.id} label="本次剧情对话" onQuote={attachChatQuote}>
      {visibleTurns.length<turns.length&&<p className="plot-session-note">防剧透已隐藏可能涉及后文的对话。</p>}
      {!visibleTurns.length&&<p className="chat-history-empty">想聊聊书里的哪一段？</p>}
      {visibleTurns.map(turn=><article key={turn.id} className="plot-turn">
      <div className="plot-message plot-message-user"><div className="plot-message-head"><span className="plot-message-label">我</span><ChatTurnQuoteButton role="user" text={turn.question} onQuote={attachChatQuote} disabled={busy}/></div><p>{turn.question}</p>{turn.chatQuote&&<details className="plot-turn-quote"><summary>{chatQuoteLabel(turn.chatQuote)}</summary><blockquote>{turn.chatQuote.text}</blockquote></details>}{turn.quote&&turn.anchor&&<details className="plot-turn-quote"><summary>引用原文</summary><blockquote>{turn.quote}</blockquote></details>}</div>
      <div className="plot-message plot-message-assistant"><div className="plot-message-head"><span className="plot-message-label">阅读助手</span>{turn.result&&<ChatTurnQuoteButton role="assistant" text={[cleanInlineIds(turn.result.primary),...turn.result.modules.flatMap(m=>m.items.map(i=>cleanInlineIds(i.text)))].filter(Boolean).join('\n')} onQuote={attachChatQuote} disabled={busy}/>}</div>
        <ReadingAnswerActivity entries={turn.activity} pending={turn.status==='pending'} outcome={turn.status==='error'?(turn.error===stopped?'cancelled':'failed'):undefined}/>
        {turn.result?<><p>{cleanInlineIds(turn.result.primary)}</p>{turn.result.modules.map(module=><div key={module.label}><strong>{module.label}</strong>{module.items.map((item,itemIndex)=><p key={itemIndex}>{cleanInlineIds(item.text)}</p>)}</div>)}<AnalysisEvidence result={turn.result} book={book} anchor={turn.anchor} onLocate={onLocate}/><PublicAnalysisSources result={turn.result}/></>:turn.status==='pending'?<>{turn.preview&&<p>{cleanInlineIds(turn.preview)}</p>}{!turn.activity?.length&&<span className="plot-answer-status" role="status"><LoaderCircle size={14} className="animate-spin"/>{turn.preview?'正在回答…':'正在查找相关内容…'}</span>}</>:<>{turn.preview&&<p>{cleanInlineIds(turn.preview)}</p>}<p className="analysis-error" role="alert">{turn.error}</p>{turn.error && <AIConfigurationAction error={turn.error}/> }{turn.id===turns[turns.length-1]?.id&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>void send(turn)}>重试回答</Button>}</>}
      </div>
    </article>)}
    </ChatHistory>
    </div>
    <div className="conversation-shortcuts"><button type="button" disabled={busy||!ready||!historyReady||mode!=='deepseek'} onClick={()=>void send(undefined,'book')}>全书总结</button><button type="button" disabled={busy||!ready||!historyReady||mode!=='deepseek'} title={book.chapters[chapter]?.title} onClick={()=>void send(undefined,'chapter')}>章节总结</button></div>
    <form className="plot-composer" onPointerDown={keepChatInputFocus} onSubmit={event=>{event.preventDefault();void send();}}>
      <label className="sr-only" htmlFor="plot-question">{turns.length?'继续追问':'想了解什么？'}</label>
      <ChatInput context={(source||sentence&&anchor||chatQuote)?(<>
        {(source||sentence&&anchor)&&<ComposerQuote attached={source && {text:source.quote,location:excerptLocation(book,source.anchor),onLocate:()=>onLocate(source.anchor.start),
        onClear:()=>{edit(thread.id,data=>({...data,source:null}));onClearSelection();}}}
        candidate={sentence&&anchor&&(!source||JSON.stringify(source.anchor)!==JSON.stringify(anchor))?{text:sentence,location:excerptLocation(book,anchor),
          attachLabel:source?'更换引用':'引用当前选文',onAttach:()=>{const excerpt={quote:sentence,anchor,stamp:crypto.randomUUID()};edit(thread.id,data=>({...data,source:excerpt}));}}:null}
        disabled={!historyReady} onDismiss={onClearSelection}/>}
        {chatQuote&&<ComposerQuote attached={{text:chatQuote.text,location:chatQuoteLabel(chatQuote),clearLabel:'移除对话引用',onClear:()=>edit(thread.id,data=>({...data,chatQuote:null}))}} disabled={!historyReady}/>}
      </>):null} id="plot-question" maxLength={400} value={draft} disabled={!historyReady}
        onChange={value=>edit(thread.id,data=>({...data,draft:value}))} onDesktopEnter={()=>void send()}/>
      <div className="plot-composer-actions"><SpoilerOption checked={settings.spoilerFree} disabled={settingsBusy||busy||!ready} onChange={onToggleSpoilers} scope={source?'只参考所选句及之前的正文':'只参考当前页及之前的正文'}/><ReasoningSelect scope="english-chat" disabled={busy}/>{busy?<Button type="button" variant="outline" size="sm" onClick={event=>{event.preventDefault();requests.current.get(thread.id)?.abort();}}><Square size={13}/>停止</Button>:<Button type="submit" size="sm" aria-label={turns.length?'发送追问':'发送问题'} disabled={!ready||!historyReady||settingsBusy||!cutoff||!draft.trim()||mode!=='deepseek'}><Send size={14}/><span>发送<span className="chat-send-context">{turns.length?'追问':'问题'}</span></span></Button>}</div>
    </form>
    {mode==='demo'&&<p className="analysis-help">当前环境未连接 AI，连接后即可连续提问。</p>}
  </section>;
}
