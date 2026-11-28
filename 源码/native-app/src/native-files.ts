import {invoke} from '@tauri-apps/api/core';
import {installPortableFiles, portableFileHasher, type PortableFileWriter, type SavedPortableFile} from '@reader/lib/portable-files';
import {streamingFileHash} from '@reader/lib/local-data/file-hash';

const CHUNK = 256 * 1024;
const MEMORY_IMPORT_LIMIT = 192 * 1024 * 1024;
type Descriptor = {id: string; name: string; bytes: number; sha256: string};
type Cleanup = () => Promise<void>;
const fileCleanup = new WeakMap<File, Cleanup>();
const cancelled = () => new DOMException('已取消选择文件。', 'AbortError');
function failure(error: unknown): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === 'object' && typeof (error as {message?: string}).message === 'string') return new Error((error as {message: string}).message);
  return new Error(typeof error === 'string' ? error : '系统文件操作未完成，请重试。');
}

function markdownFilename(name: string) {
  const stem = name.slice(0, -3).replace(/[^\p{L}\p{N}_. -]+/gu, '-').replace(/^[. -]+|[. -]+$/g, '');
  // The native dialog accepts at most 160 UTF-8 bytes.
  const encoder = new TextEncoder();
  let prefix = '', bytes = 3;
  for (const character of stem) {
    bytes += encoder.encode(character).byteLength;
    if (bytes > 160) break;
    prefix += character;
  }
  return (prefix.trimEnd() || '大观阅读器-阅读记录') + '.md';
}

/** Renderer never submits a path. Rust owns the user's system-dialog selection. */
async function createWriter(name: string): Promise<PortableFileWriter> {
  const suggestedName = /\.md$/i.test(name) ? markdownFilename(name) : name;
  let selected: {id: string; name: string} | null;
  try {selected = await invoke('native_files_save_begin', {suggestedName});} catch (error) {throw failure(error);}
  if (!selected) throw cancelled();
  const descriptor = selected;
  const digest = portableFileHasher();
  let offset = 0, ended = false, committed = false;
  const abort = async () => {
    if (committed) return;
    ended = true;
    digest.destroy();
    await invoke('native_files_save_abort', {id: descriptor.id}).catch(() => {});
  };
  const stream = new WritableStream<Uint8Array>({
    async write(value) {
      if (ended) throw new Error('文件保存已结束。');
      try {
        for (let start = 0; start < value.byteLength; start += CHUNK) {
          const bytes = value.subarray(start, Math.min(start + CHUNK, value.byteLength));
          const next = await invoke<number>('native_files_save_write', {id: descriptor.id, offset, bytes: Array.from(bytes)});
          if (next !== offset + bytes.byteLength) throw new Error('系统文件写入长度不符。');
          digest.update(bytes);
          offset = next;
        }
      } catch (error) {await abort();throw failure(error);}
    },
    close() {ended = true;},
    abort,
  });
  return {name: descriptor.name, stream, abort, async finish(expectedBytes) {
    if (!ended || committed || offset !== expectedBytes) {await abort();throw new Error('资料包尚未完整写入，未保存文件。');}
    try {
      const expectedSha256 = Array.from(digest.digest(), byte => byte.toString(16).padStart(2, '0')).join('');
      digest.destroy();
      const result = await invoke<SavedPortableFile>('native_files_save_finish', {id: descriptor.id, expectedBytes, expectedSha256});
      if (result.bytes !== expectedBytes || result.sha256 !== expectedSha256) throw new Error('保存结果校验失败。');
      committed = true;
      return result;
    } catch (error) {await abort();throw failure(error);}
  }};
}

async function importDirectory() {
  if (typeof navigator.storage?.getDirectory !== 'function') return;
  try {
    const root = await navigator.storage.getDirectory();
    const parent = await root.getDirectoryHandle('transight-native-imports', {create: true});
    const name = crypto.randomUUID();
    const directory = await parent.getDirectoryHandle(name, {create: true});
    return {directory, remove: () => parent.removeEntry(name, {recursive: true})};
  } catch {return;}
}
async function chooseArchives(): Promise<File[]> {
  let selected: Descriptor[];
  try {selected = await invoke<Descriptor[] | null>('native_files_pick_imports') || [];} catch (error) {throw failure(error);}
  if (!selected.length) throw cancelled();
  const imported: File[] = [];
  let memory = 0;
  const pending = new Set(selected.map(file => file.id));
  try {
    for (const item of selected) {
      const temporary = await importDirectory();
      let writable: FileSystemWritableFileStream | undefined;
      let handle: FileSystemFileHandle | undefined;
      try {
        if (temporary) {
          handle = await temporary.directory.getFileHandle('archive.zip', {create: true});
          if (typeof handle.createWritable === 'function') writable = await handle.createWritable();
        }
        if (!writable) {
          await temporary?.remove().catch(() => {});
          memory += item.bytes;
          if (memory > MEMORY_IMPORT_LIMIT) throw new Error('当前设备没有可写临时文件空间，最多可在内存中读取 192 MiB。请释放空间后重新导入。');
        }
        const diskBacked = !!writable;
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        for (let offset = 0; offset < item.bytes; offset += CHUNK) {
          const length = Math.min(CHUNK, item.bytes - offset);
          const bytes = new Uint8Array(await invoke<number[]>('native_files_read_import', {id: item.id, offset, length}));
          if (bytes.byteLength !== length) throw new Error('所选资料包读取不完整。');
          if (writable) await writable.write(bytes);
          else chunks.push(bytes);
        }
        await writable?.close();
        writable = undefined;
        let result: File;
        if (handle && temporary && diskBacked) {
          const saved = await handle.getFile();
          result = new File([saved], item.name, {type: 'application/zip', lastModified: saved.lastModified});
          fileCleanup.set(result, () => temporary.remove().catch(() => {}));
        } else result = new File(chunks, item.name, {type: 'application/zip'});
        if (result.size !== item.bytes || await streamingFileHash(result) !== item.sha256) throw new Error('临时资料包字节校验失败。');
        imported.push(result);
        await invoke('native_files_release_import', {id: item.id});
        pending.delete(item.id);
      } catch (error) {
        await writable?.abort().catch(() => {});
        await temporary?.remove().catch(() => {});
        throw error;
      }
    }
    return imported;
  } catch (error) {
    await Promise.all(imported.map(file => fileCleanup.get(file)?.()));
    throw failure(error);
  } finally {
    await Promise.all([...pending].map(id => invoke('native_files_release_import', {id}).catch(() => {})));
  }
}
export function installNativeFiles() {
  if (!('__TAURI_INTERNALS__' in window)) return;
  installPortableFiles({createWriter, chooseArchives, async releaseFiles(files) {
    for (const file of files) {await fileCleanup.get(file)?.();fileCleanup.delete(file);}
  }});
}
