"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import {BookOpen,FileText,LoaderCircle,Search,Trash2,Upload,Pencil,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import Image from 'next/image';
import {readResearchFile,type ResearchPaper} from '@/lib/research-storage';
import {getWorkspaceSession,setWorkspaceSession} from '@/lib/reading-workspace-session';
import {ReadingShelf,ShelfAdd,ShelfContinue} from './reading-shelf';

const previews=new Map<string,string>();
let previewQueue=Promise.resolve();
function PaperPreview({owner,paper}:{owner:string;paper:ResearchPaper}){
  const host=useRef<HTMLDivElement>(null),[src,setSrc]=useState('');
  useEffect(()=>{
    if(paper.localFileAvailable===false)return;
    const key=owner+':'+paper.id,cached=previews.get(key);if(cached)return;
    let alive=true,queued=false;
    const load=()=>{if(queued)return;queued=true;previewQueue=previewQueue.catch(()=>{}).then(async()=>{
      if(!alive)return;let task:import('pdfjs-dist/legacy/build/pdf.mjs').PDFDocumentLoadingTask|undefined;
      try{const blob=await readResearchFile(owner,paper.id);if(!alive)return;const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs?v=legacy-'+pdfjs.version;task=pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),useSystemFonts:true});const pdf=await task.promise,sheet=await pdf.getPage(1),original=sheet.getViewport({scale:1}),viewport=sheet.getViewport({scale:100/original.width}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);const context=canvas.getContext('2d');if(!context)return;await sheet.render({canvas,canvasContext:context,viewport}).promise;const url=canvas.toDataURL('image/webp',.65);if(alive){previews.set(key,url);if(previews.size>50)previews.delete(previews.keys().next().value!);setSrc(url);}}
      catch{/* A failed thumbnail never prevents opening the original PDF. */}finally{await task?.destroy().catch(()=>{});}
    });};
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){load();observer.disconnect();}},{rootMargin:'80px'});if(host.current)observer.observe(host.current);return()=>{alive=false;observer.disconnect();};
  },[owner,paper.id,paper.localFileAvailable]);
  const resolved=paper.localFileAvailable===false?'':previews.get(owner+':'+paper.id)||src;
  return <div ref={host} className="research-shelf-preview" aria-hidden="true">{resolved?<Image src={resolved} alt="" width={100} height={145} unoptimized/>:<FileText size={26}/>}</div>;
}
type Props={owner:string;papers:ResearchPaper[];loading:boolean;opening:boolean;error?:string;onRetry:()=>void;onOpen:(id:string)=>void;onImport:()=>void;onDelete:(id:string)=>void;onRetryFile:(id:string)=>void;onRename:(id:string,title:string)=>Promise<void>};
export default function ResearchLibrary({owner,papers,loading,opening,error,onRetry,onOpen,onImport,onDelete,onRetryFile,onRename}:Props){
  const initial=useMemo(()=>getWorkspaceSession<{query:string;sort:string;scrollTop:number}>(owner,'research','__library__','v1'),[owner]);
  const [query,setQuery]=useState(initial?.query||''),[sort,setSort]=useState(initial?.sort||'recent'),[renaming,setRenaming]=useState(''),[title,setTitle]=useState(''),[renameBusy,setRenameBusy]=useState(false),[renameError,setRenameError]=useState('');
  const shelfRef=useRef<HTMLElement>(null),restored=useRef(false),libraryState=useRef({query:initial?.query||'',sort:initial?.sort||'recent',scrollTop:initial?.scrollTop||0});
  useEffect(()=>{libraryState.current={...libraryState.current,query,sort};},[query,sort]);
  useEffect(()=>{if(loading||restored.current)return;const frame=requestAnimationFrame(()=>{if(shelfRef.current)shelfRef.current.scrollTop=libraryState.current.scrollTop;restored.current=true;});return()=>cancelAnimationFrame(frame);},[loading,papers.length]);
  useEffect(()=>()=>{setWorkspaceSession(owner,'research','__library__','v1',libraryState.current);},[owner]);
  const found=useMemo(()=>papers.filter(paper=>(paper.title+' '+paper.name).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).sort((a,b)=>sort==='title'?a.title.localeCompare(b.title):sort==='imported'?b.createdAt-a.createdAt:(b.lastOpenedAt||0)-(a.lastOpenedAt||0)||b.createdAt-a.createdAt),[papers,query,sort]);
  const recent=[...papers].filter(paper=>paper.lastOpenedAt).sort((a,b)=>(b.lastOpenedAt||0)-(a.lastOpenedAt||0))[0];
  async function saveTitle(id:string){if(!title.trim()||renameBusy)return;setRenameBusy(true);setRenameError('');try{await onRename(id,title.trim());setRenaming('');}catch(failure){setRenameError(failure instanceof Error?failure.message:'标题未保存，请重试。');}finally{setRenameBusy(false);}}
  const continueLabel=recent?.localFileAvailable===false&&!recent.fileAvailable?'查看本机笔记':'继续阅读';
  return <ReadingShelf shelfRef={shelfRef} className="research-shelf" title="科研文献库" description="整理文献，从上次的位置继续。" count={`${loading?'—':papers.length} 篇`} loading={loading} onScroll={()=>{if(restored.current&&shelfRef.current)libraryState.current.scrollTop=shelfRef.current.scrollTop;}}>
    {loading?<div className="research-shelf-empty reading-shelf-empty" role="status"><LoaderCircle className="animate-spin"/><p>正在读取文献库…</p></div>:error?<div className="research-shelf-empty reading-shelf-empty" role="alert"><p>文献库暂时无法读取</p><small>{error}</small><Button variant="outline" onClick={onRetry}>重新读取</Button></div>:<>
      {recent&&<ShelfContinue className="research-shelf-continue" title={recent.title} detail={`上次第 ${recent.page} 页${recent.pageCount?` / 共 ${recent.pageCount} 页`:''} · ${recent.notes.length} 条笔记`} action={continueLabel} ariaLabel={continueLabel} icon={<FileText size={29}/>} disabled={opening} onOpen={()=>onOpen(recent.id)}/>}
      <div className="reading-shelf-tools">
        <label><Search size={16}/><input aria-label="搜索文献标题或文件名" value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索标题或文件名"/></label>
        <select aria-label="文献排序" value={sort} onChange={event=>setSort(event.target.value)}><option value="recent">最近阅读</option><option value="imported">最近导入</option><option value="title">标题</option></select>
        <div><Button variant="ghost" disabled={!owner} onClick={onImport}><Upload size={15}/>导入 PDF</Button></div>
      </div>
      {!papers.length&&<div className="research-shelf-empty reading-shelf-empty"><FileText size={34}/><h2>从第一篇文献开始</h2><p>导入 PDF，保留双栏、图表与公式的原始排版。</p></div>}
      {!!papers.length&&!found.length&&<div className="research-shelf-empty reading-shelf-empty"><p>没有匹配的文献</p><Button variant="ghost" onClick={()=>setQuery('')}>清除搜索</Button></div>}
      <div className="research-shelf-list reading-shelf-grid">
        {found.map(paper=>{
          const fileStatus=paper.fileAvailable?'PDF 保存在本机':paper.fileUploading?'正在保存原始 PDF…':paper.fileSyncError?'原文件未保存':paper.localFileAvailable===false?'本机原文件缺失 · 笔记可查看':'原文件保存在本机';
          const progress=paper.lastOpenedAt&&paper.pageCount?Math.min(100,Math.round(paper.page/paper.pageCount*100)):0;
          return <article className="reading-shelf-card" key={paper.id}>
            <button type="button" className="research-shelf-open reading-shelf-open" onClick={()=>onOpen(paper.id)} disabled={opening}>
              <div className="research-shelf-cover reading-shelf-cover">
                <span className="reading-shelf-format">PDF · {paper.pageCount?`${paper.pageCount} 页`:'原版'}</span>
                <PaperPreview owner={owner} paper={paper}/>
                <h2 title={paper.title}>{paper.title}</h2>
                <span className="reading-shelf-author" title={paper.name}>{paper.name}</span>
              </div>
              <div className="reading-shelf-detail"><span>{paper.notes.length} 条笔记 · {paper.highlights?.length||0} 处高亮</span><strong><BookOpen size={16}/>{paper.lastOpenedAt?'继续阅读':'开始阅读'}</strong></div>
              <div className="reading-shelf-position"><span title={fileStatus}>{paper.lastOpenedAt?`上次第 ${paper.page} 页 · `:''}{fileStatus}</span><span>{progress?`${progress}%`:''}</span></div>
              <div className="reading-shelf-progress"><span style={{width:`${progress}%`}}/></div>
            </button>
            <div className="research-shelf-row-actions reading-shelf-card-actions">
              {!paper.fileAvailable&&paper.localFileAvailable!==false&&!paper.fileUploading&&<button type="button" className="research-retry-file" aria-label={'检查本机 PDF '+paper.title} onClick={()=>onRetryFile(paper.id)}>检查原文件</button>}
              <button type="button" aria-label={`重命名文献 ${paper.title}`} onClick={()=>{setRenaming(paper.id);setTitle(paper.title);setRenameError('');}}><Pencil size={15}/></button>
              <button type="button" aria-label={`删除文献 ${paper.title}`} onClick={()=>onDelete(paper.id)}><Trash2 size={15}/></button>
            </div>
            {renaming===paper.id&&<form className="research-shelf-rename" onSubmit={event=>{event.preventDefault();void saveTitle(paper.id);}}><input aria-label="文献显示标题" autoFocus maxLength={500} value={title} onChange={event=>setTitle(event.target.value)}/><Button size="sm" disabled={renameBusy||!title.trim()}>保存</Button><button type="button" aria-label="取消重命名" onClick={()=>setRenaming('')}><X size={17}/></button>{renameError&&<p role="alert">{renameError}</p>}</form>}
          </article>;
        })}
        <ShelfAdd onImport={onImport} disabled={!owner} research ariaLabel="导入 PDF 文献"/>
      </div>
    </>}
    <p className="research-shelf-local">PDF、笔记、高亮和阅读位置保存在此设备。请定期导出备份，换设备时导入备份继续阅读。</p>
  </ReadingShelf>;
}
