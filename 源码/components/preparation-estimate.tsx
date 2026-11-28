import {useCallback,useSyncExternalStore} from 'react';
import {AI_CONNECTION_CHANGED, AI_CONNECTION_REFRESH} from '@/lib/ai-connection-events';
import {activeConnection,type AISelectionScope} from '@/lib/local-assist/connections';
import type {preparationEstimate} from '@/lib/local-assist/preprocessing-estimate';
import {DeepSeekBalance} from './deepseek-balance';

function subscribeConnection(changed: () => void) {
  window.addEventListener(AI_CONNECTION_CHANGED, changed);
  window.addEventListener(AI_CONNECTION_REFRESH, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(AI_CONNECTION_CHANGED, changed);
    window.removeEventListener(AI_CONNECTION_REFRESH, changed);
    window.removeEventListener('storage', changed);
  };
}
const serverConnectionKind = () => 'deepseek';
function usePreparationConnectionKind(scope:AISelectionScope) {
  const connectionKind=useCallback(()=>activeConnection(scope).kind,[scope]);
  return useSyncExternalStore(subscribeConnection, connectionKind, serverConnectionKind);
}

export function PreparationBalance({scope='translation'}:{scope?:AISelectionScope}) {
  const kind = usePreparationConnectionKind(scope);
  return kind === 'deepseek' ? <DeepSeekBalance/> : null;
}

const yuan = (amount: number, digits: number) => amount.toLocaleString('zh-CN', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
});

export function PreparationEstimate({value,scope='translation'}: {value: ReturnType<typeof preparationEstimate>;scope?:AISelectionScope}) {
  // The estimator's monetary range is a DeepSeek Flash price snapshot. Other
  // suppliers may use subscription quotas, and must not inherit that amount.
  const kind = usePreparationConnectionKind(scope);
  const digits = value.low > 0 && value.low < 0.01 ? 3 : 2;
  const fee = value.low === 0 ? '¥0.00' : '¥' + yuan(value.low, digits) + '–' + yuan(value.high, digits);
  return <dl className="preparation-estimate" aria-label="本次预处理估算">
    <div><dt>预计用量</dt><dd>{value.tokens.toLocaleString('zh-CN')} <span>tokens</span></dd></div>
    {kind === 'deepseek' && <div><dt>预计费用</dt><dd>{fee}</dd></div>}
  </dl>;
}
