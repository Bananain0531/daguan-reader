import {invoke} from '@tauri-apps/api/core';
import {nativeFileError} from './native-file-error';
import {getDiskLibraryState,installDiskLibraryProvider, selectDiskLibrary, restoreDiskLibrary} from '@reader/lib/local-data/disk-library';
import {installReaderLibraryTransitions} from '@reader/lib/library-transition';
import type {NativeRecordCommit, NativeRecordHead, RecordQuery} from '@reader/lib/local-data/disk-records';
import {portableFileHasher} from '@reader/lib/portable-files';

const CHUNK = 256 * 1024, SMALL_FILE = 256 * 1024;
const MEMORY_BUDGET = 16 * 1024 * 1024, SMALL_CACHE_ENTRIES = 4096;
type Entry = {id: string; name: string; kind: 'file' | 'directory'; recordQuery?: boolean};
const capabilities = new WeakMap<object, Entry>();
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {return await invoke<T>(command, args);} catch (value) {throw nativeFileError(value);}
}
let readCache: Promise<FileSystemDirectoryHandle | undefined> | undefined;
const content = new Map<string, Promise<Blob>>();
const smallReady = new Map<string, number>();
let memoryBytes = 0;
function trimSmall(required: number) {
  // Evict only resolved in-memory cache mappings. Existing File/Blob consumers
  // retain their immutable bytes; no OPFS entry or active snapshot is deleted.
  for (const [key, bytes] of smallReady) {
    if (memoryBytes + required <= MEMORY_BUDGET && smallReady.size < SMALL_CACHE_ENTRIES) break;
    smallReady.delete(key);content.delete(key);memoryBytes -= bytes;
  }
}
function cache() {
  return readCache ||= (async () => {
    if (typeof navigator.storage?.getDirectory !== 'function' || !navigator.locks) return;
    // App-owned read snapshots only. This directory is never the reader library.
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('transight-native-folder-read-cache-v1', {create: true});
    const session = 'session-' + crypto.randomUUID(), lockPrefix = 'transight-native-folder-cache:';
    // A live page retains its cache lease. Another App process must never delete
    // an OPFS snapshot while that page still holds File/Blob references.
    let acquired!: () => void;
    let failed!: (reason: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => {acquired = resolve;failed = reject;});
    void navigator.locks.request(lockPrefix + session, async () => {acquired();await new Promise<void>(() => {});}).catch(failed);
    await ready;
    for await (const entry of (directory as FileSystemDirectoryHandle & {values(): AsyncIterable<FileSystemHandle>}).values()) {
      if (entry.kind === 'directory' && /^session-[a-f0-9-]{36}$/.test(entry.name)) {
        await navigator.locks.request(lockPrefix + entry.name, {ifAvailable: true}, async lock => {
          if (lock) await directory.removeEntry(entry.name, {recursive: true}).catch(() => {});
        });
      }
    }
    return directory.getDirectoryHandle(session, {create: true});
  })().catch(() => undefined);
}
async function readFile(entry: Entry): Promise<File> {
  const file = await call<{id: string; name: string; bytes: number; sha256: string}>('native_folder_read_begin', {id: entry.id});
  const key = file.sha256 + ':' + file.bytes;
  // Rust has just snapshotted and fingerprinted the source again. A cache hit
  // never bypasses source validation, and its native temporary file is released.
  const previous = content.get(key);
  if (previous) {const bytes = smallReady.get(key);if (bytes !== undefined) {smallReady.delete(key);smallReady.set(key, bytes);}await call('native_files_release_import', {id: file.id});return new File([await previous], entry.name);}
  const inMemory = file.bytes <= SMALL_FILE;
  trimSmall(inMemory ? file.bytes : 0);
  if (inMemory && memoryBytes + file.bytes > MEMORY_BUDGET) {
    await call('native_files_release_import', {id: file.id});
    throw new Error('本次阅读缓存额度已满。已打开的资料会保留，请关闭并重新打开 App 后重试。');
  }
  if (inMemory) memoryBytes += file.bytes;
  const pending = readSnapshot(file, inMemory).then(blob => {if (inMemory) smallReady.set(key, file.bytes);return blob;}).catch(value => {
    content.delete(key);smallReady.delete(key);if (inMemory) memoryBytes -= file.bytes;throw value;
  });
  content.set(key, pending);
  return new File([await pending], entry.name);
}
async function readSnapshot(file: {id: string; name: string; bytes: number; sha256: string}, inMemory: boolean): Promise<Blob> {
  let output: FileSystemWritableFileStream | undefined, target: FileSystemFileHandle | undefined;
  let parent: FileSystemDirectoryHandle | undefined;
  const name = file.sha256 + '-' + file.bytes, chunks: Uint8Array<ArrayBuffer>[] = [];
  const digest = portableFileHasher();
  try {
    if (!inMemory) {parent = await cache();if (!parent) throw new Error('当前设备无法创建安全的资料临时文件，请检查本机存储空间后重试。');target = await parent.getFileHandle(name, {create: true});output = await target.createWritable();}
    for (let offset = 0; offset < file.bytes; offset += CHUNK) {
      const length = Math.min(CHUNK, file.bytes - offset);
      const bytes = new Uint8Array(await call<number[]>('native_files_read_import', {id: file.id, offset, length}));
      if (bytes.byteLength !== length) throw new Error('资料读取不完整。');
      digest.update(bytes);
      if (output) await output.write(bytes); else chunks.push(bytes);
    }
    if (Array.from(digest.digest(), byte => byte.toString(16).padStart(2, '0')).join('') !== file.sha256) throw new Error('资料读取校验失败。');
    await output?.close();output = undefined;
    const blob = target ? await target.getFile() : new Blob(chunks);
    if (blob.size !== file.bytes) throw new Error('资料文件长度不一致。');
    return blob;
  } catch (value) {await output?.abort().catch(() => {});await parent?.removeEntry(name).catch(() => {});throw value;}
  finally {digest.destroy();await call('native_files_release_import', {id: file.id}).catch(() => {});}
}
async function writable(entry: Entry): Promise<FileSystemWritableFileStream> {
  const selected = await call<{id: string}>('native_folder_write_begin', {id: entry.id});
  const digest = portableFileHasher();let offset = 0, ended = false;
  const abort = async () => {ended = true;digest.destroy();await call('native_folder_write_abort', {id: selected.id}).catch(() => {});};
  const stream = new WritableStream<Uint8Array>({
    async write(value) {
      if (ended) throw new Error('资料写入已结束。');
      try {
        const data = value instanceof Uint8Array ? value : new Uint8Array(await new Blob([value]).arrayBuffer());
        for (let start = 0; start < data.byteLength; start += CHUNK) {
          const bytes = data.subarray(start, Math.min(start + CHUNK, data.byteLength));
          const next = await call<number>('native_folder_write', {id: selected.id, offset, bytes: Array.from(bytes)});
          if (next !== offset + bytes.byteLength) throw new Error('资料写入确认长度不一致。');
          digest.update(bytes);offset = next;
        }
      } catch (value) {await abort();throw value;}
    },
    async close() {
      if (ended) throw new Error('资料写入已结束。');
      try {
        const hash = Array.from(digest.digest(), byte => byte.toString(16).padStart(2, '0')).join('');
        const saved = await call<{bytes: number; sha256: string}>('native_folder_write_finish', {id: selected.id, expectedBytes: offset, expectedSha256: hash});
        if (saved.bytes !== offset || saved.sha256 !== hash) throw new Error('资料保存校验失败。');
        ended = true;digest.destroy();
      } catch (value) {await abort();throw value;}
    }, abort,
  });
  // This is a real native-backed protocol object, not a browser picker shim.
  return Object.assign(stream, {async write(value: FileSystemWriteChunkType) {
    if (typeof value === 'object' && !(value instanceof Blob) && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) throw new Error('资料库不支持定位或截断写入。');
    const bytes = value instanceof Blob ? new Uint8Array(await value.arrayBuffer()) : typeof value === 'string' ? new TextEncoder().encode(value) : value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const writer = stream.getWriter();try {await writer.write(bytes);} finally {writer.releaseLock();}
  }}) as FileSystemWritableFileStream;
}
function handle(entry: Entry): FileSystemHandle {
  const base = {kind: entry.kind, name: entry.name, async isSameEntry(other: FileSystemHandle) {return capabilities.get(other)?.id === entry.id;}};
  const result = entry.kind === 'file' ? {...base, getFile: () => readFile(entry), createWritable: () => writable(entry)} : {
    ...base,
    hasResearchFiles: entry.recordQuery ? (files: FileSystemDirectoryHandle, keys: string[]) => {
      const folder = capabilities.get(files);
      if (!folder) throw new Error('当前资料文件夹没有原生授权。');
      return call<Array<boolean | null>>('native_folder_has_research_files', {id: entry.id, files: folder.id, keys});
    } : undefined,
    queryRecords: entry.recordQuery ? (options: Parameters<RecordQuery>[0]) =>
      call<Awaited<ReturnType<RecordQuery>>>('native_folder_query_records', {id: entry.id, ...options}) : undefined,
    readRecordHead: entry.recordQuery ? (key: string) =>
      call<NativeRecordHead>('native_folder_record_head', {id: entry.id, key}) : undefined,
    commitRecord: entry.recordQuery ? (options: NativeRecordCommit) =>
      call<void>('native_folder_commit_record', {id: entry.id, ...options}) : undefined,
    async getDirectoryHandle(name: string, options?: FileSystemGetDirectoryOptions) {return handle(await call<Entry>('native_folder_child', {id: entry.id, name, kind: 'directory', create: !!options?.create})) as FileSystemDirectoryHandle;},
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {return handle(await call<Entry>('native_folder_child', {id: entry.id, name, kind: 'file', create: !!options?.create})) as FileSystemFileHandle;},
    async *values() {for (const item of await call<Entry[]>('native_folder_list', {id: entry.id})) yield handle(item);},
    async removeEntry(name: string, options?: FileSystemRemoveOptions) {await call('native_folder_remove', {id: entry.id, name, recursive: !!options?.recursive});},
    async queryPermission() {return 'granted' as PermissionState;},
  };
  capabilities.set(result, entry);return result as FileSystemHandle;
}
/** Appearance only; native Rust enforces the actual storage platform. */
export function isAndroidNative() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && /Android/i.test(navigator.userAgent);
}
export function installNativeFolderStorage() {
  if (!('__TAURI_INTERNALS__' in window)) return;
  installReaderLibraryTransitions();
  installDiskLibraryProvider({
    storage: isAndroidNative() ? 'app-private' : undefined,
    async listPrivateFolderIds() {return call<string[]>('native_folder_private_ids');},
    async chooseFolder() {
      const library = getDiskLibraryState();
      if (isAndroidNative() && library.status === 'disconnected' && library.id) {
        const restored = await call<Entry | null>('native_folder_restore', {libraryId: library.id});
        if (!restored) throw new Error('应用内资料库暂时无法打开。请重新启动应用，不会自动创建空资料库替换原资料。');
        return handle(restored) as FileSystemDirectoryHandle;
      }
      const entry = await call<Entry | null>('native_folder_pick');if (!entry) throw new DOMException('已取消文件夹选择。', 'AbortError');return handle(entry) as FileSystemDirectoryHandle;},
    async restoreFolder(libraryId) {const entry = await call<Entry | null>('native_folder_restore', {libraryId});return entry ? handle(entry) as FileSystemDirectoryHandle : undefined;},
    async location(libraryId) {if (!isAndroidNative()) return call<string>('native_folder_location', {libraryId});},
    async openFolder(libraryId) {await call<void>('native_folder_open_location', {libraryId});},
    async rememberFolder(libraryId, folder) {const entry = capabilities.get(folder);if (!entry) throw new Error('此文件夹没有原生授权。');await call('native_folder_remember', {id: entry.id, libraryId});},
  });
}
export async function selectNativeFolderLibrary(){
  return selectDiskLibrary('auto');
}
// Startup only restores a remembered capability. Creating a library always
// requires the user's folder selection; never fall back to the system drive.
let opening:Promise<void>|undefined;
export function initializeLocalLibrary(){
  return opening??=restoreDiskLibrary();
}