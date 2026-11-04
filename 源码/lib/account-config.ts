import {env} from 'cloudflare:workers';

export function accountMode(): 'transight' | 'chatgpt' {
  // Existing private Sites retain dispatch-owned identity. Independent
  // Cloudflare deployments opt into app accounts with AUTH_MODE=transight.
  return env.AUTH_MODE === 'transight' ? 'transight' : 'chatgpt';
}
function configuredOrigin(value: string | undefined) {
  value = value?.trim();
  if (!value) throw new Error('Account origin is not configured.');
  const url = new URL(value);
  const local = import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('Invalid account origin.');
  return url.origin;
}
export function accountOrigin() {return configuredOrigin(env.AUTH_ORIGIN);}
export function accountTrustedOrigins() {
  const origin = accountOrigin();
  const origins = [origin, ...(env.AUTH_PROXY_ORIGIN ? [configuredOrigin(env.AUTH_PROXY_ORIGIN)] : [])];
  return [...new Set(import.meta.env.DEV ? [...origins, 'http://127.0.0.1:5173', 'http://localhost:5173'] : origins)];
}
export function emailEnabled() {
  return Boolean(env.AUTH_EMAIL_ACCOUNT_ID?.match(/^[a-f0-9]{32}$/i) && env.AUTH_EMAIL_TOKEN && env.AUTH_EMAIL_FROM?.match(/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/));
}
export function localLegacyEnabled() {
  return Boolean(import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(accountOrigin()).hostname));
}
