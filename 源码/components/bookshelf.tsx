"use client";
import {ReaderSelect} from './reader-select';
import {useRef, useState} from 'react';
import {BookOpen, BookOpenText, Library, Trash2, Search, Bookmark, Pencil, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction} from '@/components/ui/alert-dialog';
import type {LibraryEntry} from '@/lib/library-types';
import BookPreparationStatus from './book-preparation-status';
import BookShelfCover from './book-shelf-cover';
import {useMobileLayout} from './use-mobile-layout';
import {getShelfView, ReadingShelf, ShelfAdd, ShelfContinue, ShelfBookGrid, ShelfBookCard, ShelfBookSummary, ShelfBookActions, ShelfViewToggle} from './reading-shelf';

type Props = {
  entries?: readonly LibraryEntry[]; access: string; error: string; busy: boolean; saving: boolean; saveError: string;
  onImport: () => void; onOpen: (id: string) => void; onRetry: () => void; onRetrySave: () => void;
  onDelete: (id: string) => Promise<{ok: boolean; error?: string}>;
  onRename?: (id: string, title: string) => Promise<void>;
  ownerId?:string; onFavorites?:()=>void; onDictionary?:()=>void; onImportDictionary:()=>void; dictionaryBusy:boolean;
};
function hasReadingHistory(entry: LibraryEntry) {
  return (entry.lastReadAt??0)>0||entry.paragraph!==undefined||entry.chapter>0||entry.page>0;
}

export default function Bookshelf(props: Props) {
  const mobile = useMobileLayout();
  const {access, busy} = props;
  const owner = props.ownerId || '';
  const [saved] = useState(() => getShelfView(owner, 'english'));
  const [query, setQuery] = useState(saved?.query || '');
  const [sort, setSort] = useState(saved?.sort || 'recent');
  const items = props.entries;
  const entries = items ?? [];
  const loading = access === 'loading' && items === undefined;
  const [deleteTarget, setDeleteTarget] = useState<LibraryEntry | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [renaming, setRenaming] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState('');
  const deleteTrigger = useRef<HTMLButtonElement | null>(null), importButton = useRef<HTMLButtonElement>(null);
  async function saveTitle(id: string) {
    if (!titleDraft.trim() || renameBusy || !props.onRename) return;
    setRenameBusy(true);
    setRenameError('');
    try {
      await props.onRename(id, titleDraft.trim());
      setRenaming('');
    } catch (failure) {
      setRenameError(failure instanceof Error ? failure.message : '书名未保存，请重试。');
    } finally {
      setRenameBusy(false);
    }
  }
  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteError('');
    const result = await props.onDelete(deleteTarget.id);
    if (result.ok) setDeleteTarget(null);
    else setDeleteError(result.error || '删除失败，请重试。');
  }
  const filtered=entries.filter(item=>`${item.title} ${item.author}`.toLowerCase().includes(query.trim().toLowerCase()));
  const sample = filtered.find(item => item.isSample);
  const imported = filtered.filter(item => !item.isSample).sort((a, b) => sort==='title'?a.title.localeCompare(b.title):sort==='imported'?b.updatedAt-a.updatedAt:(b.lastReadAt??b.updatedAt)-(a.lastReadAt??a.updatedAt));
  const recent=[...entries].filter(hasReadingHistory).sort((a,b)=>(b.lastReadAt??b.updatedAt)-(a.lastReadAt??a.updatedAt))[0];
  function card(item: LibraryEntry) {
    const continued = hasReadingHistory(item);
    return <ShelfBookCard key={item.id} bookId={item.id} className="shelf-book" table={{title:item.title,author:item.author,format:item.format.split(' · ')[0],progress:continued?`${item.progress}%`:'尚未开始',disabled:busy,onOpen:()=>props.onOpen(item.id)}}>
      <button className="shelf-book-open reading-shelf-open" disabled={busy}
      aria-label={`${continued ? '继续阅读' : '阅读'} ${item.title}`} onClick={() => props.onOpen(item.id)}>
      <BookShelfCover className="shelf-title-panel" format={item.isSample?'原创示例':item.format.split(' · ')[0]} title={item.title} author={item.author} seed={item.id}/><ShelfBookSummary title={item.title} author={item.author}/>
      <div className="shelf-book-detail reading-shelf-detail"><span>{item.chapterCount} 个章节</span><strong><BookOpen size={16}/>{continued ? '继续阅读' : '开始阅读'}</strong></div>
      <div className="shelf-position reading-shelf-position"><span>{continued ? `上次阅读 · 第 ${item.page + 1} 页` : '尚未开始'}</span><span>{continued ? `${item.progress}%` : ''}</span></div>
      <div className="shelf-progress reading-shelf-progress"><div style={{width: continued ? `${item.progress}%` : '0%'}}/></div>
      </button><BookPreparationStatus progress={item.preparation||null} compact/><ShelfBookActions title={item.title} actions={[
        {label:'AI 预处理',icon:<BookOpen size={16}/>,disabled:busy || access!=='ready',onClick:()=>window.dispatchEvent(new CustomEvent('transight-open-preprocessing',{detail:{bookId:item.id}}))},
        ...(props.onRename ? [{label:'重命名',ariaLabel:'重命名书籍 '+item.title,icon:<Pencil size={16}/>,disabled:busy || access!=='ready',onClick:()=>{setRenaming(item.id);setTitleDraft(item.title);setRenameError('');}}] : []),
        {label:'删除',ariaLabel:'删除书籍 '+item.title,icon:<Trash2 size={16}/>,disabled:busy || access!=='ready',destructive:true,onClick:event=>{deleteTrigger.current=event.currentTarget;setDeleteError('');setDeleteTarget(item);}},
      ]}/>
      {renaming===item.id&&<form className="research-shelf-rename" onSubmit={event=>{event.preventDefault();void saveTitle(item.id);}}><input aria-label="书籍显示标题" autoFocus maxLength={500} value={titleDraft} onChange={event=>setTitleDraft(event.target.value)}/><Button size="sm" disabled={renameBusy||!titleDraft.trim()}>保存</Button><button type="button" aria-label="取消重命名" onClick={()=>setRenaming('')}><X size={17}/></button>{renameError&&<p role="alert">{renameError}</p>}</form>}
    </ShelfBookCard>;
  }
  const messages = <>
    {(props.error || access === 'error') && <div className="shelf-message" role="alert"><p>{props.error || '无法读取本机书架。'}</p><Button variant="outline" onClick={props.onRetry}>重新载入书架</Button></div>}
    {props.saveError && <div className="shelf-message" role="alert"><p>{props.saveError}</p><Button variant="outline" onClick={props.onRetrySave}>重新保存位置</Button></div>}
  </>;
  const dictionaryImport = <button type="button" className="shelf-dictionary-import" onClick={props.onImportDictionary}
    disabled={loading || !owner || props.dictionaryBusy}><BookOpenText size={16} aria-hidden="true"/>导入词典</button>;

  return <ReadingShelf className="bookshelf" owner={owner} mode="english" view={{query, sort}} items={items}
    title="英语书架" onImport={props.onImport} titleAction={!mobile && dictionaryImport} importDisabled={busy || access !== 'ready'}
    loading={loading} messages={(props.error || props.saveError || access === 'error') ? messages : undefined}>
    {items !== undefined && <>
    <ShelfContinue empty={!entries.length} title={recent?.title} detail={recent?`上次阅读 · 第 ${recent.chapter+1} 节 · 已读约 ${recent.progress}%`:undefined} disabled={busy} onOpen={recent?()=>props.onOpen(recent.id):undefined}/>
    <div className="book-shelf-tools reading-shelf-tools"><label><Search size={16}/><input aria-label="搜索英语书架" value={query} onChange={event=>setQuery(event.target.value)} placeholder="搜索书名或作者"/></label><ShelfViewToggle/><ReaderSelect label="英语书架排序" value={sort} onChange={setSort} options={[{value: 'recent', label: '最近阅读'}, {value: 'imported', label: '最近导入'}, {value: 'title', label: '书名排序'}]}/>{mobile && dictionaryImport}<div>{props.onFavorites&&<Button variant="ghost" onClick={props.onFavorites}><Bookmark size={15}/>我的收藏</Button>}{props.onDictionary&&<Button variant="ghost" onClick={props.onDictionary}><Library size={15}/>词典管理</Button>}</div></div>
    {!!entries.length&&!filtered.length&&<div className="reading-shelf-empty"><p>没有找到相关书籍。</p><Button variant="ghost" onClick={()=>setQuery('')}>清除搜索</Button></div>}
    <ShelfBookGrid key={query+'|'+sort} owner={owner} mode="english" className="shelf-grid" items={sample ? [sample,...imported] : imported} renderCard={card}>
      <ShelfAdd buttonRef={importButton} onImport={props.onImport} busy={busy} disabled={busy || access !== 'ready'} ariaLabel="添加书籍到书架"/>
    </ShelfBookGrid>
    </>}
    <AlertDialog open={!!deleteTarget} onOpenChange={open => {if (!open && !busy) {setDeleteTarget(null); setDeleteError('');}}}>
      <AlertDialogContent className="shelf-delete-dialog" onEscapeKeyDown={event => {if (busy) event.preventDefault();}} onCloseAutoFocus={event => {event.preventDefault(); (deleteTrigger.current?.isConnected ? deleteTrigger.current : importButton.current)?.focus();}}>
        <AlertDialogHeader><AlertDialogTitle>删除这本书？</AlertDialogTitle><AlertDialogDescription>
          {deleteTarget?.isSample ? `将从书架移除《${deleteTarget.title}》并清除阅读位置。` : `将删除《${deleteTarget?.title}》的保存内容和阅读位置。相关中文批注也将移除，英语收藏词句仍保留。`}
        </AlertDialogDescription></AlertDialogHeader>
        {deleteError && <p className="shelf-delete-error" role="alert">{deleteError}</p>}
        <AlertDialogFooter><AlertDialogCancel disabled={busy}>取消</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={event => {event.preventDefault(); void confirmDelete();}}>{busy ? '正在删除…' : '确认删除'}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </ReadingShelf>;
}
