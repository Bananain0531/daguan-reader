import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function memoryLibrary() {
  const id = 'folder-' + randomUUID();
  const entries = new Map(), readers = new Map(), writers = new Map();
  const make = (name, kind) => {
    const info = {id: randomUUID(), name, kind};
    const entry = {info, children: new Map(), bytes: Buffer.alloc(0)};
    entries.set(info.id, entry);
    return entry;
  };
  const root = make('Synthetic library', 'directory');
  const marker = make('transight-library.json', 'file');
  marker.bytes = Buffer.from(JSON.stringify({format: 'transight-library', version: 1, id}));
  root.children.set(marker.info.name, marker);
  const storage = make('.transight', 'directory');
  root.children.set('.transight', storage);
  for (const name of ['records', 'files']) storage.children.set(name, make(name, 'directory'));

  async function ipc(command, args = {}) {
    const current = entries.get(args.id);
    switch (command) {
      case 'account_service_status': return {configured: false, sessionPersistence: 'process'};
      case 'account_service_clear_local_session': return true;
      case 'native_close_ready':
      case 'native_close_finish':
      case 'account_service_cancel': return;
      case 'native_folder_restore': return args.libraryId === id ? root.info : null;
      case 'native_folder_child': {
        let child = current.children.get(args.name);
        if (!child && args.create) {
          child = make(args.name, args.kind);
          current.children.set(args.name, child);
        }
        if (!child) throw {code: 'not_found', message: 'Synthetic file missing'};
        return child.info;
      }
      case 'native_folder_list': return [...current.children.values()].map(entry => entry.info);
      case 'native_folder_read_begin': {
        const reader = randomUUID();
        readers.set(reader, current.bytes);
        return {id: reader, name: current.info.name, bytes: current.bytes.length, sha256: sha(current.bytes)};
      }
      case 'native_files_read_import':
        return [...readers.get(args.id).subarray(args.offset, args.offset + args.length)];
      case 'native_files_release_import': readers.delete(args.id);return;
      case 'native_folder_write_begin': {
        const writer = randomUUID();
        writers.set(writer, {entry: current, bytes: Buffer.alloc(0)});
        return {id: writer};
      }
      case 'native_folder_write': {
        const writer = writers.get(args.id);
        assert.equal(writer.bytes.length, args.offset);
        writer.bytes = Buffer.concat([writer.bytes, Buffer.from(args.bytes)]);
        return writer.bytes.length;
      }
      case 'native_folder_write_finish': {
        const writer = writers.get(args.id);
        assert.equal(writer.bytes.length, args.expectedBytes);
        assert.equal(sha(writer.bytes), args.expectedSha256);
        writer.entry.bytes = writer.bytes;
        writers.delete(args.id);
        return {bytes: writer.bytes.length, sha256: sha(writer.bytes)};
      }
      case 'native_folder_write_abort': writers.delete(args.id);return;
      case 'native_folder_remove': current.children.delete(args.name);return;
      default: throw Error('Unexpected synthetic IPC ' + command);
    }
  }

  return {id, ipc};
}

