import type {ReaderAccount} from '@reader/lib/account-types';

export type AccountSessionResult = {state: 'authenticated'; user: ReaderAccount} | {state: 'anonymous'} | {state: 'unavailable'; message: string};
const unavailable = (): AccountSessionResult => ({state: 'unavailable', message: '账号服务暂时无法连接，已保留当前登录状态，请稍后重试。'});

/** Only an authoritative anonymous response changes identity; outages do not. */
export async function readAccountSession(fetcher: typeof fetch = fetch): Promise<AccountSessionResult> {
  try {
    const response = await fetcher('/api/account', {cache: 'no-store'});
    if (response.status === 401) return {state: 'anonymous'};
    if (!response.ok) return unavailable();
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('user' in data)) return unavailable();
    const user = data.user;
    if (user === null) return {state: 'anonymous'};
    if (!user || typeof user !== 'object' || !('provider' in user) || user.provider !== 'transight' || !('id' in user) || typeof user.id !== 'string' || !user.id.startsWith('transight:') || user.id.length <= 'transight:'.length || !('name' in user) || typeof user.name !== 'string') return unavailable();
    return {state: 'authenticated', user: user as ReaderAccount};
  } catch {return unavailable();}
}

/** Visibility, routing and sign-in can request the same check concurrently. */
export function createAccountSessionLookup(fetcher: typeof fetch = fetch) {
  let pending: Promise<AccountSessionResult> | null = null;
  return {
    read() {
      if (pending) return pending;
      const operation = readAccountSession(fetcher);
      const tracked = operation.finally(() => {if (pending === tracked) pending = null;});
      pending = tracked;
      return tracked;
    },
    invalidate() {pending = null;},
  };
}
