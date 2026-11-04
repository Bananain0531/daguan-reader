import {readerAccount} from './account-user';
import {LibraryError} from './library-store';
import {headers} from 'next/headers';
import {accountMode, accountTrustedOrigins} from './account-config';
import {TextStorageError} from './text-storage';

export async function libraryUser() {
  const user = await readerAccount();
  if (!user) throw new LibraryError('请先登录，再保存你的书架。', 401);
  if (accountMode() === 'transight') {
    const incoming = await headers(), origin = incoming.get('origin');
    if ((origin && !accountTrustedOrigins().includes(origin)) || incoming.get('sec-fetch-site') === 'cross-site')
      throw new LibraryError('请求来源无效，请从阅读器页面重试。', 403);
  }
  return user.id;
}
export async function readLibraryJson(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new LibraryError('请提交书籍数据。', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new LibraryError('提交内容为空。');
  const parts: Uint8Array[] = []; let size = 0;
  while (true) {
    const {done, value} = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > 16_000_000) {await reader.cancel(); throw new LibraryError('书籍图文内容过大，请选择较小或已压缩的文件。', 413);}
    parts.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) {bytes.set(part, offset); offset += part.byteLength;}
  try {return JSON.parse(new TextDecoder().decode(bytes));} catch {throw new LibraryError('书籍数据无法读取。');}
}
export function libraryResponse(value: unknown, status = 200) {
  return Response.json(value, {status, headers: {'Cache-Control': 'private, no-store'}});
}
export function libraryFailure(error: unknown) {
  if (error instanceof LibraryError || error instanceof TextStorageError) return libraryResponse({error: error.message}, error.status);
  console.error('Library storage request failed', error);
  return libraryResponse({error: '书架暂时无法连接，请稍后重试。'}, 503);
}
