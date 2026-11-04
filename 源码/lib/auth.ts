import {env} from 'cloudflare:workers';
import {betterAuth} from 'better-auth';
import {username} from 'better-auth/plugins';
import {drizzleAdapter} from '@better-auth/drizzle-adapter';
import {drizzle} from 'drizzle-orm/d1';
import {authUsers, authSessions, authAccounts, authVerifications, authRateLimits} from '@/db/schema';
import {accountOrigin, accountTrustedOrigins} from './account-config';
import {normalizeUsername, USERNAME_PATTERN} from './account-username';

export function createReaderAuth() {
  const db = env.DB;
  if (!db || !env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new Error('Account service is not configured.');
  const schema = {user: authUsers, session: authSessions, account: authAccounts, verification: authVerifications, rateLimit: authRateLimits};
  return betterAuth({
    appName: 'Transight', baseURL: accountOrigin(), secret: env.AUTH_SECRET,
    database: drizzleAdapter(drizzle(db, {schema}), {provider: 'sqlite', schema, transaction: false}),
    trustedOrigins: accountTrustedOrigins(), telemetry: {enabled: false},
    plugins: [username({displayUsername: false, immutableUsername: true,
      minUsernameLength: 3, maxUsernameLength: 30, usernameNormalization: normalizeUsername,
      usernameValidator: value => USERNAME_PATTERN.test(value)})],
    emailAndPassword: {
      enabled: true, minPasswordLength: 10, maxPasswordLength: 128,
      autoSignIn: true, requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
    },
    session: {expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24, cookieCache: {enabled: false}},
    advanced: {
      cookiePrefix: 'transight', useSecureCookies: accountOrigin().startsWith('https:'),
      ipAddress: {ipAddressHeaders: ['cf-connecting-ip']},
      defaultCookieAttributes: {httpOnly: true, sameSite: 'lax', path: '/'},
      database: {generateId: () => crypto.randomUUID()},
    },
    rateLimit: {
      enabled: true, window: 60, max: 60,
      customRules: {'/sign-in/username': {window: 60, max: 10}, '/sign-in/email': {window: 60, max: 10}, '/sign-up/email': {window: 60, max: 5}},
      customStorage: {
        async consume(key, rule) {
          const now = Date.now(), windowMs = rule.window * 1000;
          // One atomic D1 statement prevents concurrent requests from sharing
          // the same stale rate-limit counter across Worker isolates.
          const row = await db.prepare(`INSERT INTO transight_auth_rate_limits (id, key, count, last_request) VALUES (?, ?, 1, ?)
            ON CONFLICT(key) DO UPDATE SET count = CASE WHEN ? - last_request >= ? THEN 1 ELSE count + 1 END,
              last_request = CASE WHEN ? - last_request >= ? THEN ? ELSE last_request END RETURNING count, last_request`)
            .bind(crypto.randomUUID(), key, now, now, windowMs, now, windowMs, now).first<{count: number; last_request: number}>();
          return {allowed: Boolean(row && row.count <= rule.max), retryAfter: row && row.count > rule.max ? Math.max(1, Math.ceil((row.last_request + windowMs - now) / 1000)) : null};
        },
      },
    },
  });
}
