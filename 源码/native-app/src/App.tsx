import {useEffect, useRef, useState, useReducer, type MouseEvent, type ReactNode} from 'react';
import {ArrowLeft, ArrowRight, ChevronRight, CircleHelp, MonitorSmartphone, ShieldCheck, X} from 'lucide-react';
import Reader from '@reader/components/reader';
import ChineseReader from '@reader/components/chinese-reader';
import ResearchReader from '@reader/components/research-reader';
import ReadingPreferencesProvider from '@reader/components/reading-preferences-provider';
import {getDiskLibraryState, subscribeDiskLibrary} from '@reader/lib/local-data/disk-library';
import {noteBackupChange} from '@reader/components/library-backup-status';
import {flushReaderSaveBarriers} from '@reader/lib/reader-save-lifecycle';
import {NativeLibraryStep} from './native-onboarding';
import {startupReducer, initialStartupState, type LibrarySelection} from './startup-state';
import {selectNativeFolderLibrary} from './native-folder';
import AccountScreen from '@reader/components/account-screen';
import QuotaScreen from './quota-screen';
import type {ReaderAccount} from '@reader/lib/account-types';
import {accountServiceStatus, clearLocalAccountSession, nativeError, type AccountServiceStatus} from './native-api';
import {navigate, useLocation} from './router';
import NativeUpdatePanel from './update-panel';
import {withSavedReader} from './account-transition';
import {createAccountSessionLookup, type AccountSessionResult} from './account-session';
import {NativeAdminContext} from './adapters/account-menu';

type Panel = 'device' | 'service' | 'updates' | null;
const noService: AccountServiceStatus = {configured: false, origin: null, sessionPersistence: 'process'};

function StatusPill({children}: {children: ReactNode}) {return <span className="native-status-pill"><span/>{children}</span>;}
function Modal({title, children, onClose}: {title: string; children: ReactNode; onClose: () => void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {const dialog = ref.current;dialog?.showModal();return () => {dialog?.close();};}, []);
  return <dialog ref={ref} className="native-modal" onCancel={event => {event.preventDefault();onClose();}} onClick={event => {if (event.target === event.currentTarget) onClose();}}><div className="native-modal-header"><h2>{title}</h2><button className="native-icon-button" aria-label="关闭" onClick={onClose}><X size={20}/></button></div>{children}</dialog>;
}
function NativeReader({path, account, library, onDisconnected}: {path: string; account: ReaderAccount | null; library: LibrarySelection; onDisconnected: () => void}) {
  useEffect(() => {
    const track = (event: Event) => {const change = (event as CustomEvent<{workspace: string; key: string}>).detail;if (change) noteBackupChange(change.workspace, change.key);};
    const check = () => {if (library.kind === 'folder' && getDiskLibraryState().status === 'disconnected') onDisconnected();};
    window.addEventListener('transight-local-data-changed', track);const unsubscribe = subscribeDiskLibrary(check);check();
    return () => {window.removeEventListener('transight-local-data-changed', track);unsubscribe();};
  }, [library.id, library.kind]);
  return <ReadingPreferencesProvider>{path === '/chinese' ? <ChineseReader key={library.id} account={account}/> : path === '/research' ? <ResearchReader key={library.id} account={account}/> : <Reader key={library.id} account={account}/>}</ReadingPreferencesProvider>;
}

export default function App() {
  const location = useLocation(), path = location.split('?')[0];
  const [startup, dispatchStartup] = useReducer(startupReducer, initialStartupState);
  const guestMode = useRef(false), guestSwitch = useRef(false);
  const [loginBusy, setLoginBusy] = useState(false), [guestBusy, setGuestBusy] = useState(false);
  const [service, setService] = useState<AccountServiceStatus>(noService), [account, setAccount] = useState<ReaderAccount | null>(null), [admin, setAdmin] = useState(false), [panel, setPanel] = useState<Panel>(null), [checking, setChecking] = useState(true), [notice, setNotice] = useState('');
  const mounted = useRef(true), refreshGeneration = useRef(0);
  const accountRef = useRef<ReaderAccount | null>(null), accountLookup = useRef(createAccountSessionLookup());
  const adminCheckedFor = useRef<string | null>(null), resumeLibrary = useRef(false);
  const readerLocation = useRef(/^\/(?:chinese|research)?(?:[?#]|$)/.test(location) ? location : '/');
  function invalidateAccountRefresh() {refreshGeneration.current++;accountLookup.current.invalidate();adminCheckedFor.current = null;}
  function updateAccount(user: ReaderAccount | null) {
    if (accountRef.current?.id !== user?.id) {adminCheckedFor.current = null;setAdmin(false);}
    accountRef.current = user;setAccount(user);
  }
  function checkAdmin(user: ReaderAccount, generation: number) {
    if (adminCheckedFor.current === user.id) return;
    adminCheckedFor.current = user.id;
    void fetch('/api/admin/accounts', {cache: 'no-store'}).then(response => {
      if (!mounted.current || generation !== refreshGeneration.current || accountRef.current?.id !== user.id) return;
      if (response.ok || response.status === 401 || response.status === 403) setAdmin(response.status === 200);
      else adminCheckedFor.current = null;
    }).catch(() => {if (generation === refreshGeneration.current && accountRef.current?.id === user.id) adminCheckedFor.current = null;});
  }
  async function refreshAccount(configured = service.configured): Promise<AccountSessionResult> {
    if (guestMode.current) return {state: 'anonymous'};
    if (!configured) return {state: 'unavailable', message: '账号服务暂不可用。'};
    const generation = refreshGeneration.current;
    const result = await accountLookup.current.read();
    if (!mounted.current || generation !== refreshGeneration.current || guestMode.current) return {state: 'unavailable', message: '账号状态检查已取消。'};
    if (result.state === 'unavailable') setNotice(result.message);
    else {
      if (result.state === 'anonymous' && accountRef.current) setNotice('登录已失效。可以继续本地阅读，或重新登录使用 AI。');
      updateAccount(result.state === 'authenticated' ? result.user : null);
      if (result.state === 'authenticated') checkAdmin(result.user, generation);
    }
    return result;
  }
  useEffect(() => {
    mounted.current = true;
    void accountServiceStatus().then(async next => {if (!mounted.current) return;setService(next);await refreshAccount(next.configured);}).catch(failure => {if (mounted.current) {setService(noService);setNotice(nativeError(failure).message);}}).finally(() => {if (mounted.current) setChecking(false);});
    return () => {mounted.current = false;invalidateAccountRefresh();};
  }, []);
  useEffect(() => {
    const servicePanel = () => setPanel('service'), settings = () => setPanel('device'), updates = () => setPanel('updates');
    const serviceError = (event: Event) => {const message = (event as CustomEvent<{message?: string}>).detail?.message;if (message) setNotice(message);};
    window.addEventListener('transight:native-service', servicePanel);window.addEventListener('transight:native-settings', settings);
    window.addEventListener('transight:native-updates', updates);
    window.addEventListener('transight:account-service-error', serviceError);
    return () => {window.removeEventListener('transight:native-service', servicePanel);window.removeEventListener('transight:native-settings', settings);window.removeEventListener('transight:native-updates', updates);window.removeEventListener('transight:account-service-error', serviceError);};
  }, []);
  useEffect(() => {
    if (!service.configured) return;
    const refresh = () => {if (document.visibilityState === 'visible' && !guestMode.current) void refreshAccount(true);};
    const clear = () => {invalidateAccountRefresh();updateAccount(null);setAdmin(false);void flushReaderSaveBarriers().then(saved => {if (saved) dispatchStartup({type: 'signed-out'});else setNotice('资料尚未保存，请先完成保存后再返回登录。');}).catch(() => setNotice('资料保存未完成，已保留当前阅读页面。'));};
    document.addEventListener('visibilitychange', refresh);window.addEventListener('pageshow', refresh);window.addEventListener('transight:account-changed', refresh);window.addEventListener('transight:account-cleared', clear);
    return () => {document.removeEventListener('visibilitychange', refresh);window.removeEventListener('pageshow', refresh);window.removeEventListener('transight:account-changed', refresh);window.removeEventListener('transight:account-cleared', clear);};
  }, [service.configured]);
  useEffect(() => {
    if (/^\/(?:chinese|research)?(?:[?#]|$)/.test(location)) readerLocation.current = location;
  }, [location]);
  useEffect(() => {
    if (!service.configured || guestMode.current || path !== '/login') return;
    let active = true;
    void refreshAccount(true).then(result => {
      if (active && result.state === 'authenticated') {
        resumeLibrary.current = Boolean(startup.library);
        dispatchStartup({type: 'verified-account', id: result.user.id});
        navigate(readerLocation.current, true);
      }
    });
    return () => {active = false;};
  }, [path, service.configured]);
  useEffect(() => {
    if (resumeLibrary.current && startup.phase === 'library' && startup.library) {
      resumeLibrary.current = false;
      dispatchStartup({type: 'library-ready', generation: startup.generation, library: startup.library});
    } else if (startup.phase === 'ready') resumeLibrary.current = false;
  }, [startup]);
  useEffect(() => {if (!notice) return;const timer = window.setTimeout(() => setNotice(''), 6000);return () => clearTimeout(timer);}, [notice]);
  useEffect(() => {if (account && startup.phase === 'auth') dispatchStartup({type: 'verified-account', id: account.id});}, [account, startup.phase]);
  async function authenticated() {
    if (guestMode.current || guestSwitch.current) throw new Error('已切换为游客，原登录结果已取消。');
    const expectedGeneration = refreshGeneration.current;
    if (!await flushReaderSaveBarriers()) throw new Error('资料尚未保存，请稍后再登录。');
    if (guestMode.current || guestSwitch.current || refreshGeneration.current !== expectedGeneration) throw new Error('原登录结果已取消，请重新登录。');
    // A check started before sign-in must not overwrite the newly issued session.
    invalidateAccountRefresh();
    const result = await refreshAccount(true);
    if (result.state !== 'authenticated') throw new Error(result.state === 'unavailable' ? result.message : '未能确认登录状态，请重试。');
    resumeLibrary.current = Boolean(startup.library);
    dispatchStartup({type: 'verified-account', id: result.user.id});
    navigate(readerLocation.current);
  }
  async function enterGuest() {if (guestSwitch.current) return;guestSwitch.current = true;setGuestBusy(true);try {if (!await flushReaderSaveBarriers()) throw new Error('资料尚未保存。');guestMode.current = true;invalidateAccountRefresh();updateAccount(null);setAdmin(false);await clearLocalAccountSession();dispatchStartup({type: 'signed-out'});dispatchStartup({type: 'guest'});navigate('/');} catch (failure) {setNotice(nativeError(failure).message);} finally {guestSwitch.current = false;setGuestBusy(false);}}
  async function go(href: string) {
    try {
      if (!await withSavedReader(async () => {
        if (new URL(href, window.location.href).pathname === '/login' && !guestMode.current) {
          const result = await refreshAccount();
          if (result.state === 'authenticated' || (result.state === 'unavailable' && accountRef.current)) {navigate(readerLocation.current);return;}
        }
        navigate(href);
      })) setNotice('资料尚未保存，请稍后再切换页面。');
    } catch (failure) {setNotice(nativeError(failure).message);}
  }
  async function returnToReader() {
    if (!startup.library || loginBusy || guestBusy) return;
    try {
      if (!await withSavedReader(() => {
        resumeLibrary.current = true;
        if (accountRef.current) dispatchStartup({type: 'verified-account', id: accountRef.current.id});
        else if (!startup.identity) dispatchStartup({type: 'guest'});
        navigate(readerLocation.current);
      })) setNotice('资料尚未保存，请稍后再返回阅读。');
    } catch (failure) {setNotice(nativeError(failure).message);}
  }
  async function retryService() {setChecking(true);setNotice('');try {const next = await accountServiceStatus();setService(next);await refreshAccount(next.configured);} catch (failure) {setService(noService);setNotice(nativeError(failure).message);} finally {setChecking(false);}}
  async function libraryDisconnected() {try {if (await flushReaderSaveBarriers()) dispatchStartup({type: 'library-disconnected'});else setNotice('资料文件夹已断开，当前未保存内容仍保留在阅读页面。请重新连接原资料盘后再操作。');} catch {setNotice('资料文件夹已断开，尚未保存的内容仍保留在阅读页面。请重新连接原资料盘。');}}
  function interceptLinks(event: MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (!anchor || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || anchor.download) return;
    const href = anchor.getAttribute('href') || '';
    if (/^\/(login|wallet|admin|settings)(?:[/?#]|$)/.test(href)) {event.preventDefault();event.stopPropagation();void go(href);}
  }
  const businessRoute = path === '/wallet' || path === '/admin';
  const showLogin = startup.phase === 'auth' || (path === '/login' && !account) || (businessRoute && !account);
  let primary: ReactNode;
  if (showLogin) primary = <div className="native-account-wrapper native-startup-login">{checking && <p className="native-session-note" role="status">正在连接账号服务…</p>}{!checking && !service.configured && <div className="native-account-notice"><CircleHelp size={18}/><div><p>暂时无法连接账号服务。可以重试，也可以使用游客模式打开本地资料。</p><button className="native-text-button" onClick={() => void retryService()}>重试连接</button></div></div>}{startup.library && <button className="native-text-button" disabled={loginBusy || guestBusy} onClick={() => void returnToReader()}><ArrowLeft size={16}/>返回阅读</button>}<AccountScreen disabled={!service.configured || checking || guestBusy} onAuthenticated={authenticated} allowRemember={false} allowAdminReset onBusyChange={setLoginBusy} onAuthenticationStart={() => {guestMode.current = false;invalidateAccountRefresh();setNotice('');}} localLibraryDescription="书籍、笔记和阅读进度保存在你选择的资料文件夹。登录后可使用 AI 助读。" guestAction={<><button type="button" className="native-guest-button" disabled={guestBusy} onClick={() => void enterGuest()}>游客进入</button><p className="native-guest-note">游客可离线阅读，登录后可使用 AI 助读。</p></>}/></div>;
  else if (startup.phase === 'library') primary = <NativeLibraryStep key={startup.identity?.kind === 'account' ? startup.identity.id : 'guest'} selectFolder={selectNativeFolderLibrary} onReady={library => dispatchStartup({type: 'library-ready', generation: startup.generation, library})} onSignIn={() => {dispatchStartup({type: 'signed-out'});navigate('/login');}}/>;
  else if (businessRoute) primary = <><div className="native-account-toolbar"><button className="native-text-button" onClick={() => void go('/')}><ArrowLeft size={16}/>返回本地书架</button><StatusPill>已登录账号</StatusPill></div><QuotaScreen key={account?.id + path} admin={path === '/admin'}/></>;
  else primary = startup.library ? <NativeAdminContext.Provider value={admin}><div className="native-reader-host"><NativeReader path={path === '/login' ? readerLocation.current.split('?')[0] : path} account={account} library={startup.library} onDisconnected={() => void libraryDisconnected()}/></div></NativeAdminContext.Provider> : null;
  return <div className="native-shell" onClickCapture={interceptLinks}>
    {primary}
    {panel === 'device' && <Modal title="App 设置" onClose={() => setPanel(null)}>
      <div className="native-device-content">
        <section className="native-service-card">
          <div><ShieldCheck size={20}/><h3>账号与额度</h3></div>
          {!service.configured && <p>账号服务暂不可用，可以返回登录页重试。</p>}
          <button className="native-text-button" onClick={() => {setPanel(null);void go(account ? '/wallet' : '/login');}}>
            {account ? '我的额度' : '登录账号'}<ChevronRight size={15}/>
          </button>
          {admin && <button className="native-text-button native-admin-link" onClick={() => {setPanel(null);void go('/admin');}}>
            用户管理<ChevronRight size={15}/>
          </button>}
        </section>
        <section className="native-service-card">
          <h3>版本与更新</h3>
          <button className="native-text-button" onClick={() => setPanel('updates')}>查看版本与更新<ChevronRight size={15}/></button>
        </section>
      </div>
    </Modal>}
    {panel === 'updates' && <Modal title="版本与更新" onClose={() => setPanel(null)}><NativeUpdatePanel/></Modal>}
    {panel === 'service' && <Modal title="服务与离线阅读" onClose={() => setPanel(null)}>
      <div className="native-service-explanation">
        <div className="native-auth-icon"><MonitorSmartphone size={28}/></div>
        <h3>本地资料可以继续使用</h3>
        <p>登录后可使用 AI 助读。服务暂不可用时，可以稍后重试连接。</p>
        <button className="native-text-button" onClick={() => void retryService()}>重新连接账号服务</button>
        <button className="native-primary-button" onClick={() => setPanel(null)}>返回阅读<ArrowRight size={17}/></button>
      </div>
    </Modal>}
    {notice && <p role="alert" className="native-toast">{notice}</p>}
  </div>;
}
