import {env} from 'cloudflare:workers';
import {hashPassword, verifyPassword} from 'better-auth/crypto';

const RESET_VALIDITY_MS = 30 * 60 * 1000;
const ATTEMPT_WINDOW_MS = 60 * 1000;

export type AppAccountStatus = 'active' | 'password_reset' | 'closing' | 'closed';

type LoginTarget = {
  id: string;
  status: AppAccountStatus;
  revision: number;
  resetHash: string | null;
  expiresAt: number | null;
};

type AccountOperation = {actor_id: string; target_id: string; action: 'reset_password' | 'close'};

export function isIndependentApp() {
  return env.APP_SERVICE_MODE === 'setup' || env.APP_SERVICE_MODE === 'live';
}

function db() {
  if (!env.DB) throw new Error('Account database unavailable.');
  return env.DB;
}

export function accountLifecycleError(error: string, errorCode: string, status: number) {
  return Response.json({error, errorCode}, {status, headers: {'Cache-Control': 'private, no-store'}});
}

const accountResult = (body: unknown) => Response.json(body, {headers: {'Cache-Control': 'private, no-store'}});
const invalidCredentials = () => accountLifecycleError('账号或密码不正确。', 'invalid_credentials', 401);
const invalidTemporaryPassword = () => accountLifecycleError('临时密码不正确或已过期。', 'invalid_temporary_password', 401);
const protectedAccount = () => accountLifecycleError('不能对管理员账号执行此操作。', 'protected_account', 403);
const closedAccount = () => accountLifecycleError('该账号已注销或正在注销。', 'account_closed', 409);

export async function appAccountActive(id: string) {
  if (!isIndependentApp()) return true;
  const state = await db().prepare('SELECT status FROM transight_app_account_state WHERE user_id=?')
    .bind(id).first<{status: AppAccountStatus}>();
  return !state || state.status === 'active';
}

export function appLoginTarget(value: string, field: 'username' | 'email') {
  const where = field === 'username' ? 'u.username=?' : 'lower(u.email)=?';
  return db().prepare(
    "SELECT u.id,COALESCE(s.status,'active') AS status,COALESCE(s.revision,0) AS revision," +
    's.reset_hash AS resetHash,s.reset_expires_at AS expiresAt FROM transight_auth_users u ' +
    'LEFT JOIN transight_app_account_state s ON s.user_id=u.id WHERE ' + where,
  ).bind(value).first<LoginTarget>();
}

async function allowTemporaryPasswordAttempt(request: Request) {
  const now = Date.now();
  const ip = request.headers.get('cf-connecting-ip') ?? 'unavailable';
  const key = 'app-temporary-password:' + ip.slice(0, 64);
  const record = await db().prepare(
    'INSERT INTO transight_auth_rate_limits(id,key,count,last_request) VALUES(?,?,1,?) ' +
    'ON CONFLICT(key) DO UPDATE SET count=CASE WHEN ?-last_request>=? THEN 1 ELSE count+1 END,' +
    'last_request=CASE WHEN ?-last_request>=? THEN ? ELSE last_request END RETURNING count,last_request',
  ).bind(crypto.randomUUID(), key, now, now, ATTEMPT_WINDOW_MS, now, ATTEMPT_WINDOW_MS, now)
    .first<{count: number; last_request: number}>();
  if (record && record.count <= 10) return null;
  const response = accountLifecycleError('尝试次数过多，请稍后再试。', 'too_many_attempts', 429);
  response.headers.set('Retry-After', String(Math.max(1, Math.ceil(((record?.last_request ?? now) + ATTEMPT_WINDOW_MS - now) / 1000))));
  return response;
}

async function validTemporaryPassword(target: LoginTarget | null, password: unknown) {
  if (target?.status !== 'password_reset' || !target.resetHash || !target.expiresAt ||
      target.expiresAt <= Date.now() || typeof password !== 'string' || password.length > 128) return false;
  return verifyPassword({hash: target.resetHash, password});
}

export async function interceptAppSignIn(request: Request, target: LoginTarget | null, password: unknown) {
  if (!target || target.status === 'active') return null;
  if (target.status !== 'password_reset') return invalidCredentials();
  const limited = await allowTemporaryPasswordAttempt(request);
  if (limited) return limited;
  return await validTemporaryPassword(target, password)
    ? accountLifecycleError('请先设置新密码。', 'password_change_required', 403)
    : invalidCredentials();
}

export async function verifyAppSignIn(response: Response, target: LoginTarget | null, value: string, field: 'username' | 'email') {
  if (!response.ok) return response;
  const current = await appLoginTarget(value, field);
  if (target && current?.id === target.id && current.status === 'active' && current.revision === target.revision)
    return response;

  // The password may have been checked before a concurrent reset, with the
  // session created after it. Never deliver such a cookie to the client.
  const body = await response.json().catch(() => null) as {token?: unknown} | null;
  if (typeof body?.token === 'string')
    await db().prepare('DELETE FROM transight_auth_sessions WHERE token=?').bind(body.token).run();
  return invalidCredentials();
}

export async function completeAppPasswordReset(request: Request, username: string, temporaryPassword: unknown, newPassword: unknown) {
  if (typeof newPassword !== 'string' || newPassword.length < 10 || newPassword.length > 128 ||
      (typeof temporaryPassword === 'string' && newPassword.normalize('NFKC') === temporaryPassword.normalize('NFKC'))) {
    return accountLifecycleError('请设置不同于临时密码的 10–128 位新密码。', 'invalid_new_password', 400);
  }
  const limited = await allowTemporaryPasswordAttempt(request);
  if (limited) return limited;
  const target = await appLoginTarget(username, 'username');
  if (!target || !await validTemporaryPassword(target, temporaryPassword)) return invalidTemporaryPassword();

  const passwordHash = await hashPassword(newPassword);
  const now = Date.now();
  const database = db();
  const eligible = "user_id=? AND status='password_reset' AND revision=? AND reset_expires_at>?";
  const results = await database.batch([
    database.prepare(
      "UPDATE transight_auth_accounts SET password=?,updated_at=? WHERE user_id=? AND provider_id='credential' " +
      'AND EXISTS(SELECT 1 FROM transight_app_account_state WHERE ' + eligible + ')',
    ).bind(passwordHash, now, target.id, target.id, target.revision, now),
    database.prepare(
      "UPDATE transight_app_account_state SET status='active',reset_hash=NULL,reset_expires_at=NULL,updated_at=? WHERE " +
      eligible + " AND EXISTS(SELECT 1 FROM transight_auth_accounts WHERE user_id=? AND provider_id='credential' AND password=?)",
    ).bind(now, target.id, target.revision, now, target.id, passwordHash),
  ]);
  return results[1].meta.changes === 1 ? accountResult({ok: true}) : invalidTemporaryPassword();
}

export async function adminAppAccountOperation(
  actor: string, target: string, action: AccountOperation['action'], body: Record<string, unknown>, key: string,
) {
  const database = db();
  const existing = () => database.prepare('SELECT actor_id,target_id,action FROM transight_app_account_operations WHERE id=?')
    .bind(key).first<AccountOperation>();
  const account = () => database.prepare(
    "SELECT u.username,COALESCE(s.status,'active') AS status,COALESCE(s.revision,0) AS revision," +
    "EXISTS(SELECT 1 FROM billing_admin_roles WHERE user_id=u.id) AS isAdmin," +
    "EXISTS(SELECT 1 FROM transight_auth_accounts WHERE user_id=u.id AND provider_id='credential') AS hasPassword " +
    'FROM transight_auth_users u LEFT JOIN transight_app_account_state s ON s.user_id=u.id WHERE u.id=?',
  ).bind(target).first<{username: string | null; status: AppAccountStatus; revision: number; isAdmin: number; hasPassword: number}>();
  const replay = async (prior: AccountOperation) => {
    if (prior.actor_id !== actor || prior.target_id !== target || prior.action !== action)
      return accountLifecycleError('此操作编号已被使用，请刷新后重试。', 'operation_conflict', 409);
    if (action === 'reset_password') return accountResult({replayed: true});
    return accountResult({status: (await account())?.status ?? 'closed', replayed: true});
  };

  if (actor === target) return protectedAccount();
  const prior = await existing();
  if (prior) return replay(prior);
  const current = await account();
  if (!current) return accountLifecycleError('未找到该用户。', 'account_not_found', 404);
  if (current.isAdmin) return protectedAccount();
  if (current.status === 'closing' || current.status === 'closed') return closedAccount();
  if (action === 'close' && body.confirmUsername !== (current.username ?? target)) {
    return accountLifecycleError('请填写要注销的完整账号。', 'account_confirmation_mismatch', 400);
  }
  if (action === 'reset_password' && (!current.username || !current.hasPassword)) {
    return accountLifecycleError('该用户尚未设置可登录的账号名。', 'account_reset_unavailable', 409);
  }

  const temporaryPassword = action === 'reset_password' ? 'T-' + crypto.randomUUID() : null;
  const resetHash = temporaryPassword ? await hashPassword(temporaryPassword) : null;
  const now = Date.now(), expiresAt = temporaryPassword ? now + RESET_VALIDITY_MS : null;
  try {
    await database.batch([
      database.prepare(
        'INSERT INTO transight_app_account_operations(id,actor_id,target_id,action,expected_revision,created_at) VALUES(?,?,?,?,?,?)',
      ).bind(key, actor, target, action, current.revision, now),
      database.prepare(
        'INSERT INTO transight_app_account_state(user_id,status,revision,reset_hash,reset_expires_at,updated_at) VALUES(?,?,1,?,?,?) ' +
        'ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,revision=revision+1,reset_hash=excluded.reset_hash,' +
        'reset_expires_at=excluded.reset_expires_at,updated_at=excluded.updated_at',
      ).bind(target, temporaryPassword ? 'password_reset' : 'closing', resetHash, expiresAt, now),
      database.prepare('DELETE FROM transight_auth_sessions WHERE user_id=?').bind(target),
      database.prepare("UPDATE transight_auth_accounts SET password=NULL,updated_at=? WHERE user_id=? AND provider_id='credential'")
        .bind(now, target),
      ...(action === 'close' ? [database.prepare(
        "UPDATE transight_app_account_state SET status='closed' WHERE user_id=? AND status='closing' " +
        "AND NOT EXISTS(SELECT 1 FROM billing_reservations WHERE owner_id=? AND status='pending')",
      ).bind(target, target)] : []),
    ]);
  } catch (error) {
    const raced = await existing();
    if (raced) return replay(raced);
    const message = String(error);
    if (message.includes('account_operation_forbidden')) return protectedAccount();
    if (message.includes('account_closed')) return closedAccount();
    if (message.includes('account_revision_conflict'))
      return accountLifecycleError('该账号状态刚刚变化，请刷新后再操作。', 'account_revision_conflict', 409);
    if (message.includes('account_reset_unavailable'))
      return accountLifecycleError('该用户无法重置密码。', 'account_reset_unavailable', 409);
    throw error;
  }
  if (temporaryPassword) return accountResult({temporaryPassword, expiresAt});
  return accountResult({status: (await account())?.status ?? 'closed'});
}