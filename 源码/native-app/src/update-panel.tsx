import {useEffect, useRef, useState} from 'react';
import {ArrowUpRight, CheckCircle2, CircleHelp, LoaderCircle, ShieldCheck} from 'lucide-react';
import {nativeError} from './native-api';
import {checkNativeUpdate, nativeUpdatesAvailable, openVerifiedRelease, updateStatus, type UpdateCheck, type UpdateStatus} from './update-api';
import {flushReaderSaveBarriers} from '@reader/lib/reader-save-lifecycle';
import {downloadNativeUpdate, nativeDownloadStatus, cancelNativeDownload, prepareNativeInstall, cancelNativeInstallPreparation, installNativeUpdate, type UpdateTransfer} from './update-api';
import './update.css';

export default function NativeUpdatePanel() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [result, setResult] = useState<UpdateCheck | null>(null);
  const [loading, setLoading] = useState(nativeUpdatesAvailable);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<{token: string; origin: string; version: string} | null>(null);
  const [transfer, setTransfer] = useState<UpdateTransfer | null>(null);
  const [installConfirmation, setInstallConfirmation] = useState(false);
  const actionLock = useRef(false);
  const mounted = useRef(true);
  const prepared = useRef<{transferId: string; token: string} | null>(null);
  const installHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {mounted.current = true;return () => {
    mounted.current = false;
    const pending = prepared.current;prepared.current = null;
    if (pending) void cancelNativeInstallPreparation(pending.transferId, pending.token).catch(() => {});
  };}, []);
  useEffect(() => {if (installConfirmation) installHeading.current?.focus();}, [installConfirmation]);
  const transferActive = transfer?.state === 'downloading' || transfer?.state === 'verifying';
  useEffect(() => {
    if (!transferActive || !transfer) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void nativeDownloadStatus(transfer.transferId).then(value => {if (active) setTransfer(value);}).catch(failure => {if (active) {setError(nativeError(failure).message);setTransfer({...transfer, state: 'failed'});}});
    }, 400);
    return () => {active = false;window.clearTimeout(timer);};
  }, [transfer, transferActive]);
  async function download() {
    if (actionLock.current || transferActive || !result?.checkToken || !result.artifact?.downloadUrl) return;
    actionLock.current = true;setBusy(true);setError('');setMessage('');setInstallConfirmation(false);
    try {setTransfer(await downloadNativeUpdate(result.checkToken));}
    catch (failure) {setError(nativeError(failure).message);}
    finally {actionLock.current = false;setBusy(false);}
  }
  async function cancelDownload() {
    if (actionLock.current || !transfer) return;
    actionLock.current = true;setBusy(true);
    try {setTransfer(await cancelNativeDownload(transfer.transferId));setInstallConfirmation(false);}
    catch (failure) {setError(nativeError(failure).message);}
    finally {actionLock.current = false;setBusy(false);}
  }
  async function confirmInstall() {
    if (actionLock.current || !installConfirmation || transfer?.state !== 'ready') return;
    actionLock.current = true;setBusy(true);setError('');
    const root = document.getElementById('root');const wasInert = root?.inert || false;
    if (root) root.inert = true;
    let token: string | undefined;let handedOff = false;
    try {
      const challenge = await prepareNativeInstall(transfer.transferId);
      token = challenge.saveBarrierToken;
      prepared.current = {transferId: transfer.transferId, token};
      if (await flushReaderSaveBarriers() !== true) throw new Error('阅读资料尚未保存完成，已停止安装。请完成保存后重试。');
      if (!mounted.current) throw new Error('更新页面已关闭，已停止安装。');
      const outcome = await installNativeUpdate(transfer.transferId, challenge.saveBarrierToken);
      if (outcome.state !== 'handed_to_system') throw new Error('系统未确认接收安装请求，请重试。');
      handedOff = true;
      prepared.current = null;
      setTransfer({...transfer, state: 'handed_to_system'});
      setMessage('已请求系统打开安装程序。是否完成安装请以系统提示为准。');
    } catch (failure) {setError(nativeError(failure).message);}
    finally {
      if (token && !handedOff) {try {await cancelNativeInstallPreparation(transfer.transferId, token);} catch {}}
      prepared.current = null;
      if (root) root.inert = wasInert;setInstallConfirmation(false);actionLock.current = false;setBusy(false);
    }
  }
  const openingButton = useRef<HTMLButtonElement>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!nativeUpdatesAvailable) return;
    let current = true;
    void updateStatus().then(value => {if (current) setStatus(value);}).catch(failure => {if (current) setError(nativeError(failure).message);}).finally(() => {if (current) setLoading(false);});
    return () => {current = false;};
  }, []);
  useEffect(() => {if (confirmation) confirmationHeading.current?.focus();}, [confirmation]);
  async function check() {
    if (busy || transferActive || confirmation || !status?.configured) return;
    setBusy(true);setError('');setMessage('');setResult(null);setConfirmation(null);setTransfer(null);setInstallConfirmation(false);
    try {const value = await checkNativeUpdate();setStatus(value);setResult(value);}
    catch (failure) {setError(nativeError(failure).message);}
    finally {setBusy(false);}
  }
  function requestOpening() {
    if (busy || result?.state !== 'available' || !result.signatureVerified || !result.checkToken || !result.artifact) return;
    let origin: string;
    try {origin = new URL(result.artifact.releasePageUrl).origin;} catch {setError('发行页地址无效，请重新检查。');return;}
    setError('');setMessage('');
    setConfirmation({token: result.checkToken, origin, version: result.availableVersion || '新版本'});
  }
  function cancelOpening() {
    if (busy) return;
    setConfirmation(null);setMessage('已取消，没有打开发行页。');
    queueMicrotask(() => openingButton.current?.focus());
  }
  async function confirmOpening() {
    if (busy || !confirmation) return;
    if (result?.state !== 'available' || !result.signatureVerified || result.checkToken !== confirmation.token) {
      setConfirmation(null);setError('更新检查结果已改变，请重新检查。');return;
    }
    setBusy(true);setError('');setMessage('');
    try {await openVerifiedRelease(confirmation.token);setMessage('已请求打开可信发行页。安装前请核对发行方与安装包签名。');}
    catch (failure) {setError(nativeError(failure).message);}
    finally {setConfirmation(null);setBusy(false);}
  }
  const available = result?.state === 'available' && result.signatureVerified && !!result.checkToken && !!result.artifact;
  return <section className="native-update-page" aria-labelledby="native-update-title">
    <div className="native-update-heading"><span className="native-update-symbol"><ShieldCheck size={25}/></span><div><h1 id="native-update-title">版本与更新</h1><p>核实发布信息，由你决定何时查看新版本。</p></div></div>
    <dl className="native-update-facts"><div><dt>当前运行版本</dt><dd>{loading ? '正在读取…' : status?.currentVersion || '请在 App 中查看'}</dd></div><div><dt>设备平台</dt><dd>{status?.platform || '—'}</dd></div><div><dt>发布渠道</dt><dd>{status?.channel || '—'}</dd></div></dl>
    {!nativeUpdatesAvailable ? <div className="native-update-notice"><CircleHelp size={20}/><p>当前是浏览器预览，无法核实安装后的 App 版本。请在 App 中打开此页面。</p></div> : !loading && status && !status.configured ? <div className="native-update-notice"><CircleHelp size={20}/><div><strong>发布源与验签公钥尚未配置</strong><p>目前不能检查正式发布版本，也没有启用自动安装。</p></div></div> : null}
    <button type="button" className="native-primary-button native-update-check" onClick={() => void check()} disabled={busy || transferActive || loading || !!confirmation || installConfirmation || !status?.configured}>{busy ? <><LoaderCircle size={17} className="native-spin"/>正在处理…</> : '检查更新'}</button>
    {result && <div className="native-update-result" role="status"><h2>{result.state === 'available' ? `发现 ${result.availableVersion}` : result.state === 'up_to_date' ? '受信发布清单中没有更新版本' : result.state === 'incompatible' ? '新版本暂不兼容当前资料版本' : '尚未配置正式发布源'}</h2>{result.signatureVerified && <p className="native-update-signature"><CheckCircle2 size={16}/>发布清单签名已核实</p>}{result.notes && <p className="native-update-notes">{result.notes}</p>}{result.state === 'incompatible' && <p>当前不会打开更新入口，也不会转换或删除你的资料。</p>}{available && <>{!transfer && <p>安装包尚未在本机下载或校验，此页面只提供已签名清单中的可信发行页。</p>}<button ref={openingButton} className="native-primary-button" type="button" disabled={busy || !!confirmation} onClick={requestOpening}>打开可信发行页<ArrowUpRight size={17}/></button>{confirmation && <section className="native-update-confirmation" role="region" aria-labelledby="native-update-confirm-title"><h3 id="native-update-confirm-title" ref={confirmationHeading} tabIndex={-1}>确认打开可信发行页</h3><p>准备查看版本：<strong>{confirmation.version}</strong></p><p>已核实的发行页来源：<strong className="native-update-confirm-origin">{confirmation.origin}</strong></p><p>发布清单签名已验证，但安装包尚未下载或校验。这里只打开系统浏览器，不会安装、替换 App 或修改本机资料。</p><div className="native-update-confirm-actions"><button className="native-primary-button" type="button" disabled={busy} onClick={() => void confirmOpening()}>{busy ? '正在打开…' : '确认打开'}</button><button className="native-secondary-button" type="button" disabled={busy} onClick={cancelOpening}>取消</button></div></section>}{!transfer && <details className="native-update-artifact"><summary>安装包描述（尚未下载）</summary><p>{result.artifact!.fileName} · {(result.artifact!.sizeBytes / 1024 / 1024).toFixed(1)} MB</p><p>发布清单声明的 SHA-256：</p><code>{result.artifact!.sha256}</code></details>}</>}</div>}
    {available && status?.installationSupported && result.artifact?.downloadUrl && result.artifact?.installerType && <div className="native-update-download">
      {!transferActive && transfer?.state !== 'ready' && transfer?.state !== 'handed_to_system' && <button className="native-primary-button" type="button" disabled={busy} onClick={() => void download()}>{transfer ? '重新下载并校验' : '下载并校验安装包'}</button>}
      {transfer && <div role="status"><p>{transfer.state === 'downloading' ? '正在下载安装包' : transfer.state === 'verifying' ? '正在校验安装包' : transfer.state === 'ready' ? '安装包大小与 SHA-256 已校验，可确认交给系统安装' : transfer.state === 'cancelled' ? '下载已取消，可以重新下载' : transfer.state === 'failed' ? '下载或校验失败，请重新下载' : '已请求系统安装，尚未确认安装完成'}</p>
        <progress aria-label="安装包下载进度" max={Math.max(transfer.total, 1)} value={Math.min(transfer.received, transfer.total)}/>
        <p>{(transfer.received / 1048576).toFixed(1)} / {(transfer.total / 1048576).toFixed(1)} MB</p>
        {transferActive && <button type="button" className="native-secondary-button" disabled={busy} onClick={() => void cancelDownload()}>取消下载</button>}
        {transfer.state === 'ready' && !installConfirmation && <button type="button" className="native-primary-button" disabled={busy} onClick={() => {setError('');setInstallConfirmation(true);}}>准备安装</button>}
      </div>}
      {installConfirmation && <section className="native-update-confirmation" role="region" aria-label="确认安装更新"><h3 ref={installHeading} tabIndex={-1}>确认交给系统安装</h3><p>版本：{result.availableVersion}。确认后先保存阅读资料；保存失败将停止。Windows 更新可能退出 App，请先完成其他操作。系统可能要求权限或签名确认，安装结果以系统提示为准。</p><div className="native-update-confirm-actions"><button type="button" className="native-primary-button" disabled={busy} onClick={() => void confirmInstall()}>{busy ? '正在保存并请求安装…' : '保存并确认安装'}</button><button type="button" className="native-secondary-button" disabled={busy} onClick={() => setInstallConfirmation(false)}>取消</button></div></section>}
    </div>}
    {error && <p role="alert" className="native-update-error">{error}</p>}{message && <p role="status" className="native-update-message">{message}</p>}
    <p className="native-update-footnote">仅在您确认并保存资料后请求系统安装；Windows 更新可能退出 App。系统签名与权限提示由操作系统处理，安装完成以系统结果为准。</p>
  </section>;
}
