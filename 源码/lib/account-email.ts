import {env} from 'cloudflare:workers';
import {accountOrigin, emailEnabled} from './account-config';

export async function sendAccountEmail(to: string, url: string, kind: 'verify' | 'reset') {
  if (!emailEnabled()) throw new Error('Email delivery is not configured.');
  const link = new URL(url);
  if (link.origin !== accountOrigin()) throw new Error('Invalid account email link.');
  const title = kind === 'verify' ? '验证你的 Transight 邮箱' : '重设你的 Transight 密码';
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.AUTH_EMAIL_ACCOUNT_ID}/email/sending/send`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: {'Authorization': `Bearer ${env.AUTH_EMAIL_TOKEN}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({from: env.AUTH_EMAIL_FROM, to, subject: title,
      text: `${title}\n\n请打开以下链接完成操作：\n${link.href}\n\n如果不是你发起的操作，请忽略这封邮件。`}),
  });
  if (!response.ok) throw new Error('Account email could not be delivered.');
  const result = await response.json() as {success?: boolean};
  if (!result.success) throw new Error('Account email could not be delivered.');
}
