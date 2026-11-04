import {sha256} from '@noble/hashes/sha2.js';

// This format uses ordinary ZIP entries in STORE mode. Reading them by byte range
// lets a large PDF remain a file slice instead of loading the archive into memory.
const ZIP_LIMIT = 0xfffffff0;
const DIRECTORY_LIMIT = 16 * 1024 * 1024;
const ENTRY_LIMIT = 65000;
const decoder = new TextDecoder('utf-8', {fatal: true});

export type ArchiveEntry = {name: string; size: number; sha256: string};

export async function openArchiveWriter(sink: WritableStream<Uint8Array>) {
  const {Zip, ZipPassThrough} = await import('fflate').catch(async error => {
    await sink.abort(error).catch(() => {});
    throw error;
  });
  const writer = sink.getWriter();
  let chunks: Uint8Array[] = [];
  let error: Error | undefined;
  let bytes = 0;
  let entries = 0;
  const zip = new Zip((failure, chunk) => {
    if (failure) error = failure;
    else chunks.push(chunk);
  });

  async function flush() {
    if (error) throw error;
    const pending = chunks;
    chunks = [];
    for (const chunk of pending) {
      bytes += chunk.byteLength;
      if (bytes > ZIP_LIMIT) throw new Error('资料超过单个 ZIP 的大小限制，请使用分卷导出。');
      await writer.write(chunk);
    }
  }

  return {
    async add(name: string, blob: Blob): Promise<ArchiveEntry> {
      entries++;
      if (entries > ENTRY_LIMIT || bytes + blob.size > ZIP_LIMIT) {
        throw new Error('资料超过单个 ZIP 的容量，请使用分卷导出。');
      }
      const entry = new ZipPassThrough(name);
      const hash = sha256.create();
      const reader = blob.stream().getReader();
      zip.add(entry);
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          hash.update(value);
          entry.push(value);
          await flush();
        }
        entry.push(new Uint8Array(), true);
        await flush();
        const digest = Array.from(hash.digest(), byte => byte.toString(16).padStart(2, '0')).join('');
        return {name, size: blob.size, sha256: digest};
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
        hash.destroy();
      }
    },
    async close() {
      zip.end();
      await flush();
      await writer.close();
      writer.releaseLock();
      return bytes;
    },
    async abort(reason: unknown) {
      zip.terminate();
      await writer.abort(reason).catch(() => {});
      writer.releaseLock();
    },
  };
}

type DirectoryEntry = {offset: number; size: number; compressed: number; method: number; flags: number};

function invalidZip(): never {
  throw new Error('ZIP 资料包不完整或格式无效。');
}

export async function openArchiveReader(file: Blob) {
  if (file.size < 22 || file.size > ZIP_LIMIT) invalidZip();
  const tailStart = Math.max(0, file.size - 65557);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  for (; end >= 0; end--) {
    if (tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength) break;
  }
  if (end < 0) invalidZip();
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const offset = tail.getUint32(end + 16, true);
  if (tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true) || tail.getUint16(end + 8, true) !== count ||
    count > ENTRY_LIMIT || size > DIRECTORY_LIMIT || offset + size !== tailStart + end) invalidZip();

  const directory = new DataView(await file.slice(offset, offset + size).arrayBuffer());
  const entries = new Map<string, DirectoryEntry>();
  let cursor = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > size || directory.getUint32(cursor, true) !== 0x02014b50) invalidZip();
    const nameLength = directory.getUint16(cursor + 28, true);
    const next = cursor + 46 + nameLength + directory.getUint16(cursor + 30, true) + directory.getUint16(cursor + 32, true);
    if (next > size || nameLength < 1 || nameLength > 240 || directory.getUint16(cursor + 34, true)) invalidZip();
    const name = decoder.decode(new Uint8Array(directory.buffer, cursor + 46, nameLength));
    const entry = {
      offset: directory.getUint32(cursor + 42, true),
      size: directory.getUint32(cursor + 24, true),
      compressed: directory.getUint32(cursor + 20, true),
      method: directory.getUint16(cursor + 10, true),
      flags: directory.getUint16(cursor + 8, true),
    };
    if (entry.offset + 30 + entry.compressed > offset || entries.has(name)) invalidZip();
    entries.set(name, entry);
    cursor = next;
  }
  if (cursor !== size) invalidZip();

  return {
    count,
    async read(name: string, maxSize: number, type?: string): Promise<Blob> {
      const entry = entries.get(name);
      if (!entry || entry.method !== 0 || entry.compressed !== entry.size || entry.size > maxSize ||
        (entry.flags & ~0x808)) invalidZip();
      const header = new DataView(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
      if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(6, true) !== entry.flags ||
        header.getUint16(8, true) !== entry.method) invalidZip();
      const nameSize = header.getUint16(26, true);
      if (!nameSize || nameSize > 240) invalidZip();
      const nameStart = entry.offset + 30;
      const start = nameStart + nameSize + header.getUint16(28, true);
      if (start + entry.size > offset || decoder.decode(await file.slice(nameStart, nameStart + nameSize).arrayBuffer()) !== name) invalidZip();
      return file.slice(start, start + entry.size, type);
    },
  };
}
