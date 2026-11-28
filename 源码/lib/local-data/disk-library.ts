'use client';

import {DiskRecords} from './disk-records';

type LibraryState = {status: 'browser' | 'opening' | 'disconnected' | 'ready'; id?: string; name?: string; path?:string; newlyCreated?: boolean};
type Folder = {id: string; name: string; handle: FileSystemDirectoryHandle};
type PermissionHandle = FileSystemDirectoryHandle & {queryPermission?(options: {mode: 'readwrite'}): Promise<PermissionState>};
type Picker = (options: {id: string; mode: 'readwrite'}) => Promise<FileSystemDirectoryHandle>;
export type DiskLibraryProvider = {
  storage?: 'app-private';
  listPrivateFolderIds?(): Promise<string[]>;
  chooseFolder(): Promise<FileSystemDirectoryHandle>;
  restoreFolder(id: string): Promise<FileSystemDirectoryHandle | undefined>;
  rememberFolder(id: string, handle: FileSystemDirectoryHandle): Promise<void>;
  openFolder?(id: string): Promise<void>;
  location?(id: string): Promise<string | undefined>;
};
let provider: DiskLibraryProvider | undefined;
/** Native hosts supply real system directory capabilities; browser behavior is unchanged. */
export function installDiskLibraryProvider(value: DiskLibraryProvider) { provider = value; }
export function usesPrivateDiskLibrary() { return provider?.storage === 'app-private'; }
const selectionKey = 'transight.open.library-selection';
const workspaceKey = 'transight.active-workspace';
const previousKey = 'transight.previous-browser-workspace';
const markerName = 'transight-library.json';
const folderId = /^folder-[0-9a-f-]{36}$/;
const listeners = new Set<() => void>();
const mounted = new Map<string, DiskRecords>();
const stagedDiscards = new Map<string, () => Promise<void>>();
let state: LibraryState = {status: 'browser'};
let restored: Promise<void> | undefined;
let activating = false;
let transitionGuard: (() => Promise<void>) | undefined;
export function installDiskLibraryTransitionGuard(guard: () => Promise<void>) { transitionGuard = guard; }

function stored(key: string) {
  try { return typeof window !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
}
function remember(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}
function publish(next: LibraryState) {
  state = next;
  for (const listener of listeners) listener();
}
function setWorkspace(id: string) {
  remember(workspaceKey, id);
  window.dispatchEvent(new CustomEvent('transight-workspace-changed', {detail: {workspace: id}}));
}
export function getDiskLibraryState() { return state; }
export async function openCurrentDiskLibraryFolder() {
  if (state.status !== 'ready' || !state.id || !provider?.openFolder) {
    throw new Error('请先连接资料文件夹。');
  }
  await provider.openFolder(state.id);
}
export function subscribeDiskLibrary(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function isDiskLibraryWorkspace(id: string) { return folderId.test(id); }
export function diskRecords(id: string) {
  const records = mounted.get(id);
  if (!records) throw new Error('资料库文件夹未连接，请重新选择原文件夹。');
  return records;
}
export function discardStagedDiskLibrary(id: string) {
  const discard = stagedDiscards.get(id);
  if (!discard) throw new Error('只能清理尚未启用的临时资料库。');
  return discard();
}

function chooseFolder() {
  if (provider) return provider.chooseFolder();
  const picker = (window as Window & {showDirectoryPicker?: Picker}).showDirectoryPicker;
  if (!picker) throw new Error('此浏览器无法读写普通文件夹，可以使用浏览器本机资料库。');
  return picker.call(window, {id: 'transight-library', mode: 'readwrite'});
}
export function canSelectDiskLibrary() {
  if (provider) return true;
  return typeof window !== 'undefined' && window.isSecureContext && typeof (window as Window & {showDirectoryPicker?: Picker}).showDirectoryPicker === 'function';
}

function withHandleStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('transight-library-handles', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('folders');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('folders', mode);
      const operation = action(transaction.objectStore('folders'));
      transaction.oncomplete = () => { db.close(); resolve(operation.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error || operation.error); };
    };
  });
}

async function readFolder(handle: FileSystemDirectoryHandle): Promise<Folder> {
  const file = await (await handle.getFileHandle(markerName)).getFile().catch(() => undefined);
  if (!file || file.size > 8192) throw new Error('请选择大观阅读器资料库文件夹。');
  const marker = JSON.parse(await file.text()) as {format?: string; version?: number; id?: string; name?: string};
  if (marker.format !== 'transight-open-library' || marker.version !== 1 || !marker.id || !folderId.test(marker.id)) {
    throw new Error('无法识别此资料库的格式。');
  }
  const name = usesPrivateDiskLibrary() ? privateFolderName(marker.name) || '应用内资料库' : handle.name;
  return {id: marker.id, name, handle};
}

function privateFolderName(value: unknown) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  const name = value.trim();
  return name && name.length <= 80 ? name : undefined;
}

async function writeMarker(folder: Folder) {
  const file = await folder.handle.getFileHandle(markerName, {create: true});
  const stream = await file.createWritable();
  const name = usesPrivateDiskLibrary() ? folder.name : undefined;
  await new Blob([JSON.stringify({format: 'transight-open-library', version: 1, id: folder.id, name})], {type: 'application/json'}).stream().pipeTo(stream);
}

async function mount(folder: Folder, create: boolean) {
  const directory = await folder.handle.getDirectoryHandle('.transight', {create});
  const records = await directory.getDirectoryHandle('records', {create});
  const payloads = await directory.getDirectoryHandle('files', {create});
  mounted.set(folder.id, new DiskRecords(folder.id, records, payloads));
}

async function verifyFolderWrite(folder: Folder) {
  const directory = await folder.handle.getDirectoryHandle('.transight');
  const name = 'access-check-' + crypto.randomUUID();
  const file = await directory.getFileHandle(name, {create: true});
  try {
    await new Blob(['transight']).stream().pipeTo(await file.createWritable());
    if (await (await file.getFile()).text() !== 'transight') throw new Error('无法确认文件夹写入。');
  } finally {
    await directory.removeEntry(name).catch(() => {});
  }
}

async function activate(folder: Folder, newlyCreated = false) {
  if (activating) throw new Error('正在切换资料库，请稍候。');
  activating = true;
  try { await activateSelected(folder, newlyCreated); } finally { activating = false; }
}
async function activateSelected(folder: Folder, newlyCreated: boolean) {
  const previousId = state.id;
  if (previousId && previousId !== folder.id) {
    await transitionGuard?.();
    if (state.id !== previousId) throw new Error('资料库已变化，请重新选择。');
  }
  if (provider) {
    // Persist native consent first, but publish no workspace until every step succeeds.
    await provider.rememberFolder(folder.id, folder.handle);
    const selection = stored(selectionKey), workspace = stored(workspaceKey), previous = stored(previousKey);
    try {
      if (state.status === 'browser') remember(previousKey, state.id || workspace);
      remember(selectionKey, folder.id);
      setWorkspace(folder.id);
    } catch (error) {
      for (const [key, value] of [[selectionKey, selection], [workspaceKey, workspace], [previousKey, previous]] as const) {
        try { remember(key, value); } catch { /* Never delete the old library to recover selection state. */ }
      }
      throw error;
    }
    publish({status: 'ready', id: folder.id, name: folder.name, newlyCreated, path:await provider.location?.(folder.id).catch(()=>undefined)});
    return;
  }
  if (state.status === 'browser') remember(previousKey, state.id || stored(workspaceKey));
  remember(selectionKey, folder.id);
  await withHandleStore('readwrite', store => store.put(folder, folder.id)).catch(() => {});
  setWorkspace(folder.id);
  publish({status: 'ready', id: folder.id, name: folder.name, newlyCreated});
}

export function restoreDiskLibrary() {
  if (restored) return restored;
  restored = (async () => {
    const id = stored(selectionKey);
    if (!id) return;
    if (!isDiskLibraryWorkspace(id)) {
      setWorkspace(id);
      publish({status: 'browser', id});
      return;
    }
    publish({status: 'opening', id});
    const folder = provider
      ? await provider.restoreFolder(id).then(handle => handle ? {id, name: handle.name, handle} : undefined).catch(() => undefined)
      : await withHandleStore('readonly', store => store.get(id) as IDBRequest<Folder | undefined>).catch(() => undefined);
    try {
      if (!folder) throw new Error('未授权');
      const permission = (folder.handle as PermissionHandle).queryPermission;
      if (permission && await permission.call(folder.handle, {mode: 'readwrite'}) !== 'granted') throw new Error('未授权');
      const current = await readFolder(folder.handle);
      if (current.id !== id) throw new Error('资料库标识已变化');
      await mount(current, false);
      publish({status: 'ready', id, name: current.name,path:await provider?.location?.(id).catch(()=>undefined)});
    } catch {
      publish({status: 'disconnected', id, name: folder?.name});
    }
  })();
  return restored;
}

export function useBrowserLibrary(id?: string) {
  const previous = state.status === 'browser' ? stored(workspaceKey) : stored(previousKey);
  const requested = id || previous || 'local-default';
  const target = isDiskLibraryWorkspace(requested) ? 'local-default' : requested;
  const explicit = !!id || state.status !== 'browser';
  remember(selectionKey, explicit ? target : null);
  setWorkspace(target);
  publish({status: 'browser', id: explicit ? target : undefined});
}

export async function prepareDiskLibraryImport(selectedParent?: FileSystemDirectoryHandle, displayName?: string) {
  const privateName = usesPrivateDiskLibrary() ? privateFolderName(displayName ?? '应用内资料库') : undefined;
  if (usesPrivateDiskLibrary() && !privateName) throw new Error('请输入 1 到 80 个字符的资料库名称。');
  const parent = selectedParent || await chooseFolder();
  const uuid = crypto.randomUUID();
  const name = 'Transight-' + uuid;
  const handle = await parent.getDirectoryHandle(name, {create: true});
  const folder = {id: 'folder-' + uuid, handle, name: privateName || name};
  let published = false;
  const discard = async () => {
    if (published) return;
    mounted.delete(folder.id);
    stagedDiscards.delete(folder.id);
    const entry = await parent.getDirectoryHandle(name).catch(() => undefined);
    if (entry && await entry.isSameEntry(handle)) await parent.removeEntry(name, {recursive: true});
  };
  try { await mount(folder, true); } catch (error) { await discard().catch(() => {}); throw error; }
  stagedDiscards.set(folder.id, discard);
  return {
    id: folder.id,
    name: folder.name,
    activate: async (newlyCreated = false) => {
      await writeMarker(folder);
      await activate(folder, newlyCreated);
      published = true;
      stagedDiscards.delete(folder.id);
    },
    discard,
  };
}

export async function listPrivateDiskLibraries() {
  if (!provider?.listPrivateFolderIds || !usesPrivateDiskLibrary()) return [];
  const folders: {id: string; name: string}[] = [];
  for (const id of await provider.listPrivateFolderIds()) {
    if (!isDiskLibraryWorkspace(id)) continue;
    const handle = await provider.restoreFolder(id).catch(() => undefined);
    if (!handle) continue;
    const folder = await readFolder(handle).catch(() => undefined);
    if (folder?.id === id) folders.push({id, name: folder.name});
  }
  return folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id));
}

export async function openPrivateDiskLibrary(id: string, beforeActivate?: () => Promise<boolean>) {
  if (!provider || !usesPrivateDiskLibrary() || !isDiskLibraryWorkspace(id)) throw new Error('请选择应用内资料库。');
  const handle = await provider.restoreFolder(id);
  if (!handle) throw new Error('应用内资料库无法打开。');
  const folder = await readFolder(handle);
  if (folder.id !== id) throw new Error('资料库标识已变化。');
  return openFolderLibrary(folder, beforeActivate);
}

async function openFolderLibrary(folder: Folder, beforeActivate?: () => Promise<boolean>) {
  if (state.id !== folder.id && beforeActivate && !await beforeActivate()) throw new DOMException('仍有资料未保存', 'AbortError');
  await verifyFolderWrite(folder);
  await mount(folder, false);
  await activate(folder);
  return {id: folder.id, name: folder.name};
}

export async function selectDiskLibrary(mode: 'create' | 'open' | 'auto', beforeActivate?: () => Promise<boolean>, displayName?: string) {
  let selected: FileSystemDirectoryHandle | undefined;
  let existing: Folder | undefined;
  if (mode === 'auto') {
    selected = await chooseFolder();
    try { existing = await readFolder(selected); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
  }
  if (mode === 'create' || (mode === 'auto' && !existing)) {
    const staged = await prepareDiskLibraryImport(selected, displayName);
    try {
      if (beforeActivate && !await beforeActivate()) throw new DOMException('仍有资料未保存', 'AbortError');
      await staged.activate(true);
      return {id: staged.id, name: staged.name};
    } catch (error) {
      await staged.discard().catch(() => {});
      throw error;
    }
  }
  return openFolderLibrary(existing || await readFolder(await chooseFolder()), beforeActivate);
}
