"use client";
import {ReaderSelect} from './reader-select';
import {useEffect,useMemo,useState,type ReactNode} from 'react';
import {BookOpen,FileText,Search,Trash2,Pencil,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {ResearchPaper} from '@/lib/research-storage';
import {getShelfView,ReadingShelf,ShelfAdd,ShelfContinue, ShelfBookGrid, ShelfBookCard, ShelfBookSummary, ShelfBookActions, ShelfViewToggle} from './reading-shelf';

import {hasLocalFile, hasLocalFiles} from '@/lib/local-data/file-store';
import {researchFileKey} from '@/lib/local-data/research';

type FilePresence = boolean | 'error';
const verifiedFiles = new WeakMap<ResearchPaper, FilePresence>();

function useShelfFilePresence(owner: string, visible: ResearchPaper[]) {
  const [,refresh] = useState(0);
  useEffect(() => {
    const missing = visible.filter(paper => paper.localFileAvailable === undefined && !verifiedFiles.has(paper));
    if (!missing.length) return;
    let active = true;
    async function check() {
      const keys = missing.map(paper => researchFileKey(paper.id));
      let values: FilePresence[];
      try {values = await hasLocalFiles(owner, keys);}
      catch {
        // A damaged older pointer must not hide the status of other files.
        values = await Promise.all(keys.map(async key => {
          try {return await hasLocalFile(owner,key);} catch {return 'error' as const;}
        }));
      }
      missing.forEach((paper,index) => verifiedFiles.set(paper,values[index]));
      if (active) refresh(previous=>previous+1);
    }
    const timer = window.setTimeout(()=>{if(active)void check();},0);
    return () => {active=false;window.clearTimeout(timer);};
  },[owner,visible]);
  return (paper: ResearchPaper) => paper.localFileAvailable ?? verifiedFiles.get(paper);
}
function displayTitle(paper:ResearchPaper){return paper.userTitle || paper.title;}

type Props={owner:string;papers?:readonly ResearchPaper[];loading:boolean;opening:boolean;error?:string;messages?:ReactNode;onRetry:()=>void;onOpen:(id:string)=>void;onImport:()=>void;onDelete:(id:string)=>void;onRetryFile:(id:string)=>void;onRename:(id:string,title:string)=>Promise<void>};
export default function ResearchLibrary({owner,papers,loading,opening,error,messages,onRetry,onOpen,onImport,onDelete,onRetryFile,onRename}:Props){
  const [initial] = useState(() => getShelfView(owner, 'research'));
  const [query,setQuery]=useState(initial?.query||''),[sort,setSort]=useState(initial?.sort||'recent'),[renaming,setRenaming]=useState(''),[title,setTitle]=useState(''),[renameBusy,setRenameBusy]=useState(false),[renameError,setRenameError]=useState('');
  const items = papers;
  const entries = items ?? [];
  const shelfLoading = loading && items === undefined;
  const found=useMemo(()=>entries.filter(paper=>(displayTitle(paper)+' '+paper.name).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).sort((a,b)=>sort==='title'?displayTitle(a).localeCompare(displayTitle(b)):sort==='imported'?b.createdAt-a.createdAt:(b.lastOpenedAt||0)-(a.lastOpenedAt||0)||b.createdAt-a.createdAt),[entries,query,sort]);
  const recent=[...entries].filter(paper=>paper.lastOpenedAt).sort((a,b)=>(b.lastOpenedAt||0)-(a.lastOpenedAt||0))[0];
  async function saveTitle(id:string){if(!title.trim()||renameBusy)return;setRenameBusy(true);setRenameError('');try{await onRename(id,title.trim());setRenaming('');}catch(failure){setRenameError(failure instanceof Error?failure.message:'标题未保存，请重试。');}finally{setRenameBusy(false);}}
  const [visibleCount,setVisibleCount]=useState(24);
  const visible=useMemo(()=>{
    const cards=found.slice(0,visibleCount);
    if(recent&&!cards.includes(recent))cards.push(recent);
    return cards;
  },[found,visibleCount,recent]);
  const presence=useShelfFilePresence(owner,visible);
  const continueLabel=recent&&presence(recent)===false?'查看本机笔记':'继续阅读';
  const loadError = error && <div className="research-shelf-empty reading-shelf-empty" role="alert"><p>文献库暂时无法读取</p><small>{error}</small><Button variant="outline" onClick={onRetry}>重新读取</Button></div>;
  return <ReadingShelf className="research-shelf" owner={owner} mode="research" view={{query, sort}} items={items}
    title="科研文献库" onImport={onImport} importDisabled={opening}
    loading={shelfLoading} messages={(messages || loadError) ? <>{loadError}{messages}</> : undefined}>
    {items !== undefined && <>
      <ShelfContinue empty={!entries.length} className="research-shelf-continue" title={recent?displayTitle(recent):undefined} detail={recent?`上次第 ${recent.page} 页${recent.pageCount?` / 共 ${recent.pageCount} 页`:''} · ${recent.notes.filter(entry=>entry.kind!=='bookmark').length} 条笔记`:undefined} action={continueLabel} ariaLabel={continueLabel} icon={<FileText size={29}/>} disabled={opening} onOpen={recent?()=>onOpen(recent.id):undefined}/>
      <div className="reading-shelf-tools">
        <label><Search size={16}/><input aria-label="搜索文献标题或文件名" value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索标题或文件名"/></label>
        <ShelfViewToggle/><ReaderSelect label="文献排序" value={sort} onChange={setSort} options={[{value: 'recent', label: '最近阅读'}, {value: 'imported', label: '最近导入'}, {value: 'title', label: '标题'}]}/>
        <div aria-hidden="true"/>
      </div>
      {!!entries.length&&!found.length&&<div className="research-shelf-empty reading-shelf-empty"><p>没有匹配的文献</p><Button variant="ghost" onClick={()=>setQuery('')}>清除搜索</Button></div>}
      <ShelfBookGrid key={query+'|'+sort} owner={owner} mode="research" className="research-shelf-list" items={found} onRenderedCount={setVisibleCount}
        renderCard={paper=>{
          const filePresent=presence(paper);
          const fileStatus=filePresent===true?'PDF 保存在本机':paper.fileUploading?'正在保存原始 PDF…':paper.fileSyncError?'原文件未保存':filePresent===false?'本机原文件缺失 · 笔记可查看':filePresent==='error'?'暂时无法检查原文件':'PDF 文献';
          const progress=paper.lastOpenedAt&&paper.pageCount?Math.min(100,Math.round(paper.page/paper.pageCount*100)):0;
          return <ShelfBookCard key={paper.id} bookId={paper.id} table={{title:displayTitle(paper),author:paper.name,format:'PDF',progress:paper.lastOpenedAt?`${progress}%`:'尚未开始',disabled:opening,onOpen:()=>onOpen(paper.id)}}>
            <button type="button" aria-label={"阅读 "+displayTitle(paper)} className="research-shelf-open reading-shelf-open" onClick={()=>onOpen(paper.id)} disabled={opening}>
              <div className="research-shelf-cover reading-shelf-cover">
                <span className="reading-shelf-format">PDF · {paper.pageCount?`${paper.pageCount} 页`:'原版'}</span>
                <h2 title={displayTitle(paper)}><span>{displayTitle(paper)}</span></h2>
                <span className="reading-shelf-author" title={paper.name}>{paper.name}</span>
              </div>
              <ShelfBookSummary title={displayTitle(paper)} author={paper.name}/>
              <div className="reading-shelf-detail"><span>{paper.notes.filter(entry=>entry.kind!=='bookmark').length} 条笔记 · {paper.highlights?.length||0} 处高亮</span><strong><BookOpen size={16}/>{paper.lastOpenedAt?'继续阅读':'开始阅读'}</strong></div>
              <div className="reading-shelf-position"><span title={fileStatus}>{paper.lastOpenedAt?`上次第 ${paper.page} 页 · `:''}{fileStatus}</span><span>{progress?`${progress}%`:''}</span></div>
              <div className="reading-shelf-progress"><span style={{width:`${progress}%`}}/></div>
            </button>
            <ShelfBookActions title={displayTitle(paper)} actions={[
              {label:'AI 预处理',icon:<BookOpen size={16}/>,disabled:opening,onClick:()=>window.dispatchEvent(new CustomEvent('transight-research-preparation',{detail:{bookId:paper.id}}))},
              ...(filePresent==='error'&&!paper.fileUploading?[{label:'检查原文件',ariaLabel:'检查本机 PDF '+displayTitle(paper),icon:<FileText size={16}/>,onClick:()=>onRetryFile(paper.id)}]:[]),
              {label:'重命名',ariaLabel:'重命名文献 '+displayTitle(paper),icon:<Pencil size={16}/>,onClick:()=>{setRenaming(paper.id);setTitle(displayTitle(paper));setRenameError('');}},
              {label:'删除',ariaLabel:'删除文献 '+displayTitle(paper),icon:<Trash2 size={16}/>,destructive:true,onClick:()=>onDelete(paper.id)},
            ]}/>
            {renaming===paper.id&&<form className="research-shelf-rename" onSubmit={event=>{event.preventDefault();void saveTitle(paper.id);}}><input aria-label="文献显示标题" autoFocus maxLength={500} value={title} onChange={event=>setTitle(event.target.value)}/><Button size="sm" disabled={renameBusy||!title.trim()}>保存</Button><button type="button" aria-label="取消重命名" onClick={()=>setRenaming('')}><X size={17}/></button>{renameError&&<p role="alert">{renameError}</p>}</form>}
          </ShelfBookCard>;
        }}>
        <ShelfAdd onImport={onImport} disabled={!owner} research ariaLabel="导入 PDF 文献"/>
      </ShelfBookGrid>
    </>}
  </ReadingShelf>;
}
