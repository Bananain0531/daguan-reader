"use client";
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {chineseLocalRequest,loadLocalChineseBook,patchLocalChineseState,saveLocalChineseBook,type OpenChineseText} from '@/lib/local-data/chinese';
import {archiveMergeKey,localGet,localSet,localDelete,subscribeLocalData} from '@/lib/local-data/database';
import {isDiskLibraryWorkspace} from '@/lib/local-data/disk-library';
import {chineseContentRevision,chineseProgress,defaultChinesePreferences,validateChinesePreferences,type ChineseAnnotation,type ChineseBookPatch,type ChineseBookState,type ChineseLibraryEntry,type ChinesePreferences} from '@/lib/chinese-types';
import {chineseShelf} from '@/lib/shelf-catalog';
import type {ReaderBook} from '@/lib/sample-book';

type Opened={book:ReaderBook;state:ChineseBookState};
const message=(error:unknown)=>error instanceof Error?error.message:'保存暂未完成，请重试。';
function mergeAnnotations(base:ChineseAnnotation[],remote:ChineseAnnotation[],desired:ChineseAnnotation[]){
  const before=new Map(base.map(item=>[item.id,item])),local=new Map(desired.map(item=>[item.id,item])),merged=new Map(remote.map(item=>[item.id,item]));
  for(const id of new Set([...before.keys(),...local.keys()])){
    if(JSON.stringify(before.get(id))===JSON.stringify(local.get(id)))continue;
    const value=local.get(id);if(value)merged.set(id,value);else merged.delete(id);
  }
  return [...merged.values()];
}
function writeOptions(body:string):RequestInit{
  // Fetch keepalive has an approximately 64 KiB shared body budget. Larger
  // notes use a normal request; their recovery draft is already on disk.
  return {method:'PUT',headers:{'Content-Type':'application/json'},body,...(new TextEncoder().encode(body).byteLength<=50000?{keepalive:true}:{})};
}
function sameImportDetails(a:ReaderBook,b:ReaderBook){
  const details=(book:ReaderBook)=>JSON.stringify([
    book.title.trim(),book.author,book.format,
    ['identifier','language','publisher','translator'].map(key=>book.metadata?.[key as keyof NonNullable<ReaderBook['metadata']>]?.trim()||''),
    (book.assets||[]).map(image=>[image.id,image.data,image.width,image.height]),
    book.chapters.map(chapter=>(chapter.illustrations||[]).map(image=>[image.imageId,image.beforeParagraph,image.alt||'',image.kind||'image'])),
  ]);
  return details(a)===details(b);
}
export function useChineseLibrary(owner:string,options:{sharedPreferences?:boolean;recordPreview?:boolean}={}) {
  const sharedPreferences=options.sharedPreferences===true;
  const recordPreview=options.recordPreview===true;
  const request=useCallback(async<T,>(url:string,init?:RequestInit)=>await chineseLocalRequest(owner,url,init) as T,[owner]);
  const [entries,setEntries]=useState<ChineseLibraryEntry[]>(()=>chineseShelf.peek(owner) ?? []);
  const [opened,setOpened]=useState<Opened|null>(null),[preferences,setPreferences]=useState(defaultChinesePreferences);
  const [loading,setLoading]=useState(()=>!chineseShelf.peek(owner)),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saveError,setSaveError]=useState(''),[saving,setSaving]=useState(false);
  const current=useRef<Opened|null>(null),states=useRef(new Map<string,ChineseBookState>()),pending=useRef(new Map<string,Partial<ChineseBookPatch>>());
  const openedText=useRef<OpenChineseText|undefined>(undefined);
  const committed=useRef(new Map<string,ChineseBookState>()),conflicts=useRef(new Set<string>()),preferencesLoaded=useRef(false);
  const versions=useRef(new Map<string,number>()),queue=useRef(Promise.resolve()),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const pendingPreferences=useRef<ChinesePreferences|null>(null),prefRef=useRef(preferences),stopped=useRef(false);
  const diskDrafts=useRef(new Set<string>());
  // Preview annotations have a separate recovery draft. A preview must never
  // replace or flush a normal reader's pending position.
  const draftKey=useCallback((id:string)=>`transight-chinese-${recordPreview?'record-preview-':''}draft:v1:${owner}:${id}`,[owner,recordPreview]);
  const clearDraft=useCallback((id:string)=>{
    const key=draftKey(id);
    try{localStorage.removeItem(key);}catch{}
    if(!isDiskLibraryWorkspace(owner)||diskDrafts.current.delete(id)){
      try{void localDelete(owner,key).catch(()=>{});}catch{}
    }
  },[draftKey,owner]);
  const readDraft=useCallback(async<T,>(id:string):Promise<T|undefined>=>{
    const key=draftKey(id);
    try{
      const raw=localStorage.getItem(key);
      if(raw)return JSON.parse(raw) as T;
    }catch{}
    const saved=await localGet<T>(owner,key);
    if(saved!==undefined)diskDrafts.current.add(id);
    return saved;
  },[draftKey,owner]);
  const keepDraft=useCallback((state:ChineseBookState,patch:Partial<ChineseBookPatch>)=>{
    const key=draftKey(state.bookId),payload={contentRevision:state.contentRevision,patch};
    if(isDiskLibraryWorkspace(owner)){
      try{
        const raw=JSON.stringify(payload);
        if(raw.length<=32768){localStorage.setItem(key,raw);return;}
      }catch{}
    }
    diskDrafts.current.add(state.bookId);
    void localSet(owner,key,payload).catch(()=>{});
  },[draftKey,owner]);
  const shelfQueue=useMemo(()=>({tail:Promise.resolve(),waiting:new Set<string>()}),[owner]);
  const currentShelf=useRef(shelfQueue);
  currentShelf.current=shelfQueue;
  const refresh=useCallback((id?:string,initial=false)=>{
    if(id && shelfQueue.waiting.has(id))return shelfQueue.tail;
    if(id)shelfQueue.waiting.add(id);
    const active=()=>!stopped.current && currentShelf.current===shelfQueue;
    const read=async()=>{
      if(id)shelfQueue.waiting.delete(id);
      if(!active())return;
      try{
        if(!id)setError('');
        const rows=await chineseShelf.read(owner,!id&&!initial);
        if(active())setEntries(rows);
      }catch(failure){if(active())setError(message(failure));}
    };
    shelfQueue.tail=shelfQueue.tail.then(read);
    return shelfQueue.tail;
  },[owner,shelfQueue]);
  const loadPreferences=useCallback(async()=>{
    if(sharedPreferences){preferencesLoaded.current=true;return;}
    const data=await request<{preferences:ChinesePreferences}>('/api/chinese/preferences');
    if(stopped.current)return;
    let value=validateChinesePreferences(data.preferences);
    try{const draft=await localGet<ChinesePreferences>(owner,draftKey('preferences'));if(draft){value=validateChinesePreferences({...value,...draft});pendingPreferences.current=value;setSaveError('有阅读设置尚未保存，可点击重试。');}}catch{}
    preferencesLoaded.current=true;prefRef.current=value;setPreferences(value);
  },[draftKey,sharedPreferences,request,owner]);
  useEffect(()=>{
    stopped.current=false;
    void Promise.resolve().then(()=>Promise.all([refresh(undefined,true),loadPreferences().catch(failure=>{if(!stopped.current)setSaveError(message(failure)+' 阅读设置尚未载入，可点击重试。');})])).finally(()=>{if(!stopped.current)setLoading(false);});
    const onFocus=()=>{void refresh(undefined,true);};
    window.addEventListener('focus',onFocus);
    return()=>{stopped.current=true;clearTimeout(timer.current);window.removeEventListener('focus',onFocus);};
  },[refresh,loadPreferences]);
  const flush=useCallback(async(retryConflicts=false)=>{
    clearTimeout(timer.current);
    const run=async()=>{
      if(conflicts.current.size&&!retryConflicts)return false;
      if(retryConflicts)conflicts.current.clear();
      if(!pending.current.size && (sharedPreferences || !pendingPreferences.current))return true;
      setSaving(true);setSaveError('');
      try{
        while(pending.current.size){
          const [id,patch]=pending.current.entries().next().value as [string,Partial<ChineseBookPatch>];
          pending.current.delete(id);const state=states.current.get(id);if(!state)continue;
          try{
            const saved=await patchLocalChineseState(owner,id,{...patch,contentRevision:state.contentRevision,expectedVersion:versions.current.get(id)??state.version},openedText.current);
            versions.current.set(id,saved.version);
            committed.current.set(id,saved);
            const latest=states.current.get(id)!;const updated={...latest,version:saved.version,updatedAt:saved.updatedAt,lastReadAt:saved.lastReadAt};states.current.set(id,updated);
            if(current.current?.book.id===id){current.current={book:current.current.book,state:updated};if(!stopped.current)setOpened(current.current);}
            if(pending.current.has(id))keepDraft(updated,pending.current.get(id)!);else clearDraft(id);
          }catch(failure){
            const merged={...patch,...pending.current.get(id)};
            if((failure as {status?:number})?.status===409){
              conflicts.current.add(id);
              try{
                const {state:fresh}=await request<{state:ChineseBookState}>(`/api/chinese/books/${encodeURIComponent(id)}`);
                if(fresh.contentRevision!==state.contentRevision)throw new Error('原文版本已变化，请先导出笔记并核对原文。');
                const baseline=committed.current.get(id)||state;
                if(merged.annotations)merged.annotations=mergeAnnotations(baseline.annotations,fresh.annotations,merged.annotations);
                versions.current.set(id,fresh.version);committed.current.set(id,fresh);
                const updated={...fresh,...merged};states.current.set(id,updated);
                if(current.current?.book.id===id){current.current={book:current.current.book,state:updated};if(!stopped.current)setOpened(current.current);}
              }catch{}
              pending.current.set(id,merged);keepDraft(state,merged);
              throw new Error('其他页面已更新阅读记录。本页草稿已保留；点击“重试保存”后合并，同一条笔记以本页修改为准。');
            }
            pending.current.set(id,merged);keepDraft(state,merged);throw failure;
          }
        }
        while(!sharedPreferences&&pendingPreferences.current){const snapshot=pendingPreferences.current;await request('/api/chinese/preferences',writeOptions(JSON.stringify(snapshot)));if(pendingPreferences.current===snapshot){pendingPreferences.current=null;try{void localDelete(owner,draftKey('preferences'));}catch{}}}
        if(!stopped.current)setSaveError('');
        return true;
      }catch(failure){if(!stopped.current)setSaveError(message(failure));return false;}
      finally{if(!stopped.current)setSaving(false);}
    };
    let saved=false;queue.current=queue.current.then(async()=>{saved=await run();});await queue.current;return saved;
  },[draftKey,keepDraft,sharedPreferences,request,owner]);
  const retrySave=useCallback(async()=>{
    if(!sharedPreferences&&!preferencesLoaded.current){try{await loadPreferences();}catch(failure){setSaveError(message(failure)+' 阅读设置尚未载入，可点击重试。');return false;}}
    return flush(true);
  },[flush,loadPreferences,sharedPreferences]);
  useEffect(()=>{
    const hide=()=>{if(document.visibilityState==='hidden')void flush();};
    const leave=(event:BeforeUnloadEvent)=>{if(pending.current.size||(!sharedPreferences&&pendingPreferences.current)){void flush();event.preventDefault();event.returnValue='';}};
    document.addEventListener('visibilitychange',hide);window.addEventListener('beforeunload',leave);
    return()=>{document.removeEventListener('visibilitychange',hide);window.removeEventListener('beforeunload',leave);};
  },[flush,sharedPreferences]);
  const patch=useCallback((value:Partial<ChineseBookPatch>)=>{
    const active=current.current;if(!active)return;
    const nextPos=value.position??active.state.position;
    const nextProgress=value.position?chineseProgress(active.book,nextPos):active.state.progress;
    const now=Date.now();
    const state={...active.state,...value,position:nextPos,progress:nextProgress,...(!recordPreview&&value.position?{lastReadAt:now}: {})};
    current.current={book:active.book,state};states.current.set(active.book.id,state);setOpened(current.current);
    setEntries(items=>items.map(item=>item.id===active.book.id?{...item,...(value.title?{title:value.title}:{}),...(value.author!==undefined?{author:value.author}:{}),...(!recordPreview&&value.position?{position:nextPos,chapter:nextPos.chapter,page:Math.floor(nextPos.paragraph/3),progress:nextProgress,lastReadAt:now,updatedAt:now}:{})}:item));
    const persistent={...value};
    if(recordPreview)delete persistent.position;
    if(!Object.keys(persistent).length)return;
    const merged={...pending.current.get(active.book.id),...persistent};pending.current.set(active.book.id,merged);keepDraft(state,merged);
    setSaving(true);clearTimeout(timer.current);timer.current=setTimeout(()=>{void flush();},500);
  },[flush,keepDraft,recordPreview]);
  const changePreferences=useCallback((value:Partial<ChinesePreferences>)=>{
    if(sharedPreferences)return;
    if(!preferencesLoaded.current){setSaveError('阅读设置尚未载入，请先点击“重试保存”载入后再调整。');return;}
    const next={...prefRef.current,...value};prefRef.current=next;setPreferences(next);pendingPreferences.current=next;
    try{void localSet(owner,draftKey('preferences'),next);}catch{}
    setSaving(true);clearTimeout(timer.current);timer.current=setTimeout(()=>{void flush();},500);
  },[draftKey,flush,sharedPreferences]);
  const openChineseBook=useCallback(async(id:string,initializeNewImport=false)=>{
    if(!await flush())return false;
    setBusy(true);setError('');
    try{
      const [loaded,data]=await Promise.all([loadLocalChineseBook(owner,id),request<{state:ChineseBookState}>(`/api/chinese/books/${encodeURIComponent(id)}`)]);
      let state=data.state;const needsMembership=!state.version;
      // A normal open, including an old deep link, must never move an English
      // source into the Chinese shelf. Only a fresh import initializes state.
      if(state.readingProfile==='english'||needsMembership&&!initializeNewImport)throw new Error('这本书不在中文书架中，请单独导入文件后阅读。');
      versions.current.set(id,state.version);committed.current.set(id,state);
      try{const draft=await readDraft<{contentRevision:string;patch:Partial<ChineseBookPatch>}>(id);if(draft?.contentRevision===state.contentRevision&&draft.patch){const restored={...draft.patch};delete restored.readingProfile;if(recordPreview)delete restored.position;if(Object.keys(restored).length){state={...state,...restored};pending.current.set(id,restored);setSaveError('已恢复尚未提交的更改，请重试保存。');}}}catch{}
      openedText.current={owner,contentRevision:state.contentRevision,book:loaded.book};
      states.current.set(id,state);current.current={book:loaded.book,state};setOpened(current.current);
      if(needsMembership){pending.current.set(id,{...pending.current.get(id),...(!recordPreview?{position:state.position}:{}),readingType:state.readingType});if(!await flush())return true;}
      if(!recordPreview&&!needsMembership&&Date.now()-(state.lastReadAt??0)>5000)patch({position:state.position});
      return true;
    }catch(failure){setError(message(failure));return false;}finally{setBusy(false);}
  },[clearDraft,flush,owner,patch,readDraft,request,recordPreview]);
  useEffect(()=>subscribeLocalData(event=>{
    if(event.workspace!==owner)return;
    if(event.key===archiveMergeKey)void refresh();
    else if(event.key.startsWith('chinese:state:'))void refresh(event.key.slice('chinese:state:'.length));
    else if(event.key.startsWith('chinese:entry:'))void refresh(event.key.slice('chinese:entry:'.length));
    const active=current.current;
    if(event.key!==archiveMergeKey||!active||pending.current.has(active.book.id))return;
    void request<{state:ChineseBookState}>('/api/chinese/books/'+encodeURIComponent(active.book.id)).then(async({state})=>{
      const obsolete=()=>stopped.current||current.current!==active||pending.current.has(active.book.id);
      const changed=state.contentRevision!==active.state.contentRevision;
      if(obsolete()||(!changed && state.version<=active.state.version))return;
      const book=changed?(await loadLocalChineseBook(owner,active.book.id)).book:active.book;
      if(obsolete())return;
      versions.current.set(active.book.id,state.version);
      committed.current.set(active.book.id,state);
      states.current.set(active.book.id,state);
      openedText.current={owner,contentRevision:state.contentRevision,book};
      current.current={book,state};
      setOpened(current.current);
    }).catch(failure=>{if(!stopped.current)setError(message(failure));});
  }),[owner,refresh,request]);
  const open=useCallback((id:string)=>openChineseBook(id),[openChineseBook]);
  const importBook=useCallback(async(book:ReaderBook,file?:Blob)=>{
    setBusy(true);setError('');
    try{
      // The server normalizes chapter ids. Compare that canonical text first,
      // then images and metadata, so a changed image edition is not collapsed.
      const canonical={...book,chapters:book.chapters.map((chapter,index)=>({...chapter,id:`chapter-${index+1}`}))},revision=await chineseContentRevision(canonical);
      const shelf=await request<{entries:ChineseLibraryEntry[]}>('/api/chinese/library');
      for(const existing of shelf.entries.filter(entry=>entry.contentRevision===revision&&entry.format===book.format)){
        const loaded=await loadLocalChineseBook(owner,existing.id);
        if(sameImportDetails(canonical,loaded.book)){
          if(!await open(existing.id))throw new Error('已找到相同书籍，暂时无法打开，请稍后重试。');
          return loaded.book;
        }
      }
      const saved=await saveLocalChineseBook(owner,book,file);if(!await openChineseBook(saved.book.id,true))throw new Error('书籍已导入，暂时无法打开，请从中文书架重试。');return saved.book;
    }
    catch(failure){setError(message(failure));throw failure;}finally{setBusy(false);}
  },[open,openChineseBook,owner]);
  const showShelf=useCallback(async()=>{if(!await flush())return false;current.current=null;openedText.current=undefined;setOpened(null);return true;},[flush]);
  const remove=useCallback(async(id:string)=>{
    if(!await flush())return false;setBusy(true);
    try{await request(`/api/library/${encodeURIComponent(id)}`,{method:'DELETE'});states.current.delete(id);versions.current.delete(id);clearDraft(id);await refresh(id);return true;}
    catch(failure){setError(message(failure));return false;}finally{setBusy(false);}
  },[clearDraft,flush,refresh,request,owner]);
  const rename=useCallback(async(id:string,rawTitle:string)=>{
    const title=rawTitle.trim();
    if(!title)throw new Error('请输入有效的书籍标题。');
    if(!await flush())throw new Error('有未保存的更改，请稍后重试。');
    if(current.current?.book.id===id){
      patch({title});
      if(!await flush())throw new Error('标题未保存，请重试。');
      return;
    }
    const {state}=await request<{state:ChineseBookState}>(`/api/chinese/books/${encodeURIComponent(id)}`);
    const saved=await patchLocalChineseState(owner,id,{title,contentRevision:state.contentRevision,expectedVersion:versions.current.get(id)??state.version});
    versions.current.set(id,saved.version);
    committed.current.set(id,saved);
    states.current.set(id,saved);
    await refresh(id);
  },[flush,owner,patch,refresh,request]);
  return {entries,opened,preferences,loading,busy,error,saveError,saving,refresh,open,importBook,patch,changePreferences,flush,retrySave,showShelf,remove,rename};
}
