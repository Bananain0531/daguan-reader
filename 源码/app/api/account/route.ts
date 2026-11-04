import {readerAccount} from '@/lib/account-user';
import {accountMode} from '@/lib/account-config';
import {legacyCounts, trustedLegacyOwner} from '@/lib/account-legacy';
import {libraryResponse, libraryFailure} from '@/lib/library-api';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const mode = accountMode(), user = await readerAccount();
    return libraryResponse({mode, user, emailEnabled: false,
      legacy: mode === 'transight' && user ? await legacyCounts(await trustedLegacyOwner()) : null});
  } catch (error) {return libraryFailure(error);}
}
