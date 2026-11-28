import {useId, useRef, useState} from 'react';
import {useMobileBack} from './mobile-back';
import {Pencil} from 'lucide-react';
import {Button} from './ui/button';
import {getLocalBook} from '@/lib/local-data/library';
import {getLocalChineseState, patchLocalChineseState} from '@/lib/local-data/chinese';
import {loadEnglishAnnotations, mutateEnglishAnnotations} from '@/lib/local-data/english-annotations';
import {applyResearchPaperUpdate, fetchResearchCloudPaper, prepareResearchPaperUpdate} from '@/lib/research-cloud-client';
import type {ChineseAnnotation} from '@/lib/chinese-types';

type Props = {owner: string; mode: 'english' | 'chinese' | 'research'; bookId: string; id: string; name: string};

export function BookmarkNameEditor({owner, mode, bookId, id, name}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const formId = useId();
  const originalName = useRef(name);
  const editButton = useRef<HTMLButtonElement>(null);

  function close() {
    setDraft(null);
    setError('');
    requestAnimationFrame(() => editButton.current?.focus({preventScroll: true}));
  }

  useMobileBack(draft === null ? undefined : () => {
    if (!busy) close();
    return true;
  });

  async function save() {
    if (draft === null || busy) return;
    const label = draft.trim();
    if (label === originalName.current) {close(); return;}
    setBusy(true);
    setError('');
    function rename(items: ChineseAnnotation[]) {
      const current = items.find(item => item.id === id && item.kind === 'bookmark');
      if (!current) throw new Error('这条书签已经删除。');
      if (current.note.trim() !== originalName.current) throw new Error('书签名称已更新，请取消后重新编辑。');
      return items.map(item => item === current ? {...item, note: label, updatedAt: Date.now()} : item);
    }
    try {
      if (mode === 'english') {
        const book = await getLocalBook(owner, bookId);
        const state = await loadEnglishAnnotations(owner, book);
        await mutateEnglishAnnotations(owner, book, state.contentRevision, rename);
      } else if (mode === 'research') {
        const paper = await fetchResearchCloudPaper(owner, bookId);
        const entry = paper.notes.find(item => item.id === id && item.kind === 'bookmark');
        if (!entry) throw new Error('这条书签已经删除。');
        if (entry.content.trim() !== originalName.current) throw new Error('书签名称已更新，请取消后重新编辑。');
        const notes = paper.notes.map(item => item === entry ? {...item, content: label} : item);
        await applyResearchPaperUpdate(owner, bookId, prepareResearchPaperUpdate(paper, {notes}));
      } else {
        const state = await getLocalChineseState(owner, bookId);
        if (!state) throw new Error('这本书已不在资料库中。');
        await patchLocalChineseState(owner, bookId, {contentRevision: state.contentRevision,
          expectedVersion: state.version, annotations: rename(state.annotations)});
      }
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '书签名称暂未保存，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Button ref={editButton} className="bookmark-edit-action" type="button" variant="ghost"
      aria-expanded={draft !== null} aria-controls={draft !== null ? formId : undefined} disabled={busy} onClick={() => {
        if (draft !== null) {close(); return;}
        originalName.current = name;
        setDraft(name);
      }}><Pencil size={15} aria-hidden="true"/>重命名</Button>
    {draft !== null && <form id={formId} className="bookmark-name-form" onSubmit={event => {event.preventDefault(); void save();}}
      onKeyDown={event => {
        if (event.key === 'Escape' && !busy) {event.preventDefault(); event.stopPropagation(); close();}
      }}>
      <label>书签名称<input autoFocus maxLength={5000} value={draft} onChange={event => setDraft(event.target.value)}
        placeholder="留空时显示原文摘录" disabled={busy}/></label>
      {error && <p className="mobile-hub-error" role="alert">{error}</p>}
      <div><Button type="submit" disabled={busy}>{busy ? '正在保存…' : '保存名称'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={close}>取消</Button></div>
    </form>}
  </>;
}
