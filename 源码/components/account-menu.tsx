"use client";
import {useEffect, useRef, useState} from 'react';
import {ChevronDown, Download, LoaderCircle, LogOut, UserRound} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import {AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction} from '@/components/ui/alert-dialog';
import {Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter} from '@/components/ui/dialog';
import type {ReaderAccount, AccountStatus} from '@/lib/account-types';
import {accountRequest} from './account-screen';
import {clearWorkspaceSessions} from '@/lib/reading-workspace-session';

export default function AccountMenu({account, disabled, beforeSignOut, onNavigate, allowLegacyImport = true, walletLabel = '钱包与充值', managedAdmin}: {account: ReaderAccount; disabled: boolean; beforeSignOut: () => Promise<boolean>; onNavigate?: (href: string) => void; allowLegacyImport?: boolean; walletLabel?: string; managedAdmin?: boolean}) {
  const navigate = (href: string) => onNavigate ? onNavigate(href) : window.location.assign(href);
  const reload = () => {if (onNavigate) {window.dispatchEvent(new Event('transight:account-changed')); onNavigate(window.location.pathname + window.location.search);} else window.location.reload();};
  const [legacy, setLegacy] = useState<AccountStatus['legacy']>(null), [dialog, setDialog] = useState<'import' | 'error' | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [usernameOpen, setUsernameOpen] = useState(false), [username, setUsername] = useState('');
  const pending = useRef(false);
  const [adminAccountId, setAdminAccountId] = useState<string | null>(null);
  const isAdmin = managedAdmin ?? (adminAccountId === account.id);
  useEffect(() => {
    if (managedAdmin !== undefined) return;
    const controller = new AbortController();
    void fetch('/api/admin/accounts', {cache:'no-store', signal:controller.signal}).then(r => {if (!controller.signal.aborted) setAdminAccountId(r.ok ? account.id : null);}).catch(() => {});
    return () => controller.abort();
  }, [account.id, managedAdmin]);
  useEffect(() => {
    if (account.provider !== 'transight' || managedAdmin !== undefined) return;
    const controller = new AbortController(); let refreshing = false;
    async function refreshSession() {
      if (document.visibilityState !== 'visible' || refreshing) return;
      refreshing = true;
      try {
        const response = await fetch('/api/auth/get-session', {cache: 'no-store', signal: controller.signal});
        if (!response.ok) return;
        const session = await response.json() as {user?: {id: string}} | null;
        if (!session?.user) navigate('/login');
        else if (`transight:${session.user.id}` !== account.id) reload();
      } catch {} finally {refreshing = false;}
    }
    void refreshSession();
    const interval = setInterval(() => {void refreshSession();}, 30 * 60 * 1000);
    const visible = () => {void refreshSession();}; document.addEventListener('visibilitychange', visible);
    return () => {controller.abort(); clearInterval(interval); document.removeEventListener('visibilitychange', visible);};
  }, [account.id, account.provider, managedAdmin]);
  useEffect(() => {
    if (account.provider !== 'transight' || !allowLegacyImport) return;
    const controller = new AbortController();
    void fetch('/api/account', {cache: 'no-store', signal: controller.signal}).then(async response => {if (response.ok) setLegacy((await response.json() as AccountStatus).legacy);}).catch(() => {});
    return () => controller.abort();
  }, [account.id, account.provider, allowLegacyImport]);
  async function signOut() {
    if (pending.current) return; pending.current = true; setBusy(true); setError('');
    try {
      if (!await beforeSignOut()) throw new Error('阅读位置尚未保存，请连接网络后重试退出。');
      if (account.provider === 'transight') {await accountRequest('sign-out', {});clearWorkspaceSessions(account.id);window.dispatchEvent(new CustomEvent('transight:account-cleared',{detail:{ownerId:account.id}}));navigate('/login');}
      else {clearWorkspaceSessions(account.id);window.dispatchEvent(new CustomEvent('transight:account-cleared',{detail:{ownerId:account.id}}));navigate('/signout-with-chatgpt?return_to=%2F');}
    } catch (e) {setError(e instanceof Error ? e.message : '退出失败，请重试。'); setDialog('error');}
    finally {pending.current = false; setBusy(false);}
  }
  async function importLegacy() {
    if (pending.current) return; pending.current = true; setBusy(true); setError('');
    try {
      if (!await beforeSignOut()) throw new Error('请先保存当前阅读位置，再导入旧书架。');
      const response = await fetch('/api/account/import-legacy', {method: 'POST'});
      const result = await response.json() as {error?: string};
      if (!response.ok) throw new Error(result.error || '导入失败，请重试。');
      reload();
    } catch (e) {setError(e instanceof Error ? e.message : '导入失败，请重试。');}
    finally {pending.current = false; setBusy(false);}
  }
  async function saveUsername() {
    if (pending.current) return; pending.current = true; setBusy(true); setError('');
    try {
      if (!await beforeSignOut()) throw new Error('请先保存当前阅读位置，再设置登录账号。');
      await accountRequest('update-user', {username: username.trim()});
      reload();
    } catch (e) {setError(e instanceof Error ? e.message : '设置失败，请重试。');}
    finally {pending.current = false; setBusy(false);}
  }
  return <>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" className="account-header-button" aria-label="打开账号菜单" disabled={disabled || busy}><span className="account-avatar" aria-hidden="true">{account.name.slice(0, 1).toUpperCase()}</span><span className="account-header-name">{account.name}</span>{busy ? <LoaderCircle className="animate-spin"/> : <ChevronDown size={14}/>}</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="account-dropdown"><div className="account-identity"><strong>{account.name}</strong><span>{account.username ? `账号：${account.username}` : account.email}</span></div><DropdownMenuSeparator/>
        {account.provider === 'transight' && !account.username && <DropdownMenuItem onSelect={() => {setError(''); setUsername(''); setUsernameOpen(true);}}><UserRound/>设置登录账号</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => navigate('/settings/updates')}>检查更新</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate('/wallet')}>{walletLabel}</DropdownMenuItem>
        {isAdmin && <DropdownMenuItem onSelect={() => navigate('/admin')}>{managedAdmin !== undefined ? '用户管理' : '账户管理'}</DropdownMenuItem>}
        {allowLegacyImport && legacy && <DropdownMenuItem onSelect={() => {setError(''); setDialog('import');}}><Download/>导入原有本地书架</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => {void signOut();}}><LogOut/>退出登录</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <AlertDialog open={dialog !== null} onOpenChange={open => {if (!open && !busy) setDialog(null);}}><AlertDialogContent onEscapeKeyDown={event => {if (busy) event.preventDefault();}}><AlertDialogHeader><AlertDialogTitle>{dialog === 'import' ? '将原有书架归入这个账号？' : '暂时无法退出'}</AlertDialogTitle><AlertDialogDescription>{dialog === 'import' ? `本机原有的 ${legacy?.books ?? 0} 本书及 ${legacy?.favorites ?? 0} 条收藏将归入 ${account.name} 的账号，并保留阅读位置。导入后，其他账号无法再次导入这份书架。` : '退出前需要完成阅读位置的保存。'}</AlertDialogDescription></AlertDialogHeader>
      {error && <p className="account-error" role="alert">{error}</p>}<AlertDialogFooter><AlertDialogCancel disabled={busy}>{dialog === 'import' ? '取消' : '关闭'}</AlertDialogCancel>{dialog === 'import' && <AlertDialogAction disabled={busy} onClick={event => {event.preventDefault(); void importLegacy();}}>{busy ? '正在导入…' : '确认导入'}</AlertDialogAction>}</AlertDialogFooter>
    </AlertDialogContent></AlertDialog>
    <Dialog open={usernameOpen} onOpenChange={open => {if (!busy) setUsernameOpen(open);}}><DialogContent onEscapeKeyDown={event => {if (busy) event.preventDefault();}} onInteractOutside={event => {if (busy) event.preventDefault();}}>
      <DialogHeader><DialogTitle>设置登录账号</DialogTitle><DialogDescription>设置后可用账号和原密码登录，原有书架与收藏会继续保留。账号设置后不可更改。</DialogDescription></DialogHeader>
      <form onSubmit={event => {event.preventDefault(); void saveUsername();}} aria-busy={busy}>
        <label className="account-field" htmlFor="account-new-username">账号<Input id="account-new-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={30} pattern="[a-zA-Z0-9_]+" required value={username} onChange={event => setUsername(event.target.value)} placeholder="例如 reader_2026" disabled={busy}/><span className="account-input-hint">3–30 位英文、数字或下划线，不区分大小写。</span></label>
        {error && <p className="account-error" role="alert">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" onClick={() => setUsernameOpen(false)} disabled={busy}>取消</Button><Button type="submit" disabled={busy}>{busy ? '正在保存…' : '保存登录账号'}</Button></DialogFooter>
      </form>
    </DialogContent></Dialog>
  </>;
}
