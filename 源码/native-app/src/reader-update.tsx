import {useEffect, useState, type FormEvent} from 'react';
import {
  checkReaderUpdate, currentVersion, getUpdateAddress, normalizeUpdateAddress,
  openUpdateDownload, saveUpdateAddress, type ReaderUpdate,
} from './update-check';
import {setAvailableReaderUpdate, useReaderUpdateState} from '@reader/lib/reader-update-state';

export function ReaderUpdateControls() {
  const globalUpdate = useReaderUpdateState();
  const [address, setAddress] = useState(getUpdateAddress);
  const [draft, setDraft] = useState(address);
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [status, setStatus] = useState(() => globalUpdate.available ? `发现新版 ${globalUpdate.available.version}。` : '');
  const [update, setUpdate] = useState<ReaderUpdate | null>(() => globalUpdate.available);

  useEffect(() => {
    if (globalUpdate.available && !update) {
      setUpdate(globalUpdate.available);
      setStatus(`发现新版 ${globalUpdate.available.version}。`);
    }
  }, [globalUpdate.available, update]);

  async function check(url: string) {
    setUpdate(null);
    if (!url) {
      setEditing(true);
      setStatus('请先填写发布地址。');
      return;
    }
    setChecking(true);
    setStatus('正在检查更新…');
    try {
      const available = await checkReaderUpdate(normalizeUpdateAddress(url));
      setUpdate(available);
      setAvailableReaderUpdate(available);
      setStatus(available ? `发现新版 ${available.version}。` : '当前已是最新版本。');
    } catch (failure) {
      setStatus(failure instanceof Error ? failure.message : '检查更新失败，请重试。');
    } finally {
      setChecking(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const url = normalizeUpdateAddress(draft);
      saveUpdateAddress(url);
      setAddress(url);
      setDraft(url);
      setEditing(false);
      void check(url);
    } catch (failure) {
      setStatus(failure instanceof Error ? failure.message : '无法保存发布地址。');
    }
  }

  async function openDownload() {
    if (!update) return;
    setOpening(true);
    try {
      await openUpdateDownload(update.download);
    } catch {
      setStatus('无法打开下载链接，请重试。');
    } finally {
      setOpening(false);
    }
  }

  return <section className="native-update" aria-label="应用更新">
    <p className="native-update-version">当前版本 {currentVersion}</p>
    <div className="native-update-actions">
      <button type="button" className="native-primary-button" disabled={checking || opening} onClick={() => void check(address)}>检查更新</button>
      <button type="button" className="native-text-button" disabled={checking || opening} aria-expanded={editing} aria-controls="reader-update-address" onClick={() => {
        setDraft(address);
        setEditing(!editing);
        setUpdate(null);
        setStatus('');
      }}>发布地址</button>
    </div>
    {editing && <form className="native-update-address" id="reader-update-address" onSubmit={save} noValidate>
      <label htmlFor="reader-update-url">更新清单地址</label>
      <input id="reader-update-url" type="url" placeholder="https://…" value={draft} onChange={event => setDraft(event.target.value)} disabled={checking} spellCheck={false}/>
      <button type="submit" className="native-text-button" disabled={checking}>保存并检查</button>
    </form>}
    <p className="native-update-status" role="status">{status}</p>
    {update && <button type="button" className="native-primary-button" disabled={opening} onClick={() => void openDownload()}>下载安装包</button>}
  </section>;
}
