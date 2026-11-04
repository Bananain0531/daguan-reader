import Reader from '@/components/reader';
import {readerAccount} from '@/lib/account-user';
export const dynamic = 'force-dynamic';
export default async function Home(){
  const account = await readerAccount();
  return <Reader account={account}/>;
}
