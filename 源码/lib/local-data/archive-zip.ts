import {sha256} from '@noble/hashes/sha2.js';

/** Portable ZIP64 subset: UTF-8 names, STORE, one disk, no comments or encryption. */
const ENTRY_LIMIT = 250_000;
const DIRECTORY_LIMIT = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});
const flags = 0x808; // UTF-8 and data descriptor.
const version = 45; // ZIP64.
const crcTable = Uint32Array.from({length: 256}, (_, value) => {
  for (let i = 0; i < 8; i++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});
const validName = (name: string) => /^(?:records\/(?:0|[1-9]\d*)\.(?:bin|json)|attachments\/(?:0|[1-9]\d*)\.bin|manifest\.(?:json|sha256))$/.test(name);

export type ArchiveEntry = {name: string; size: number; sha256: string};
type DirectoryEntry = {offset: number; size: number; crc: number; name: Uint8Array};

function header(size: number) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  const u16 = (offset: number, value: number) => view.setUint16(offset, value, true);
  const u32 = (offset: number, value: number) => view.setUint32(offset, value, true);
  const u64 = (offset: number, value: number) => view.setBigUint64(offset, BigInt(value), true);
  return {bytes, u16, u32, u64};
}

export async function openArchiveWriter(sink: WritableStream<Uint8Array>, signal?: AbortSignal) {
  const writer = sink.getWriter();
  const entries = new Map<string, DirectoryEntry>();
  let bytes = 0;
  let released = false;

  async function write(chunk: Uint8Array) {
    signal?.throwIfAborted();
    const end = bytes + chunk.byteLength;
    if (!Number.isSafeInteger(end)) throw new Error('资料包超过安全容量。');
    await writer.write(chunk);
    bytes = end;
  }

  return {
    async add(name: string, blob: Blob): Promise<ArchiveEntry> {
      if (!validName(name) || entries.has(name)) throw new Error('资料包条目名称无效或重复。');
      if (entries.size >= ENTRY_LIMIT) throw new Error('资料包超过 250000 个条目。');
      const offset = bytes;
      const nameBytes = encoder.encode(name);
      const local = header(50 + nameBytes.length);
      local.u32(0, 0x04034b50);
      local.u16(4, version);
      local.u16(6, flags);
      local.u16(12, 0x21); // 1980-01-01, no per-entry device timestamp.
      local.u32(18, 0xffffffff);
      local.u32(22, 0xffffffff);
      local.u16(26, nameBytes.length);
      local.u16(28, 20);
      local.bytes.set(nameBytes, 30);
      const extra = 30 + nameBytes.length;
      local.u16(extra, 1);
      local.u16(extra + 2, 16);
      local.u64(extra + 4, blob.size);
      local.u64(extra + 12, blob.size);
      await write(local.bytes);

      const hash = sha256.create();
      const input = blob.stream().getReader();
      let crc = 0xffffffff;
      let size = 0;
      try {
        for (;;) {
          const {done, value} = await input.read();
          if (done) break;
          size += value.byteLength;
          if (size > blob.size) throw new Error('原文件大小发生变化。');
          hash.update(value);
          for (let i = 0; i < value.byteLength; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ value[i]) & 255];
          await write(value);
        }
        if (size !== blob.size) throw new Error('原文件读取不完整。');
        crc = (crc ^ 0xffffffff) >>> 0;
        const descriptor = header(24);
        descriptor.u32(0, 0x08074b50);
        descriptor.u32(4, crc);
        descriptor.u64(8, size);
        descriptor.u64(16, size);
        await write(descriptor.bytes);
        entries.set(name, {offset, size, crc, name: nameBytes});
        const digest = Array.from(hash.digest(), byte => byte.toString(16).padStart(2, '0')).join('');
        return {name, size, sha256: digest};
      } finally {
        await input.cancel().catch(() => {});
        input.releaseLock();
        hash.destroy();
      }
    },

    async close() {
      const directoryOffset = bytes;
      for (const entry of entries.values()) {
        const directory = header(74 + entry.name.length);
        directory.u32(0, 0x02014b50);
        directory.u16(4, version);
        directory.u16(6, version);
        directory.u16(8, flags);
        directory.u16(14, 0x21);
        directory.u32(16, entry.crc);
        directory.u32(20, 0xffffffff);
        directory.u32(24, 0xffffffff);
        directory.u16(28, entry.name.length);
        directory.u16(30, 28);
        directory.u32(42, 0xffffffff);
        directory.bytes.set(entry.name, 46);
        const extra = 46 + entry.name.length;
        directory.u16(extra, 1);
        directory.u16(extra + 2, 24);
        directory.u64(extra + 4, entry.size);
        directory.u64(extra + 12, entry.size);
        directory.u64(extra + 20, entry.offset);
        await write(directory.bytes);
      }

      const directorySize = bytes - directoryOffset;
      if (directorySize > DIRECTORY_LIMIT) throw new Error('资料包目录过大。');
      const end = header(98);
      end.u32(0, 0x06064b50);
      end.u64(4, 44);
      end.u16(12, version);
      end.u16(14, version);
      end.u64(24, entries.size);
      end.u64(32, entries.size);
      end.u64(40, directorySize);
      end.u64(48, directoryOffset);
      end.u32(56, 0x07064b50);
      end.u64(64, bytes);
      end.u32(72, 1);
      end.u32(76, 0x06054b50);
      end.u16(84, 0xffff);
      end.u16(86, 0xffff);
      end.u32(88, 0xffffffff);
      end.u32(92, 0xffffffff);
      await write(end.bytes);
      await writer.close();
      writer.releaseLock();
      released = true;
      return bytes;
    },

    async abort(reason: unknown) {
      if (released) return;
      await writer.abort(reason).catch(() => {});
      writer.releaseLock();
      released = true;
    },
  };
}

function invalidZip(): never {
  throw new Error('ZIP 资料包不完整或格式无效。');
}

function u64(view: DataView, offset: number) {
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) invalidZip();
  return Number(value);
}

export async function openArchiveReader(file: Blob) {
  if (file.size < 98 || !Number.isSafeInteger(file.size)) invalidZip();
  const tail = new DataView(await file.slice(-98).arrayBuffer());
  if (tail.getUint32(76, true) !== 0x06054b50 || tail.getUint16(96, true)) invalidZip();
  if (tail.getUint32(56, true) !== 0x07064b50) {
    throw new Error('不支持旧版资料包。请选择此版本导出的完整 ZIP 资料包。');
  }
  if (tail.getUint32(0, true) !== 0x06064b50 || u64(tail, 4) !== 44 ||
    tail.getUint32(16, true) || tail.getUint32(20, true) || tail.getUint32(60, true) ||
    u64(tail, 64) !== file.size - 98 || tail.getUint32(72, true) !== 1 || tail.getUint32(80, true)) invalidZip();
  const count = u64(tail, 32);
  const size = u64(tail, 40);
  const offset = u64(tail, 48);
  if (u64(tail, 24) !== count || count > ENTRY_LIMIT || size > DIRECTORY_LIMIT || offset + size !== file.size - 98) invalidZip();

  const directory = new DataView(await file.slice(offset, offset + size).arrayBuffer());
  const entries = new Map<string, DirectoryEntry>();
  let cursor = 0;
  let expectedOffset = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 74 > size || directory.getUint32(cursor, true) !== 0x02014b50) invalidZip();
    const nameLength = directory.getUint16(cursor + 28, true);
    const extra = cursor + 46 + nameLength;
    const next = extra + 28;
    if (!nameLength || nameLength > 64 || next > size || directory.getUint16(cursor + 8, true) !== flags ||
      directory.getUint16(cursor + 10, true) || directory.getUint16(cursor + 30, true) !== 28 ||
      directory.getUint16(cursor + 32, true) || directory.getUint16(cursor + 34, true) ||
      directory.getUint32(cursor + 20, true) !== 0xffffffff || directory.getUint32(cursor + 24, true) !== 0xffffffff ||
      directory.getUint32(cursor + 42, true) !== 0xffffffff || directory.getUint16(extra, true) !== 1 ||
      directory.getUint16(extra + 2, true) !== 24) invalidZip();
    const nameBytes = new Uint8Array(directory.buffer, cursor + 46, nameLength);
    const name = decoder.decode(nameBytes);
    const entry = {offset: u64(directory, extra + 20), size: u64(directory, extra + 4),
      crc: directory.getUint32(cursor + 16, true), name: nameBytes};
    if (!validName(name) || entries.has(name) || entry.offset !== expectedOffset || u64(directory, extra + 12) !== entry.size) invalidZip();
    expectedOffset += 74 + nameLength + entry.size;
    if (!Number.isSafeInteger(expectedOffset) || expectedOffset > offset) invalidZip();
    entries.set(name, entry);
    cursor = next;
  }
  if (cursor !== size || expectedOffset !== offset) invalidZip();

  return {
    count,
    async read(name: string, maxSize: number, type?: string): Promise<Blob> {
      const entry = entries.get(name);
      if (!entry || entry.size > maxSize) invalidZip();
      const extra = 30 + entry.name.length;
      const start = entry.offset + extra + 20;
      const local = new DataView(await file.slice(entry.offset, start).arrayBuffer());
      if (local.getUint32(0, true) !== 0x04034b50 || local.getUint16(6, true) !== flags ||
        local.getUint16(8, true) || local.getUint16(26, true) !== entry.name.length ||
        local.getUint16(28, true) !== 20 || local.getUint16(extra, true) !== 1 ||
        local.getUint16(extra + 2, true) !== 16 || u64(local, extra + 4) !== entry.size ||
        u64(local, extra + 12) !== entry.size || entry.name.some((byte, i) => local.getUint8(30 + i) !== byte)) invalidZip();
      const end = start + entry.size;
      const descriptor = new DataView(await file.slice(end, end + 24).arrayBuffer());
      if (descriptor.getUint32(0, true) !== 0x08074b50 || descriptor.getUint32(4, true) !== entry.crc ||
        u64(descriptor, 8) !== entry.size || u64(descriptor, 16) !== entry.size) invalidZip();
      return file.slice(start, end, type);
    },
  };
}
