'use client';

import {Fragment, useEffect, useState, useSyncExternalStore, type ReactNode} from 'react';
import {usePathname} from 'next/navigation';
import {BookOpen, FolderOpen} from 'lucide-react';
import {Button} from './ui/button';
import LibraryArchiveRestore from './library-archive-restore';
import {
  canSelectDiskLibrary,
  getDiskLibraryState,
  restoreDiskLibrary,
  selectDiskLibrary,
  subscribeDiskLibrary,
  useBrowserLibrary as activateBrowserLibrary,
} from '@/lib/local-data/disk-library';
import {noteBackupChange} from './library-backup-status';
import './library-access.css';

const browserState = {status: 'browser'} as const;
const readerPaths = new Set(['/', '/chinese', '/research', '/local']);
const guideKey = 'transight:library-guide-seen';

export function useDiskLibraryState() {
  return useSyncExternalStore(subscribeDiskLibrary, getDiskLibraryState, () => browserState);
}

export function libraryAccessError(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError' && !error.message.includes('未保存')) return '未选择文件夹。你可以重新选择。';
  return error instanceof Error ? error.message : '无法打开资料库，请重试。';
}

function rememberGuide() {
  try { localStorage.setItem(guideKey, '1'); } catch { /* The current session can still continue. */ }
}

export function prefersFolderLibrary() {
  return typeof window !== 'undefined' && canSelectDiskLibrary()
    && matchMedia('(pointer: fine)').matches && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
}

async function shouldShowDesktopGuide() {
  if (!prefersFolderLibrary()) return false;
  try {
    if (localStorage.getItem(guideKey)) return false;
    // Existing browser libraries remain available on upgrade.
    const databases = await indexedDB.databases();
    return !databases.some(database => database.name === 'transight-local-v1');
  } catch {
    return false;
  }
}

function LibraryAccessScreen({children}: {children: ReactNode}) {
  return <main className="library-access-screen">
    <div className="library-access-card">
      <div className="library-access-brand"><BookOpen size={21} aria-hidden="true"/> Transight</div>
      {children}
    </div>
  </main>;
}

export default function LibraryAccess({children}: {children: ReactNode}) {
  const pathname = usePathname();
  const readerPage = readerPaths.has(pathname?.replace(/\/$/, '') || '/');
  const disk = useDiskLibraryState();
  const [started, setStarted] = useState(false);
  const [guide, setGuide] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const track = (event: Event) => {
      const change = (event as CustomEvent<{workspace: string; key: string}>).detail;
      if (change) noteBackupChange(change.workspace, change.key);
    };
    window.addEventListener('transight-local-data-changed', track);
    return () => window.removeEventListener('transight-local-data-changed', track);
  }, []);

  useEffect(() => {
    if (!readerPage) return;
    let active = true;
    void (async () => {
      try {
        await restoreDiskLibrary();
        if (getDiskLibraryState().status === 'browser' && await shouldShowDesktopGuide() && active) setGuide(true);
      } catch (error) {
        if (active) {
          setRestoreFailed(true);
          setError(libraryAccessError(error));
        }
      } finally {
        if (active) setStarted(true);
      }
    })();
    return () => { active = false; };
  }, [readerPage]);

  async function select(mode: 'create' | 'open') {
    setBusy(true);
    setError('');
    try {
      await selectDiskLibrary(mode);
      rememberGuide();
      setGuide(false);
      setRestoreFailed(false);
    } catch (error) {
      setError(libraryAccessError(error));
    } finally {
      setBusy(false);
    }
  }

  function continueInBrowser() {
    activateBrowserLibrary();
    rememberGuide();
    setGuide(false);
    setRestoreFailed(false);
    setError('');
  }

  if (!readerPage) return children;
  if (!started || disk.status === 'opening') {
    return <LibraryAccessScreen><p role="status">正在打开本机资料库…</p></LibraryAccessScreen>;
  }
  if (disk.status === 'disconnected' || restoreFailed || (disk.status === 'browser' && guide)) {
    const disconnected = disk.status === 'disconnected' || restoreFailed;
    return <LibraryAccessScreen>
      <h1>{disconnected ? '重新打开文件夹资料库' : '选择资料保存位置'}</h1>
      <p>{disconnected
        ? `请重新选择${disk.name ? `「${disk.name}」` : '原来的资料库文件夹'}，以继续读写其中的书籍和笔记。`
        : '选择本机保存位置，Transight 会在其中创建资料库文件夹。之后导入的书籍、笔记和阅读进度会自动保存。'}</p>
      {error && <p role="alert" className="library-access-error">{error}</p>}
      <div className="library-access-actions">
        {!disconnected && <Button onClick={() => void select('create')} disabled={busy || restoring}><FolderOpen size={17}/>创建文件夹资料库</Button>}
        <Button variant={disconnected ? 'default' : 'outline'} onClick={() => void select('open')} disabled={busy || restoring || !canSelectDiskLibrary()}>{disconnected ? '重新选择原文件夹' : '打开已有资料库'}</Button>
        <Button variant="ghost" onClick={continueInBrowser} disabled={busy || restoring}>使用浏览器资料库</Button>
      </div>
      <LibraryArchiveRestore disabled={busy} preferFolder onBusyChange={setRestoring} onRestored={()=>{rememberGuide();setGuide(false);setRestoreFailed(false);}}/>
      <p className="library-access-note">浏览器资料库由当前浏览器管理。清理网站数据前，请导出资料包。</p>
    </LibraryAccessScreen>;
  }
  return <Fragment key={`${disk.status}:${disk.id ?? 'default'}`}>{children}</Fragment>;
}
