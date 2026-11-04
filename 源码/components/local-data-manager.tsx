'use client';
import {useEffect,useRef,useState,useCallback} from 'react';
import {Button} from './ui/button';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from './ui/sheet';
import {localList} from '@/lib/local-data/database';
import {copyLocalArchiveRecords,exportLocalArchive,exportLocalBackupParts,writeLocalArchive} from '@/lib/local-data/backup';
import {prepareOfflineReader} from '@/lib/local-data/offline';
import {canSelectDiskLibrary, prepareDiskLibraryImport, openCurrentDiskLibraryFolder, selectDiskLibrary, useBrowserLibrary as activateBrowserLibrary} from '@/lib/local-data/disk-library';
import {libraryAccessError, prefersFolderLibrary, useDiskLibraryState} from './library-access';
import {backupActivityEvent, finishBackupActivity, readBackupActivity, startBackupActivity} from './library-backup-status';
import LibraryArchiveRestore from './library-archive-restore';
import {browserLibraries, rememberBrowserLibrary} from './library-browser-list';
import {prepareBookPreprocessing,getPreprocessTask,startPreprocessing,pausePreprocessing,cancelPreprocessing,preprocessConnectionIdentity,type PreparedBook,type PreprocessTask} from '@/lib/local-assist/preprocessing';
import type {ReaderBook} from '@/lib/sample-book';
import {portableFiles, savePortableBlob, fileSelectionCancelled} from '@/lib/portable-files';
import {PREPROCESS_VERSION} from '@/lib/local-assist/preprocessing-core';
import {readerErrorMessage} from '@/lib/reader-error-message';
import './local-data-manager.css';
const statusLabels:Record<PreprocessTask['status'],string>={paused:'已暂停',running:'后台处理中',completed:'已完成',failed:'已处理，部分待补',uncertain:'上次结果未确认','budget-paused':'预算不足',cancelled:'已取消'};
const storageProtectionLabels = {
  checking: '正在检查持久存储…',
  granted: '浏览器已授予持久存储。',
  ordinary: '浏览器未授予持久存储，资料仍按普通方式保存在本机。',
  unsupported: '当前浏览器未提供持久存储申请，资料仍按普通方式保存在本机。',
  error: '无法确认持久存储状态，请稍后重试。',
};
type BackupDirectoryPicker = (options: {id: string; mode: 'readwrite'}) => Promise<FileSystemDirectoryHandle>;

export default function LocalDataManager({owner,open,onOpenChange,intent='manage',onImport,onManage,beforeLibraryChange}:{owner:string;open:boolean;onOpenChange:(value:boolean)=>void;intent?:'manage'|'preprocess'|'import';onImport?:()=>void;onManage?:()=>void;beforeLibraryChange?:()=>Promise<boolean>}){
  const disk = useDiskLibraryState();
  const native = typeof document !== 'undefined' && document.documentElement.classList.contains('transight-native');
  const showPreprocess = intent === 'preprocess' || (!native && intent === 'manage');
  const [backupActivity, setBackupActivity] = useState<ReturnType<typeof readBackupActivity>>();
  const [bookState,setBookState]=useState<{owner:string;books:ReaderBook[]}>({owner,books:[]}),[bookId,setBookId]=useState(''),[scope,setScope]=useState('all');
  const [preparedState,setPreparedState]=useState<{key:string;book:ReaderBook;value:PreparedBook}>(),[taskState,setTaskState]=useState<{owner:string;book:ReaderBook;value:PreprocessTask|undefined}>(),[budgets,setBudgets]=useState<Record<string,string>>({});
  const [model,setModel]=useState(''),[official,setOfficial]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[space,setSpace]=useState(''),[acknowledgement,setAcknowledgement]=useState('');
  const [storageProtection, setStorageProtection] = useState<keyof typeof storageProtectionLabels>('checking');
  const [storageRequest, setStorageRequest] = useState<{message: string; finishedAt?: Date} | null>(null);
  const [folderBackup, setFolderBackup] = useState<{message: string; error?: boolean} | null>(null);
  const storageCheck = useRef(0);
  const ticket=useRef(0),refreshTicket=useRef(0),books=bookState.owner===owner?bookState.books:[],book=books.find(item=>item.id===bookId),selectionKey=JSON.stringify([owner,bookId,scope]);
  const prepared=preparedState?.key===selectionKey&&preparedState.book===book?preparedState.value:undefined;
  const selectedTask=taskState?.owner===owner&&taskState.book===book?taskState.value:undefined;
  const sameScope=scope==='all'?!selectedTask?.chapters?.length:selectedTask?.chapters?.length===1&&selectedTask.chapters[0]===Number(scope);
  const task=prepared&&sameScope&&selectedTask?.revision===prepared.revision&&selectedTask.spec===PREPROCESS_VERSION?selectedTask:undefined;
  const needsAcknowledgement=task?.status==='uncertain'||task?.needsAcknowledgement===true;
  const budget=budgets[selectionKey]??'600000',acknowledgementKey=JSON.stringify([selectionKey,task?.runId||task?.revision,task?.inFlight,task?.status,task?.needsAcknowledgement]),acknowledge=acknowledgement===acknowledgementKey;
  const processed=task?Math.min(task.total,task.processed??task.completed):0,pending=(task?.partialBatches??0)+(task?.failedBatches??0),pendingKnown=task?.partialBatches!==undefined||task?.failedBatches!==undefined;
  const unconfirmed=(task?.unconfirmed||0)+(needsAcknowledgement?(task?.reserved||0):0);
  const refresh=useCallback(async()=>{const request=++refreshTicket.current,groups=await Promise.all(['english:book:','chinese:book:'].map(prefix=>localList<unknown>(owner,prefix)));const found=new Map<string,ReaderBook>();for(const row of groups.flat()){const value=row.value as {book?:ReaderBook;chapters?:unknown;id?:string};const candidate=(value?.book||value) as ReaderBook;if(Array.isArray(candidate?.chapters)&&candidate.id&&typeof candidate.title==='string')found.set(candidate.id,candidate);}if(request!==refreshTicket.current)return;setBookState({owner,books:[...found.values()]});setBookId(id=>found.has(id)?id:[...found.keys()][0]||'');},[owner]);
  useEffect(()=>{if(!open||!showPreprocess)return;let active=true;queueMicrotask(()=>{if(active)void refresh().catch(e=>setError(e.message));});void navigator.storage?.estimate?.().then(value=>{if(active)setSpace(`${((value.usage||0)/1024/1024).toFixed(1)} MB / ${((value.quota||0)/1024/1024).toFixed(0)} MB`);}).catch(()=>{if(active)setSpace('当前浏览器无法查询');});return()=>{active=false;};},[open,refresh,showPreprocess]);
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
    if(!open||!book)return;
    const id=++ticket.current;let active=true;
    void prepareBookPreprocessing(book,scope==='all'?undefined:[Number(scope)]).then(value=>{
      if(!active||id!==ticket.current)return;
      setPreparedState({key:selectionKey,book,value});
      setBudgets(current=>current[selectionKey]!==undefined?current:{...current,[selectionKey]:String(Math.max(10000,Math.ceil((value.estimate.total+value.batches.length*1500)*1.15)))});
    }).catch(e=>{if(active&&id===ticket.current)setError(e.message);});
    return()=>{active=false;};
  },[book,scope,open,selectionKey]);
  useEffect(()=>{
    if(!open||!book)return;
    let active=true,requested=0;
    const refreshTask=()=>{const request=++requested;void getPreprocessTask(owner,book.id).then(value=>{if(active&&request===requested)setTaskState({owner,book,value});}).catch(e=>{if(active&&request===requested)setError(e.message);});};
    refreshTask();window.addEventListener('transight-preprocess-changed',refreshTask);const timer=setInterval(refreshTask,2500);
    return()=>{active=false;window.removeEventListener('transight-preprocess-changed',refreshTask);clearInterval(timer);};
  },[open,owner,book]);
  useEffect(()=>{if(!open||!showPreprocess)return;let live=true;void preprocessConnectionIdentity().then(value=>{if(live){setModel(`${value.source==='platform'?'平台默认':'自定义接口'} · ${value.model}`);setOfficial(value.source==='platform'&&value.model==='deepseek-flash');}}).catch(()=>{if(live)setModel('启动时检查所选 AI 接口');});return()=>{live=false;};},[open,showPreprocess]);
  async function run(work:()=>Promise<unknown>,success?:string){setBusy(true);setError('');setMessage('');try{await work();if(success)setMessage(success);}catch(e){if(fileSelectionCancelled(e))setMessage('已取消文件选择。此前保存的分卷会保留；恢复时仍需同一套全部分卷。');else setError(readerErrorMessage(e, '操作未完成，请重试。'));}finally{setBusy(false);}}
  async function finishPendingBeforeBackup() {
    if (beforeLibraryChange && !await beforeLibraryChange()) throw new Error('最近的阅读进度或修改尚未保存，已停止导出。请先重试保存。');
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
  async function copyBrowserLibrary() {
    await run(async () => {
      let target: Awaited<ReturnType<typeof prepareDiskLibraryImport>> | undefined;
      try {
        target = await prepareDiskLibraryImport();
        if (beforeLibraryChange && !await beforeLibraryChange()) throw new Error('当前资料尚未保存，请重试保存后再复制。');
        const result = await copyLocalArchiveRecords(owner, target.id, {onProgress: setMessage});
        rememberBrowserLibrary(owner, '原浏览器资料库');
        await target.activate();
        setMessage(`已复制 ${result.imported} 条记录到文件夹资料库。`);
        onOpenChange(false);
      } catch (error) {
        await target?.discard().catch(() => {});
        throw new Error(libraryAccessError(error));
      }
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
    await run(async () => {
      await finishPendingBeforeBackup();
      const native = portableFiles();
      if (native) {
        const target = await native.createWriter(`Transight-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.zip`);
        const snapshot = startBackupActivity(owner);
        try {
          const archive = await writeLocalArchive(owner, target.stream, {onProgress: setMessage});
          const saved = await target.finish(archive.bytes);
          finishBackupActivity(owner, snapshot, 'file');
          setMessage(`资料包「${saved.name}」已保存并校验，共 ${archive.records} 条记录。`);
        } catch (error) {await target.abort().catch(() => {});throw error;}
        return;
      }
      const snapshot = startBackupActivity(owner);
      const result = await exportLocalArchive(owner, {onProgress: setMessage});
      const saved = result.status === 'saved';
      finishBackupActivity(owner, snapshot, saved ? 'file' : 'download');
      setMessage(saved
        ? `资料包「${result.filename}」已保存，共 ${result.records} 条记录。`
        : `资料包「${result.filename}」已生成，请确认下载完成。`);
    });
  }
  async function backupSplit() {
    await run(async () => {
      await finishPendingBeforeBackup();
      const snapshot = startBackupActivity(owner);
      let count = 0;
      for await (const part of exportLocalBackupParts(owner, {onProgress: setMessage})) {
        if (portableFiles()) {
          await savePortableBlob(part.blob, part.filename);
          setMessage(`已保存并校验 ${++count}/${part.total} 卷。`);
        } else {
          const url = URL.createObjectURL(part.blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = part.filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          setMessage(`已生成 ${++count}/${part.total} 卷，请允许本站下载多个文件。`);
          await new Promise(resolve => setTimeout(resolve, 200));
        }
      }
      finishBackupActivity(owner, snapshot, portableFiles() ? 'file' : 'download');
      setMessage(portableFiles()
        ? `资料包已保存并校验，共 ${count} 卷。请保留整套 ZIP。`
        : `资料包已生成，共 ${count} 卷。请确认下载完成，并保留整套 ZIP。`);
    });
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
        const name = `Transight-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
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
  function chooseImport(deep:boolean){if(deep)sessionStorage.setItem('transight-deep-import:'+owner,String(Date.now()));else sessionStorage.removeItem('transight-deep-import:'+owner);onOpenChange(false);onImport?.();}
  return <Sheet open={open} onOpenChange={value=>{if(value||!busy)onOpenChange(value);}}><SheetContent className="local-data-sheet"><SheetHeader><SheetTitle>{intent==='import'?'选择导入方式':intent==='preprocess'?'AI 深度预处理':'本机资料'}</SheetTitle><SheetDescription>{intent==='import'?'书籍保存在当前设备，导入后即可阅读。':intent==='preprocess'?'为剧情问答准备人物和事件线索。':native?'资料保存在所选文件夹。':'资料保存在当前设备。外部 AI 仅在你发起任务时接收所需材料。'}</SheetDescription></SheetHeader><div className="local-data-body">
    {intent==='import'?<section className="local-data-section">
      <div className="local-data-actions local-data-location"><p>将保存到<strong>{disk.status==='ready' ? `「${disk.name || '文件夹资料库'}」` : '浏览器资料库'}</strong></p>{canSelectDiskLibrary() && onManage && <Button variant="ghost" onClick={onManage}>更换保存位置</Button>}</div>
      <button className="local-import-choice" onClick={()=>chooseImport(false)}><strong>普通导入 · 默认</strong><span>本地建立基础检索索引，直接开始阅读。</span></button>
      <button className="local-import-choice" onClick={()=>chooseImport(true)}><strong>AI 深度预处理 · 可选</strong><span>导入后查看费用预算，再决定是否后台整理人物、场景和事件。</span></button>
    </section>:<>
    {native && intent==='manage' && <section className="local-data-section">
      <h3>当前资料库</h3>
      <p role="status">{disk.status==='ready' ? disk.name || '文件夹资料库' : '请连接资料文件夹'}</p>
      <div className="local-data-actions">
        {disk.status==='ready' && <Button variant="outline" disabled={busy} onClick={()=>void run(openCurrentDiskLibraryFolder)}>打开文件夹</Button>}
        <Button disabled={busy || disk.status!=='ready'} onClick={backup}>导出全部资料</Button>
      </div>
      <LibraryArchiveRestore disabled={busy} preferFolder beforeSwitch={beforeLibraryChange} onBusyChange={setBusy}/>
      <details className="local-data-more">
        <summary>更多操作</summary>
        <div className="local-data-actions">
          <Button variant="outline" disabled={busy} onClick={()=>void openFolderLibrary('open')}>切换资料库</Button>
          <Button variant="outline" disabled={busy} onClick={()=>void openFolderLibrary('create')}>创建资料库</Button>
          <Button variant="ghost" disabled={busy || disk.status!=='ready'} onClick={backupSplit}>分卷导出</Button>
        </div>
      </details>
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
        {disk.status==='browser' && <Button disabled={busy} onClick={()=>void copyBrowserLibrary()}>复制现有资料到文件夹</Button>}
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
        <Button variant="ghost" disabled={busy} onClick={backupSplit}>分卷导出</Button>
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
      <small>资料包含原文件、批注、收藏、进度、阅读设置、词典和已保存的 AI 结果。API 密钥需另外配置。导入分卷时，请一次选中同一套的全部 ZIP。</small>
      {message && <p className="local-data-message" role="status">{message}</p>}
      {error && <p className="local-data-error" role="alert">{error}</p>}
    </section></>}
    {showPreprocess&&<section className="local-data-section"><label>书籍<select aria-label="预处理书籍" value={bookId} onChange={e=>{setError('');setMessage('');setAcknowledgement('');setScope('all');setBookId(e.target.value);}}>{!books.length&&<option value="">请先导入书籍</option>}{books.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>{book&&<><label>范围<select aria-label="预处理范围" value={scope} onChange={e=>{setError('');setMessage('');setAcknowledgement('');setScope(e.target.value);}}><option value="all">整本书</option>{book.chapters.map((chapter,index)=><option key={index} value={index}>{chapter.title||`第 ${index+1} 节`}</option>)}</select></label>{!native&&<p className="local-data-model">{model}</p>}{prepared?<p>共 {prepared.batches.length} 批。{official?`官方价格参考约 ¥${prepared.estimate.deepseekIdle.toFixed(2)}–${prepared.estimate.deepseekPeak.toFixed(2)}，最终按实际用量与时段计费。`:'费用以所选服务商计费为准。'}</p>:<p role="status">正在本地准备处理范围…</p>}<details><summary>用量与预算</summary>{prepared&&<p>预计输入 {prepared.estimate.input.toLocaleString()} / 输出 {prepared.estimate.output.toLocaleString()} tokens</p>}<label>本次总 token 上限<input aria-label="预处理token预算" type="number" min="1000" max="100000000" value={budget} onChange={e=>setBudgets(current=>({...current,[selectionKey]:e.target.value}))}/></label></details><small>本次任务会向 AI 服务发送所选原文。</small>{task&&<div className="local-preprocess-status" role="status" aria-live="polite"><strong>{statusLabels[task.status]} · 已处理 {processed}/{task.total} 批</strong><progress aria-label="预处理已处理批次" value={processed} max={task.total||1}/><span>完整 {task.completed} 批 · {pendingKnown||task.status!=='failed'?'待补 '+pending+' 批':'待补批数将在继续时核对'}</span><details><summary>用量详情</summary><span>{task.usageEstimated?'估算用量':'累计用量'}：输入 {task.input.toLocaleString()} / 输出 {task.output.toLocaleString()} tokens</span></details>{unconfirmed>0&&<span>未确认请求另保留估算 {unconfirmed.toLocaleString()} tokens；结果与费用尚未确认。</span>}{task.retry&&<p>自动补全：第 {task.retry.batchNumber}/{task.total} 批，第 {task.retry.attempt}/{task.retry.maxAttempts} 次尝试。{task.retry.reason}</p>}{task.error&&<p>{task.error}</p>}{needsAcknowledgement&&<label><input type="checkbox" checked={acknowledge} onChange={e=>setAcknowledgement(e.target.checked?acknowledgementKey:'')}/>我已了解重试未确认批次可能再次计费</label>}</div>}<div className="local-data-actions"><Button disabled={busy||!prepared||task?.status==='running'||task?.status==='completed'||!!task?.inFlight&&!needsAcknowledgement||needsAcknowledgement&&!acknowledge} onClick={()=>run(()=>startPreprocessing(owner,book,Number(budget),scope==='all'?undefined:[Number(scope)],acknowledge),'后台处理已启动，你可以继续阅读。')}>{task?.status==='completed'?'所选范围已完成':task?.status==='running'?'后台处理中':task?.inFlight&&!needsAcknowledgement?'正在保存当前批次':task?'继续后台处理':'开始后台处理'}</Button>{task?.status==='running'&&<Button variant="outline" disabled={busy} onClick={()=>run(()=>pausePreprocessing(owner,book.id))}>暂停</Button>}{task&&task.status!=='completed'&&<Button variant="ghost" disabled={busy||task.status==='cancelled'} onClick={()=>run(()=>cancelPreprocessing(owner,book.id))}>取消任务</Button>}</div></>}</section>}</>}
    {!native&&intent==='manage'&&<section className="local-data-section"><h3>离线阅读</h3><p>联网时先下载阅读器资源，之后断网可打开本机资料。新的 AI 请求需要联网和登录。</p><Button variant="outline" disabled={busy} onClick={()=>run(prepareOfflineReader,'离线阅读资源已准备完成。')}>准备离线阅读</Button><a href="/local">打开本机阅读入口</a></section>}
    {intent!=='manage'&&message&&<p className="local-data-message" role="status">{message}</p>}{intent!=='manage'&&error&&<p className="local-data-error" role="alert">{error}</p>}{busy&&<p role="status">正在处理本机资料…</p>}
  </div></SheetContent></Sheet>;
}
