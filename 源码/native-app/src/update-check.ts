import {isZhidu} from '@reader/lib/reader-brand';
import {invoke, isTauri} from '@tauri-apps/api/core';
import {version} from '../src-tauri/tauri.conf.json';

export const currentVersion = version;
const addressKey = 'transight-update-manifest-url';
const defaultUpdateAddress = import.meta.env.VITE_UPDATE_MANIFEST_URL ?? (isZhidu ? '' : 'https://daguan-reader-updates.netlify.app/latest.json');
const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const maxManifestBytes = 32 * 1024;
const android = /\bAndroid\b/i.test(navigator.userAgent);
const platform = android ? 'android' : 'windows';

export type ReaderUpdate = {version: string; download: string};

function httpsUrl(value: string, base?: string): URL {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('请输入有效的 HTTPS 发布地址。');
  }
  return url;
}

export function normalizeUpdateAddress(value: string): string {
  try {
    const url = httpsUrl(value.trim());
    url.hash = '';
    return url.href;
  } catch {
    throw new Error('请输入有效的 HTTPS 发布地址。');
  }
}

export function getUpdateAddress(): string {
  try {
    return localStorage.getItem(addressKey) ?? defaultUpdateAddress;
  } catch {
    return defaultUpdateAddress;
  }
}

export function saveUpdateAddress(address: string) {
  localStorage.setItem(addressKey, address);
}

function isNewerVersion(candidate: string): boolean {
  const current = currentVersion.split('.').map(Number);
  const offered = candidate.split('.').map(Number);
  const firstDifference = offered.findIndex((part, index) => part !== current[index]);
  return firstDifference >= 0 && offered[firstDifference] > current[firstDifference];
}

async function readManifest(address: string): Promise<string> {
  if (isTauri()) return invoke<string>('native_update_manifest', {url: address});
  const response = await fetch(address, {
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('无法读取发布清单。');
  const manifest = await response.text();
  if (new TextEncoder().encode(manifest).byteLength > maxManifestBytes) {
    throw new Error('发布清单超出大小限制。');
  }
  return manifest;
}

export async function checkReaderUpdate(address: string): Promise<ReaderUpdate | null> {
  let source: string;
  try {
    source = await readManifest(address);
  } catch {
    throw new Error('无法读取发布清单。请检查网络和发布地址后重试。');
  }

  let release: Partial<Record<'version' | 'windows' | 'android', unknown>> | null;
  try {
    release = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('发布清单格式有误。');
  }
  if (!release || typeof release.version !== 'string' || !versionPattern.test(release.version)) {
    throw new Error('发布清单中的版本号有误。');
  }
  if (!isNewerVersion(release.version)) return null;

  const link = release[platform];
  if (typeof link !== 'string' || !link.trim()) {
    throw new Error('新版尚未提供此设备的安装包。');
  }
  try {
    const download = httpsUrl(link.trim(), address);
    const extension = android ? '.apk' : '.exe';
    if (!download.pathname.toLowerCase().endsWith(extension)) throw new Error();
    return {version: release.version, download: download.href};
  } catch {
    throw new Error('发布清单中的安装包地址有误。');
  }
}

export async function openUpdateDownload(download: string) {
  if (isTauri()) {
    await invoke('native_update_open_download', {url: download});
  } else {
    window.open(download, '_blank', 'noopener,noreferrer');
  }
}
