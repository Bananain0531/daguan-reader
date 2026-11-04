"use client";
import {useEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {sampleBook, type ReaderBook} from '@/lib/sample-book';
import {bookEntry, type LibraryEntry, type ReadingPosition} from '@/lib/library-types';
import {activeLocalWorkspace,archiveMergeKey,localGet,localSet,subscribeLocalData} from '@/lib/local-data/database';
import {listLocalBooks,getLocalBook,saveLocalBook,saveLocalPosition,removeLocalBook} from '@/lib/local-data/library';
import {forgetCachedBook} from '@/lib/book-cache';
import type {ImportProgress} from '@/lib/book-import';
import {stagePendingPosition,pendingPositions,clearPendingPosition} from '@/lib/local-data/position-journal';

type Access = 'loading' | 'ready' | 'signed-out' | 'error';
type SavedPosition = {book: ReaderBook; position: ReadingPosition;workspace:string;journal:string};
const progressKey=(workspace:string,id:string)=>workspace+'\0'+id;
export function useBookshelf(onOpen: (book: ReaderBook, position: ReadingPosition) => void,owner='') {
  const workspace=owner||activeLocalWorkspace();
  async function request<T>(url:string,options?:RequestInit):Promise<T>{
    const path=new URL(url,'http://local'),id=decodeURIComponent(path.pathname.split('/')[3]||'');
    if(!id)return {entries:await listLocalBooks(workspace)} as T;
    if(options?.method==='DELETE'){await removeLocalBook(workspace,id);return {} as T;}
    if(options?.method==='PUT')return await saveLocalBook(workspace,sampleBook) as T;
    if(options?.method==='PATCH'){const book=await getLocalBook(workspace,id);await saveLocalPosition(workspace,book,JSON.parse(String(options.body)));return {} as T;}
    const book=await getLocalBook(workspace,id),entry=(await listLocalBooks(workspace)).find(item=>item.id===id)||bookEntry(book);return {book,entry} as T;
  }
  const [view, setView] = useState<'shelf' | 'reader'>('shelf');
  const [entries, setEntries] = useState<LibraryEntry[]>([bookEntry(sampleBook)]);
  const [access, setAccess] = useState<Access>('loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false), [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [importProgress,setImportProgress]=useState<ImportProgress|null>(null);
  const cache = useRef(new Map<string, ReaderBook>([[sampleBook.id, sampleBook]]));
  const openRef = useRef(onOpen); openRef.current = onOpen;
  const entriesRef = useRef(entries); entriesRef.current = entries;
  const pending = useRef(new Map<string, SavedPosition>());
  const latestProgress = useRef(new Map<string,SavedPosition>());
  const failed = useRef(new Set<string>());
  const removed = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef(Promise.resolve()), requests = useRef(0),currentWorkspace=useRef(workspace);currentWorkspace.current=workspace;

  async function refresh() {
    setAccess('loading'); setError('');
    try {
      if(!await localGet(workspace,'english:initialized')){await localSet(workspace,'english:initialized',true);if(!(await listLocalBooks(workspace)).length)await saveLocalBook(workspace,sampleBook);}
      const rows=await listLocalBooks(workspace);if(currentWorkspace.current===workspace){setEntries(rows);setAccess('ready');}
    } catch (e) {setAccess('error'); setError(e instanceof Error ? e.message : '书架加载失败。');}
  }
  useEffect(() => {
    cache.current=new Map([[sampleBook.id,sampleBook]]);void refresh();
    const recover=async()=>{for(const draft of pendingPositions(workspace)){
      const key=progressKey(workspace,draft.bookId);if(latestProgress.current.has(key))continue;
      try{const book=await getLocalBook(workspace,draft.bookId);if(draft.position.chapter>=book.chapters.length||draft.position.page>=Math.max(1,Math.ceil((book.chapters[draft.position.chapter]?.paragraphs.length||0)/3))){clearPendingPosition(workspace,draft.bookId,draft.token);continue;}
        const value={book,position:draft.position,workspace,journal:draft.token};latestProgress.current.set(key,value);pending.current.set(key,value);
      }catch{/* Keep an unreadable draft detached; it must not create a book in another workspace. */}
    }flushProgress();};void recover();
    const stop=subscribeLocalData(event=>{if(event.workspace===workspace&&(event.key===archiveMergeKey||event.key.startsWith('english:entry:')))void listLocalBooks(workspace).then(rows=>{if(currentWorkspace.current===workspace)setEntries(rows);});});
    return () => {flushProgress();clearTimeout(timer.current);stop();};
  }, [workspace]);
  const preparing=entries.some(item=>item.preparation&&['queued','building','waiting'].includes(item.preparation.status));
  useEffect(()=>{if(access!=='ready'||!preparing)return;let stopped=false;const timer=setInterval(()=>{void request<{entries:LibraryEntry[]}>('/api/library?profile=english').then(data=>{if(!stopped)setEntries(data.entries);}).catch(()=>{});},5000);return()=>{stopped=true;clearInterval(timer);};},[access,preparing]);

  function flushProgress() {
    clearTimeout(timer.current);
    const positions = [...pending.current.values()]; pending.current.clear();
    for (const value of positions) {
      requests.current++; setSaving(true);
      queue.current = queue.current.then(async () => {
        const key=progressKey(value.workspace,value.book.id);
        try {
          if (removed.current.has(key)) return;
          await saveLocalPosition(value.workspace,value.book,value.position);
          clearPendingPosition(value.workspace,value.book.id,value.journal);
          if(latestProgress.current.get(key)===value){latestProgress.current.delete(key);failed.current.delete(key);}
          setSaveError(failed.current.size ? '阅读位置未能保存，请重试。' : '');
        } catch {
          if (!removed.current.has(key) && latestProgress.current.get(key)===value) {
            if (!pending.current.has(key)) pending.current.set(key, value);
            failed.current.add(key); setSaveError('阅读位置未能保存，请重试。');
          }
        } finally {requests.current--; if (!requests.current) setSaving(false);}
      });
    }
  }
  useEffect(() => {
    function leave() {flushProgress();}
    function hidden() {if (document.visibilityState === 'hidden') flushProgress();}
    window.addEventListener('pagehide', leave); document.addEventListener('visibilitychange', hidden);
    return () => {window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', hidden);};
  }, [workspace]);

  function trackPosition(book: ReaderBook, position: ReadingPosition) {
    const key=progressKey(workspace,book.id);if (removed.current.has(key)) return;
    const metadata = bookEntry(book, position, Date.now());
    setEntries(items => items.map(item => item.id === book.id ? {...metadata,...(item.preparation?{preparation:item.preparation}:{})} : item));
    if (access !== 'ready') return;
    const value={book,position,workspace,journal:stagePendingPosition(workspace,book.id,position)};latestProgress.current.set(key,value);pending.current.set(key,value);
    setSaving(true); clearTimeout(timer.current);
    timer.current = setTimeout(flushProgress, 400);
  }
  async function openBook(id: string) {
    flushProgress();
    setError(''); setBusy(true);setImportProgress({phase:'opening',name:entriesRef.current.find(item=>item.id===id)?.title||'书籍',completed:0,total:0,file:1,files:1});
    try {
      let book = cache.current.get(id), metadata = entriesRef.current.find(item => item.id === id);
      if(book){const fresh=await request<{entry:LibraryEntry}>(`/api/library/${encodeURIComponent(id)}?view=entry`);metadata=fresh.entry;}
      else {
        const loaded = await request<{book:ReaderBook;entry:LibraryEntry}>(`/api/library/${encodeURIComponent(id)}`);
        book = loaded.book; metadata = loaded.entry; cache.current.set(id, book);
      }
      if (!metadata) throw new Error('这本书不在你的书架中。');
      flushSync(() => {openRef.current(book, metadata); setView('reader');});
      return metadata;
    } catch (e) {setError(e instanceof Error ? e.message : '书籍无法打开。'); return null;}
    finally {setBusy(false);setImportProgress(null);}
  }
  async function showShelf() {flushProgress();setView('shelf');return true;}

  async function removeBook(id: string): Promise<{ok: boolean; error?: string}> {
    if (access !== 'ready') return {ok: false, error: '请先连接书架，再删除书籍。'};
    setBusy(true);
    try {
      // Complete already queued progress writes before removing the stored book.
      flushProgress(); await queue.current;
      await request(`/api/library/${encodeURIComponent(id)}`, {method: 'DELETE'});
      const key=progressKey(workspace,id),draft=latestProgress.current.get(key);if(draft)clearPendingPosition(workspace,id,draft.journal);removed.current.add(key); cache.current.delete(id); pending.current.delete(key); failed.current.delete(key);latestProgress.current.delete(key);
      if(owner)void forgetCachedBook(owner,id).catch(()=>{});
      entriesRef.current = entriesRef.current.filter(item => item.id !== id);
      setEntries(items => items.filter(item => item.id !== id));
      setSaveError(failed.current.size ? '阅读位置未能保存，请重试。' : '');
      return {ok: true};
    } catch (e) {return {ok: false, error: e instanceof Error ? e.message : '删除失败，请重试。'};}
    finally {setBusy(false);}
  }
  async function openExample() {
    if (entriesRef.current.some(item => item.id === sampleBook.id)) return openBook(sampleBook.id);
    if (access !== 'ready') {setError('请先连接书架，再重新打开内置示例。'); return null;}
    setBusy(true); setError('');
    try {
      const restored = await request<{book: ReaderBook; entry: LibraryEntry}>(`/api/library/${sampleBook.id}`, {method: 'PUT'});
      removed.current.delete(progressKey(workspace,sampleBook.id)); cache.current.set(sampleBook.id, restored.book);
      entriesRef.current = [...entriesRef.current.filter(item => item.id !== sampleBook.id), restored.entry];
      setEntries(entriesRef.current);
      return await openBook(sampleBook.id);
    } catch (e) {setError(e instanceof Error ? e.message : '示例无法打开。'); return null;}
    finally {setBusy(false);}
  }

  async function importBooks(files: File[]) {
    setBusy(true); setError('');
    const failures: string[] = []; let last: ReaderBook | undefined, count = 0;
    try {
      if (access !== 'ready') throw new Error(access === 'signed-out' ? '请先登录，再导入书籍到你的书架。' : '书架还未连接，请稍后重试。');
      const {loadBook} = await import('@/lib/book-import');
      for (const [index,file] of files.entries()) {
        try {
          setImportProgress({phase:'parsing',name:file.name,completed:0,total:0,file:index+1,files:files.length});
          const parsed = await loadBook(file,(completed,total)=>setImportProgress({phase:'parsing',name:file.name,completed,total,file:index+1,files:files.length}));
          setImportProgress({phase:'saving',name:file.name,completed:0,total:0,file:index+1,files:files.length});
          const saved = await saveLocalBook(workspace,{...parsed,id:crypto.randomUUID()},file);
          cache.current.set(saved.book.id, saved.book);while(cache.current.size>4){const oldest=cache.current.keys().next().value;if(!oldest)break;cache.current.delete(oldest);}last = saved.book; count++;
          setEntries(items => [...items, saved.entry]);
        } catch (e) {failures.push(`${file.name}：${e instanceof Error ? e.message : '导入失败'}`);}
      }
      if (last && view === 'reader') {openRef.current(last, {chapter: 0, page: 0}); setView('reader');}
      return {count, error: failures.join('；')};
    } catch (e) {return {count, error: e instanceof Error ? e.message : '导入失败。'};}
    finally {setBusy(false);setImportProgress(null);}
  }
  async function finishPending() {flushProgress(); await queue.current; return !failed.current.size && !pending.current.size;}
  return {view, entries, access, error, busy, saving, saveError, importProgress,refresh, openBook, openExample, removeBook, showShelf, trackPosition, flushProgress, finishPending, importBooks};
}
