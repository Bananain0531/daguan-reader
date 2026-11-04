"use client";

import {useEffect, useRef, useState} from 'react';
import {Check, Download, Palette, X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle} from '@/components/ui/sheet';
import {installReaderSkin, type PaidReaderSkin} from '@/lib/reader-skins';
import type {useReaderSkinAppearance} from './use-reader-skin-appearance';
import './reader-appearance.css';

const styles = [
  {id:'jiangnan-mist', name:'江南烟雨', description:'宣纸底色、青黛远山与湖面薄雾。'},
  {id:'qinglv-mountains', name:'青绿千峰', description:'石青山色、暖绢留白与山间薄云。'},
] as const;
const coinMicros = 1_000_000;
const price = 2;
const maxImageBytes = 4 * 1024 * 1024;

type Catalog = {availableMicros:number; skins:{id:PaidReaderSkin; owned:boolean}[]};

async function readResponse(path:string, signal:AbortSignal, purchase = false):Promise<unknown> {
  const response = await fetch(path, {
    cache:'no-store', signal,
    ...(purchase ? {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'} : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw Error('请先登录账号。');
    if (response.status === 404) throw Error('皮肤服务暂不可用，请稍后再试。');
    throw Error(record(result) && typeof result.error === 'string' ? result.error : '操作未完成，请稍后重试。');
  }
  return result;
}

function record(value:unknown):value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCatalog(value:unknown):Catalog {
  if (!record(value) || value.coinMicros !== coinMicros || typeof value.availableMicros !== 'number' ||
      !Number.isSafeInteger(value.availableMicros) || !Array.isArray(value.skins)) throw Error('暂时无法读取皮肤商店。');
  const items:unknown[] = value.skins;
  const skins = styles.map(({id}) => {
    const item = items.find(row => record(row) && row.id === id);
    if (!record(item) || item.priceCoins !== price || typeof item.owned !== 'boolean') throw Error('皮肤商品信息不完整。');
    return {id, owned:item.owned};
  });
  return {availableMicros:value.availableMicros, skins};
}

function artwork(value:unknown, id:PaidReaderSkin) {
  if (!record(value) || value.id !== id || value.version !== 1 || typeof value.image !== 'string' ||
      value.image.length > Math.ceil(maxImageBytes / 3) * 4) throw Error('皮肤文件无效，请重新下载。');
  let raw:string;
  try { raw = atob(value.image); }
  catch { throw Error('皮肤文件无效，请重新下载。'); }
  if (raw.length > maxImageBytes || raw.slice(0,4) !== 'RIFF' || raw.slice(8,12) !== 'WEBP') throw Error('皮肤文件无效，请重新下载。');
  return new Blob([Uint8Array.from(raw, character => character.charCodeAt(0))], {type:'image/webp'});
}

type Props = {
  accountId?:string;
  appearance:ReturnType<typeof useReaderSkinAppearance>;
  onClose:()=>void;
};

export default function ReaderAppearance({accountId, appearance, onClose}:Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [confirm, setConfirm] = useState<PaidReaderSkin | null>(null);
  const [busy, setBusy] = useState<PaidReaderSkin | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const lifetime = useRef<AbortController | null>(null);
  const operation = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    if (accountId) {
      void readResponse('/api/skins', controller.signal).then(parseCatalog).then(result => {
        if (!controller.signal.aborted) setCatalog(result);
      }).catch(error => {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : '商店加载失败。');
      });
    }
    return () => controller.abort();
  }, [accountId, retry]);

  async function perform(id:PaidReaderSkin, owned:boolean) {
    const signal = lifetime.current?.signal;
    if (!accountId || !signal || signal.aborted || operation.current) return;
    operation.current = true;
    setBusy(id);
    setError('');
    setNotice('');
    try {
      if (owned) {
        const data = await readResponse(`/api/skins/${id}/download`, signal);
        if (signal.aborted) return;
        await installReaderSkin(accountId, id, artwork(data, id));
        if (!signal.aborted) setNotice('皮肤已下载到此设备，可以使用。');
      } else {
        const data = await readResponse(`/api/skins/${id}/purchase`, signal, true);
        if (signal.aborted) return;
        setCatalog(parseCatalog(data));
        setConfirm(null);
        setNotice('购买成功，可以下载皮肤。');
      }
    } catch (failure) {
      if (!signal.aborted) {
        const message = failure instanceof DOMException && failure.name === 'QuotaExceededError'
          ? '此设备的可用存储空间不足，请释放空间后重新下载。'
          : failure instanceof TypeError
            ? '暂时无法连接皮肤服务，请检查网络后重试。'
            : failure instanceof Error ? failure.message : '操作未完成，请重试。';
        setError(message);
      }
    } finally {
      operation.current = false;
      if (!signal.aborted) setBusy(null);
    }
  }

  function apply(id:'ink-study' | PaidReaderSkin) {
    setError('');
    void Promise.resolve(appearance.setSkin(id)).catch(() => setError('外观设置未能保存，请重试。'));
  }

  const enough = catalog !== null && catalog.availableMicros >= price * coinMicros;
  return <Sheet open onOpenChange={open => {if (!open) onClose();}}>
    <SheetContent className="reader-appearance-sheet" showCloseButton={false}>
      <SheetHeader>
        <SheetTitle>外观</SheetTitle>
        <SheetDescription>为三个阅读模式设置皮肤。</SheetDescription>
      </SheetHeader>
      <button type="button" className="reader-appearance-close" aria-label="关闭外观" onClick={onClose}><X size={19}/></button>
      <div className="reader-appearance-content">
        {accountId ? <p className="reader-appearance-balance">
          {catalog ? `可用余额 ${(catalog.availableMicros / coinMicros).toLocaleString('zh-CN',{maximumFractionDigits:6})} 币` : error ? '商店暂不可用' : '正在读取余额…'}
          {error && <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => {setError('');setCatalog(null);setRetry(v=>v+1);}}>刷新商店</Button>}
        </p> : <p className="reader-appearance-balance"><a href="/login">登录</a>后可购买和下载皮肤。</p>}
        {error && <p className="reader-appearance-error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <article className="reader-skin-card reader-skin-default">
          <div><Palette size={17} aria-hidden="true"/> <h3>默认书房</h3></div>
          <Button type="button" size="sm" variant="outline" disabled={!appearance.ready || appearance.skin==='ink-study'} onClick={() => apply('ink-study')}>
            {appearance.skin==='ink-study' ? <><Check size={15}/>使用中</> : '使用'}
          </Button>
        </article>
        {styles.map(({id,name,description}) => {
          const installed = appearance.installed.includes(id);
          const active = appearance.skin === id;
          const owned = catalog?.skins.some(item => item.id === id && item.owned) ?? false;
          return <article className="reader-skin-card" key={id}>
            <img className="reader-skin-preview" src={`/skin-previews/${id}.webp`} alt="" width={560} height={230}/>
            <div className="reader-skin-details">
              <div><h3>{name}</h3><p>{description}</p></div>
              <span className="reader-skin-status">{installed ? '已下载' : owned ? '已购买' : '2 币'}</span>
              <div className="reader-skin-actions">
                {installed ? <Button type="button" size="sm" disabled={active || !appearance.ready} onClick={() => apply(id)}>{active ? <><Check size={15}/>使用中</> : '使用'}</Button>
                  : owned ? <Button type="button" size="sm" disabled={!!busy || !appearance.ready} onClick={() => void perform(id,true)}><Download size={15}/>{busy===id ? '正在下载…' : '下载'}</Button>
                  : confirm===id ? <>
                    <p>购买后从现有额度扣除 2 币（2 元服务余额）。</p>
                    <Button type="button" size="sm" disabled={!!busy || !enough} onClick={() => void perform(id,false)}>{busy===id ? '正在购买…' : '确认购买'}</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirm(null)}>取消</Button>
                  </> : <Button type="button" size="sm" variant="outline" disabled={!enough || !!busy} onClick={() => setConfirm(id)}>{catalog && !enough ? '余额不足' : '购买'}</Button>}
              </div>
            </div>
          </article>;
        })}
        <label className="reader-skin-motion"><span>书架动态景色</span><select value={appearance.shelfMotion} disabled={!appearance.ready} onChange={event => {
          const value = event.target.value as typeof appearance.shelfMotion;
          void Promise.resolve(appearance.setShelfMotion(value)).catch(() => setError('动效设置未能保存，请重试。'));
        }}><option value="auto">自动</option><option value="on">开启</option><option value="off">关闭</option></select></label>
        <p className="reader-appearance-footnote">下载的皮肤保存在此设备。换设备登录同一账号后，可以重新下载已购买的皮肤。</p>
      </div>
    </SheetContent>
  </Sheet>;
}
