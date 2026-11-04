'use client';

type Encoded =
  | {type: 'scalar'; value: string | number | boolean | null}
  | {type: 'undefined'}
  | {type: 'array'; items: Encoded[]}
  | {type: 'object'; fields: [string, Encoded][]}
  | {type: 'blob' | 'bytes' | 'buffer'; path: string; size: number; mime: string}
  | {type: 'date'; value: string};
type Commit = {id: string; parents: string[]; at: number; deleted: boolean; batch?: string};
const batchKey = (id: string) => 'archive-commit:' + id;
export type DiskMergeSource = {get(key: string): Promise<unknown>; keys(prefix: string): Promise<string[]>};
type Directory = FileSystemDirectoryHandle & {values(): AsyncIterable<FileSystemHandle>};
const uuidPattern = /^[a-f0-9-]{36}$/;
const payloadPattern = /^[a-f0-9-]{36}\.[a-z0-9]{1,10}$/;
const entries = (directory: FileSystemDirectoryHandle) => (directory as Directory).values();
const isMissing = (error: unknown) => error instanceof DOMException && error.name === 'NotFoundError';

async function loadFile(directory: FileSystemDirectoryHandle, name: string) {
  return (await directory.getFileHandle(name)).getFile();
}
async function writeFile(directory: FileSystemDirectoryHandle, name: string, data: Blob) {
  const file = await directory.getFileHandle(name, {create: true});
  await data.stream().pipeTo(await file.createWritable());
}
async function readJson<T>(directory: FileSystemDirectoryHandle, name: string): Promise<T> {
  return JSON.parse(await (await loadFile(directory, name)).text()) as T;
}
async function writeJson(directory: FileSystemDirectoryHandle, name: string, value: unknown) {
  await writeFile(directory, name, new Blob([JSON.stringify(value)], {type: 'application/json'}));
}
async function hashKey(key: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
function fileExtension(blob: Blob) {
  const original = blob instanceof File ? /\.([a-z0-9]{1,10})$/i.exec(blob.name)?.[1] : undefined;
  return original?.toLowerCase() || ({
    'application/pdf': 'pdf', 'application/epub+zip': 'epub', 'text/plain': 'txt',
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  } as Record<string, string>)[blob.type] || 'bin';
}

export class DiskRecords {
  private queue: Promise<unknown> = Promise.resolve();
  private keys = new Map<string, string>();
  private commits = new Map<string, Map<string, Commit>>();
  private publishedBatches = new Set<string>();

  constructor(
    private id: string,
    private root: FileSystemDirectoryHandle,
    private files: FileSystemDirectoryHandle,
  ) {}

  private async access<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name)) {
        throw new Error('文件夹权限已失效。请在资料管理中重新打开当前文件夹，再重试保存。', {cause: error});
      }
      throw error;
    }
  }

  private exclusive<T>(work: () => Promise<T>) {
    if (navigator.locks) return navigator.locks.request('transight-disk:' + this.id, () => this.access(work));
    const pending = this.queue.then(() => this.access(work));
    this.queue = pending.catch(() => {});
    return pending;
  }

  private async encode(value: unknown, written: string[]): Promise<Encoded> {
    if (value === undefined) return {type: 'undefined'};
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return {type: 'scalar', value};
    if (value instanceof Date) return {type: 'date', value: value.toISOString()};
    if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      const blob = value instanceof Blob ? value : value instanceof ArrayBuffer
        ? new Blob([value]) : new Blob([new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()]);
      const path = crypto.randomUUID() + '.' + fileExtension(blob);
      written.push(path);
      await writeFile(this.files, path, blob);
      return {type: value instanceof Blob ? 'blob' : value instanceof ArrayBuffer ? 'buffer' : 'bytes', path, size: blob.size, mime: blob.type};
    }
    if (Array.isArray(value)) {
      const items: Encoded[] = [];
      for (const item of value) items.push(await this.encode(item, written));
      return {type: 'array', items};
    }
    if (typeof value === 'object') {
      const fields: [string, Encoded][] = [];
      for (const [key, item] of Object.entries(value)) fields.push([key, await this.encode(item, written)]);
      return {type: 'object', fields};
    }
    throw new Error('这条资料包含无法保存的内容。');
  }

  private async decode(node: Encoded): Promise<unknown> {
    switch (node.type) {
      case 'scalar': return node.value;
      case 'undefined': return undefined;
      case 'date': return new Date(node.value);
      case 'object': {
        const fields: [string, unknown][] = [];
        for (const [key, value] of node.fields) fields.push([key, await this.decode(value)]);
        return Object.fromEntries(fields);
      }
      case 'array': {
        const values = [];
        for (const item of node.items) values.push(await this.decode(item));
        return values;
      }
      case 'blob':
      case 'bytes':
      case 'buffer': {
        if (!payloadPattern.test(node.path)) throw new Error('资料库文件引用无效。');
        const file = await loadFile(this.files, node.path);
        if (file.size !== node.size) throw new Error('资料库文件不完整。');
        if (node.type === 'blob') return file.slice(0, file.size, node.mime);
        const bytes = await file.arrayBuffer();
        return node.type === 'bytes' ? new Uint8Array(bytes) : bytes;
      }
    }
  }

  private async batchPublished(id: string, visibility: Map<string, boolean>) {
    if (visibility.has(id)) return visibility.get(id)!;
    const directory = this.publishedBatches.has(id) ? undefined : await this.bucket(batchKey(id));
    const published = this.publishedBatches.has(id) ||
      !!directory && await this.value(directory, (await this.heads(directory, visibility, true))[0]) === id;
    if (published) this.publishedBatches.add(id);
    visibility.set(id, published);
    return published;
  }

  private async heads(directory: FileSystemDirectoryHandle, visibility = new Map<string, boolean>(), markersOnly = false) {
    let known = this.commits.get(directory.name);
    if (!known) this.commits.set(directory.name, known = new Map());
    const current: Commit[] = [];
    for await (const entry of entries(directory)) {
      if (entry.kind !== 'file' || !/^[rp]-/.test(entry.name) || !entry.name.endsWith('.json')) continue;
      const pending = entry.name.startsWith('p-');
      if (pending && markersOnly) continue;
      const id = entry.name.slice(2, -5);
      if (!uuidPattern.test(id)) continue;
      let commit = known.get(id);
      if (!commit) {
        const file = await (entry as FileSystemFileHandle).getFile();
        if (!file.size) continue; // An unclosed writable file has no committed contents.
        commit = JSON.parse(await file.text()) as Commit;
        if (commit.id !== id || !Array.isArray(commit.parents) || !Number.isFinite(commit.at) || typeof commit.deleted !== 'boolean') {
          throw new Error('资料库提交记录损坏。');
        }
        known.set(id, commit);
      }
      if (pending && (!commit.batch || !uuidPattern.test(commit.batch) || !await this.batchPublished(commit.batch, visibility))) continue;
      current.push(commit);
    }
    const ancestors = new Set(current.flatMap(commit => commit.parents));
    return current.filter(commit => !ancestors.has(commit.id)).sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
  }

  private async bucket(key: string, create = false) {
    const id = await hashKey(key);
    try {
      const bucket = await this.root.getDirectoryHandle(id, {create});
      if (create && this.keys.get(id) !== key) {
        await writeJson(bucket, 'key.json', key);
        this.keys.set(id, key);
      }
      return bucket;
    } catch (error) {
      if (!create && isMissing(error)) return undefined;
      throw error;
    }
  }

  private async value(directory: FileSystemDirectoryHandle, commit?: Commit) {
    if (!commit || commit.deleted) return undefined;
    return this.decode(await readJson<Encoded>(directory, 'v-' + commit.id + '.json'));
  }

  private async read(key: string) {
    const directory = await this.bucket(key);
    if (!directory) return undefined;
    const heads = await this.heads(directory);
    return this.value(directory, heads[0]);
  }

  get<T>(key: string) { return this.access(() => this.read(key)) as Promise<T | undefined>; }

  private async write(directory: FileSystemDirectoryHandle, parents: Commit[], value: unknown, batch?: string) {
    const id = crypto.randomUUID();
    const written: string[] = [];
    const publication = (batch ? 'p-' : 'r-') + id + '.json';
    const commit = {id, parents: parents.map(parent => parent.id), at: Date.now(), deleted: value === undefined, ...(batch ? {batch} : {})} satisfies Commit;
    const rollback = async () => {
      // Only this transaction's unpublished files may be discarded.
      await directory.removeEntry(publication);
      await Promise.allSettled(written.map(path => this.files.removeEntry(path)));
      await directory.removeEntry('v-' + id + '.json').catch(() => {});
    };
    let encoded: Encoded | undefined;
    try {
      if (value !== undefined) {encoded = await this.encode(value, written);await writeJson(directory, 'v-' + id + '.json', encoded);}
      await writeJson(directory, publication, commit);
      return rollback;
    } catch (error) {
      // close() may report an error after the complete commit reached the folder.
      // Do not destroy a published version merely because its acknowledgement
      // was lost. Verify it, or remove publication before discarding its bytes.
      try {
        const published = await readJson<Commit>(directory, publication);
        if (JSON.stringify(published) === JSON.stringify(commit)) {
          if (value === undefined) return rollback;
          const saved = await readJson<Encoded>(directory, 'v-' + id + '.json');
          if (JSON.stringify(saved) === JSON.stringify(encoded)) {await this.decode(saved);return rollback;}
        }
      } catch { /* Publication was not verifiably complete. */ }
      try {await directory.removeEntry(publication);}
      catch (removal) {if (!isMissing(removal)) throw new Error('无法确认本次提交状态，写入版本已保留。请重新打开资料库核对。', {cause: error});}
      await Promise.allSettled(written.map(path => this.files.removeEntry(path)));
      await directory.removeEntry('v-' + id + '.json').catch(() => {});
      throw error;
    }
  }

  mutate<T>(key: string, change: (current: T | undefined) => T | undefined) {
    return this.exclusive(async () => {
      const directory = (await this.bucket(key, true))!;
      const heads = await this.heads(directory);
      if (heads.length > 1) throw new Error('检测到此资料在其他浏览器被同时修改。两个版本都已保留，请先导出资料。');
      const next = change(await this.value(directory, heads[0]) as T | undefined);
      await this.write(directory, heads, next);
      return next;
    });
  }

  setGuarded<T>(key: string, value: unknown, guardKey: string, allow: (value: T | undefined) => boolean) {
    return this.exclusive(async () => {
      if (!allow(await this.read(guardKey) as T | undefined)) return false;
      const directory = (await this.bucket(key, true))!;
      const heads = await this.heads(directory);
      if (heads.length > 1) throw new Error('检测到资料写入冲突，两个版本都已保留。');
      await this.write(directory, heads, value);
      return true;
    });
  }

  /** Pending records stay invisible until the single batch marker is published.
   * A crashed or interrupted import therefore leaves the previous view intact. */
  merge<T>(plan: (source: DiskMergeSource) => Promise<{changes: ReadonlyMap<string, unknown>; result: T}>) {
    return this.exclusive(async () => {
      const {changes, result} = await plan({
        get: key => this.read(key),
        keys: async prefix => (await this.select(prefix)).map(row => row.key),
      });
      if (!changes.size) return result;
      const batch = crypto.randomUUID();
      const marker = (await this.bucket(batchKey(batch), true))!;
      const staged: {directory: FileSystemDirectoryHandle; parents: Commit[]; value: unknown}[] = [];
      for (const [key, value] of changes) {
        if (value === undefined || !key || key.length > 2000 || key.includes('\0') || key.startsWith('archive-commit:')) {
          throw new Error('资料包包含无效记录，未合并。');
        }
        const directory = (await this.bucket(key, true))!;
        const parents = await this.heads(directory);
        if (parents.length > 1) throw new Error('资料同时被修改，两个版本已保留。请核对后重试。');
        staged.push({directory, parents, value});
      }
      const rollbacks: Array<() => Promise<void>> = [];
      try {
        for (const item of staged) rollbacks.push(await this.write(item.directory, item.parents, item.value, batch));
        await this.write(marker, [], batch);
      } catch (error) {
        // Never discard a batch whose marker might have reached the disk.
        const absent = await this.heads(marker, new Map(), true).then(commits => commits.length === 0, () => false);
        if (absent) await Promise.allSettled(rollbacks.map(rollback => rollback()));
        throw error;
      }
      this.publishedBatches.add(batch);
      return result;
    });
  }

  private select(prefix: string, after?: string) {
    return this.access(async () => {
      const selected: {key: string; directory: FileSystemDirectoryHandle; commit: Commit}[] = [];
      const visibility = new Map<string, boolean>();
      for await (const entry of entries(this.root)) {
        if (entry.kind !== 'directory' || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
        const directory = entry as FileSystemDirectoryHandle;
        let key = this.keys.get(entry.name);
        if (key === undefined) {
          try { key = await readJson<string>(directory, 'key.json'); }
          catch (error) { if (isMissing(error) || error instanceof SyntaxError) continue; throw error; }
          if (typeof key !== 'string' || await hashKey(key) !== entry.name) throw new Error('资料库目录索引损坏。');
          this.keys.set(entry.name, key);
        }
        if (key.startsWith('archive-commit:') || prefix && !key.startsWith(prefix)) continue;
        const heads = await this.heads(directory, visibility);
        if (heads[0] && !heads[0].deleted && (!after || key > after)) selected.push({key, directory, commit: heads[0]});
        if (!prefix) {
          for (const commit of heads.slice(1)) {
            const conflictKey = 'disk-conflict:' + commit.id + ':' + key;
            if (!commit.deleted && (!after || conflictKey > after)) selected.push({key: conflictKey, directory, commit});
          }
        }
      }
      selected.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      return selected;
    });
  }

  async list<T>(prefix: string, after?: string, limit = Infinity) {
    const result: {key: string; value: T}[] = [];
    for (const item of (await this.select(prefix, after)).slice(0, limit)) {
      result.push({key: item.key, value: await this.access(() => this.value(item.directory, item.commit)) as T});
    }
    return result;
  }

  async *snapshot<T = unknown>() {
    for (const item of await this.select('')) {
      yield {key: item.key, value: await this.access(() => this.value(item.directory, item.commit)) as T};
    }
  }
}
