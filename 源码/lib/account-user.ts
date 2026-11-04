import {headers} from 'next/headers';
import {getChatGPTUser} from '@/app/chatgpt-auth';
import {accountMode} from './account-config';
import {createReaderAuth} from './auth';
import {appAccountActive} from './account-lifecycle';
import type {ReaderAccount} from './account-types';
import {isInternalAccountEmail} from './account-username';

export async function readerAccount(): Promise<ReaderAccount | null> {
  if (accountMode() === 'chatgpt') {
    const user = await getChatGPTUser();
    return user ? {id: user.userId, name: user.displayName, email: user.email, username: null, provider: 'chatgpt', emailVerified: true} : null;
  }
  const requestHeaders = await headers();
  // Server-rendered pages cannot forward renewed cookies. The browser renews
  // through /api/auth/get-session, where Set-Cookie reaches the client.
  const session = await createReaderAuth().api.getSession({headers: requestHeaders, query: {disableRefresh: true}});
  return session && await appAccountActive(session.user.id) ? {id: `transight:${session.user.id}`, name: session.user.name,
    email: isInternalAccountEmail(session.user.email) ? null : session.user.email,
    username: session.user.username ?? null, provider: 'transight', emailVerified: session.user.emailVerified} : null;
}
