import AccountMenu from '@reader/components/account-menu';
import {createContext, useContext} from 'react';
import type {ReaderAccount} from '@reader/lib/account-types';
import {flushReaderSaveBarriers} from '@reader/lib/reader-save-lifecycle';
import {navigate} from '../router';
import {withSavedReader} from '../account-transition';

export const NativeAdminContext = createContext<boolean | undefined>(undefined);

export default function NativeAccountMenu(props: {account: ReaderAccount; disabled: boolean; beforeSignOut: () => Promise<boolean>}) {
  const admin = useContext(NativeAdminContext);
  const blocked = () => window.dispatchEvent(new CustomEvent('transight:account-service-error', {detail: {message: '资料尚未保存，已保留当前阅读页面，请稍后重试。'}}));
  const guardedNavigate = (href: string) => {void withSavedReader(() => navigate(href)).then(saved => {if (!saved) blocked();}).catch(blocked);};
  const beforeSignOut = async () => await props.beforeSignOut() && await flushReaderSaveBarriers();
  return <AccountMenu {...props} beforeSignOut={beforeSignOut} onNavigate={guardedNavigate} allowLegacyImport={false} walletLabel="我的额度" managedAdmin={admin}/>;
}
