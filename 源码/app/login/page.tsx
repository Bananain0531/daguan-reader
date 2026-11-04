import {redirect} from 'next/navigation';
import AccountScreen from '@/components/account-screen';
import {accountMode} from '@/lib/account-config';
import {readerAccount} from '@/lib/account-user';
export const dynamic = 'force-dynamic';
export default async function Login(){
  if (accountMode() !== 'transight') redirect('/signin-with-chatgpt?return_to=%2F');
  if (await readerAccount()) redirect('/');
  return <AccountScreen/>;
}
