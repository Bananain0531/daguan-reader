'use client';

import {ReaderSelect} from './reader-select';
import {useEffect, useRef, useState} from 'react';
import {Button} from './ui/button';
import {discardLocalArchiveRestore, inspectLocalArchive, mergeLocalArchive, restoreLocalArchive} from '@/lib/local-data/backup';
import {canSelectDiskLibrary, getDiskLibraryState, prepareDiskLibraryImport, usesPrivateDiskLibrary, useBrowserLibrary as activateBrowserLibrary} from '@/lib/local-data/disk-library';
import {rememberBrowserLibrary} from './library-browser-list';
import {portableFiles, releasePortableFiles, fileSelectionCancelled} from '@/lib/portable-files';

type ArchiveSelection = Awaited<ReturnType<typeof inspectLocalArchive>> & {files: File[]};

export default function LibraryArchiveRestore({disabled = false, preferFolder = false, previousBrowserLibrary, beforeSwitch, onBusyChange, onRestored}: {
  disabled?: boolean;
  preferFolder?: boolean;
  previousBrowserLibrary?: string;
  beforeSwitch?: () => Promise<boolean>;
  onBusyChange?: (busy: boolean) => void;
  onRestored?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<ArchiveSelection>();
  const [progress, setProgress] = useState<'keep' | 'import'>('keep');
  const [newLibraryName, setNewLibraryName] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const selectedFiles = useRef<File[]>([]);
  const operation = useRef<AbortController | undefined>(undefined);
  const [cancellable, setCancellable] = useState(false);
  useEffect(() => () => {
    operation.current?.abort();
    void releasePortableFiles(selectedFiles.current);
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setStatus('');
      setError(fileSelectionCancelled(error)
        ? '已取消操作。'
        : error instanceof Error ? error.message : '恢复未完成，请重试。');
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  async function inspectSelection(files: File[]) {
    setStatus('正在检查资料包…');
    try {
      const inspected = await inspectLocalArchive(files);
      await releasePortableFiles(selectedFiles.current);
      selectedFiles.current = files;
      setSelection({...inspected, files});
      setProgress('keep');
      setNewLibraryName('恢复的资料库 · ' + new Date(inspected.createdAt || Date.now()).toLocaleDateString('zh-CN'));
      setStatus('');
    } catch (error) {await releasePortableFiles(files);throw error;}
  }
  async function inspect(files: File[]) {await run(() => inspectSelection(files));}
  async function chooseArchives() {
    const native = portableFiles();
    if (!native) {input.current?.click();return;}
    await run(async () => {await inspectSelection(await native.chooseArchives());});
  }
  function clearSelection() {
    const previous = selectedFiles.current;
    selectedFiles.current = [];
    setSelection(undefined);
    void releasePortableFiles(previous);
  }

  async function restore(toFolder: boolean) {
    if (!selection) return;
    const controller = new AbortController();
    operation.current = controller;
    setCancellable(true);
    try {await run(async () => {
      // Invoke the directory picker inside the click event, before any async preflight.
      const target = toFolder ? await prepareDiskLibraryImport(undefined, privateLibrary ? newLibraryName : undefined) : undefined;
      const workspace = target?.id ?? `local-restored-${crypto.randomUUID()}`;
      setStatus('正在恢复到新资料库…');
      try {
        const restored = await restoreLocalArchive(workspace, selection.files, {onProgress: setStatus, signal: controller.signal});
        controller.signal.throwIfAborted();
        setCancellable(false);
        if (beforeSwitch && !await beforeSwitch()) throw new Error('当前资料尚未保存。请先重试保存，再恢复资料包。');
        if (target) await target.activate();
        else {
          if (previousBrowserLibrary) rememberBrowserLibrary(previousBrowserLibrary, '原浏览器资料库');
          rememberBrowserLibrary(workspace, `恢复的资料库 · ${new Date().toLocaleString('zh-CN')}`);
          activateBrowserLibrary(workspace);
        }
        onRestored?.();
        clearSelection();
        setStatus(`已恢复 ${restored.imported} 条记录。`);
      } catch (error) {
        if (target) await target.discard().catch(() => {});
        else await discardLocalArchiveRestore(workspace).catch(() => {});
        throw error;
      }
    });} finally {
      operation.current = undefined;
      setCancellable(false);
    }
  }

  const native = !!portableFiles();
  const disk = getDiskLibraryState();
  const mergeOwner = native && disk.status === 'ready' ? disk.id : undefined;

  async function merge(owner: string) {
    if (!selection) return;
    const controller = new AbortController();
    operation.current = controller;
    setCancellable(true);
    try {await run(async () => {
      setStatus('正在校验资料包…');
      const result = await mergeLocalArchive(owner, selection.files, {signal: controller.signal, beforeCommit: beforeSwitch, progress, onProgress: message => {
        if (message === '正在合并资料…') setCancellable(false);
        setStatus(message);
      }});
      clearSelection();
      setStatus(result.written
        ? '已合并 ' + result.books + ' 本书、' + result.papers + ' 篇论文、' + result.annotations + ' 条笔记或高亮和 ' + result.favorites + ' 条收藏，共更新 ' + result.written + ' 条记录。'
        : '这些资料已在当前资料库中。');
      onRestored?.();
    });} finally {
      operation.current = undefined;
      setCancellable(false);
    }
  }

  const privateLibrary = usesPrivateDiskLibrary();
  const canRestoreToFolder = canSelectDiskLibrary();
  return <div className="library-restore">
    <input ref={input} hidden type="file" accept=".zip,application/zip" onChange={event => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = '';
      if (files.length) void inspect(files);
    }}/>
    <Button variant="outline" disabled={disabled || busy} onClick={() => void chooseArchives()}>导入资料包</Button>
    {selection && <div className="library-restore-preview">
      <p>资料包包含 {selection.count} 条记录。</p>
      {selection.createdAt && <small>导出时间 {new Date(selection.createdAt).toLocaleString('zh-CN')}</small>}
      <p>{mergeOwner ? '可合并到当前资料库，也可恢复为新资料库。' : '恢复完成后将打开一个新的资料库。'}</p>
      {mergeOwner && <label className="library-restore-field">合并时遇到同一本书或文献
        <ReaderSelect label="合并时遇到同一本书或文献" value={progress} disabled={busy} onChange={setProgress}
          options={[{value: 'keep', label: '保留本机进度'}, {value: 'import', label: '采用资料包进度'}]}/>
      </label>}
      {privateLibrary && <label className="library-restore-field">恢复为新库时的名称
        <input value={newLibraryName} onChange={event => setNewLibraryName(event.target.value)} maxLength={80} disabled={busy}/>
      </label>}
      <div className="library-access-actions">
        {mergeOwner && <Button disabled={busy} onClick={() => void merge(mergeOwner)}>合并到当前资料库</Button>}
        <>
          {canRestoreToFolder && <Button variant={preferFolder && !mergeOwner ? 'default' : 'outline'} disabled={busy || (privateLibrary && !newLibraryName.trim())} onClick={() => void restore(true)}>恢复为新资料库</Button>}
          {!native && <Button variant={preferFolder && canRestoreToFolder ? 'outline' : 'default'} disabled={busy} onClick={() => void restore(false)}>恢复到浏览器</Button>}
        </>
        {cancellable ? <Button variant="ghost" onClick={() => operation.current?.abort()}>取消导入</Button> :
          <Button variant="ghost" disabled={busy} onClick={clearSelection}>取消</Button>}
      </div>
    </div>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="library-access-error">{error}</p>}
  </div>;
}
