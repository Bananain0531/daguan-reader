import {readerAccount} from '@/lib/account-user';
import {accountMode, accountTrustedOrigins} from '@/lib/account-config';
import {trustedLegacyOwner, importLegacyLibrary} from '@/lib/account-legacy';
import {libraryResponse, libraryFailure} from '@/lib/library-api';
import {LibraryError} from '@/lib/library-store';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  try {
    if (accountMode() !== 'transight' || !accountTrustedOrigins().includes(request.headers.get('origin') ?? '') || request.headers.get('sec-fetch-site') === 'cross-site')
      throw new LibraryError('无法导入原有书架。', 403);
    const user = await readerAccount(), legacy = await trustedLegacyOwner();
    if (!user || user.provider !== 'transight') throw new LibraryError('请先登录你的 Transight 账号。', 401);
    if (!legacy) throw new LibraryError('当前设备无法确认原有书架，请使用原来的本地浏览器。', 403);
    return libraryResponse({imported: await importLegacyLibrary(legacy, user.id)});
  } catch (error) {return libraryFailure(error);}
}
