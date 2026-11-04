import {beginUpdateSensitiveActivity} from '../app-update/activity';
'use client';

import {openArchiveReader, openArchiveWriter, type ArchiveEntry} from './archive-zip';
import {backupRecords, excludedFromBackup, portableBackupValue, prepareBackupSource} from './backup-inventory';
import {announceLocalArchiveMerge, archiveMergeKey, localDeleteWorkspace, localScanPage, localSet, subscribeLocalData} from './database';
import {diskRecords, getDiskLibraryState, isDiskLibraryWorkspace} from './disk-library';
import {planArchiveMerge} from './archive-merge';
import {streamingFileHash} from './file-hash';
import {deleteLocalFile, isLocalFilePointer, readLocalFile, writeLocalFile} from './file-store';
import {importLocalBackupParts} from './backup-volumes';

type Options = {onProgress?: (message: string) => void};
type ExportOptions = Options & {save?: 'picker' | 'download'};
type Descriptor = ArchiveEntry & {type?: string};
type ArchiveRecord = {key: string; entry: Descriptor; binary: boolean};
type Manifest = {
  format: 'transight-local';
  version: 3;
  createdAt: number;
  records: ArchiveRecord[];
  attachments: Descriptor[];
};
type Value = null | boolean | number | string | {kind: 'undefined'} | {kind: 'blob' | 'bytes' | 'buffer' | 'text'; index: number} |
  {kind: 'array'; items: Value[]} | {kind: 'object'; entries: [string, Value][]} | {kind: 'date'; value: string};
type SavePicker = (options: {suggestedName: string; types: {description: string; accept: Record<string, string[]>}[]}) => Promise<FileSystemFileHandle>;

const MIB = 1024 * 1024;
const MAX_JSON = 16 * MIB;
const MEMORY_LIMIT = 64 * MIB;
const MAX_DEPTH = 160;
const jsonBlob = (value: unknown) => new Blob([JSON.stringify(value)], {type: 'application/json'});

function verifyOriginalChecksum(stored: unknown, sha256: string) {
  if (!isLocalFilePointer(stored)) return;
  const expected = (stored as {sha256?: unknown}).sha256;
  if (typeof expected === 'string' && expected !== sha256) throw new Error('原文件内容已改变，请重新导入原文件后再备份。');
}

const pauseRestoredTask = portableBackupValue;

async function copyLocalArchiveRecordsImpl(source: string, target: string, options: Options = {}) {
  if (source === target || (await localScanPage(target, '', undefined, 1)).length) {
    throw new Error('请选择新的资料库来复制，避免替换已有资料。');
  }
  await prepareBackupSource(source);
  let changed = false;
  let imported = 0;
  const unsubscribe = subscribeLocalData(event => {if (event.workspace === source && (event.key === archiveMergeKey || !excludedFromBackup(event.key))) changed = true;});
  const assertSnapshot = () => {
    if (changed) throw new Error('复制期间资料发生变化。请等保存完成或暂停后台任务后重试。');
  };
  try {
    for await (const {key, value: stored} of backupRecords(source)) {
      assertSnapshot();
      const value = isLocalFilePointer(stored) ? await readLocalFile(source, key) : stored;
      if (value === undefined) throw new Error(`原文件或记录缺失：${key}`);
      if (value instanceof Blob) {
        if (isLocalFilePointer(stored)) verifyOriginalChecksum(stored, await streamingFileHash(value));
        await writeLocalFile(target, key, value);
      }
      else await localSet(target, key, pauseRestoredTask(key, value));
      imported++;
      options.onProgress?.(`已复制 ${imported} 条资料`);
    }
    assertSnapshot();
    return {imported};
  } catch (error) {
    await discardLocalArchiveRestore(target);
    throw error;
  } finally {
    unsubscribe();
  }
}

async function writeLocalArchiveImpl(owner: string, sink: WritableStream<Uint8Array>, options: Options = {}) {
  const writer = await openArchiveWriter(sink);
  let changed = false;
  let unsubscribe: (() => void) | undefined;
  const manifest: Manifest = {format: 'transight-local', version: 3, createdAt: Date.now(), records: [], attachments: []};
  const assertSnapshot = () => {
    if (changed) throw new Error('导出期间资料发生变化。请等保存完成或暂停后台任务后重试。');
  };

  async function encode(value: unknown, depth = 0): Promise<Value> {
    if (depth > MAX_DEPTH) throw new Error('资料结构过深，无法安全导出。');
    if (value === undefined) return {kind: 'undefined'};
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      // Large inline images or text excerpts should not inflate the metadata record.
      if (value.length < 128 * 1024) return value;
      const blob = jsonBlob(value);
      if (blob.size > MEMORY_LIMIT) throw new Error('单段文本或图片过大，请使用分卷导出。');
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
      if (!(value instanceof Blob) && blob.size > MEMORY_LIMIT) throw new Error('资料的二进制字段过大，请使用分卷导出。');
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
      for (const [key, item] of Object.entries(value)) entries.push([key, await encode(item, depth + 1)]);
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
      if (!binary && blob.size > MAX_JSON) throw new Error('单条资料记录过大，请使用分卷导出。');
      const entry = await writer.add(`records/${manifest.records.length}.${binary ? 'bin' : 'json'}`, blob);
      if (binary) verifyOriginalChecksum(row.value, entry.sha256);
      manifest.records.push({key: row.key, binary, entry: {...entry, type: blob.type}});
      options.onProgress?.(`已整理 ${manifest.records.length} 条资料`);
    }
    const index = jsonBlob(manifest);
    if (index.size > MAX_JSON) throw new Error('资料清单过大，请使用分卷导出。');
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
    if (entry.kind !== 'file' || entry.name === keep || !/^Transight-\d+-[0-9a-f]{8}\.zip$/.test(entry.name)) continue;
    try {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (Date.now() - file.lastModified > 24 * 60 * 60 * 1000) await directory.removeEntry(entry.name);
    } catch { /* Another export may already have cleaned the file. */ }
  }
}

async function exportLocalArchiveImpl(owner: string, options: ExportOptions = {}) {
  const filename = `Transight-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.zip`;
  const picker = (window as Window & {showSaveFilePicker?: SavePicker}).showSaveFilePicker;
  // The picker must be the first asynchronous action following the click.
  let handle: FileSystemFileHandle | undefined;
  if (options.save !== 'download' && typeof picker === 'function') {
    try {
      handle = await picker.call(window, {suggestedName: filename, types: [{description: 'Transight 资料包', accept: {'application/zip': ['.zip']}}]});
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
    if (size > MEMORY_LIMIT) throw new Error('当前浏览器无法下载这么大的单个资料包，请使用分卷导出。');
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
  if (manifest.version !== 3 || manifest.records.length !== expected.records) throw new Error('写入后的资料包清单不完整，请重新导出。');
}

function validDescriptor(value: Descriptor, name: string) {
  return value && value.name === name && Number.isSafeInteger(value.size) && value.size >= 0 &&
    /^[0-9a-f]{64}$/.test(value.sha256) && (value.type === undefined || (typeof value.type === 'string' && value.type.length <= 255));
}

async function readIndex(file: Blob) {
  const zip = await openArchiveReader(file);
  const index = await zip.read('manifest.json', MAX_JSON);
  const manifest = JSON.parse(await index.text());
  if (manifest?.format !== 'transight-local' || ![1, 2, 3].includes(manifest.version) || !Array.isArray(manifest.records)) {
    throw new Error('资料包格式或版本无效。');
  }
  if (manifest.version >= 2) {
    const checksum = await (await zip.read('manifest.sha256', 64)).text();
    if (await streamingFileHash(index) !== checksum) throw new Error('资料清单校验失败。');
  }
  if (manifest.version === 3) {
    if (!Array.isArray(manifest.attachments) || zip.count !== manifest.records.length + manifest.attachments.length + 2 ||
      !Number.isSafeInteger(manifest.createdAt)) throw new Error('资料包清单不完整。');
    const keys = new Set<string>();
    for (const [i, row] of (manifest.records as ArchiveRecord[]).entries()) {
      if (!row || typeof row.key !== 'string' || !row.key || row.key.length > 2000 || row.key.includes('\0') ||
        excludedFromBackup(row.key) || keys.has(row.key) || typeof row.binary !== 'boolean' ||
        !validDescriptor(row.entry, `records/${i}.${row.binary ? 'bin' : 'json'}`) || (!row.binary && row.entry.size > MAX_JSON)) {
        throw new Error('资料包包含无效的记录。');
      }
      keys.add(row.key);
    }
    for (const [i, entry] of (manifest.attachments as Descriptor[]).entries()) {
      if (!validDescriptor(entry, `attachments/${i}.bin`)) throw new Error('资料包包含无效的附件。');
    }
  }
  return {zip, manifest};
}

async function readSet(files: File[]) {
  if (!files.length) throw new Error('请选择资料包。');
  const first = await readIndex(files[0]);
  const {manifest} = first;
  let count: number = manifest.records.length;
  if (manifest.version === 2) {
    if (files.length !== manifest.total) throw new Error(`备份分卷不齐：已选 ${files.length}/${manifest.total} 卷。`);
    const parts = new Set<number>([manifest.part]);
    for (const file of files.slice(1)) {
      const other = (await readIndex(file)).manifest;
      if (other.version !== 2 || other.setId !== manifest.setId || other.owner !== manifest.owner ||
        other.total !== manifest.total || parts.has(other.part)) throw new Error('请选择同一套备份的不同分卷。');
      parts.add(other.part);
      count += other.records.length;
    }
  } else if (files.length !== 1) {
    throw new Error('请一次选择一个完整的 ZIP 资料包。');
  }
  return {...first, count};
}

async function inspectLocalArchiveImpl(files: File[]) {
  const {manifest, count} = await readSet(files);
  return {formatVersion: manifest.version as number, count, createdAt: manifest.createdAt as number | undefined};
}

async function restoreLocalArchiveImpl(owner: string, files: File[], options: Options = {}) {
  if ((await localScanPage(owner, '', undefined, 1)).length) throw new Error('请选择新的资料库来恢复，避免替换已有资料。');
  const {zip, manifest: index} = await readSet(files);
  if (index.version !== 3) {
    try {return await importLocalBackupParts(owner, files);}
    catch (error) {await discardLocalArchiveRestore(owner); throw error;}
  }
  try {
    return await readVersion3Records(zip, index as Manifest, async (key, value) => {
      if (value instanceof Blob) await writeLocalFile(owner, key, value);
      else await localSet(owner, key, value);
    }, options);
  } catch (error) {
    await discardLocalArchiveRestore(owner);
    throw error;
  }
}

async function readVersion3Records(
  zip: Awaited<ReturnType<typeof openArchiveReader>>,
  manifest: Manifest,
  save: (key: string, value: unknown) => void | Promise<void>,
  options: Options,
) {
  const referenced = new Set<number>();

  async function read(entry: Descriptor) {
    const data = await zip.read(entry.name, entry.size, entry.type);
    if (data.size !== entry.size || await streamingFileHash(data) !== entry.sha256) {
      throw new Error('资料包校验失败，已有资料未被替换。');
    }
    return data;
  }

  async function decode(value: Value, depth = 0): Promise<unknown> {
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
        for (const item of value.items) items.push(await decode(item, depth + 1));
        return items;
      }
      case 'object': {
        if (!Array.isArray(value.entries)) throw new Error('资料字段无效。');
        const object: Record<string, unknown> = Object.create(null);
        for (const pair of value.entries) {
          if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || Object.hasOwn(object, pair[0])) {
            throw new Error('资料字段重复或无效。');
          }
          object[pair[0]] = await decode(pair[1], depth + 1);
        }
        return object;
      }
      case 'blob':
      case 'bytes':
      case 'buffer':
      case 'text': {
        if (!Number.isSafeInteger(value.index) || !manifest.attachments[value.index] || referenced.has(value.index)) {
          throw new Error('资料包的附件引用无效。');
        }
        referenced.add(value.index);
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

  let imported = 0;
  for (const row of manifest.records) {
    const data = await read(row.entry);
    const value = row.binary ? data : await decode(JSON.parse(await data.text()));
    if (value === undefined) throw new Error('资料包包含空记录。');
    await save(row.key, pauseRestoredTask(row.key, value));
    imported++;
    options.onProgress?.('已校验 ' + imported + '/' + manifest.records.length + ' 条资料');
  }
  if (referenced.size !== manifest.attachments.length) throw new Error('资料包包含无法匹配的附件。');
  return {imported, conflicts: 0};
}

async function mergeLocalArchiveImpl(owner: string, files: File[], options: Options & {beforeCommit?: () => Promise<boolean>} = {}) {
  const current = () => {
    const state = getDiskLibraryState();
    return state.status === 'ready' && state.id === owner && isDiskLibraryWorkspace(owner);
  };
  if (!current()) throw new Error('请先连接当前资料文件夹。');
  const disk = diskRecords(owner);
  const {zip, manifest} = await readSet(files);
  const incoming = new Map<string, unknown>();
  const stage = manifest.version !== 3 ? 'local-archive-stage-' + crypto.randomUUID() : undefined;
  try {
    if (!stage) await readVersion3Records(zip, manifest as Manifest, (key, value) => {incoming.set(key, value);}, options);
    else {
      options.onProgress?.('正在检查旧版资料包…');
      await importLocalBackupParts(stage, files);
      let after: string | undefined;
      for (;;) {
        const page = await localScanPage(stage, '', after, 16);
        if (!page.length) break;
        for (const row of page) {
          const value = isLocalFilePointer(row.value) ? await readLocalFile(stage, row.key) : row.value;
          if (value === undefined) throw new Error('旧版资料包记录缺失，未合并。');
          incoming.set(row.key, value);
        }
        after = page.at(-1)!.key;
      }
    }
    if (!current()) throw new Error('资料库已切换，请重新选择资料包。');
    if (options.beforeCommit && !await options.beforeCommit()) throw new Error('当前资料尚未保存，请重试保存后再导入。');
    options.onProgress?.('正在合并资料…');
    const result = await disk.merge(source => {
      if (!current() || diskRecords(owner) !== disk) throw new Error('资料库已切换，请重新选择资料包。');
      return planArchiveMerge(source, incoming);
    });
    if (result.written) announceLocalArchiveMerge(owner);
    return result;
  } finally {
    if (stage) await discardLocalArchiveRestore(stage);
  }
}

/** Only use on an isolated, never-activated restore workspace. */
async function discardLocalArchiveRestoreImpl(owner: string) {
  try {
    let after: string | undefined;
    for (;;) {
      const [row] = await localScanPage(owner, '', after, 1);
      if (!row) break;
      after = row.key;
      if (isLocalFilePointer(row.value)) await deleteLocalFile(owner, row.key);
    }
    await localDeleteWorkspace(owner);
  } catch {
    // An inaccessible staging folder remains detached from the user's current library.
  }
}

export async function copyLocalArchiveRecords(...args: Parameters<typeof copyLocalArchiveRecordsImpl>){const done=beginUpdateSensitiveActivity();try{return await copyLocalArchiveRecordsImpl(...args);}finally{done();}}
export async function writeLocalArchive(...args: Parameters<typeof writeLocalArchiveImpl>){const done=beginUpdateSensitiveActivity();try{return await writeLocalArchiveImpl(...args);}finally{done();}}
export async function exportLocalArchive(...args: Parameters<typeof exportLocalArchiveImpl>){const done=beginUpdateSensitiveActivity();try{return await exportLocalArchiveImpl(...args);}finally{done();}}
export async function inspectLocalArchive(...args: Parameters<typeof inspectLocalArchiveImpl>){const done=beginUpdateSensitiveActivity();try{return await inspectLocalArchiveImpl(...args);}finally{done();}}
export async function restoreLocalArchive(...args: Parameters<typeof restoreLocalArchiveImpl>){const done=beginUpdateSensitiveActivity();try{return await restoreLocalArchiveImpl(...args);}finally{done();}}
export async function mergeLocalArchive(...args: Parameters<typeof mergeLocalArchiveImpl>){const done=beginUpdateSensitiveActivity();try{return await mergeLocalArchiveImpl(...args);}finally{done();}}
export async function discardLocalArchiveRestore(...args: Parameters<typeof discardLocalArchiveRestoreImpl>){const done=beginUpdateSensitiveActivity();try{return await discardLocalArchiveRestoreImpl(...args);}finally{done();}}
