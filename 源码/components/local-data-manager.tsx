'use client';
import {ReaderSelect} from './reader-select';
import {ReasoningSelect} from './reasoning-select';
import BookLocalIndexStatus from './book-local-index-status';
import PreprocessTaskDetails from './preprocess-task-details';
import {preprocessingSelectionScope} from '@/lib/local-assist/selection-scope';
import {useEffect,useRef,useState} from 'react';
import {Archive, ArrowRight, BookOpen, ChevronRight, Download, FolderOpen, Sparkles} from 'lucide-react';
import {Button} from './ui/button';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from './ui/sheet';
import {ResearchPreparationControls, type useResearchPreparation} from './research-preparation';
import {listLocalChineseBooks} from '@/lib/local-data/chinese';
import {listLocalBooks} from '@/lib/local-data/library';
import {listLocalResearchPapers} from '@/lib/local-data/research';
import {localGet} from '@/lib/local-data/database';
import {exportLocalArchive,writeLocalArchive} from '@/lib/local-data/backup';
import {canSelectDiskLibrary, listPrivateDiskLibraries, openCurrentDiskLibraryFolder, openPrivateDiskLibrary, selectDiskLibrary, usesPrivateDiskLibrary, useBrowserLibrary as activateBrowserLibrary} from '@/lib/local-data/disk-library';
import {libraryAccessError, prefersFolderLibrary, useDiskLibraryState} from './library-access';
import {backupActivityEvent, finishBackupActivity, readBackupActivity, startBackupActivity} from './library-backup-status';
import LibraryArchiveRestore from './library-archive-restore';
import {browserLibraries} from './library-browser-list';
import {prepareBookPreprocessing,getPreprocessTask,preprocessTasks,startPreprocessing,pausePreprocessing,cancelPreprocessing,remainingPreprocessEstimate,type PreparedBook,type PreprocessTask} from '@/lib/local-assist/preprocessing';
import {listBookLocalIndexTasks,subscribeBookLocalIndex} from '@/lib/local-assist/book-local-index';
import type {BookLocalIndexStatus as LocalIndexStatusType} from '@/lib/local-assist/book-local-index-types';
import type {ReaderBook} from '@/lib/sample-book';
import {portableFiles, fileSelectionCancelled} from '@/lib/portable-files';
import {preprocessingTarget, type TextShelf} from '@/lib/local-assist/preprocessing-target';
import {PREPROCESS_VERSION} from '@/lib/local-assist/preprocessing-core';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {useMobileLayout} from './use-mobile-layout';
import {preparationEstimate, type TokenUse} from '@/lib/local-assist/preprocessing-estimate';
import {PreparationBalance, PreparationEstimate} from './preparation-estimate';
import './local-data-manager.css';
const statusLabels:Record<PreprocessTask['status'],string>={paused:'已暂停',running:'后台处理中',completed:'已完成',failed:'已处理，部分待补',uncertain:'上次结果未确认','budget-paused':'已暂停',cancelled:'已取消'};
const storageProtectionLabels = {
  checking: '正在检查持久存储…',
  granted: '浏览器已授予持久存储。',
  ordinary: '浏览器未授予持久存储，资料仍按普通方式保存在本机。',
  unsupported: '当前浏览器未提供持久存储申请，资料仍按普通方式保存在本机。',
  error: '无法确认持久存储状态，请稍后重试。',
};
type Shelf = 'english' | 'chinese' | 'research';
export type LibraryImportOptions = {preprocess: boolean};
type BookChoice = {key: string; id: string; title: string; mode: Shelf; chapter: number};
type BackupDirectoryPicker = (options: {id: string; mode: 'readwrite'}) => Promise<FileSystemDirectoryHandle>;

export default function LocalDataManager({owner,open,onOpenChange,onAfterClose,intent='manage',onImport,onManage,beforeLibraryChange,initialBookId,initialChapter,mode='english',researchPreparation,onAskResearch,onConfigureAI}:{owner:string;open:boolean;onOpenChange:(value:boolean)=>void;onAfterClose:()=>void;intent?:'manage'|'preprocess'|'import';onImport?:(options:LibraryImportOptions)=>void;onManage?:()=>void;beforeLibraryChange?:()=>Promise<boolean>;initialBookId?:string;initialChapter?:number;mode?:Shelf;researchPreparation:ReturnType<typeof useResearchPreparation>;onAskResearch?:(id:string)=>Promise<boolean>;onConfigureAI?:()=>void}){
  const disk = useDiskLibraryState();
  const mobile = useMobileLayout();
  const native = typeof document !== 'undefined' && document.documentElement.classList.contains('transight-native');
  const privateLibrary = usesPrivateDiskLibrary();
  const libraryName = disk.name || (disk.status === 'browser' ? '浏览器资料库' : privateLibrary ? '应用内资料库' : '文件夹资料库');
  const [privateLibraries, setPrivateLibraries] = useState<{id: string; name: string}[]>([]);
  const [privateTarget, setPrivateTarget] = useState('');
  const [privateName, setPrivateName] = useState('');
  const showPreprocess = intent === 'preprocess' || (!native && intent === 'manage');
  const [backupActivity, setBackupActivity] = useState<ReturnType<typeof readBackupActivity>>();
  const [desktopShelf, setDesktopShelf] = useState<Shelf>(mode);
  const shelf = mobile ? mode : desktopShelf;
  const [bookState,setBookState]=useState<{owner:string;shelf:Shelf;books:BookChoice[]}>(),[bookId,setBookId]=useState(''),[scope,setScope]=useState('all'),[selectedChapters,setSelectedChapters]=useState<number[]>([]);
  const [loadedBook,setLoadedBook]=useState<{key:string;book:ReaderBook;chapter:number;taskId:string;shelf:TextShelf}>();
  const [preparedState,setPreparedState]=useState<{key:string;book:ReaderBook;value:PreparedBook}>(),[taskState,setTaskState]=useState<{owner:string;book:ReaderBook;value:PreprocessTask|undefined}>();
  const [queueOverview,setQueueOverview]=useState<{ai:PreprocessTask[];local:LocalIndexStatusType[]}>({ai:[],local:[]});
  const [remaining, setRemaining] = useState<{owner: string; prepared: PreparedBook; usage: TokenUse}>();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[space,setSpace]=useState(''),[acknowledgement,setAcknowledgement]=useState('');
  const [storageProtection, setStorageProtection] = useState<keyof typeof storageProtectionLabels>('checking');
  const [storageRequest, setStorageRequest] = useState<{message: string; finishedAt?: Date} | null>(null);
  const [folderBackup, setFolderBackup] = useState<{message: string; error?: boolean} | null>(null);
  const storageCheck = useRef(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const backupCancel = useRef<AbortController | undefined>(undefined);
  const [exporting, setExporting] = useState(false);
  const actionRunning=useRef(false);
  const ticket = useRef(0);
  const choicesLoaded = bookState?.owner === owner && bookState.shelf === shelf;
  const books = choicesLoaded ? bookState.books : [];
  const choice = books.find(item => item.key === bookId);
  const book = choice && choice.mode !== 'research' && loadedBook?.key === owner+':'+choice.key ? loadedBook.book : undefined;
  const currentChapter=book?Math.max(0,Math.min(book.chapters.length-1,loadedBook?.chapter??0)):0;
  const chapters=scope==='all'?undefined:scope==='current'?[currentChapter]:scope==='selected'?[...selectedChapters].sort((a,b)=>a-b):[Number(scope)];
  const selectionKey=JSON.stringify([owner,bookId,scope,chapters]);
  const prepared=preparedState?.key===selectionKey&&preparedState.book===book?preparedState.value:undefined;
  const selectedTask=taskState?.owner===owner&&taskState.book===book?taskState.value:undefined;
  const sameScope=JSON.stringify(selectedTask?.chapters||null)===JSON.stringify(chapters||null);
  const task=prepared&&sameScope&&selectedTask?.revision===prepared.revision&&selectedTask.spec===PREPROCESS_VERSION?selectedTask:undefined;
  const needsAcknowledgement=task?.status==='uncertain'||task?.needsAcknowledgement===true;
  const acknowledgementKey=JSON.stringify([selectionKey,task?.runId||task?.revision,task?.inFlight,task?.status,task?.needsAcknowledgement]),acknowledge=acknowledgement===acknowledgementKey;
  const processed=task?Math.min(task.total,task.processed??task.completed):0,pending=(task?.partialBatches??0)+(task?.failedBatches??0),pendingKnown=task?.partialBatches!==undefined||task?.failedBatches!==undefined;
  const unconfirmed=(task?.unconfirmed||0)+(needsAcknowledgement?(task?.reserved||0):0);
  const recentResearch = useRef(researchPreparation.progress);
  recentResearch.current = researchPreparation.progress;
  useEffect(() => {
    if (!open || !showPreprocess) return;
    let active = true;
    async function loadChoices() {
      const found: BookChoice[] = shelf === 'research'
        ? (await listLocalResearchPapers(owner)).map(row => ({key: shelf+':'+row.id, id: row.id, mode: shelf, title: row.userTitle || row.title, chapter: 0}))
        : (await (shelf === 'chinese' ? listLocalChineseBooks(owner) : listLocalBooks(owner))).map(row =>
          ({key: shelf+':'+row.id, id: row.id, mode: shelf, title: row.title, chapter: row.chapter || 0}));
      if (!active) return;
      setBookState({owner, shelf, books: found});
      const recent = recentResearch.current;
      const current = shelf === mode ? initialBookId : undefined;
      const preferred = shelf === 'research' ? (recent?.running ? recent.paperId : current || recent?.paperId) : current;
      setBookId(previous => found.find(row => row.id === preferred)?.key || found.find(row => row.key === previous)?.key || found[0]?.key || '');
    }
    void loadChoices().catch(error => {if (active) setError(readerErrorMessage(error, '书架读取失败，请重新打开。'));});
    return () => {active = false;};
  }, [open, showPreprocess, owner, shelf, mode, initialBookId]);
  function changeBook(key: string) {
    if (key && key === bookId) return;
    setError(''); setMessage(''); setAcknowledgement('');
    setScope('all'); setSelectedChapters([]); setLoadedBook(undefined); setBookId(key);
  }
  useEffect(()=>{
    if(!open||!showPreprocess||!choice||choice.mode==='research')return;
    const textShelf=choice.mode;
    let active=true;
    void localGet<ReaderBook>(owner,choice.mode+':book:'+choice.id).then(async value=>{
      if(!active)return;
      if(!value)throw new Error('这本书的正文无法读取，请重新连接资料库。');
      const taskId=await preprocessingTarget(owner,textShelf,choice.id,value);
      if(!active)return;
      const saved = await getPreprocessTask(owner, taskId, value);
      if(!active)return;
      const chapter = initialBookId===choice.id && choice.mode===mode && initialChapter!==undefined ? initialChapter : choice.chapter;
      setTaskState({owner,book:value,value:saved});
      setLoadedBook({key:owner+':'+choice.key,book:value,taskId,shelf:textShelf,chapter});
      const resume = saved?.status !== 'completed' && saved?.status !== 'cancelled' ? saved?.chapters : undefined;
      if (resume?.length && resume.every(index => index >= 0 && index < value.chapters.length)) {
        setScope(resume.length === 1 ? String(resume[0]) : 'selected');
        setSelectedChapters(resume);
      } else {setScope('all');setSelectedChapters([]);}
    }).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[open,showPreprocess,owner,choice,initialBookId,initialChapter,mode]);
  useEffect(() => {
    if (native || !open || intent !== 'manage' || busy || disk.status !== 'browser') return;
    const check = ++storageCheck.current;
    let active = true;
    void (async () => {
      try {
        const storage = navigator.storage;
        const granted = await storage?.persisted?.();
        if (active && check === storageCheck.current) {
          setStorageProtection(granted ? 'granted' : typeof storage?.persist === 'function' ? 'ordinary' : 'unsupported');
        }
      } catch {
        if (active && check === storageCheck.current) setStorageProtection('error');
      }
    })();
    return () => { active = false; };
  }, [native, open, intent, busy, disk.status]);
  useEffect(() => {
    if (!open || intent !== 'manage') return;
    const update = () => setBackupActivity(readBackupActivity(owner));
    queueMicrotask(update);
    window.addEventListener(backupActivityEvent, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(backupActivityEvent, update);
      window.removeEventListener('storage', update);
    };
  }, [open, intent, owner]);
  useEffect(()=>{
    if(!open||!showPreprocess||!book||chapters?.length===0)return;
    const id=++ticket.current;let active=true;
    void prepareBookPreprocessing(book,chapters).then(value=>{
      if(!active||id!==ticket.current)return;
      setPreparedState({key:selectionKey,book,value});
    }).catch(e=>{if(active&&id===ticket.current)setError(e.message);});
    return()=>{active=false;};
  },[book,open,showPreprocess,selectionKey]);
  useEffect(()=>{
    if(!open||!showPreprocess||!owner)return;
    let active=true;
    const loadOverview=async()=>{
      const [ai,local]=await Promise.all([
        preprocessTasks(owner).catch(()=>[]),
        listBookLocalIndexTasks(owner).catch(()=>[]),
      ]);
      if(!active)return;
      setQueueOverview({
        ai:ai.filter(t=>t&&(t.status==='running'||t.queueId||(t.status==='paused'&&t.completed>0&&t.completed<t.total))),
        local:local.filter(t=>t&&['queued','indexing','waiting-model','embedding'].includes(t.status)),
      });
    };
    void loadOverview();
    window.addEventListener('transight-preprocess-changed',loadOverview);
    const unsub=subscribeBookLocalIndex(loadOverview);
    const timer=setInterval(loadOverview,2500);
    return()=>{active=false;window.removeEventListener('transight-preprocess-changed',loadOverview);unsub();clearInterval(timer);};
  },[open,showPreprocess,owner]);
  useEffect(()=>{
    if(!open||!showPreprocess||!book||!loadedBook||chapters?.length===0)return;
    let active=true,requested=0;
    const refreshTask=()=>{const request=++requested;void getPreprocessTask(owner,loadedBook.taskId,book).then(value=>{if(active&&request===requested)setTaskState({owner,book,value});}).catch(e=>{if(active&&request===requested)setError(e.message);});};
    refreshTask();window.addEventListener('transight-preprocess-changed',refreshTask);const timer=setInterval(refreshTask,2500);
    return()=>{active=false;window.removeEventListener('transight-preprocess-changed',refreshTask);clearInterval(timer);};
  },[open,showPreprocess,owner,book,loadedBook]);
  useEffect(() => {
    if (!open || !prepared) return;
    let live = true;
    void remainingPreprocessEstimate(owner, prepared).then(usage => {if (live) setRemaining({owner, prepared, usage});})
      .catch(e => {if (live) setError(readerErrorMessage(e, '读取预处理进度失败，请重新打开。'));});
    return () => {live = false;};
  }, [open, owner, prepared, task?.status]);
  const usage = prepared && remaining?.owner === owner && remaining.prepared === prepared ? remaining.usage : undefined;
  const cost = usage ? preparationEstimate(usage) : undefined;
  async function run(work:()=>Promise<unknown>,success?:string){if(actionRunning.current)return;actionRunning.current=true;setBusy(true);setError('');setMessage('');try{await work();if(success)setMessage(success);}catch(e){if(fileSelectionCancelled(e))setMessage('已取消操作。');else setError(readerErrorMessage(e, '操作未完成，请重试。'));}finally{actionRunning.current=false;setBusy(false);}}
  async function finishPendingBeforeBackup() {
    if (beforeLibraryChange && !await beforeLibraryChange()) throw new Error('最近的阅读进度或修改尚未保存，已停止导出。请先重试保存。');
  }
  async function findPrivateLibraries() {
    await run(async () => {
      const folders = await listPrivateDiskLibraries();
      setPrivateLibraries(folders);
      setPrivateTarget(folders.find(folder => folder.id !== disk.id)?.id ?? '');
      if (!folders.some(folder => folder.id !== disk.id)) setMessage('此设备暂时只有当前资料库。');
    });
  }
  async function changePrivateLibrary(mode: 'create' | 'open') {
    await run(async () => {
      const library = mode === 'open'
        ? await openPrivateDiskLibrary(privateTarget, beforeLibraryChange)
        : await selectDiskLibrary('create', beforeLibraryChange, privateName);
      setMessage(`已打开「${library.name}」。`);
      onOpenChange(false);
    });
  }
  async function openFolderLibrary(mode: 'create' | 'open') {
    await run(async () => {
      try {
        const library = await selectDiskLibrary(mode, beforeLibraryChange);
        setMessage(`已打开「${library.name}」。`);
        onOpenChange(false);
      } catch (error) {
        throw new Error(libraryAccessError(error));
      }
    });
  }
  async function openBrowserLibrary(id?: string) {
    await run(async () => {
      if (beforeLibraryChange && !await beforeLibraryChange()) throw new Error('当前资料尚未保存，请重试保存后再切换。');
      activateBrowserLibrary(id);
      onOpenChange(false);
    });
  }
  async function requestStorageProtection() {
    ++storageCheck.current;
    setStorageRequest({message: '正在向浏览器申请持久存储…'});
    await run(async () => {
      let message: string;
      try {
        const storage = navigator.storage;
        if (typeof storage?.persist !== 'function') {
          setStorageProtection('unsupported');
          message = '当前浏览器无法接受持久存储申请。';
        } else {
          const granted = await storage.persist();
          setStorageProtection(granted ? 'granted' : 'ordinary');
          message = granted ? '本次申请成功。' : '本次申请未获授权。你可以继续保存资料，也可以导出备份。';
        }
      } catch {
        message = '浏览器未能完成本次申请，可以重试或导出备份。';
      }
      setStorageRequest({message, finishedAt: new Date()});
    });
  }
  async function backup() {
    const controller = new AbortController();
    backupCancel.current = controller;
    setExporting(true);
    try {await run(async () => {
      await finishPendingBeforeBackup();
      const native = portableFiles();
      if (native) {
        const target = await native.createWriter(`Transight-Open-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.zip`);
        const snapshot = startBackupActivity(owner);
        try {
          const archive = await writeLocalArchive(owner, target.stream, {onProgress: setMessage, signal: controller.signal});
          controller.signal.throwIfAborted();
          backupCancel.current = undefined;
          setExporting(false);
          const saved = await target.finish(archive.bytes);
          finishBackupActivity(owner, snapshot, 'file');
          setMessage(`资料包「${saved.name}」已保存并校验，共 ${archive.records} 条记录。`);
        } catch (error) {await target.abort().catch(() => {});throw error;}
        return;
      }
      const snapshot = startBackupActivity(owner);
      const result = await exportLocalArchive(owner, {onProgress: setMessage, signal: controller.signal});
      const saved = result.status === 'saved';
      finishBackupActivity(owner, snapshot, saved ? 'file' : 'download');
      setMessage(saved
        ? `资料包「${result.filename}」已保存，共 ${result.records} 条记录。`
        : `资料包「${result.filename}」已生成，请确认下载完成。`);
    });} finally {
      backupCancel.current = undefined;
      setExporting(false);
    }
  }
  async function backupToFolder() {
    const picker = (window as Window & {showDirectoryPicker?: BackupDirectoryPicker}).showDirectoryPicker;
    if (typeof picker !== 'function') {
      setFolderBackup({message: '当前浏览器不支持直接选择文件夹。请点「导出全部资料」下载 ZIP，再保存到你选的盘符。'});
      return;
    }
    setFolderBackup({message: '请选择一个备份文件夹…'});
    await run(async () => {
      await finishPendingBeforeBackup();
      const snapshot = startBackupActivity(owner);
      let target: FileSystemDirectoryHandle;
      try {
        target = await picker.call(window, {id: 'transight-backups', mode: 'readwrite'});
      } catch (error) {
        setFolderBackup(error instanceof DOMException && error.name === 'AbortError'
          ? {message: '未选择可写文件夹。你可以重新选择，或直接导出 ZIP。'}
          : {message: '无法获得文件夹写入权限。请换一个文件夹，或直接导出 ZIP。', error: true});
        return;
      }
      let folder: FileSystemDirectoryHandle | undefined;
      try {
        const name = `Transight-Open-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
        // Keep the preceding backup available if a new export is interrupted.
        folder = await target.getDirectoryHandle(name, {create: true});
        const file = await folder.getFileHandle(`${name}.zip`, {create: true});
        const archive = await writeLocalArchive(owner, await file.createWritable(), {onProgress: message => setFolderBackup({message})});
        if ((await file.getFile()).size !== archive.bytes) throw new Error('写入后的资料包大小不符。');
        finishBackupActivity(owner, snapshot, 'file');
        setFolderBackup({message: `资料包已保存到 ${target.name} → ${folder.name}，共 ${archive.records} 条记录。`});
      } catch (error) {
        const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
        const partial = folder ? `「${folder.name}」里的本次备份不完整，请重新导出。` : '请重试或直接导出 ZIP。';
        setFolderBackup({message: `未能完成文件夹备份。${partial}${detail}`, error: true});
      }
    });
  }
  function chooseImport(preprocess:boolean){onOpenChange(false);onImport?.({preprocess});}
  const archiveContents=<details className="local-data-includes"><summary>资料包内容</summary><ul className="local-data-contents"><li>书籍、文献、笔记、高亮、书签与收藏</li><li>阅读进度、设置、词典、已保存的 AI 结果与用量记录</li></ul></details>;
  return <Sheet open={open} onOpenChange={value=>{if(value||!busy)onOpenChange(value);}}><SheetContent className="local-data-sheet" data-intent={intent}
    onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
    onCloseAutoFocus={event => {
      onAfterClose();
      const trigger = returnFocus.current;
      if (trigger?.isConnected && !document.querySelector('[role="dialog"]:not([data-state="closed"])')) {
        event.preventDefault();
        trigger.focus({preventScroll: true});
      }
    }}><SheetHeader><SheetTitle>{intent==='import'?'选择导入方式':intent==='preprocess'?'AI 深度预处理':'资料备份与迁移'}</SheetTitle><SheetDescription className="sr-only">{intent==='import'?'导入书籍或资料包':intent==='preprocess'?'选择处理范围并查看预计用量':'导出、导入与管理阅读资料'}</SheetDescription></SheetHeader><div className="local-data-body">
    {intent==='import'?<section className="local-data-section">
      <div className="local-data-actions local-data-location"><p>将保存到<strong>{disk.status==='ready' ? `「${libraryName}」` : '浏览器资料库'}</strong></p>{canSelectDiskLibrary() && onManage && <Button variant="ghost" onClick={onManage}>更换保存位置</Button>}</div>
      <button className="local-import-choice" onClick={()=>chooseImport(false)}><BookOpen className="local-import-symbol" size={24} aria-hidden="true"/><strong>直接导入</strong><span>保存到书架，直接开始阅读</span><ArrowRight className="local-import-arrow" size={20} aria-hidden="true"/></button>
      <button className="local-import-choice" onClick={()=>chooseImport(true)}><Sparkles className="local-import-symbol" size={24} aria-hidden="true"/><strong>处理后导入</strong><span>先加入书架，再在后台进行 AI 处理</span><ArrowRight className="local-import-arrow" size={20} aria-hidden="true"/></button>
      {mobile && mode === 'chinese' && <small>扫描 PDF 请使用科研阅读。</small>}
      {onManage && <button className="local-import-archive" onClick={onManage}><Archive size={20}/><span><strong>导入 ZIP 资料包</strong></span><ChevronRight size={18}/></button>}
    </section>:<>
    {native && intent==='manage' && <section className="local-data-section local-data-transfer">
      <div className="local-data-library-line"><FolderOpen size={20}/><div>
      <h3>当前资料库</h3>
      <p role="status">{disk.status==='ready'||disk.status==='browser' ? libraryName : '请连接资料库'}</p>{!privateLibrary&&disk.path&&<p className="local-data-path">{disk.path}</p>}
      </div>{!privateLibrary && disk.status==='ready' && <Button variant="ghost" disabled={busy} onClick={()=>void run(openCurrentDiskLibraryFolder)}>打开文件夹</Button>}</div>
      <div className="local-data-export">
        <h3><Archive size={19}/>导出 ZIP 资料包</h3>

        {archiveContents}
        <div className="local-data-actions">
          <Button disabled={busy || (disk.status!=='ready' && disk.status!=='browser')} onClick={backup}><Download size={17}/>导出全部资料</Button>
          {exporting && <Button variant="ghost" onClick={() => backupCancel.current?.abort()}>取消导出</Button>}
        </div>
        {backupActivity?.at && <small>上次生成资料包：{new Date(backupActivity.at).toLocaleString('zh-CN')}{backupActivity.exported!==backupActivity.revision?' · 有新修改尚未导出':''}</small>}
      </div>
      <div className="local-data-import">
        <h3>导入 ZIP 资料包</h3>
        <p>选择 ZIP 文件，无需解压。</p>
        <LibraryArchiveRestore disabled={busy} preferFolder={disk.status!=='browser'} beforeSwitch={beforeLibraryChange} onBusyChange={setBusy}/>
      </div>
      <p className="local-data-key-note">API 密钥不随资料包迁移。</p>
      {privateLibrary && <details className="local-data-more" onToggle={event => {
        if (event.currentTarget.open && !busy) void findPrivateLibraries();
      }}>
        <summary>切换或创建资料库</summary>
        {privateLibraries.some(folder => folder.id !== disk.id) && <>
          <label className="library-restore-field">选择应用内资料库
            <ReaderSelect label="选择应用内资料库" value={privateTarget} disabled={busy} onChange={setPrivateTarget}
              options={[{value: '', label: '选择资料库'}, ...privateLibraries.filter(folder => folder.id !== disk.id).map(folder => ({value: folder.id, label: folder.name}))]}/>
          </label>
          <Button variant="outline" disabled={busy || !privateTarget} onClick={() => void changePrivateLibrary('open')}>切换资料库</Button>
        </>}
        <label className="library-restore-field">新资料库名称
          <input maxLength={80} value={privateName} onChange={event => setPrivateName(event.target.value)} disabled={busy}/>
        </label>
        <Button variant="outline" disabled={busy || !privateName.trim()} onClick={() => void changePrivateLibrary('create')}>创建资料库</Button>
      </details>}
      {!privateLibrary && <details className="local-data-more">
        <summary>更多操作</summary>
        <div className="local-data-actions">
          <Button variant="outline" disabled={busy} onClick={()=>void openFolderLibrary('open')}>切换资料库</Button>
          <Button variant="outline" disabled={busy} onClick={()=>void openFolderLibrary('create')}>创建资料库</Button>
        </div>
      </details>}
      {message && <p className="local-data-message" role="status">{message}</p>}
      {error && <p className="local-data-error" role="alert">{error}</p>}
    </section>}
    {!native && intent==='manage' && <><section className="local-data-section">
      <h3>资料库位置</h3>
      <p role="status">{disk.status==='ready' ? `文件夹资料库 · ${disk.name || '已连接'}` : '浏览器资料库 · 自动保存'}</p>
      {disk.status==='browser' && <>
        <p>网站存储占用 {space || '正在读取…'}</p>
        <p role="status">{storageProtectionLabels[storageProtection]}</p>
        <small>清理网站数据可能移除浏览器资料，请在清理前导出资料包。</small>
      </>}
      {canSelectDiskLibrary() && <div className="local-data-actions">
        <Button variant={disk.status==='browser'?'outline':'default'} disabled={busy} onClick={()=>void openFolderLibrary('create')}>创建空白文件夹资料库</Button>
        <Button variant="outline" disabled={busy} onClick={()=>void openFolderLibrary('open')}>打开已有资料库</Button>
        {disk.status==='ready' && <Button variant="ghost" disabled={busy} onClick={()=>void openBrowserLibrary()}>打开浏览器资料库</Button>}
      </div>}
      {browserLibraries().filter(library=>library.id!==owner).map(library=><Button key={library.id} variant="outline" disabled={busy} onClick={()=>void openBrowserLibrary(library.id)}>{library.name}</Button>)}
    </section><section className="local-data-section">
      <h3>备份与恢复</h3>
      <p role="status">{backupActivity?.at ? `上次生成资料包 ${new Date(backupActivity.at).toLocaleString('zh-CN')}` : '此浏览器尚无导出记录。'}</p>
      {backupActivity?.at && backupActivity.exported !== backupActivity.revision && <p role="status">有新修改尚未导出。</p>}
      {backupActivity?.destination === 'download' && <small>请在设备的下载记录中确认资料包已保存。</small>}
      <div className="local-data-actions">
        <Button disabled={busy} onClick={backup}>导出全部资料</Button>
        {exporting && <Button variant="ghost" onClick={() => backupCancel.current?.abort()}>取消导出</Button>}
        {canSelectDiskLibrary() && !portableFiles() && <Button variant="ghost" disabled={busy} onClick={backupToFolder}>备份到文件夹</Button>}
        {disk.status==='browser' && <Button variant="ghost" disabled={busy || storageProtection === 'checking' || storageProtection === 'granted' || storageProtection === 'unsupported'} onClick={requestStorageProtection}>
          {storageRequest && !storageRequest.finishedAt ? '正在申请…' : storageProtection === 'granted' ? '已获持久存储授权' : '申请持久存储'}
        </Button>}
      </div>
      {folderBackup && <p role={folderBackup.error ? 'alert' : 'status'}>{folderBackup.message}</p>}
      <p role="status" hidden={!storageRequest}>
        {storageRequest?.message}{storageRequest?.finishedAt && <small>（{storageRequest.finishedAt.toLocaleTimeString('zh-CN', {hour12: false})}）</small>}
      </p>
      <LibraryArchiveRestore disabled={busy} preferFolder={disk.status==='ready'||prefersFolderLibrary()} previousBrowserLibrary={disk.status==='browser'?owner:undefined} beforeSwitch={beforeLibraryChange} onBusyChange={setBusy}/>
      {archiveContents}<p className="local-data-key-note">API 密钥不随资料包迁移。</p>
      {message && <p className="local-data-message" role="status">{message}</p>}
      {error && <p className="local-data-error" role="alert">{error}</p>}
    </section></>}
    {showPreprocess&&<section className="local-data-section preprocess-selection">
      {intent === 'preprocess' && <PreparationBalance scope={preprocessingSelectionScope(shelf)}/>}
      {(queueOverview.ai.length>0||queueOverview.local.length>0)&&<div className="local-preprocess-queue" role="region" aria-label="正在进行的后台任务">
        {queueOverview.local.map(item=><div key={`local:${item.shelf}:${item.bookId}`} className="preprocess-queue-item">
          <span className="preprocess-kind-tag is-local">普通处理</span>
          <strong title={item.title}>《{item.title}》</strong>
          <span>{item.status==='indexing'?'关键词索引中':item.status==='waiting-model'?'准备本地模型':`${item.completed}/${item.total} 段`}</span>
        </div>)}
        {queueOverview.ai.map(item=><div key={`ai:${item.shelf||''}:${item.bookId}`} className="preprocess-queue-item">
          <span className="preprocess-kind-tag is-ai">AI 深度预处理</span>
          <strong title={item.title}>《{item.title}》</strong>
          <span>{item.queueId?'排队中':item.status==='running'?`处理中 ${item.completed}/${item.total} 批`:item.pauseReason==='offline'?`断网待续 ${item.completed}/${item.total} 批`:`已暂停 ${item.completed}/${item.total} 批`}</span>
        </div>)}
      </div>}
      {!mobile&&<label>书架<ReaderSelect label="预处理书架" value={shelf} disabled={busy}
        options={[{value: 'english', label: '英语书架'}, {value: 'chinese', label: '中文书架'}, {value: 'research', label: '科研文献库'}]}
        onChange={value => {changeBook(''); setDesktopShelf(value);}}/></label>}
      <label>{shelf==='research'?'文献':'书籍'}<ReaderSelect label={shelf==='research'?'选择文献':'预处理书籍'} value={bookId}
        disabled={busy||!books.length} onChange={changeBook}
        options={books.length ? books.map(item => ({value: item.key, label: item.title})) : [{
          value: '', label: !choicesLoaded ? '正在读取书架…' : shelf==='research' ? '请先导入 PDF 文献' : '请先在此书架导入书籍',
        }]}/></label>
      {shelf!=='research'&&<BookLocalIndexStatus key={`${owner}:${shelf}:${book?.id||''}`} owner={owner} shelf={shelf} book={book}/>}
      {choice?.mode==='research'&&<><ReasoningSelect key={shelf} scope={preprocessingSelectionScope(shelf)} variant="settings" disabled={busy}/><ResearchPreparationControls owner={owner} paperId={choice.id} preparation={researchPreparation}
        onConfigure={onConfigureAI&&(()=>{onOpenChange(false);onConfigureAI();})}
        onAsk={onAskResearch&&(async id=>{if(await onAskResearch(id))onOpenChange(false);})}/></>}
      {book&&loadedBook&&<div className="preprocess-ai-card" aria-label="AI 深度预处理">
        <div className="preprocess-ai-card-head">
          <h3>AI 深度预处理</h3>
          <span className="preprocess-ai-badge" data-status={task?.queueId?'queued':task?.status||'idle'}>
            {task?.queueId?'排队中':task?statusLabels[task.status]:'未启动'}
          </span>
        </div>
        <ReasoningSelect key={shelf} scope={preprocessingSelectionScope(shelf)} variant="settings" disabled={busy}/>
        <label>范围<ReaderSelect label="预处理范围" value={scope}
          onChange={value => {setError('');setMessage('');setAcknowledgement('');setScope(value);}}
          options={[{value: 'all', label: '整本书'}, {value: 'current', label: '当前章节'}, {value: 'selected', label: '选择多个章节'},
            ...book.chapters.map((chapter, index) => ({value: String(index), label: chapter.title || `第 ${index+1} 节`}))]}/></label>{scope==='selected'&&<fieldset className="chapter-checklist" aria-label="预处理多个章节">
          <legend>选择章节（可多选）</legend>
          <div>{book.chapters.map((chapter, index) => <label key={index}>
            <input type="checkbox" checked={selectedChapters.includes(index)} onChange={event => {
              const checked = event.currentTarget.checked;
              setSelectedChapters(current => checked ? [...current, index] : current.filter(item => item !== index));
            }}/><span>{chapter.title || `第 ${index+1} 节`}</span>
          </label>)}</div>
        </fieldset>}{chapters?.length === 0 ? <p>请选择至少一个章节。</p> : cost ? <PreparationEstimate value={cost} scope={preprocessingSelectionScope(shelf)}/> : <p role="status">正在估算本次用量…</p>}{task&&<div className="local-preprocess-status" role="status" aria-live="polite"><strong>进度：已处理 {processed} / {task.total} 批（完整 {task.completed} 批{pending>0?` · 待补 ${pending} 批`:''}）</strong><progress aria-label="预处理已处理批次" value={processed} max={task.total||1}/><PreprocessTaskDetails task={task} owner={owner} book={book} prepared={prepared}/>{unconfirmed>0&&<span>未确认请求另保留估算 {unconfirmed.toLocaleString()} tokens；结果与费用尚未确认。</span>}{task.retry&&<p>自动补全：第 {task.retry.batchNumber}/{task.total} 批，第 {task.retry.attempt}/{task.retry.maxAttempts} 次尝试。{task.retry.reason}</p>}{task.error&&<p>{task.error}</p>}{needsAcknowledgement&&<label><input type="checkbox" checked={acknowledge} onChange={e=>setAcknowledgement(e.target.checked?acknowledgementKey:'')}/>我已了解重试未确认批次可能再次计费</label>}</div>}<div className="local-data-actions"><Button disabled={busy||!prepared||!cost||!!task?.queueId||task?.status==='running'||task?.status==='completed'||!!task?.inFlight&&!needsAcknowledgement||needsAcknowledgement&&!acknowledge} onClick={()=>run(()=>startPreprocessing(owner,book,chapters,acknowledge,{shelf:loadedBook.shelf,chapter:currentChapter}),'后台处理已启动，你可以继续阅读。')}>{task?.queueId?'排队中':task?.status==='completed'?'所选范围已完成':task?.status==='running'?'后台处理中':task?.inFlight&&!needsAcknowledgement?'正在保存当前批次':task?'继续后台处理':'开始后台处理'}</Button>{(task?.status==='running'||task?.queueId)&&<Button variant="outline" disabled={busy} onClick={()=>run(()=>pausePreprocessing(owner,loadedBook.taskId))}>暂停</Button>}{task&&task.status!=='completed'&&<Button variant="ghost" disabled={busy||task.status==='cancelled'} onClick={()=>run(()=>cancelPreprocessing(owner,loadedBook.taskId))}>取消任务</Button>}</div></div>}</section>}</>}
    {intent!=='manage'&&message&&<p className="local-data-message" role="status">{message}</p>}{intent!=='manage'&&error&&<p className="local-data-error" role="alert">{error}</p>}{busy&&<p role="status">正在处理本机资料…</p>}
  </div></SheetContent></Sheet>;
}
