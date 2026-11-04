import {createReaderAuth} from './auth';
import {appLoginTarget, completeAppPasswordReset, interceptAppSignIn, isIndependentApp, verifyAppSignIn} from './account-lifecycle';
import {accountMode, accountTrustedOrigins} from './account-config';
import {internalAccountEmail, isInternalAccountEmail, normalizeUsername, USERNAME_PATTERN} from './account-username';

function failure(error: string, status: number) {
  return Response.json({error}, {status, headers: {'Cache-Control': 'private, no-store'}});
}
const postPaths = new Set(['/api/auth/sign-up/username', '/api/auth/sign-in/username', '/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/update-user']);

export async function handleAccountRequest(request: Request) {
  if (accountMode() !== 'transight') return failure('此站点使用现有登录方式。', 404);
  const url = new URL(request.url), path = url.pathname;
  const app = isIndependentApp();
  const completeReset = app && path === '/api/auth/complete-password-reset';
  let login: {value: string; field: 'username' | 'email'; target: Awaited<ReturnType<typeof appLoginTarget>>} | undefined;
  if (request.method === 'GET' ? path !== '/api/auth/get-session' : request.method !== 'POST' || (!postPaths.has(path) && !completeReset))
    return failure('此账号操作暂未开放。', 404);
  try {
    if (request.method === 'POST') {
      const origin = request.headers.get('origin');
      if ((origin && !accountTrustedOrigins().includes(origin)) || request.headers.get('sec-fetch-site') === 'cross-site') return failure('请求来源无效，请从阅读器页面重试。', 403);
      if (!request.headers.get('content-type')?.startsWith('application/json')) return failure('请求格式无效。', 415);
      const reader = request.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
      if (!reader) return failure('请求内容为空。', 400);
      while (true) {
        const {done, value} = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 16_000) {await reader.cancel(); return failure('请求内容过长。', 413);}
        chunks.push(value);
      }
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.length;}
      let data: Record<string, unknown>;
      try {data = JSON.parse(new TextDecoder().decode(bytes)); if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();}
      catch {return failure('请求格式无效。', 400);}
      if (completeReset) {
        const username = typeof data.username === 'string' ? normalizeUsername(data.username) : '';
        if (!USERNAME_PATTERN.test(username)) return failure('请填写有效账号。', 400);
        return await completeAppPasswordReset(request, username, data.temporaryPassword, data.newPassword);
      }
      if (['/api/auth/sign-up/username', '/api/auth/sign-in/username', '/api/auth/update-user'].includes(path)) {
        if (typeof data.username !== 'string') return failure('请填写账号。', 400);
        const username = normalizeUsername(data.username);
        if (username === '3116776691' && path !== '/api/auth/sign-in/username') return failure('Reserved username', 403);
        if (!USERNAME_PATTERN.test(username)) return failure('账号需要 3–30 位英文、数字或下划线。', 400);
        if (path === '/api/auth/sign-up/username') {
          // Retain the auth library's email column for existing accounts. New
          // readers supply only username/password; no email is collected or sent.
          url.pathname = '/api/auth/sign-up/email';
          data = {username, name: username, email: internalAccountEmail(), password: data.password};
        } else if (path === '/api/auth/update-user') data = {username};
        else data = {username, password: data.password, rememberMe: data.rememberMe};
      } else if (path === '/api/auth/sign-in/email') {
        if (typeof data.email !== 'string' || isInternalAccountEmail(data.email.trim())) return failure('请使用账号和密码登录。', 400);
        data = {email: data.email.trim(), password: data.password, rememberMe: data.rememberMe};
      } else data = {};
      if (app && (path === '/api/auth/sign-in/username' || path === '/api/auth/sign-in/email')) {
        const field = path.endsWith('/username') ? 'username' : 'email';
        const value = String(data[field]).toLowerCase();
        const target = await appLoginTarget(value, field);
        const blocked = await interceptAppSignIn(request, target, data.password);
        if (blocked) return blocked;
        login = {value, field, target};
      }
      request = new Request(url, {method: request.method, headers: request.headers, body: JSON.stringify(data)});
    }
    const authResponse = await createReaderAuth().handler(request);
    const response = login ? await verifyAppSignIn(authResponse, login.target, login.value, login.field) : authResponse;
    const outgoing = new Response(response.body, response);
    outgoing.headers.set('Cache-Control', 'private, no-store');
    if (response.status === 429 && response.headers.has('X-Retry-After')) outgoing.headers.set('Retry-After', response.headers.get('X-Retry-After')!);
    return outgoing;
  } catch {
    return failure('账号服务暂时无法连接，请稍后重试。', 503);
  }
}

