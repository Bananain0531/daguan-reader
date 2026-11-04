'use client';

import {useEffect, useRef, useState} from 'react';
import {Button} from './ui/button';
import {discardLocalArchiveRestore, inspectLocalArchive, mergeLocalArchive, restoreLocalArchive} from '@/lib/local-data/backup';
import {canSelectDiskLibrary, getDiskLibraryState, prepareDiskLibraryImport, useBrowserLibrary as activateBrowserLibrary} from '@/lib/local-data/disk-library';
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
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const selectedFiles = useRef<File[]>([]);
  useEffect(() => () => {void releasePortableFiles(selectedFiles.current);}, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setStatus('');
      setError(fileSelectionCancelled(error)
        ? '已取消文件选择。你可以重新选择。'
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
    await run(async () => {
      // Invoke the directory picker inside the click event, before any async preflight.
      const target = toFolder ? await prepareDiskLibraryImport() : undefined;
      const workspace = target?.id ?? `local-restored-${crypto.randomUUID()}`;
      setStatus('正在恢复到新资料库…');
      try {
        const restored = await restoreLocalArchive(workspace, selection.files, {onProgress: setStatus});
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
    });
  }

  const native = !!portableFiles();
  const disk = getDiskLibraryState();
  const mergeOwner = native && disk.status === 'ready' ? disk.id : undefined;

  async function merge(owner: string) {
    if (!selection) return;
    await run(async () => {
      setStatus('正在校验资料包…');
      const result = await mergeLocalArchive(owner, selection.files, {onProgress: setStatus, beforeCommit: beforeSwitch});
      clearSelection();
      setStatus(result.written
        ? '已合并 ' + result.books + ' 本书、' + result.papers + ' 篇论文、' + result.annotations + ' 条笔记或高亮和 ' + result.favorites + ' 条收藏。'
        : '这些资料已在当前资料库中。');
      onRestored?.();
    });
  }

  const canRestoreToFolder = canSelectDiskLibrary();
  return <div className="library-restore">
    <input ref={input} hidden type="file" accept=".zip,application/zip" multiple onChange={event => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = '';
      if (files.length) void inspect(files);
    }}/>
    <Button variant="outline" disabled={disabled || busy} onClick={() => void chooseArchives()}>导入资料包</Button>
    {selection && <div className="library-restore-preview">
      <p>已选择 {selection.files.length} 个 ZIP，清单列出 {selection.count} 条记录。</p>
      {selection.createdAt && <small>导出时间 {new Date(selection.createdAt).toLocaleString('zh-CN')}</small>}
      <p>{mergeOwner ? '将合并到当前资料文件夹。' : '恢复完成后将打开一个新的资料库。'}</p>
      <div className="library-access-actions">
        {mergeOwner ? <Button disabled={busy} onClick={() => void merge(mergeOwner)}>合并到当前资料库</Button> : <>
          {canRestoreToFolder && <Button variant={preferFolder ? 'default' : 'outline'} disabled={busy} onClick={() => void restore(true)}>恢复到文件夹</Button>}
          {!native && <Button variant={preferFolder && canRestoreToFolder ? 'outline' : 'default'} disabled={busy} onClick={() => void restore(false)}>恢复到浏览器</Button>}
        </>}
        <Button variant="ghost" disabled={busy} onClick={clearSelection}>取消</Button>
      </div>
    </div>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="library-access-error">{error}</p>}
  </div>;
}
