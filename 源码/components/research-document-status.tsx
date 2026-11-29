"use client";

import {FileText, LoaderCircle, PauseCircle, RefreshCw, TriangleAlert} from 'lucide-react';

export type ResearchDocumentStatusProps = {
  phase: 'idle' | 'preparing' | 'reading' | 'ready' | 'error' | 'cancelled' | 'text-only';
  completed: number;
  total: number;
  cached?: number;
  message?: string;
  onRetry?: () => void;
  onCancel?: () => void;
  onTextOnly?: () => void;
};

/** A compact, reader-facing account of which document pages have been read. */
export default function ResearchDocumentStatus({
  phase, completed, total, message, onRetry, onCancel, onTextOnly,
}: ResearchDocumentStatusProps) {
  const working = phase === 'preparing' || phase === 'reading';
  const interrupted = phase === 'error' || phase === 'cancelled';
  const pageCount = Math.max(0, Math.floor(total));
  const readCount = Math.min(pageCount, Math.max(0, Math.floor(completed)));
  if(phase==='idle'||phase==='ready'&&!message)return null;
  const Icon = working ? LoaderCircle : phase === 'error' ? TriangleAlert : phase === 'cancelled' ? PauseCircle : FileText;
  const label = phase === 'ready' ? '已就绪' : phase === 'preparing' ? '准备中' : phase === 'reading' ? '读取中' : phase === 'error' ? '暂未完成' : phase === 'cancelled' ? '已暂停' : phase === 'text-only' ? '仅正文' : '自动读取';

  return <section className={`research-document-status is-${phase}`} aria-label="文献处理状态" aria-live="polite">
    <div className="research-document-status-heading">
      <span><Icon size={16} aria-hidden="true" className={working ? 'animate-spin' : undefined}/><strong>{working?'正在读取文献':label}</strong></span>

    </div>
    {phase === 'text-only' && <p>本轮仅使用正文。</p>}
    {phase === 'ready' && <>
      {message && <p className="research-document-status-notice">{message}</p>}
    </>}
    {working && <>
      <div className="research-document-status-progress-label"><span>{phase === 'preparing' ? '正在准备文献页面' : '正在理解页面内容'}</span><span>{pageCount ? `${readCount} / ${pageCount} 页` : '准备中'}</span></div>
      <progress aria-label="全文图文读取进度" max={Math.max(1, pageCount)} value={pageCount ? readCount : undefined}/>
      <div className="research-document-status-meta">{onCancel && <button type="button" onClick={onCancel}>停止读取</button>}</div>
    </>}
    {interrupted && <>
      <p>{message || (phase === 'cancelled' ? '全文读取已暂停。已完成的页面会保留，可稍后继续。' : '部分页面尚未完成读取，请重试后继续。')}</p>
      {pageCount > 0 && <small className="research-document-status-coverage">已读取 {readCount} / {pageCount} 页</small>}
      <div className="research-document-status-actions">
        {onRetry && <button type="button" onClick={onRetry}><RefreshCw size={13} aria-hidden="true"/>{phase === 'cancelled' ? '继续读取' : '重试未完成页'}</button>}
        {onTextOnly && <button type="button" onClick={onTextOnly}><FileText size={13} aria-hidden="true"/>仅用正文继续</button>}
      </div>
    </>}
  </section>;
}
