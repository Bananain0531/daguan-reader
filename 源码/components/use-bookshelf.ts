"use client";
import {useEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {previewExamplesEnabled, sampleBook, sampleBookId, type ReaderBook} from '@/lib/sample-book';
import {bookEntry, type LibraryEntry, type ReadingPosition} from '@/lib/library-types';
import {activeLocalWorkspace,archiveMergeKey,localGet,subscribeLocalData} from '@/lib/local-data/database';
import {englishShelf} from '@/lib/shelf-catalog';
import {getLocalBook,renameLocalBook,saveLocalBook,saveLocalPosition,removeLocalBook} from '@/lib/local-data/library';
import {forgetCachedBook} from '@/lib/book-cache';
import type {ImportProgress} from '@/lib/book-import';
import {stagePendingPosition,pendingPositions,clearPendingPosition} from '@/lib/local-data/position-journal';

type Access = 'loading' | 'ready' | 'error';
type SavedPosition = {book: ReaderBook; position: ReadingPosition;workspace:string;journal:string};
const progressKey=(workspace:string,id:string)=>workspace+'\0'+id;
export function useBookshelf(onOpen: (book: ReaderBook, position: ReadingPosition) => void,owner='',recordPreview=false) {
  const workspace=owner||activeLocalWorkspace();
  const [view, setView] = useState<'shelf' | 'reader'>('shelf');
  const [entries, setEntries] = useState<LibraryEntry[]>(()=>englishShelf.peek(workspace) ?? []);
  const [access, setAccess] = useState<Access>(()=>englishShelf.peek(workspace) ? 'ready' : 'loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false), [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [importProgress,setImportProgress]=useState<ImportProgress|null>(null);
  const cache = useRef(new Map<string, ReaderBook>());
  const openRef = useRef(onOpen); openRef.current = onOpen;
  const entriesRef = useRef(entries); entriesRef.current = entries;
  const pending = useRef(new Map<string, SavedPosition>());
  const latestProgress = useRef(new Map<string,SavedPosition>());
  const failed = useRef(new Set<string>());
  const removed = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef(Promise.resolve()), requests = useRef(0),currentWorkspace=useRef(workspace);currentWorkspace.current=workspace;
  const shelfReads = useRef(Promise.resolve()), shelfSession = useRef(0);

  function readEntries(force = false) {
    const session = shelfSession.current;
    const current = () => session === shelfSession.current && currentWorkspace.current === workspace;
    // Keep an older full scan from overwriting a later single-book update.
    shelfReads.current = shelfReads.current.then(async () => {
      if (!current()) return;
      const rows = await englishShelf.read(workspace, force);
      if (current()) {setEntries(rows); setAccess('ready');}
    }).catch(error => {
      if (current()) {setAccess('error');setError(error instanceof Error ? error.message : '书架加载失败。');}
    });
    return shelfReads.current;
  }
  function refresh() {
    if (!englishShelf.peek(workspace)) setAccess('loading');
    setError('');
    return readEntries(true);
  }
  useEffect(() => {
    cache.current=new Map();void readEntries();
    const recover=async()=>{for(const draft of pendingPositions(workspace)){
      const key=progressKey(workspace,draft.bookId);if(latestProgress.current.has(key))continue;
      try{const book=await getLocalBook(workspace,draft.bookId);if(draft.position.chapter>=book.chapters.length||(draft.position.paragraph===undefined?draft.position.page>=Math.max(1,Math.ceil((book.chapters[draft.position.chapter]?.paragraphs.length||0)/3)):!Number.isInteger(draft.position.paragraph)||draft.position.paragraph<0||draft.position.paragraph>=Math.max(1,book.chapters[draft.position.chapter]?.paragraphs.length||0))){clearPendingPosition(workspace,draft.bookId,draft.token);continue;}
        const value={book,position:draft.position,workspace,journal:draft.token};latestProgress.current.set(key,value);pending.current.set(key,value);
      }catch{/* Keep an unreadable draft detached; it must not create a book in another workspace. */}
    }flushProgress();};if(!recordPreview)void recover();
    const stop = subscribeLocalData(({workspace: changedWorkspace, key}) => {
      if (changedWorkspace !== workspace) return;
      if (key === archiveMergeKey) {
        cache.current.clear();
        void refresh();
      } else if (key.startsWith('english:book:')) {
        cache.current.delete(key.slice('english:book:'.length));
      } else if (key.startsWith('english:entry:')) {
        void readEntries();
      }
    });
    const onFocus = () => {void readEntries();};
    window.addEventListener('focus', onFocus);
    return () => {shelfSession.current++;flushProgress();clearTimeout(timer.current);stop();window.removeEventListener('focus',onFocus);};
  }, [workspace,recordPreview]);
  const preparing=entries.some(item=>item.preparation&&['queued','building','waiting'].includes(item.preparation.status));
  useEffect(()=>{if(access!=='ready'||!preparing)return;const timer=setInterval(()=>void readEntries(true),5000);return()=>clearInterval(timer);},[access,preparing,workspace]);

  function flushProgress() {
    clearTimeout(timer.current);
    if(recordPreview)return;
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
    if(recordPreview)return;
    function leave() {flushProgress();}
    function hidden() {if (document.visibilityState === 'hidden') flushProgress();}
    window.addEventListener('pagehide', leave); document.addEventListener('visibilitychange', hidden);
    return () => {window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', hidden);};
  }, [workspace,recordPreview]);

  function trackPosition(book: ReaderBook, position: ReadingPosition) {
    if(recordPreview)return;
    const key=progressKey(workspace,book.id);if (removed.current.has(key)) return;
    const now=Date.now();
    const existing=entriesRef.current.find(item=>item.id===book.id);
    const sameSpot=!!existing&&existing.chapter===position.chapter&&existing.page===position.page&&
      existing.paragraph===position.paragraph&&(existing.offset??0)===(position.offset??0);
    if(sameSpot&&(existing.lastReadAt??0)>now-3000)return;
    const metadata = {...bookEntry(book, position, now),lastReadAt:now};
    setEntries(items => {
      const next=items.map(item => item.id === book.id ? {...metadata,...(item.preparation?{preparation:item.preparation}:{})} : item);
      entriesRef.current=next;
      return next;
    });
    if (access !== 'ready') return;
    const value={book,position,workspace,journal:stagePendingPosition(workspace,book.id,position)};latestProgress.current.set(key,value);pending.current.set(key,value);
    setSaving(true); clearTimeout(timer.current);
    timer.current = setTimeout(flushProgress, 400);
  }
  async function openBook(id: string) {
    flushProgress();
    setError(''); setBusy(true);setImportProgress({phase:'opening',name:entriesRef.current.find(item=>item.id===id)?.title||'书籍',completed:0,total:0,file:1,files:1});
    try {
      const cached = cache.current.get(id);
      const [loaded, entry] = await Promise.all([
        cached || getLocalBook(workspace,id),
        localGet<LibraryEntry>(workspace,'english:entry:'+id),
      ]);
      // Older libraries can contain a readable source without a shelf entry.
      // Verify that source still exists before using a previously cached copy.
      const book = !entry && cached ? await getLocalBook(workspace,id) : loaded;
      const metadata = entry || bookEntry(book);
      cache.current.delete(id);
      cache.current.set(id, book);
      if (cache.current.size > 4) cache.current.delete(cache.current.keys().next().value!);
      if (!recordPreview) trackPosition(book, metadata);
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
      await removeLocalBook(workspace,id);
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
    if (!previewExamplesEnabled) return null;
    if (entriesRef.current.some(item => item.id === sampleBookId)) return openBook(sampleBookId);
    if (access !== 'ready') {setError('请先连接书架，再重新打开内置示例。'); return null;}
    setBusy(true); setError('');
    try {
      const restored = await saveLocalBook(workspace,sampleBook);
      removed.current.delete(progressKey(workspace,sampleBook.id)); cache.current.set(sampleBook.id, restored.book);
      entriesRef.current = [...entriesRef.current.filter(item => item.id !== sampleBook.id), restored.entry];
      setEntries(entriesRef.current);
      return await openBook(sampleBook.id);
    } catch (e) {setError(e instanceof Error ? e.message : '示例无法打开。'); return null;}
    finally {setBusy(false);}
  }

  async function importBooks(files: File[],onSaved?:(book:ReaderBook)=>Promise<void>) {
    setBusy(true); setError('');
    const failures: string[] = []; let last: ReaderBook | undefined, count = 0;
    try {
      if (access !== 'ready') throw new Error('本机书架尚未加载完成，请稍后重试。');
      const {loadBook} = await import('@/lib/book-import');
      for (const [index,file] of files.entries()) {
        try {
          setImportProgress({phase:'parsing',name:file.name,completed:0,total:0,file:index+1,files:files.length});
          const parsed = await loadBook(file,(completed,total)=>setImportProgress({phase:'parsing',name:file.name,completed,total,file:index+1,files:files.length}));
          setImportProgress({phase:'saving',name:file.name,completed:0,total:0,file:index+1,files:files.length});
          const saved = await saveLocalBook(workspace,{...parsed,id:crypto.randomUUID()},file);
          cache.current.set(saved.book.id, saved.book);while(cache.current.size>4){const oldest=cache.current.keys().next().value;if(!oldest)break;cache.current.delete(oldest);}last = saved.book; count++;
          setEntries(items => [...items.filter(item=>item.id!==saved.entry.id), saved.entry]);
          if(onSaved)try{await onSaved(saved.book);}catch(error){failures.push(`${file.name}：书籍已保存，${error instanceof Error?error.message:'后台处理未启动，可稍后继续。'}`);}
        } catch (e) {failures.push(`${file.name}：${e instanceof Error ? e.message : '导入失败'}`);}
      }
      if (last && view === 'reader') {openRef.current(last, {chapter: 0, page: 0}); setView('reader');}
      return {count, error: failures.join('；')};
    } catch (e) {return {count, error: e instanceof Error ? e.message : '导入失败。'};}
    finally {setBusy(false);setImportProgress(null);}
  }
  async function renameBook(id: string, title: string): Promise<void> {
    if (access !== 'ready') throw new Error('请先连接书架，再重命名书籍。');
    flushProgress(); await queue.current;
    const saved = await renameLocalBook(workspace, id, title);
    const cached = cache.current.get(id);
    if (cached) cache.current.set(id, {...cached, title: saved.entry.title});
    entriesRef.current = entriesRef.current.map(item => item.id === id ? {...item, title: saved.entry.title, updatedAt: saved.entry.updatedAt} : item);
    setEntries(items => items.map(item => item.id === id ? {...item, title: saved.entry.title, updatedAt: saved.entry.updatedAt} : item));
  }
  async function finishPending() {flushProgress(); await queue.current; return !failed.current.size && !pending.current.size;}
  return {view, entries, access, error, busy, saving, saveError, importProgress,refresh, openBook, openExample, removeBook, renameBook, showShelf, trackPosition, flushProgress, finishPending, importBooks};
}
