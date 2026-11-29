'use client';
import {AIConfigurationAction} from './ai-configuration-action';
import {useCallback,useEffect,useRef,useState} from 'react';
import {BookOpen,LoaderCircle,NotebookPen,Search,Square} from 'lucide-react';
import type {ReaderBook} from '@/lib/sample-book';
import type {ChineseRange} from '@/lib/chinese-types';
import type {ChineseLexicalResult} from '@/lib/chinese-lexical';
import {lookupChineseLexical,chineseLexicalNote} from '@/lib/chinese-lexical-client';
import {AI_CONNECTION_CHANGED,watchAIConnectionRevision} from '@/lib/ai-connection-events';
import './chinese-lexical-panel.css';

type Props={owner:string;book:ReaderBook;selected:ChineseRange|null;onSave:(text:string,range:ChineseRange)=>void};
const kindLabels={character:'汉字',word:'词语',idiom:'成语'};
export default function ChineseLexicalPanel({owner,book,selected,onSave}:Props){
  const [term,setTerm]=useState(''),[result,setResult]=useState<ChineseLexicalResult|null>(null),[resultRange,setResultRange]=useState<ChineseRange|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[primary,setPrimary]=useState<string|null>(null);
  const controller=useRef<AbortController|null>(null),sequence=useRef(0);
  const cancel=useCallback(()=>{sequence.current++;controller.current?.abort();controller.current=null;setBusy(false);setPrimary(null);},[]);
  useEffect(()=>{setTerm('');setResult(null);setResultRange(null);setError('');cancel();return()=>{sequence.current++;controller.current?.abort();};},[owner,book.id,cancel]);
  const selectedKey=selected?JSON.stringify(selected):'';
  useEffect(()=>{
    const text=selected?.text.trim()||'';
    if(text){cancel();setTerm(text.length<=40&&/\p{Script=Han}/u.test(text)?text:'');setResult(null);setResultRange(null);setError('');}
  },[selectedKey,cancel]); // Selection objects may be recreated while reading.
  useEffect(()=>{
    const changed=()=>{cancel();setError('AI 接口已更新，可以重新查询。');};
    const stop=watchAIConnectionRevision(owner,changed);window.addEventListener(AI_CONNECTION_CHANGED,changed);
    return()=>{stop();window.removeEventListener(AI_CONNECTION_CHANGED,changed);};
  },[owner,cancel]);
  async function lookup(){
    if(busy||!term.trim())return;
    cancel();const token=sequence.current,abort=new AbortController();controller.current=abort;
    const query=term.trim(),range=selected?.text.includes(query)?selected:null;
    setBusy(true);setError('');setResult(null);setResultRange(null);
    try{
      const value=await lookupChineseLexical(owner,book,query,range,{signal:abort.signal,onPrimary:text=>{if(token===sequence.current)setPrimary(text);}});
      if(token!==sequence.current)return;setResult(value);setResultRange(range);
    }catch(cause){if(token===sequence.current&&!abort.signal.aborted)setError(cause instanceof Error?cause.message:'字词解释暂未完成，请重试。');}
    finally{if(token===sequence.current){controller.current=null;setBusy(false);setPrimary(null);}}
  }
  return <div className="zh-lexical-panel" data-testid="chinese-lexical-panel">
    <form className="zh-lexical-search" onSubmit={event=>{event.preventDefault();void lookup();}}>
      <label htmlFor="zh-lexical-term">汉字、词语或成语</label>
      <div><input id="zh-lexical-term" value={term} maxLength={40} placeholder="输入字词" onChange={event=>{cancel();setTerm(event.target.value);setResult(null);setResultRange(null);setError('');}}/><button type="submit" disabled={busy||!term.trim()}><Search size={15}/>查询</button></div>
      <small>{selected&&selected.text.trim().length<=40?'已带入选中文字，可结合原文解释本处读音和含义。':'选中原文中的字词，或直接输入查询。长段内容请使用“内容梳理”。'}</small>
    </form>
    <div className="zh-lexical-scroll" aria-live="polite">
      {error&&<div className="zh-lexical-error" role="alert">{error}<AIConfigurationAction error={error}/></div>}
      {busy&&<div className="zh-lexical-pending"><span><LoaderCircle size={15} className="animate-spin"/>正在查询字词…</span>{primary&&<p>{primary}</p>}<button onClick={cancel}><Square size={12}/>停止</button></div>}
      {!result&&!busy&&!error&&<div className="zh-lexical-empty"><BookOpen size={25}/><p>选择或输入字词</p></div>}
      {result&&<article className="zh-lexical-answer">
        <header><span>{kindLabels[result.kind]}</span><h3>{result.term}</h3><p className="zh-lexical-pinyin">{result.pinyin}</p></header>
        <p className="zh-lexical-primary">{result.primary}</p>
        <section><h4>释义</h4><ol>{result.senses.map((sense,index)=><li key={index}>{sense.pinyin&&<strong>{sense.pinyin}</strong>}<p>{sense.meaning}</p></li>)}</ol></section>
        {result.contextMeaning&&<section><h4>本处用法</h4><p>{result.contextMeaning}</p></section>}
        {result.origin.status!=='not-applicable'&&<section className="zh-lexical-origin"><h4>成语出处</h4>{result.origin.status==='known'?<><strong>{result.origin.source}</strong><p>{result.origin.explanation}</p><small>AI 提供的出处线索，未联网核验。</small></>:<><strong>出处尚不能确认</strong><p>{result.origin.explanation}</p></>}</section>}
        <footer>{result.cached&&<span>已读取本机缓存</span>}{resultRange&&<button onClick={()=>onSave(chineseLexicalNote(result),resultRange)}><NotebookPen size={14}/>保存为原文笔记</button>}</footer>
      </article>}
    </div>
  </div>;
}
