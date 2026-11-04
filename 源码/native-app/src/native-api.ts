import {invoke} from '@tauri-apps/api/core';

export type NativeFailure = {code?: string; message: string; retryAfterSeconds?: number};
export type AccountServiceStatus = {configured: boolean; origin: string | null; sessionPersistence: 'process'};
export const nativeAvailable = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
let service: AccountServiceStatus = {configured: false, origin: null, sessionPersistence: 'process'};
let sessionEpoch = 0, signingOut = false;
let clearingLocalSession: Promise<void> | null = null;
const inFlight = new Map<string, {cancel: () => Promise<unknown>}>();
const abortedError = () => new DOMException('请求已取消', 'AbortError');

export function nativeError(error: unknown): NativeFailure {
  if (error && typeof error === 'object' && typeof (error as NativeFailure).message === 'string') return error as NativeFailure;
  if (typeof error === 'string') {try {const parsed = JSON.parse(error) as NativeFailure;if (typeof parsed.message === 'string') return parsed;} catch {}return {message: error};}
  return {message: '操作未完成，请重试。'};
}
export async function accountServiceStatus(): Promise<AccountServiceStatus> {
  service = nativeAvailable ? await invoke<AccountServiceStatus>('account_service_status') : {configured: false, origin: null, sessionPersistence: 'process'};
  return service;
}
/** Guest entry must clear the native jar even when the server is offline. */
export function clearLocalAccountSession(): Promise<void> {
  if (clearingLocalSession) return clearingLocalSession;
  sessionEpoch++;
  const cancellations = Array.from(inFlight.values(), value => value.cancel());
  const operation = Promise.resolve().then(async () => {
    await Promise.allSettled(cancellations);
    if (nativeAvailable && await invoke<boolean>('account_service_clear_local_session') !== true) throw new Error('未能确认本机会话已清除，请重试。');
  });
  const tracked = operation.finally(() => {if (clearingLocalSession === tracked) clearingLocalSession = null;});
  clearingLocalSession = tracked;
  return tracked;
}
const supportedGet = new Set(['/api/account', '/api/auth/get-session', '/api/wallet', '/api/skins', '/api/admin/accounts', '/api/admin/reconciliations', '/api/analysis/provider']);
const supportedAuthPost = new Set(['/api/auth/sign-up/username', '/api/auth/sign-in/username', '/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/update-user', '/api/auth/complete-password-reset']);
const streamedPost = new Set(['/api/assist/v2']);
function checkRejectedSession(status: number, path: string) {
  if (status === 401 && (path.startsWith('/api/assist/') || path.startsWith('/api/admin/') ||
      path.startsWith('/api/analysis/') || path.startsWith('/api/wallet') || path.startsWith('/api/skins'))) {
    window.dispatchEvent(new Event('transight:account-changed'));
  }
}
function supportedAccountQuery(path: string) {
  const prefix = '/api/admin/accounts?';
  if (!path.startsWith(prefix)) return false;
  const query = path.slice(prefix.length);
  if (!query || query.length > 800) return false;
  const seen = new Set<string>();
  return query.split('&').every(entry => {
    const match = /^(q|page)=(.*)$/.exec(entry);
    if (!match || seen.has(match[1])) return false;
    const [, key, value] = match;
    seen.add(key);
    if (key === 'page') return /^[1-9]\d{0,5}$/.test(value);
    if (!/^(?:[a-zA-Z0-9_.*!~'()+-]|%[a-fA-F0-9]{2})*$/.test(value)) return false;
    try {
      const name = decodeURIComponent(value.replace(/\+/g, ' '));
      return name.length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/.test(name);
    } catch {
      return false;
    }
  });
}
function supported(path: string, method: string) {
  const skinAction = /^\/api\/skins\/(jiangnan-mist|qinglv-mountains)\/(download|purchase)$/.exec(path);
  if (skinAction) return method === (skinAction[2] === 'download' ? 'GET' : 'POST');
  if (method === 'GET' && supportedAccountQuery(path)) return true;
  if (method === 'GET' && /^\/api\/wallet\/recharge-preview\?amountMicros=[1-9][0-9]{0,12}$/.test(path)) {
    const amount = Number(path.slice(path.indexOf('=') + 1));
    return amount <= 1_000_000_000_000 && amount % 10_000 === 0;
  }
  if (path === '/api/analysis/provider') return ['GET', 'PATCH', 'PUT', 'POST', 'DELETE'].includes(method);
  if (path === '/api/analysis/provider?scope=all') return method === 'DELETE';
  if (method === 'GET') return supportedGet.has(path) || /^\/api\/admin\/accounts\/[^/]+\/usage$/.test(path);
  if (method !== 'POST') return false;
  return streamedPost.has(path) || supportedAuthPost.has(path) || path === '/api/wallet/recharges' || /^\/api\/admin\/accounts\/[A-Za-z0-9_:-]{1,160}\/(credit|revoke|close|reset-password)$/.test(path) || /^\/api\/admin\/recharges\/[^/]+\/(approve|reject)$/.test(path) || /^\/api\/admin\/reconciliations\/[^/]+\/(preview|settle|release)$/.test(path);
}
function unavailable(message: string, code: string) {return new Response(JSON.stringify({error: message, code}), {status: 503, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}});}

export function installLocalApiBoundary() {
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (!url.pathname.startsWith('/api/')) return original(input, init);
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const endpoint = url.pathname + url.search;
    const rawInput = input instanceof Request ? input.url : String(input);
    if (url.pathname === '/api/wallet/recharge-preview' && (rawInput.includes('..') || /[\s%\\#]/.test(rawInput) || init?.body != null)) return unavailable('充值报价请求格式无效。', 'native_service_unsupported');
    if (url.origin !== window.location.origin || url.hash || !supported(endpoint, method)) return unavailable('此服务尚未接入 App。本机阅读和资料备份仍可使用。', 'native_service_unsupported');
    if (!nativeAvailable || !service.configured) return unavailable('账号服务暂不可用。', 'native_service_unconfigured');
    const initialSignal = init?.signal !== undefined ? init.signal : (input instanceof Request ? input.signal : undefined);
    if (initialSignal?.aborted) throw abortedError();
    if (signingOut || clearingLocalSession) throw abortedError();
    // Allocate and register before any asynchronous body read. A sign-in waiting
    // for a stream must belong to the old session just like an active HTTP call.
    const requestId = crypto.randomUUID();
    const signOut = method === 'POST' && url.pathname === '/api/auth/sign-out';
    let previousCancellations: Promise<unknown>[] = [];
    if (signOut) {
      signingOut = true;
      sessionEpoch++;
      previousCancellations = Array.from(inFlight.values(), value => value.cancel());
      window.dispatchEvent(new Event('transight:account-cleared'));
    }
    const epoch = sessionEpoch;
    let rejectAbort: ((error: DOMException) => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {rejectAbort = reject;});
    let cancelled = false, finished = false, streamOwned = false, cancellation: Promise<unknown> | undefined, signal: AbortSignal | undefined, streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const cleanup = () => {if (finished) return;finished = true;signal?.removeEventListener('abort', onAbort);inFlight.delete(requestId);if (signOut) signingOut = false;};
    const cancel = () => {
      if (!cancelled) {cancelled = true;rejectAbort?.(abortedError());try {streamController?.error(abortedError());} catch {}}
      cancellation ||= invoke('account_service_cancel', {requestId}).finally(cleanup);
      return cancellation;
    };
    const onAbort = () => {void cancel().catch(() => {});};
    const valid = () => {if (cancelled || signal?.aborted || epoch !== sessionEpoch) throw abortedError();};
    inFlight.set(requestId, {cancel});
    try {
      const request = new Request(input instanceof Request ? input.clone() : url, init);
      signal = request.signal;
      if (signal.aborted) throw abortedError();
      signal.addEventListener('abort', onAbort, {once: true});
      // Rust records pre-cancel tombstones. Awaiting cancellation also covers IDs
      // whose renderer bodies had not finished and which were never sent there.
      if (signOut) await Promise.race([Promise.all(previousCancellations), aborted]);
      valid();
      const text = ['GET', 'HEAD'].includes(method) ? undefined : await Promise.race([request.text(), aborted]);
      const body = method === 'DELETE' && text === '' ? undefined : text;
      valid();
      if (method === 'POST' && streamedPost.has(url.pathname)) {
        const opened = await Promise.race([invoke<{status: number; contentType: string}>('account_service_stream_open', {path: url.pathname, method, body, requestId}), aborted]);
        valid();
        checkRejectedSession(opened.status, url.pathname);
        if ([204, 205, 304].includes(opened.status)) {await cancel();return new Response(null, {status: opened.status, headers: {'Content-Type': opened.contentType || 'application/json', 'Cache-Control': 'no-store'}});}
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {streamController = controller;},
          async pull(controller) {
            try {
              valid();
              const next = await Promise.race([invoke<{done: boolean; chunk?: number[]}>('account_service_stream_read', {requestId}), aborted]);
              valid();
              if (typeof next?.done !== 'boolean' || (next.chunk !== undefined && (!Array.isArray(next.chunk) || !next.chunk.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)))) throw new Error('AI 服务返回的流格式无效。');
              if (next.chunk?.length) controller.enqueue(Uint8Array.from(next.chunk));
              if (next.done) {controller.close();cleanup();}
              else if (!next.chunk?.length) throw new Error('AI 服务返回了空的数据分块。');
            } catch (failure) {
              const error = cancelled || signal?.aborted || epoch !== sessionEpoch ? abortedError() : new Error(nativeError(failure).message);
              try {controller.error(error);} catch {}
              await cancel().catch(() => {});
            }
          },
          async cancel() {await cancel();},
        }, {highWaterMark: 0});
        let response: Response;
        try {response = new Response(stream, {status: opened.status, headers: {'Content-Type': opened.contentType || 'application/x-ndjson', 'Cache-Control': 'no-store'}});}
        catch (failure) {await cancel().catch(() => {});throw failure;}
        streamOwned = true;
        return response;
      }
      const response = await Promise.race([invoke<{status: number; body: string; contentType: string}>('account_service_request', {path: endpoint, method, body, requestId}), aborted]);
      valid();
      checkRejectedSession(response.status, url.pathname);
      if (signOut && response.status >= 400) window.dispatchEvent(new CustomEvent('transight:account-service-error', {detail: {message: '退出登录未完成，请重试。'}}));
      return new Response([204, 205, 304].includes(response.status) ? null : response.body, {status: response.status, headers: {'Content-Type': response.contentType || 'application/json', 'Cache-Control': 'no-store'}});
    } catch (failure) {
      if (cancelled || signal?.aborted || epoch !== sessionEpoch) throw abortedError();
      if (signOut) window.dispatchEvent(new CustomEvent('transight:account-service-error', {detail: {message: '退出登录未完成，请重试。'}}));
      return unavailable(nativeError(failure).message, 'native_service_failed');
    } finally {if (!streamOwned) cleanup();}
  };
}
