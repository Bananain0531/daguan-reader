import {invoke} from '@tauri-apps/api/core';

export type UpdateStatus = {
  configured: boolean;
  currentVersion: string;
  platform: string;
  channel: string;
  dataVersion: number;
  installationSupported: boolean;
  message: string;
};
export type ReleaseArtifact = {releasePageUrl: string; fileName: string; sha256: string; sizeBytes: number; downloadUrl?: string; installerType?: 'exe' | 'msi' | 'apk'};
export type UpdateCheck = UpdateStatus & {
  state: 'not_configured' | 'up_to_date' | 'incompatible' | 'available';
  availableVersion: string | null;
  notes: string | null;
  signatureVerified: boolean;
  packageVerified: boolean;
  artifact: ReleaseArtifact | null;
  checkToken: string | null;
};
export const nativeUpdatesAvailable = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export async function updateStatus() {
  if (!nativeUpdatesAvailable) throw new Error('请在 App 中查看运行版本与更新状态。');
  return invoke<UpdateStatus>('native_update_status');
}
export async function checkNativeUpdate() {
  if (!nativeUpdatesAvailable) throw new Error('浏览器预览不能核实原生 App 的更新。');
  return invoke<UpdateCheck>('native_update_check');
}
export async function openVerifiedRelease(checkToken: string) {
  if (!nativeUpdatesAvailable || !checkToken) throw new Error('请先在 App 中检查发布清单。');
  // The native host accepts only a fresh verified token, never a renderer URL.
  return invoke('native_update_open_release', {checkToken, confirmed: true});
}

export type UpdateTransfer = {
  transferId: string;
  state: 'downloading' | 'verifying' | 'ready' | 'cancelled' | 'failed' | 'handed_to_system';
  received: number;
  total: number;
  packageVerified?: boolean;
  errorCode?: string | null;
};
export const downloadNativeUpdate = (checkToken: string) => invoke<UpdateTransfer>('native_update_download', {checkToken});
export const nativeDownloadStatus = (transferId: string) => invoke<UpdateTransfer>('native_update_download_status', {transferId});
export const cancelNativeDownload = (transferId: string) => invoke<UpdateTransfer>('native_update_cancel', {transferId});
export const prepareNativeInstall = (transferId: string) => invoke<{saveBarrierToken: string}>('native_update_prepare_install', {transferId});
export const cancelNativeInstallPreparation = (transferId: string, saveBarrierToken: string) => invoke('native_update_cancel_prepare', {transferId, saveBarrierToken});
export const installNativeUpdate = (transferId: string, saveBarrierToken: string) => invoke<{state: 'handed_to_system'}>('native_update_install', {transferId, confirmed: true, saveBarrierToken, saved: true});
