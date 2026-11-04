"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import {LoaderCircle,Send,Square,Trash2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {analysisRequestSchema,analysisResultSchema,type AnalysisRequest,type AnalysisResult,type AnalysisSettings,type TextAnchor,type ReadingCutoff} from '@/lib/analysis-types';
import {boundPlotConversation,plotConversationAnswer} from '@/lib/plot-conversation';
import {refreshAIConnectionOnConflict} from '@/lib/ai-connection-events';
import {localReadingFetch} from '@/lib/local-assist/reading';
import {readerJSON} from '@/lib/reader-json';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {readNearbyResponse} from '@/lib/nearby-response';
import {waitForSummaryRetry} from '@/lib/summary-progress';
import {validPreparation} from '@/lib/book-preparation-types';
import type {ReaderBook} from '@/lib/sample-book';
import AnalysisEvidence from './analysis-evidence';
import PublicAnalysisSources from './public-analysis-sources';
import {getWorkspaceSession,setWorkspaceSession,workspaceBookRevision} from '@/lib/reading-workspace-session';
import {activeLocalWorkspace,localGet,localSet} from '@/lib/local-data/database';

type Turn={id:number;question:string;quote:string;anchor:TextAnchor;spoilerFree:boolean;status:'pending'|'complete'|'error';result:AnalysisResult|null;preview:string|null;error:string};
type Props={ownerId?:string;active:boolean;book:ReaderBook;sentence:string;anchor:TextAnchor|null;settings:AnalysisSettings;mode:'demo'|'deepseek';model:string;providerRevision?:string;ready:boolean;settingsBusy:boolean;onExample:()=>void;onToggleSpoilers:(enabled:boolean)=>void;onLocate:(point:ReadingCutoff)=>void};
type PlotSession={turns:Turn[];draft:string};

// Source-scoped conversations are durable local data and never sent to storage APIs.
export default function PlotConversation({ownerId,active,book,sentence,anchor,settings,mode,model,providerRevision,ready,settingsBusy,onExample,onToggleSpoilers,onLocate}:Props){
  const revision=useMemo(()=>workspaceBookRevision(book),[book]);
  const restored=useMemo(()=>getWorkspaceSession<PlotSession>(ownerId||'guest','english',`plot:${book.id}`,revision),[ownerId,book.id,revision]);
  const [turns,setTurns]=useState<Turn[]>(()=>restored?.turns||[]),[draft,setDraft]=useState(()=>restored?.draft||''),[status,setStatus]=useState('');
  const cancelReason=useRef('');
  const controller=useRef<AbortController|null>(null),sequence=useRef(0),turnId=useRef(Math.max(0,...(restored?.turns||[]).map(turn=>turn.id))),list=useRef<HTMLDivElement>(null);
  const latest=useRef<PlotSession>({turns:[],draft:''});
  const workspace=ownerId||activeLocalWorkspace(),storageKey=`conversation:plot:${book.id}:${revision}`;
  const [historyReady,setHistoryReady]=useState(false),[historyError,setHistoryError]=useState('');
  const loadedKey=useRef('');
  const persistedTurns=(values:Turn[])=>values.slice(-80).map(turn=>turn.status==='pending'?{...turn,status:'error' as const,error:'本次回答已停止，已收到的内容保留，可重试。'}:turn);
  useEffect(()=>{let live=true;loadedKey.current='';setHistoryReady(false);setHistoryError('');void localGet<PlotSession>(workspace,storageKey).then(saved=>{
    if(!live)return;
    const valid=saved&&Array.isArray(saved.turns)?saved.turns.slice(-80).filter(turn=>turn&&Number.isInteger(turn.id)&&typeof turn.question==='string'&&typeof turn.quote==='string'&&turn.anchor?.start&&turn.anchor?.end&&(!turn.result||analysisResultSchema.safeParse(turn.result).success)):restored?.turns||[];
    setTurns(persistedTurns(valid));setDraft(typeof saved?.draft==='string'?saved.draft.slice(0,400):restored?.draft||'');turnId.current=Math.max(0,...valid.map(turn=>turn.id));loadedKey.current=storageKey;setHistoryReady(true);
  }).catch(()=>{if(live){loadedKey.current=storageKey;setHistoryReady(true);setHistoryError('历史对话暂未读取，已有本机资料仍保留。');}});return()=>{live=false;loadedKey.current='';};},[workspace,storageKey]);
  useEffect(()=>{if(!historyReady||loadedKey.current!==storageKey)return;const timer=setTimeout(()=>{void localSet(workspace,storageKey,{turns:persistedTurns(turns),draft}).then(()=>setHistoryError('')).catch(()=>setHistoryError('本次对话暂未保存在本机，请检查存储空间。'));},250);return()=>clearTimeout(timer);},[workspace,storageKey,historyReady,turns,draft]);
  useEffect(()=>{latest.current={turns,draft};},[turns,draft]);
  useEffect(()=>{const save=()=>{const value=latest.current,snapshot={draft:value.draft,turns:persistedTurns(value.turns)};setWorkspaceSession(workspace,'english',`plot:${book.id}`,revision,snapshot);if(loadedKey.current===storageKey)void localSet(workspace,storageKey,snapshot).catch(()=>{});};const leave=()=>{save();cancel();};window.addEventListener('pagehide',save);window.addEventListener('transight:before-mode-leave',leave);return()=>{window.removeEventListener('pagehide',save);window.removeEventListener('transight:before-mode-leave',leave);save();};},[workspace,book.id,revision,storageKey]);
  const busy=turns.some(turn=>turn.status==='pending');
  useEffect(()=>()=>{sequence.current++;controller.current?.abort();},[]);
  useEffect(()=>{if(controller.current){cancelReason.current='提问设置已更改，本次回答已停止，可以重试。';controller.current.abort();}},[settings.spoilerFree,mode,model,providerRevision]);
  useEffect(()=>{if(active&&list.current)list.current.scrollTop=list.current.scrollHeight;},[turns,status,active]);
  const lastSource=turns[turns.length-1],source=sentence&&anchor?{quote:sentence,anchor}:lastSource?{quote:lastSource.quote,anchor:lastSource.anchor}:null;
  const withinSource=(turn:Turn,target:TextAnchor)=>{const a=turn.anchor.end,b=target.end;return a.chapter<b.chapter||(a.chapter===b.chapter&&(a.paragraph<b.paragraph||(a.paragraph===b.paragraph&&a.offset<=b.offset)));};
  const visibleTurns=turns.filter(turn=>!settings.spoilerFree||(turn.spoilerFree&&!!source&&withinSource(turn,source.anchor)));
  function cancel(){sequence.current++;controller.current?.abort();controller.current=null;setStatus('');setTurns(current=>current.map(turn=>turn.status==='pending'?{...turn,status:'error',error:'本次回答已停止，已收到的内容保留，可重试。'}:turn));}
  function clear(){cancel();setTurns([]);setDraft('');}
  async function send(retry?:Turn){
    if(controller.current||!ready||!historyReady||settingsBusy||mode!=='deepseek')return;
    const question=(retry?.question||draft).trim(),selected=retry?{quote:retry.quote,anchor:retry.anchor}:source;
    if(!question||!selected)return;
    const previous=retry?turns.slice(0,turns.findIndex(turn=>turn.id===retry.id)):turns;
    const conversation=boundPlotConversation(previous.filter(turn=>turn.status==='complete'&&turn.result&&(!settings.spoilerFree||(turn.spoilerFree&&withinSource(turn,selected.anchor)))).flatMap(turn=>[
      {role:'user' as const,content:turn.question},{role:'assistant' as const,content:plotConversationAnswer(turn.result!)}
    ]));
    const id=retry?.id??++turnId.current,run=++sequence.current,abort=new AbortController();controller.current=abort;cancelReason.current='';
    const turn:Turn={id,question,quote:selected.quote,anchor:selected.anchor,spoilerFree:settings.spoilerFree,status:'pending',result:null,preview:null,error:''};
    setTurns(current=>retry?current.map(value=>value.id===id?turn:value):[...current,turn]);
    if(!retry)setDraft('');setStatus('正在查找相关内容…');
    const update=(patch:Partial<Turn>)=>{if(sequence.current===run)setTurns(current=>current.map(value=>value.id===id?{...value,...patch}:value));};
    let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;abort.abort();},90000);
    try{
      const input:AnalysisRequest=analysisRequestSchema.parse({task:'question',bookId:book.id,settings,mode,model,...(providerRevision?{connectionRevision:providerRevision}:{}),anchor:selected.anchor,question,conversation});
      const response=await localReadingFetch(book,input,{signal:abort.signal},ownerId);
      const data=await readNearbyResponse(response,primary=>{update({preview:primary});if(sequence.current===run&&primary)setStatus('正在回答…');},abort.signal);
      if(sequence.current!==run||abort.signal.aborted)return;
      const result=analysisResultSchema.parse(data.result);
      if(result.task!=='question')throw new Error('返回内容与本次问题不一致，请重试。');
      update({status:'complete',result,preview:null,error:''});
    }catch(error){if(!abort.signal.aborted)refreshAIConnectionOnConflict(error);if(sequence.current===run)update({status:'error',error:timedOut?'这次回答等待较久，请重试；前面的对话仍保留。':cancelReason.current||readerErrorMessage(error,'回答暂时未完成，请重试。')});}
    finally{clearTimeout(timeout);if(sequence.current===run){controller.current=null;setStatus('');}}
  }
  if(!active)return null;
  return <section className="plot-conversation" aria-label="剧情多轮对话">
    <div className="plot-conversation-toolbar"><span>剧情对话</span>{turns.length>0&&<Button variant="ghost" size="sm" onClick={clear} aria-label="清空剧情对话"><Trash2 size={14}/>清空</Button>}</div>
    <p className="plot-session-note">对话保存在本机，按书籍和原文版本分别记录。</p>{historyError&&<p className="analysis-error" role="alert">{historyError}</p>}
    {source?<details className="plot-selected-source"><summary>围绕选句提问</summary><blockquote className="selected-quote">{source.quote}</blockquote></details>:<div className="plot-empty-selection"><p>在正文中选中一句话，即可开始提问。</p><Button variant="ghost" size="sm" onClick={onExample}>选中当前页首句</Button></div>}
    <label className="spoiler-option"><input type="checkbox" checked={settings.spoilerFree} disabled={settingsBusy||busy||!ready} onChange={event=>onToggleSpoilers(event.target.checked)}/><span>防剧透模式<small>只参考所选句及之前的正文</small></span></label>
    {visibleTurns.length<turns.length&&<p className="plot-session-note">防剧透已隐藏可能涉及后文的对话。</p>}
    {visibleTurns.length>0&&<div ref={list} className="plot-messages" role="log" aria-label="本次剧情对话" aria-live="polite" aria-relevant="additions text">{visibleTurns.map(turn=><article key={turn.id} className="plot-turn">
      <div className="plot-message plot-message-user"><span className="plot-message-label">我</span><p>{turn.question}</p></div>
      <div className="plot-message plot-message-assistant"><span className="plot-message-label">阅读助手</span>
        {turn.result?<><p>{turn.result.primary}</p>{turn.result.modules.map(module=><div key={module.label}><strong>{module.label}</strong>{module.items.map((item,itemIndex)=><p key={itemIndex}>{item.text}</p>)}</div>)}<AnalysisEvidence result={turn.result} book={book} anchor={turn.anchor} onLocate={onLocate}/><PublicAnalysisSources result={turn.result}/></>:turn.status==='pending'?<>{turn.preview&&<p>{turn.preview}</p>}<span className="plot-answer-status" role="status"><LoaderCircle size={14} className="animate-spin"/>{status||'正在回答…'}</span></>:<>{turn.preview&&<p>{turn.preview}</p>}<p className="analysis-error" role="alert">{turn.error}</p>{turn.id===turns[turns.length-1]?.id&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>void send(turn)}>重试回答</Button>}</>}
      </div>
    </article>)}</div>}
    <form className="plot-composer" onSubmit={event=>{event.preventDefault();void send();}}>
      <label htmlFor="plot-question">{turns.length?'继续追问':'想了解什么？'}</label>
      <textarea id="plot-question" maxLength={400} rows={3} value={draft} onChange={event=>setDraft(event.target.value)} placeholder={turns.length?'例如：那他为什么要这样做？':'例如：他为什么感到不安？'} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void send();}}}/>
      <div className="plot-composer-actions"><small>Enter 发送 · Shift+Enter 换行</small>{busy?<Button type="button" variant="outline" size="sm" onClick={cancel}><Square size={13}/>停止</Button>:<Button type="submit" size="sm" disabled={!ready||settingsBusy||!source||!draft.trim()||mode!=='deepseek'}><Send size={14}/>{turns.length?'发送追问':'发送问题'}</Button>}</div>
    </form>
    {mode==='demo'&&<p className="analysis-help">当前环境未连接 AI，连接后即可连续提问。</p>}
  </section>;
}
