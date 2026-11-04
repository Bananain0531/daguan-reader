/** Optional host file boundary. The web reader keeps its existing browser path. */
import {sha256} from '@noble/hashes/sha2.js';
export const portableFileHasher = () => sha256.create();
export type SavedPortableFile = {name: string; bytes: number; sha256: string};
export type PortableFileWriter = {
  name: string;
  stream: WritableStream<Uint8Array>;
  finish(expectedBytes: number): Promise<SavedPortableFile>;
  abort(): Promise<void>;
};
export type PortableFiles = {
  createWriter(name: string): Promise<PortableFileWriter>;
  chooseArchives(): Promise<File[]>;
  releaseFiles(files: readonly File[]): Promise<void>;
};
let host: PortableFiles | undefined;
export function installPortableFiles(value: PortableFiles) {host = value;}
export function portableFiles(): PortableFiles | undefined {return host;}
export async function releasePortableFiles(files: readonly File[]) {await host?.releaseFiles(files);}
export function fileSelectionCancelled(error: unknown) {return error instanceof DOMException && error.name === 'AbortError';}
export async function savePortableBlob(file: Blob, name: string): Promise<SavedPortableFile> {
  if (!host) throw new Error('当前环境没有系统文件保存接口。');
  const target = await host.createWriter(name);
  try {
    await file.stream().pipeTo(target.stream);
    return await target.finish(file.size);
  } catch (error) {await target.abort().catch(() => {});throw error;}
}
