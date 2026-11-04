"use client";
import {useEffect, useRef, useState} from 'react';
import {BookOpen, Library, LoaderCircle, Trash2, Search, Bookmark} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction} from '@/components/ui/alert-dialog';
import type {LibraryEntry} from '@/lib/library-types';
import BookPreparationStatus from './book-preparation-status';
import BookShelfCover from './book-shelf-cover';
import {ReadingShelf, ShelfAdd, ShelfContinue} from './reading-shelf';
import {getWorkspaceSession,setWorkspaceSession} from '@/lib/reading-workspace-session';

type Props = {
  entries: LibraryEntry[]; access: string; error: string; busy: boolean; saving: boolean; saveError: string;
  onImport: () => void; onOpen: (id: string) => void; onRetry: () => void; onRetrySave: () => void;
  onDelete: (id: string) => Promise<{ok: boolean; error?: string}>;
  ownerId?:string; onFavorites?:()=>void; onDictionary?:()=>void; onExample?:()=>void;
};
export default function Bookshelf(props: Props) {
  const {entries, access, busy} = props;
  const saved=getWorkspaceSession<{query:string;sort:string;scroll?:number}>(props.ownerId||'','english','library','v1');
  const [query,setQuery]=useState(saved?.query||''),[sort,setSort]=useState(saved?.sort||'recent');
  const shelfRef=useRef<HTMLElement>(null),shelfScroll=useRef(saved?.scroll||0);
  useEffect(()=>{if(shelfRef.current)shelfRef.current.scrollTop=shelfScroll.current;},[]);
  useEffect(()=>{setWorkspaceSession(props.ownerId||'','english','library','v1',{query,sort,scroll:shelfScroll.current});},[props.ownerId,query,sort]);
  const [deleteTarget, setDeleteTarget] = useState<LibraryEntry | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const deleteTrigger = useRef<HTMLButtonElement | null>(null), importButton = useRef<HTMLButtonElement>(null);
  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteError('');
    const result = await props.onDelete(deleteTarget.id);
    if (result.ok) setDeleteTarget(null);
    else setDeleteError(result.error || '删除失败，请重试。');
  }
  const filtered=entries.filter(item=>`${item.title} ${item.author}`.toLowerCase().includes(query.trim().toLowerCase()));
  const sample = filtered.find(item => item.isSample);
  const imported = filtered.filter(item => !item.isSample).sort((a, b) => sort==='title'?a.title.localeCompare(b.title):b.updatedAt-a.updatedAt);
  const recent=[...entries].filter(item=>item.updatedAt>0).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
  function card(item: LibraryEntry) {
    const continued = item.updatedAt > 0;
    return <article key={item.id} className="shelf-book reading-shelf-card" data-book-id={item.id}>
      <button className="shelf-book-open reading-shelf-open" disabled={busy}
      aria-label={`${continued ? '继续阅读' : '阅读'} ${item.title}`} onClick={() => props.onOpen(item.id)}>
      <BookShelfCover className="shelf-title-panel" format={item.isSample?'原创示例':item.format.split(' · ')[0]} title={item.title} author={item.author} seed={item.id}/>
      <div className="shelf-book-detail reading-shelf-detail"><span>{item.chapterCount} 个章节</span><strong><BookOpen size={16}/>{continued ? '继续阅读' : '开始阅读'}</strong></div>
      <div className="shelf-position reading-shelf-position"><span>{continued ? `上次阅读 · 第 ${item.page + 1} 页` : '尚未开始'}</span><span>{continued ? `${item.progress}%` : ''}</span></div>
      <div className="shelf-progress reading-shelf-progress"><div style={{width: continued ? `${item.progress}%` : '0%'}}/></div>
      </button><BookPreparationStatus progress={item.preparation||null} compact/><div className="shelf-book-actions reading-shelf-card-actions"><Button variant="ghost" size="sm" className="shelf-delete" disabled={busy || access !== 'ready'} aria-label={`删除书籍 ${item.title}`} onClick={event => {deleteTrigger.current = event.currentTarget; setDeleteError(''); setDeleteTarget(item);}}><Trash2 size={15}/>删除</Button></div>
    </article>;
  }
  return <ReadingShelf shelfRef={shelfRef} className="bookshelf" title="英语书架" description="选一本书，接着上次读到的地方。" count={`${entries.length} 本书`} onScroll={event=>{shelfScroll.current=event.currentTarget.scrollTop;setWorkspaceSession(props.ownerId||'','english','library','v1',{query,sort,scroll:shelfScroll.current});}}>
    {access === 'loading' && <p className="shelf-status" role="status"><LoaderCircle className="animate-spin" size={17}/>正在载入书架…</p>}
    {access === 'signed-out' && <div className="shelf-message"><p>登录后可以保存导入的书籍和阅读位置。</p><a href="/signin-with-chatgpt?return_to=%2F" target="_top">使用 ChatGPT 登录</a></div>}
    {(props.error || access === 'error') && <div className="shelf-message" role="alert"><p>{props.error || '书架暂时无法连接。'}</p><Button variant="outline" onClick={props.onRetry}>重新载入书架</Button></div>}
    {props.saveError && <div className="shelf-message" role="alert"><p>{props.saveError}</p><Button variant="outline" onClick={props.onRetrySave}>重新保存位置</Button></div>}
    {access==='ready'&&recent&&<ShelfContinue title={recent.title} detail={`上次阅读 · 第 ${recent.chapter+1} 节 · 已读约 ${recent.progress}%`} disabled={busy} onOpen={()=>props.onOpen(recent.id)}/>}
    {access==='ready'&&<div className="book-shelf-tools reading-shelf-tools"><label><Search size={16}/><input aria-label="搜索英语书架" value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索书名或作者"/></label><select aria-label="英语书架排序" value={sort} onChange={event=>setSort(event.target.value)}><option value="recent">最近阅读</option><option value="title">书名排序</option></select><div>{props.onFavorites&&<Button variant="ghost" onClick={props.onFavorites}><Bookmark size={15}/>我的收藏</Button>}{props.onDictionary&&<Button variant="ghost" onClick={props.onDictionary}><Library size={15}/>词典管理</Button>}{props.onExample&&<Button variant="ghost" onClick={props.onExample}>原创示例</Button>}</div></div>}
    {!entries.length && access === 'ready' && <div className="reading-shelf-empty"><BookOpen size={34}/><h2>从一本想读的书开始</h2><p>导入书籍，或打开原创示例开始阅读。</p></div>}
    {!!entries.length&&!filtered.length&&access==='ready'&&<div className="reading-shelf-empty"><p>没有找到相关书籍。</p><Button variant="ghost" onClick={()=>setQuery('')}>清除搜索</Button></div>}
    <div className="shelf-grid reading-shelf-grid">{sample && card(sample)}{imported.map(item => card(item))}
      <ShelfAdd buttonRef={importButton} onImport={props.onImport} busy={busy} disabled={busy || access !== 'ready'} ariaLabel="添加书籍到书架"/>
    </div>
    <AlertDialog open={!!deleteTarget} onOpenChange={open => {if (!open && !busy) {setDeleteTarget(null); setDeleteError('');}}}>
      <AlertDialogContent className="shelf-delete-dialog" onEscapeKeyDown={event => {if (busy) event.preventDefault();}} onCloseAutoFocus={event => {event.preventDefault(); (deleteTrigger.current?.isConnected ? deleteTrigger.current : importButton.current)?.focus();}}>
        <AlertDialogHeader><AlertDialogTitle>删除这本书？</AlertDialogTitle><AlertDialogDescription>
          {deleteTarget?.isSample ? `将从书架移除《${deleteTarget.title}》并清除阅读位置。以后可以从“原创示例”重新打开。` : `将删除《${deleteTarget?.title}》的保存内容和阅读位置。相关中文批注也将移除，英语收藏词句仍保留。`}
        </AlertDialogDescription></AlertDialogHeader>
        {deleteError && <p className="shelf-delete-error" role="alert">{deleteError}</p>}
        <AlertDialogFooter><AlertDialogCancel disabled={busy}>取消</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={event => {event.preventDefault(); void confirmDelete();}}>{busy ? '正在删除…' : '确认删除'}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </ReadingShelf>;
}
