import {readerAccount} from '@/lib/account-user';
import ResearchReader from '@/components/research-reader';
export const dynamic = 'force-dynamic';
export default async function ResearchPage() {
  const account = await readerAccount();
  return <ResearchReader key={account?.id || 'guest'} account={account}/>;
}
