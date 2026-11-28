'use client';

import {openArchiveReader, openArchiveWriter, type ArchiveEntry} from './archive-zip';
import {backupRecords, excludedFromBackup, portableBackupValue, prepareBackupSource} from './backup-inventory';
import {announceLocalArchiveMerge, archiveMergeKey, localDeleteWorkspace, localScanPage, localSet, subscribeLocalData} from './database';
import {diskRecords, getDiskLibraryState, isDiskLibraryWorkspace} from './disk-library';
import {planArchiveMerge} from './archive-merge';
import {streamingFileHash} from './file-hash';
import {deleteLocalFile, isLocalFilePointer, readLocalFile, writeLocalFile} from './file-store';
import {sampleBookId} from '../sample-book';
import {validateArchivedRecord} from './archive-merge';

type Options = {onProgress?: (message: string) => void; signal?: AbortSignal};
type ExportOptions = Options & {save?: 'picker' | 'download'};
type Descriptor = ArchiveEntry & {type?: string};
type ArchiveRecord = {key: string; entry: Descriptor; binary: boolean};
type Manifest = {
  format: 'transight-local-open';
  formatVersion: 1;
  schemaVersion: 1;
  textOffsets: 'utf16';
  createdAt: number;
  records: ArchiveRecord[];
  attachments: Descriptor[];
};
type Value = null | boolean | number | string | {kind: 'undefined'} | {kind: 'blob' | 'bytes' | 'buffer' | 'text'; index: number} |
  {kind: 'array'; items: Value[]} | {kind: 'object'; entries: [string, Value][]} | {kind: 'date'; value: string};
type SavePicker = (options: {suggestedName: string; types: {description: string; accept: Record<string, string[]>}[]}) => Promise<FileSystemFileHandle>;

const MIB = 1024 * 1024;
const MAX_JSON = 16 * MIB;
const MAX_MANIFEST = 64 * MIB;
const MEMORY_LIMIT = 64 * MIB;
const MAX_DEPTH = 160;
const jsonBlob = (value: unknown) => new Blob([JSON.stringify(value)], {type: 'application/json'});

function verifyOriginalChecksum(stored: unknown, sha256: string) {
  if (!isLocalFilePointer(stored)) return;
  const expected = (stored as {sha256?: unknown}).sha256;
  if (typeof expected === 'string' && expected !== sha256) throw new Error('原文件内容已改变，请重新导入原文件后再备份。');
}

const pauseRestoredTask = portableBackupValue;

export async function writeLocalArchive(owner: string, sink: WritableStream<Uint8Array>, options: Options = {}) {
  const writer = await openArchiveWriter(sink, options.signal);
  let changed = false;
  let unsubscribe: (() => void) | undefined;
  const manifest: Manifest = {
    format: 'transight-local-open', formatVersion: 1, schemaVersion: 1, textOffsets: 'utf16',
    createdAt: Date.now(), records: [], attachments: [],
  };
  const assertSnapshot = () => {
    options.signal?.throwIfAborted();
    if (changed) throw new Error('导出期间资料发生变化。请等保存完成或暂停后台任务后重试。');
  };

  async function encode(value: unknown, depth = 0, field?: string): Promise<Value> {
    if (depth > MAX_DEPTH) throw new Error('资料结构过深，无法安全导出。');
    if (value === undefined) return {kind: 'undefined'};
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      // Large inline images or text excerpts should not inflate the metadata record.
      if (value.length < 128 * 1024 && !(field === 'thumbnail' && value.startsWith('data:image/'))) return value;
      const blob = jsonBlob(value);
      if (blob.size > MEMORY_LIMIT) throw new Error('单段文本或图片过大，请减小单条资料后重试。');
      const index = manifest.attachments.length;
      manifest.attachments.push(await writer.add(`attachments/${index}.bin`, blob));
      return {kind: 'text', index};
    }
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (value instanceof Date) return {kind: 'date', value: value.toISOString()};
    if (isLocalFilePointer(value)) throw new Error('资料包含无法解析的文件引用。');
    if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      const blob = value instanceof Blob ? value : new Blob([value instanceof ArrayBuffer ? value :
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength) as Uint8Array<ArrayBuffer>]);
      if (!(value instanceof Blob) && blob.size > MEMORY_LIMIT) throw new Error('资料的二进制字段过大，请减小单条资料后重试。');
      const index = manifest.attachments.length;
      manifest.attachments.push({...await writer.add(`attachments/${index}.bin`, blob), type: blob.type});
      return {kind: value instanceof Blob ? 'blob' : value instanceof ArrayBuffer ? 'buffer' : 'bytes', index};
    }
    if (Array.isArray(value)) {
      const items: Value[] = [];
      for (const item of value) items.push(await encode(item, depth + 1));
      return {kind: 'array', items};
    }
    if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
      const entries: [string, Value][] = [];
      for (const [key, item] of Object.entries(value)) entries.push([key, await encode(item, depth + 1, key)]);
      return {kind: 'object', entries};
    }
    throw new Error('资料含有不支持的记录类型，未生成备份。');
  }

  try {
    await prepareBackupSource(owner);
    manifest.createdAt = Date.now();
    unsubscribe = subscribeLocalData(event => {if (event.workspace === owner && (event.key === archiveMergeKey || !excludedFromBackup(event.key))) changed = true;});
    options.onProgress?.('正在整理资料…');
    for await (const row of backupRecords(owner)) {
      assertSnapshot();
      const value = isLocalFilePointer(row.value) ? await readLocalFile(owner, row.key) : row.value;
      if (value === undefined) throw new Error(`原文件或记录缺失：${row.key}`);
      const binary = value instanceof Blob;
      const blob = binary ? value : jsonBlob(await encode(value));
      if (!binary && blob.size > MAX_JSON) throw new Error('单条资料记录过大，请减小单条资料后重试。');
      const entry = await writer.add(`records/${manifest.records.length}.${binary ? 'bin' : 'json'}`, blob);
      if (binary) verifyOriginalChecksum(row.value, entry.sha256);
      manifest.records.push({key: row.key, binary, entry: {...entry, type: blob.type}});
      options.onProgress?.(`已整理 ${manifest.records.length} 条资料`);
    }
    validateDocumentFiles(manifest.records);
    const index = jsonBlob(manifest);
    if (index.size > MAX_MANIFEST) throw new Error('资料清单过大，请减小单条资料后重试。');
    const {sha256} = await writer.add('manifest.json', index);
    await writer.add('manifest.sha256', new Blob([sha256]));
    assertSnapshot();
    const bytes = await writer.close();
    return {records: manifest.records.length, createdAt: manifest.createdAt, bytes};
  } catch (error) {
    await writer.abort(error);
    throw error;
  } finally {
    unsubscribe?.();
  }
}

async function temporaryArchive(filename: string) {
  if (typeof navigator.storage?.getDirectory !== 'function') return;
  try {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('transight-export-downloads', {create: true});
    const file = await directory.getFileHandle(filename, {create: true});
    if (typeof file.createWritable !== 'function') {
      await directory.removeEntry(filename);
      return;
    }
    return {directory, file};
  } catch (error) {
    if (error instanceof DOMException && ['NotSupportedError', 'SecurityError'].includes(error.name)) return;
    throw error;
  }
}

async function cleanOldDownloads(directory: FileSystemDirectoryHandle, keep: string) {
  const entries = directory as FileSystemDirectoryHandle & {values?: () => AsyncIterable<FileSystemHandle>};
  if (!entries.values) return;
  for await (const entry of entries.values()) {
    if (entry.kind !== 'file' || entry.name === keep || !/^Transight-Open-\d+-[0-9a-f]{8}\.zip$/.test(entry.name)) continue;
    try {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (Date.now() - file.lastModified > 24 * 60 * 60 * 1000) await directory.removeEntry(entry.name);
    } catch { /* Another export may already have cleaned the file. */ }
  }
}

export async function exportLocalArchive(owner: string, options: ExportOptions = {}) {
  const filename = `Transight-Open-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.zip`;
  const picker = (window as Window & {showSaveFilePicker?: SavePicker}).showSaveFilePicker;
  // The picker must be the first asynchronous action following the click.
  let handle: FileSystemFileHandle | undefined;
  if (options.save !== 'download' && typeof picker === 'function') {
    try {
      handle = await picker.call(window, {suggestedName: filename, types: [{description: '大观阅读器资料包', accept: {'application/zip': ['.zip']}}]});
    } catch (error) {
      if (options.save === 'picker' || !(error instanceof DOMException) || !['SecurityError', 'NotSupportedError'].includes(error.name)) throw error;
    }
  }
  if (handle) {
    const result = await writeLocalArchive(owner, await handle.createWritable(), options);
    await verifyWrittenArchive(await handle.getFile(), result);
    return {...result, filename: handle.name, status: 'saved' as const};
  }
  const temporary = await temporaryArchive(filename);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const memory = new WritableStream<Uint8Array>({write(chunk) {
    size += chunk.byteLength;
    if (size > MEMORY_LIMIT) throw new Error('当前浏览器无法下载这么大的单个资料包，请减小单条资料后重试。');
    chunks.push(new Uint8Array(chunk));
  }});
  try {
    if (temporary) await cleanOldDownloads(temporary.directory, filename);
    const result = await writeLocalArchive(owner, temporary ? await temporary.file.createWritable() : memory, options);
    const blob = temporary ? await temporary.file.getFile() : new Blob(chunks, {type: 'application/zip'});
    await verifyWrittenArchive(blob, result);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    // The File may be read asynchronously by the download manager.
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    return {...result, filename, status: 'download-started' as const};
  } catch (error) {
    await temporary?.directory.removeEntry(filename).catch(() => {});
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new Error('浏览器的临时空间不足。请释放空间，或在支持文件选择的浏览器直接保存资料包。');
    }
    throw error;
  }
}

async function verifyWrittenArchive(blob: Blob, expected: {bytes: number; records: number}) {
  if (blob.size !== expected.bytes) throw new Error('写入后的资料包大小不符，请重新导出。');
  const {manifest} = await readIndex(blob);
  if (manifest.records.length !== expected.records) throw new Error('写入后的资料包清单不完整，请重新导出。');
}

function validDescriptor(value: Descriptor, name: string) {
  return value && value.name === name && Number.isSafeInteger(value.size) && value.size >= 0 &&
    /^[0-9a-f]{64}$/.test(value.sha256) && (value.type === undefined || (typeof value.type === 'string' && value.type.length <= 255));
}

/** Every new-library book is exported with its original bytes. */
function validateDocumentFiles(rows: ArchiveRecord[]) {
  const records = new Map(rows.map(row => [row.key, row]));
  for (const {key, binary, entry} of rows) {
    const book = /^(english|chinese):(book|entry|file):(.+)$/.exec(key);
    if (book) {
      const [, mode, kind, id] = book;
      const base = records.get(mode + ':book:' + id);
      const progress = records.get(mode + ':entry:' + id);
      const original = records.get(mode + ':file:' + id);
      if (!base || base.binary || !progress || progress.binary || binary !== (kind === 'file') ||
          (id !== sampleBookId && (!original?.binary || !original.entry.size))) {
        throw new Error('书籍原文件或阅读记录缺失：' + id);
      }
    }
    const paper = /^research:(paper|file|guide):(.+)$/.exec(key);
    if (paper) {
      const [, kind, id] = paper;
      const metadata = records.get('research:paper:' + id);
      const original = records.get('research:file:' + id);
      if (!metadata || metadata.binary || !original?.binary || !original.entry.size ||
          id !== 'pdf-' + original.entry.sha256 || binary !== (kind === 'file')) {
        throw new Error('文献原始 PDF 或资料记录缺失或不符：' + id);
      }
    }
  }
}

async function readIndex(file: Blob) {
  const zip = await openArchiveReader(file);
  const index = await zip.read('manifest.json', MAX_MANIFEST);
  const checksum = await (await zip.read('manifest.sha256', 64)).text();
  if (await streamingFileHash(index) !== checksum) throw new Error('资料清单校验失败。');
  const manifest = JSON.parse(await index.text()) as Manifest;
  if (manifest?.format !== 'transight-local-open' || manifest.formatVersion !== 1 || manifest.schemaVersion !== 1 ||
      manifest.textOffsets !== 'utf16') throw new Error('不支持此资料包格式或版本。请选择此版本导出的资料包。');
  if (!Array.isArray(manifest.records) || !Array.isArray(manifest.attachments) ||
      zip.count !== manifest.records.length + manifest.attachments.length + 2 ||
      !Number.isSafeInteger(manifest.createdAt) || manifest.createdAt < 0) throw new Error('资料包清单不完整。');
  const keys = new Set<string>();
  for (const [i, row] of manifest.records.entries()) {
    if (!row || typeof row.key !== 'string' || !row.key || row.key.length > 2000 || row.key.includes('\0') ||
      excludedFromBackup(row.key) || keys.has(row.key) || typeof row.binary !== 'boolean' ||
      !validDescriptor(row.entry, `records/${i}.${row.binary ? 'bin' : 'json'}`) ||
      (!row.binary && row.entry.size > MAX_JSON)) throw new Error('资料包包含无效的记录。');
    keys.add(row.key);
  }
  for (const [i, entry] of manifest.attachments.entries()) {
    if (!validDescriptor(entry, `attachments/${i}.bin`)) throw new Error('资料包包含无效的附件。');
  }
  validateDocumentFiles(manifest.records);
  return {zip, manifest};
}

async function readSet(files: File[]) {
  if (files.length !== 1) throw new Error('请选择一个新版完整 ZIP 资料包。');
  return readIndex(files[0]);
}

export async function inspectLocalArchive(files: File[]) {
  const {manifest} = await readSet(files);
  return {formatVersion: manifest.formatVersion, schemaVersion: manifest.schemaVersion,
    count: manifest.records.length, createdAt: manifest.createdAt};
}

export async function restoreLocalArchive(owner: string, files: File[], options: Options = {}) {
  if ((await localScanPage(owner, '', undefined, 1)).length) throw new Error('请选择新的资料库来恢复，避免替换已有资料。');
  const {zip, manifest} = await readSet(files);
  try {
    return await archiveRecordReader(zip, manifest, options).readAll(async (key, value) => {
      if (value instanceof Blob) await writeLocalFile(owner, key, value);
      else await localSet(owner, key, value);
    });
  } catch (error) {
    await discardLocalArchiveRestore(owner);
    throw error;
  }
}

function archiveRecordReader(
  zip: Awaited<ReturnType<typeof openArchiveReader>>,
  manifest: Manifest,
  options: Options,
) {
  const byKey = new Map(manifest.records.map(row => [row.key, row]));

  async function read(entry: Descriptor) {
    options.signal?.throwIfAborted();
    const data = await zip.read(entry.name, entry.size, entry.type);
    if (data.size !== entry.size || await streamingFileHash(data) !== entry.sha256) {
      throw new Error('资料包校验失败，已有资料未被替换。');
    }
    return data;
  }

  async function decode(value: Value, referenced?: Set<number>, depth = 0): Promise<unknown> {
    if (depth > MAX_DEPTH) throw new Error('资料结构过深，无法安全恢复。');
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
    if (!value || typeof value !== 'object') throw new Error('资料记录无效。');
    switch (value.kind) {
      case 'undefined': return undefined;
      case 'date': {
        const date = new Date(value.value);
        if (typeof value.value !== 'string' || !Number.isFinite(date.getTime())) throw new Error('资料记录的日期无效。');
        return date;
      }
      case 'array': {
        if (!Array.isArray(value.items)) throw new Error('资料列表无效。');
        const items = [];
        for (const item of value.items) items.push(await decode(item, referenced, depth + 1));
        return items;
      }
      case 'object': {
        if (!Array.isArray(value.entries)) throw new Error('资料字段无效。');
        const object: Record<string, unknown> = Object.create(null);
        for (const pair of value.entries) {
          if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || Object.hasOwn(object, pair[0])) {
            throw new Error('资料字段重复或无效。');
          }
          object[pair[0]] = await decode(pair[1], referenced, depth + 1);
        }
        return object;
      }
      case 'blob':
      case 'bytes':
      case 'buffer':
      case 'text': {
        if (!Number.isSafeInteger(value.index) || !manifest.attachments[value.index] || referenced?.has(value.index)) {
          throw new Error('资料包的附件引用无效。');
        }
        referenced?.add(value.index);
        if (value.kind !== 'blob' && manifest.attachments[value.index].size > MEMORY_LIMIT) throw new Error('资料的二进制字段过大。');
        const attachment = await read(manifest.attachments[value.index]);
        if (value.kind === 'blob') return attachment;
        if (value.kind === 'buffer') return attachment.arrayBuffer();
        if (value.kind === 'text') {
          const text = JSON.parse(await attachment.text());
          if (typeof text !== 'string') throw new Error('资料包的文本附件无效。');
          return text;
        }
        return new Uint8Array(await attachment.arrayBuffer());
      }
      default: throw new Error('资料包包含未知的记录类型。');
    }
  }

  async function value(row: ArchiveRecord, referenced?: Set<number>) {
    const data = await read(row.entry);
    const result = row.binary ? data : await decode(JSON.parse(await data.text()), referenced);
    if (result === undefined) throw new Error('资料包包含空记录。');
    validateArchivedRecord(row.key, result, key => byKey.get(key)?.entry.size);
    options.signal?.throwIfAborted();
    return pauseRestoredTask(row.key, result);
  }
  return {
    keys: () => byKey.keys(),
    async get(key: string) {
      const row = byKey.get(key);
      return row ? value(row) : undefined;
    },
    async readAll(save?: (key: string, value: unknown) => void | Promise<void>) {
      const referenced = new Set<number>();
      const pageCounts = new Map<string, number>();
      const guideCounts = new Map<string, number>();
      let imported = 0;
      for (const row of manifest.records) {
        const decoded = await value(row, referenced);
        if (row.key.startsWith('research:paper:')) pageCounts.set(row.key.slice('research:paper:'.length), (decoded as {pageCount:number}).pageCount);
        if (row.key.startsWith('research:guide:')) guideCounts.set(row.key.slice('research:guide:'.length), (decoded as {pageCount:number}).pageCount);
        await save?.(row.key, decoded);
        imported++;
        options.onProgress?.('已校验 ' + imported + '/' + manifest.records.length + ' 条资料');
      }
      options.signal?.throwIfAborted();
      for (const [id, count] of guideCounts) {
        const pages = pageCounts.get(id);
        if (pages && pages !== count) throw new Error('资料包中的科研导读与原始 PDF 的页数不符。');
      }
      if (referenced.size !== manifest.attachments.length) throw new Error('资料包包含无法匹配的附件。');
      return {imported, conflicts: 0};
    },
  };
}

export function initialContentReceipt(id: string) {
  if (!/^[a-z0-9-]{1,64}$/.test(id)) throw new Error('无法识别内置资料版本。');
  return 'edition:installed:' + id;
}

export async function mergeLocalArchive(owner: string, files: File[], options: Options & {
  beforeCommit?: () => Promise<boolean>;
  progress?: 'keep' | 'import';
  initialContentId?: string;
} = {}) {
  const current = () => {
    const state = getDiskLibraryState();
    return state.status === 'ready' && state.id === owner && isDiskLibraryWorkspace(owner);
  };
  if (!current()) throw new Error('请先连接当前资料文件夹。');
  const disk = diskRecords(owner);
  const {zip, manifest} = await readSet(files);
  const incoming = archiveRecordReader(zip, manifest, options);
  await incoming.readAll();
  if (!current()) throw new Error('资料库已切换，请重新选择资料包。');
  if (options.beforeCommit && !await options.beforeCommit()) throw new Error('当前资料尚未保存，请重试保存后再导入。');
  options.signal?.throwIfAborted();
  const ensureCurrent = () => {
    options.signal?.throwIfAborted();
    if (!current() || diskRecords(owner) !== disk) throw new Error('资料库已切换，请重新选择资料包。');
  };
  let staged = 0;
  options.onProgress?.('正在暂存合并资料…');
  const receipt = options.initialContentId && initialContentReceipt(options.initialContentId);
  const result = await disk.merge(async (source, stage) => {
    ensureCurrent();
    if (receipt && await source.get(receipt) === true) {
      return {books: 0, papers: 0, annotations: 0, favorites: 0, skipped: 0, written: 0};
    }
    const {result} = await planArchiveMerge(source, incoming, {
      progress: options.progress,
      stage: async (key, value) => {
        ensureCurrent();
        await stage(key, value);
        options.onProgress?.('已暂存 ' + ++staged + ' 条资料');
      },
    });
    if (receipt) await stage(receipt, true);
    return result;
  }, () => {
    options.onProgress?.('正在合并资料…');
    ensureCurrent();
  });
  if (result.written) announceLocalArchiveMerge(owner);
  return result;
}

/** Only use on an isolated, never-activated restore workspace. */
export async function discardLocalArchiveRestore(owner: string) {
  try {
    // Disk libraries own their original files inside the isolated staging
    // directory. The native capability removes the unpublished tree directly.
    if (!isDiskLibraryWorkspace(owner)) {
      let after: string | undefined;
      for (;;) {
        const [row] = await localScanPage(owner, '', after, 1);
        if (!row) break;
        after = row.key;
        if (isLocalFilePointer(row.value)) await deleteLocalFile(owner, row.key);
      }
    }
    await localDeleteWorkspace(owner);
  } catch {
    // An inaccessible staging folder remains detached from the user's current library.
  }
}
