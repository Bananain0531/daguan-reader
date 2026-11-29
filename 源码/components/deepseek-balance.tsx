'use client';

import {useSyncExternalStore} from 'react';
import {RefreshCw, Wallet} from 'lucide-react';
import {AI_PREPARATION_SETTLED, watchProviderKeyChanges} from '@/lib/ai-connection-events';
import {providerBalance, supportsProviderKeyStorage, type ProviderBalance} from '../native-app/src/provider-ipc';
import './deepseek-balance.css';

type BalanceState = {pending: boolean; balance?: ProviderBalance; error?: string};
const initial: BalanceState = {pending: false};
const listeners = new Set<() => void>();
const cacheDuration = 60_000;
let state = initial;
let lastCheck = 0;
let generation = 0;
let listening = false;

function publish(next: BalanceState) {
  state = next;
  listeners.forEach(listener => listener());
}

async function refresh() {
  if (state.pending) return;
  const request = ++generation;
  if (!supportsProviderKeyStorage()) {
    publish({pending: false, error: 'native-required'});
    return;
  }
  publish({...state, pending: true});
  try {
    const balance = await providerBalance();
    if (request === generation) publish({pending: false, balance});
  } catch (problem) {
    if (request !== generation) return;
    const error = typeof problem === 'string' ? problem : 'unavailable';
    // Only a transient service failure can retain a previous account reading.
    const previous = ['timeout', 'busy', 'unavailable'].includes(error) ? state.balance : undefined;
    publish({pending: false, balance: previous, error});
  } finally {
    if (request === generation) lastCheck = Date.now();
  }
}

function invalidate(keyChanged: boolean) {
  generation++;
  lastCheck = 0;
  publish(keyChanged ? initial : {...state, pending: false});
  if (listeners.size) void refresh();
}

function subscribe(listener: () => void) {
  // Key changes while both sheets are closed must also clear the memory cache.
  if (!listening) {
    watchProviderKeyChanges(onKeyChanged);
    window.addEventListener(AI_PREPARATION_SETTLED, onPreparationSettled);
    listening = true;
  }
  listeners.add(listener);
  if (Date.now() - lastCheck >= cacheDuration) void refresh();
  return () => {listeners.delete(listener);};
}
function onKeyChanged() { invalidate(true); }
function onPreparationSettled() { invalidate(false); }
function getSnapshot() { return state; }
function getServerSnapshot() { return initial; }

function formatAmount(currency: 'CNY' | 'USD', amount: string) {
  const [whole, fraction = ''] = amount.replace(/^[+-]/, '').split('.');
  const digits = fraction.replace(/0+$/, '').padEnd(2, '0');
  const sign = amount.startsWith('-') ? '−' : '';
  return sign + (currency === 'CNY' ? '¥' : 'US$') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + digits;
}

const messages: Record<string, string> = {
  'native-required': '安装版可查看',
  'missing-key': '待配置密钥',
  'invalid-key': '密钥无效',
  'forbidden': '无查询权限',
  'credential-store': '无法读取密钥',
  'timeout': '查询超时',
  'busy': '服务繁忙',
};

export function DeepSeekBalance() {
  const {balance, pending, error} = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const hasAmount = Boolean(balance?.balanceInfos.length);
  const inactive = error === 'native-required' || error === 'missing-key';
  const hint = hasAmount && error ? '刷新失败 · 上次余额'
    : balance && !balance.isAvailable ? '当前余额不足' : 'DeepSeek';
  const placeholder = pending ? '查询中…' : error ? messages[error] ?? '查询失败' : balance ? '暂无余额信息' : '—';
  return <div className="ds-balance" role="group" aria-label="DeepSeek 账户余额">
    <span className="ds-balance-icon" aria-hidden="true"><Wallet size={18} strokeWidth={1.7}/></span>
    <div className="ds-balance-label"><strong>账户余额</strong><small>{hint}</small></div>
    <div className="ds-balance-result" role="status" aria-live="polite" aria-atomic="true">
      {hasAmount ? balance!.balanceInfos.map(item =>
        <span className="ds-balance-amount" key={item.currency}>{formatAmount(item.currency, item.totalBalance)}</span>
      ) : <span className="ds-balance-placeholder">{placeholder}</span>}
    </div>
    <button type="button" className="ds-balance-refresh" aria-label="刷新账户余额" title="刷新账户余额"
      disabled={inactive || pending} aria-busy={pending} onClick={() => void refresh()}>
      <RefreshCw size={15} strokeWidth={1.8} aria-hidden="true"/>
    </button>
  </div>;
}
