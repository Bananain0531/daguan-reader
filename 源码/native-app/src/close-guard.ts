import {invoke} from '@tauri-apps/api/core';
import {flushReaderSaveBarriers} from '@reader/lib/reader-save-lifecycle';

export const NATIVE_CLOSE_REQUESTED = 'transight:native-close-requested';
type CloseInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type CloseTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
export type CloseGuardPort = {
  target: CloseTarget;
  invoke: CloseInvoke;
  flush: () => Promise<boolean>;
  reportError: (message: string) => void;
  clearError?: () => void;
  setSaving?: (saving: boolean) => void;
};
const saveFailure = '阅读状态尚未完成保存，窗口已保留。请完成保存后再关闭。';

/** Protocol engine is exported for deterministic tests; it grants no native
 * close authority. Rust still validates the current pending request ID. */
export function createNativeCloseGuard(port: CloseGuardPort) {
  let disposed = false;
  let processing: Promise<void> | null = null;
  const queued: number[] = [];
  const seen = new Set<number>();
  const report = (message: string) => {try {port.reportError(message);} catch {}};
  const pump = () => {
    if (processing) return;
    const run = async () => {
      while (queued.length && !disposed) {
        const requestId = queued.shift()!;
        try {port.setSaving?.(true);} catch {}
        try {port.clearError?.();} catch {}
        let saved = false;
        try {
          saved = await port.flush() === true;
          if (!saved) report(saveFailure);
        } catch (error) {
          const detail = error instanceof Error ? error.message.slice(0, 300) : '';
          report(detail ? `${saveFailure} ${detail}` : saveFailure);
        }
        if (disposed) saved = false;
        try {await port.invoke('native_close_finish', {requestId, saved});}
        catch {report('保存确认未能送达，窗口已保留。请稍后再次关闭。');}
        finally {try {port.setSaving?.(false);} catch {}}
      }
    };
    const current = run();
    processing = current.finally(() => {processing = null;if (queued.length && !disposed) pump();});
  };
  const requested: EventListener = event => {
    const requestId = (event as CustomEvent<{requestId?: unknown}>).detail?.requestId;
    if (disposed || !Number.isSafeInteger(requestId) || Number(requestId) <= 0 || seen.has(Number(requestId))) return;
    const id = Number(requestId);
    seen.add(id);
    if (seen.size > 256) seen.delete(seen.values().next().value!);
    queued.push(id);
    pump();
  };
  // Install synchronously before the native ready handshake can allow a close
  // request to be emitted. This listener does not depend on React mounts.
  port.target.addEventListener(NATIVE_CLOSE_REQUESTED, requested);
  const ready = Promise.resolve().then(() => {if (!disposed) return port.invoke('native_close_ready');}).then(() => {}, () => {
    report('关闭保存保护尚未准备完成，请稍后重试。');
  });
  return {
    ready,
    whenIdle: () => processing || Promise.resolve(),
    dispose() {disposed = true;port.target.removeEventListener(NATIVE_CLOSE_REQUESTED, requested);},
  };
}

let installation: ReturnType<typeof createNativeCloseGuard> | undefined;
let inertRoot: HTMLElement | null = null, previousInert = false;
function showError(message: string) {
  let notice = document.querySelector<HTMLElement>('[data-native-close-error]');
  if (!notice) {
    notice = document.createElement('div');
    notice.dataset.nativeCloseError = 'true';
    notice.setAttribute('role', 'alert');
    notice.setAttribute('aria-live', 'assertive');
    notice.style.cssText = 'position:fixed;z-index:2147483647;left:16px;right:16px;bottom:16px;padding:16px 20px;border:1px solid #a54a33;border-radius:12px;background:#fff4ed;color:#742e20;box-shadow:0 4px 24px #0002;font:15px/1.6 system-ui,sans-serif;';
    document.body.append(notice);
  }
  notice.textContent = message;
}
export function installNativeCloseGuard() {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  if (installation) return;
  installation = createNativeCloseGuard({
    target: window,
    invoke,
    flush: flushReaderSaveBarriers,
    reportError: showError,
    clearError: () => {document.querySelector('[data-native-close-error]')?.remove();},
    setSaving: saving => {
      if (saving) {
        inertRoot = document.getElementById('root');
        previousInert = inertRoot?.inert || false;
        if (inertRoot) inertRoot.inert = true;
        document.documentElement.dataset.nativeClosing = 'true';
      } else {
        if (inertRoot) inertRoot.inert = previousInert;
        inertRoot = null;
        delete document.documentElement.dataset.nativeClosing;
      }
    },
  });
}
