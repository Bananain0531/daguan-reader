'use client';

import {useEffect,useRef,useState} from 'react';
import {Check,Download,LoaderCircle,Pause,Play,RotateCcw,Upload} from 'lucide-react';
import {Button} from './ui/button';
import type {ReaderBook} from '@/lib/sample-book';
import type {TextShelf} from '@/lib/local-assist/preprocessing-target';
import {deferBookLocalIndex,ensureBookLocalIndex,getBookLocalIndexStatus,pauseBookLocalIndex,resumeBookLocalIndex,subscribeBookLocalIndex,type BookLocalIndexStatus} from '@/lib/local-assist/book-local-index';
import {embeddingModelState,subscribeEmbeddingModel,prepareEmbeddingModel,importEmbeddingModel} from '@/lib/local-assist/embedding-runtime';
import './book-local-index-status.css';

export function localIndexDuration(milliseconds:number){
  if(milliseconds>0&&milliseconds<1000)return '不足 1 秒';
  const seconds=Math.max(0,Math.round(milliseconds/1000));
  if(seconds<60)return `${seconds} 秒`;
  return `${Math.floor(seconds/60)} 分 ${seconds%60} 秒`;
}

const labels:Record<BookLocalIndexStatus['status'],string>={
  queued:'等待处理',indexing:'建立关键词索引', 'waiting-model':'准备本地模型',
  embedding:'建立语义索引',paused:'已暂停',ready:'已就绪',error:'处理未完成',
};

export function useLocalBookIndex(owner:string,book:ReaderBook|undefined,shelf:TextShelf,enabled=true){
  useEffect(()=>{
    deferBookLocalIndex(800);
    if(!enabled||!book?.id)return;
    // Delay background indexing until the user stays in the book calmly, so opening or exiting stays instant.
    const timer=setTimeout(()=>{
      void ensureBookLocalIndex(owner,book,shelf).catch(()=>{});
    },4500);
    return()=>{clearTimeout(timer);deferBookLocalIndex(800);};
  },[owner,book,shelf,enabled]);
}

export default function BookLocalIndexStatus({owner,book,shelf}:{owner:string;book?:ReaderBook;shelf:TextShelf}){
  const [status,setStatus]=useState<BookLocalIndexStatus>();
  const [model,setModel]=useState(embeddingModelState);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [clock,setClock]=useState(Date.now);
  const filesRef=useRef<HTMLInputElement>(null);
  const scope=useRef('');scope.current=`${owner}:${shelf}:${book?.id||''}`;
  useLocalBookIndex(owner,book,shelf);

  useEffect(()=>{
    let live=true,reading=false,dirty=false;
    setStatus(undefined);setError('');
    const refresh=async()=>{
      if(!live||!book)return;
      if(reading){dirty=true;return;}
      reading=true;
      try{const next=await getBookLocalIndexStatus(owner,book.id,shelf);if(live)setStatus(next);}
      catch(cause){if(live)setError(cause instanceof Error?cause.message:'本地索引状态读取失败。');}
      finally{reading=false;if(dirty){dirty=false;void refresh();}}
    };
    void refresh();
    const unsubscribe=subscribeBookLocalIndex(()=>void refresh());
    return()=>{live=false;unsubscribe();};
  },[owner,book,shelf]);
  useEffect(()=>subscribeEmbeddingModel(setModel),[]);

  async function run(action:()=>Promise<void>){
    const current=scope.current;setBusy(true);setError('');
    try{await action();}
    catch(cause){if(scope.current===current)setError(cause instanceof Error?cause.message:'操作未完成，请重试。');}
    finally{if(scope.current===current)setBusy(false);}
  }
  async function prepare(){
    await prepareEmbeddingModel();
    if(book&&status?.status!=='paused')await ensureBookLocalIndex(owner,book,shelf);
  }
  async function importFiles(files:File[]){
    if(!files.length)return;
    await importEmbeddingModel(files);
    await prepare();
  }
  const active=!!status&&['queued','indexing','waiting-model','embedding'].includes(status.status);
  useEffect(()=>{
    if(!active)return;
    setClock(Date.now());
    const timer=setInterval(()=>setClock(Date.now()),1000);
    return()=>clearInterval(timer);
  },[active,status?.startedAt]);
  const ready=status?.status==='ready';
  const modelLoading=model.status==='loading';
  const modelLabel=model.status==='ready'?'模型已就绪':modelLoading?'准备本地模型':model.status==='error'?'模型准备未完成':'本地模型';
  const completed=status?.completed||0,total=status?.total||0;
  const elapsed=status?Math.max(0,(status.completedAt??(active?Math.max(clock,status.updatedAt):status.updatedAt))-status.startedAt):0;
  const localTime=(value:number)=>new Date(value).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});

  return <section className="book-local-index" aria-label="普通处理">
    <div className="book-local-index-heading"><h3>普通处理 · 本机检索</h3>{status&&<span className="book-local-index-state" role="status" data-status={status.status}>{ready?<Check size={15}/>:active?<LoaderCircle size={15} className="book-local-index-spinner"/>:null}{labels[status.status]}</span>}</div>
    {status&&<>
      <div className="book-local-index-metrics"><span>关键词 {status.lexicalReady?`${status.lexicalChunks} 段`:'待处理'}</span><span>语义向量 {ready?`${status.vectorChunks} 段`:total?`${completed} / ${total} 段`:'待处理'}</span><span title="从开始到完成的时间，包含排队与暂停">已用 {localIndexDuration(elapsed)}</span></div>
      {(status.status==='embedding'||status.status==='indexing')&&<progress aria-label="本地索引进度" value={status.status==='embedding'?completed:undefined} max={total||1}/>}
      {(active||status.status==='paused'||status.status==='error')&&<div className="book-local-index-actions">
        {active?<Button variant="outline" disabled={busy} onClick={()=>book&&run(()=>pauseBookLocalIndex(owner,book.id,shelf))}><Pause size={14}/>暂停普通处理</Button>:<Button variant="outline" disabled={busy} onClick={()=>book&&run(()=>resumeBookLocalIndex(owner,book,shelf))}>{status.status==='error'?<RotateCcw size={14}/>:<Play size={14}/>} {status.status==='error'?'重试普通处理':'继续普通处理'}</Button>}
      </div>}
      {status.error&&<p className="book-local-index-error" role="alert">{status.error}</p>}
      <details className="book-local-timing">
        <summary>分项用时</summary>
        <dl>
          <div><dt>关键词索引</dt><dd>{localIndexDuration(status.timings.lexicalMs)}</dd></div>
          <div><dt>模型准备</dt><dd>{localIndexDuration(status.timings.modelMs)}</dd></div>
          <div><dt>向量化</dt><dd>{localIndexDuration(status.timings.embeddingMs)}</dd></div>
          <div><dt>处理累计</dt><dd>{localIndexDuration(status.timings.wallMs)}</dd></div>
          <div><dt>总历时（含等待）</dt><dd>{localIndexDuration(elapsed)}</dd></div>
          <div><dt>开始</dt><dd><time dateTime={new Date(status.startedAt).toISOString()}>{localTime(status.startedAt)}</time></dd></div>
          {status.completedAt&&<div><dt>完成</dt><dd><time dateTime={new Date(status.completedAt).toISOString()}>{localTime(status.completedAt)}</time></dd></div>}
        </dl>
      </details>
    </>}
    {(modelLoading||model.status==='error'||(!book&&model.status!=='ready'))&&<details className="book-local-model" open>
      <summary>{modelLabel}{modelLoading&&model.progress>0?` · ${Math.round(model.progress*100)}%`:''}</summary>
      <div className="book-local-model-body">
        {modelLoading&&<progress aria-label="本地模型准备进度" value={model.progress>0?model.progress:undefined} max={1}/>}
        {model.status==='error'&&<p className="book-local-index-error" role="alert">{model.error||model.message}</p>}
        <div className="book-local-index-actions">
          {model.status!=='ready'&&<Button variant="outline" disabled={busy||modelLoading} onClick={()=>run(prepare)}>{model.status==='error'?<RotateCcw size={14}/>:<Download size={14}/>} {modelLoading?'正在准备…':model.status==='error'?'重试模型准备':'准备本地模型'}</Button>}
          <Button variant="ghost" disabled={busy||modelLoading||status?.status==='embedding'} onClick={()=>filesRef.current?.click()}><Upload size={14}/>导入模型文件</Button>
        </div>
        <input ref={filesRef} type="file" multiple accept=".json,.onnx,.txt,.model" className="book-local-model-files" aria-label="导入本地嵌入模型文件" onChange={event=>{const files=Array.from(event.currentTarget.files||[]);event.currentTarget.value='';void run(()=>importFiles(files));}}/>
      </div>
    </details>}
    {error&&<p className="book-local-index-error" role="alert">{error}</p>}
  </section>;
}
