"use client";

import {useEffect, useRef, useState} from 'react';
import {LoaderCircle} from 'lucide-react';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {previewChineseText, type ChineseImportResult, type ChineseTextOptions} from '@/lib/chinese-import';
import type {ReaderBook} from '@/lib/sample-book';
import './chinese-import-preview.css';

export type ChineseImportPreviewProps = {
  file: File | null;
  onCancel: () => void;
  onConfirm: (book: ReaderBook) => Promise<void> | void;
};

export default function ChineseImportPreview({file, onCancel, onConfirm}: ChineseImportPreviewProps) {
  return file ? <TextPreview key={`${file.name}-${file.lastModified}-${file.size}`} file={file} onCancel={onCancel} onConfirm={onConfirm}/> : null;
}

function TextPreview({file, onCancel, onConfirm}: Omit<ChineseImportPreviewProps, 'file'> & {file: File}) {
  const [options, setOptions] = useState<ChineseTextOptions>({encoding: 'auto', paragraphMode: 'auto'});
  const [preview, setPreview] = useState<ChineseImportResult | null>(null);
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const sequence = useRef(0), mounted = useRef(true);
  useEffect(() => {mounted.current = true; return () => {mounted.current = false;};}, []);
  useEffect(() => {
    const token = ++sequence.current;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return null;
      setLoading(true); setError(''); setPreview(null);
      return previewChineseText(file, options);
    }).then(value => {
      if (active && token === sequence.current) setPreview(value);
    }).catch(failure => {
      if (active && token === sequence.current) setError(failure instanceof Error ? failure.message : '预览未完成，请切换编码后重试。');
    }).finally(() => {if (active && token === sequence.current) setLoading(false);});
    return () => {active = false;};
  }, [file, options]);
  async function confirm() {
    if (!preview || saving || loading) return;
    const token = sequence.current;
    setSaving(true); setError('');
    try {await onConfirm(preview.book);}
    catch (failure) {if (mounted.current && token === sequence.current) setError(failure instanceof Error ? failure.message : '保存未完成，预览已保留，可重试。');}
    finally {if (mounted.current) setSaving(false);}
  }
  function changeOptions(value: ChineseTextOptions) {
    setPreview(null); setError(''); setLoading(true);
    setOptions(current => ({...current, ...value}));
  }
  return <Dialog open onOpenChange={open => {if (!open && !saving) onCancel();}}>
    <DialogContent className="chinese-import-preview" showCloseButton={!saving} onEscapeKeyDown={event => {if (saving) event.preventDefault();}} onInteractOutside={event => {if (saving) event.preventDefault();}}>
      <DialogHeader><DialogTitle>TXT 导入预览</DialogTitle><DialogDescription>{file.name} · 文字显示异常时，可切换编码核对。</DialogDescription></DialogHeader>
      <div className="chinese-import-options">
        <label>文字编码<select aria-label="文字编码" value={options.encoding} disabled={saving} onChange={event => changeOptions({encoding: event.target.value as ChineseTextOptions['encoding']})}>
          <option value="auto">自动识别</option><option value="utf-8">UTF-8</option><option value="gb18030">GB18030 / GBK</option><option value="utf-16le">UTF-16 LE</option><option value="utf-16be">UTF-16 BE</option>
        </select></label>
        <label>段落整理<select aria-label="段落整理" value={options.paragraphMode} disabled={saving} onChange={event => changeOptions({paragraphMode: event.target.value as ChineseTextOptions['paragraphMode']})}>
          <option value="auto">自动整理</option><option value="preserve">保留原换行</option>
        </select></label>
      </div>
      {loading && <div className="chinese-import-loading" role="status"><LoaderCircle size={18} className="animate-spin"/>正在生成预览…</div>}
      {error && <p className="chinese-import-error" role="alert">{error}</p>}
      {preview && <><div className="chinese-import-summary"><span>{preview.encoding?.toUpperCase()}</span><span>{preview.book.chapters.length} 个章节</span><span>{preview.book.title}</span></div>
        {preview.warnings.map(warning => <p key={warning} className="chinese-import-warning">{warning}</p>)}
        <div className="chinese-import-content"><section><h3>目录预览</h3><ol>{preview.book.chapters.slice(0, 8).map(chapter => <li key={chapter.id}>{chapter.title}</li>)}</ol>{preview.book.chapters.length > 8 && <small>另有 {preview.book.chapters.length - 8} 章</small>}</section>
          <section lang="zh-CN"><h3>{preview.book.chapters[0]?.title || '正文预览'}</h3>{preview.book.chapters[0]?.paragraphs.slice(0, 5).map((paragraph, index) => <p key={index}>{paragraph.slice(0, 900)}</p>)}</section></div>
      </>}
      <div className="chinese-import-actions"><button type="button" disabled={saving} onClick={onCancel}>取消</button><button type="button" className="chinese-import-confirm" disabled={!preview || loading || saving} onClick={() => void confirm()}>{saving ? <><LoaderCircle size={15} className="animate-spin"/>正在保存…</> : '确认导入'}</button></div>
    </DialogContent>
  </Dialog>;
}
