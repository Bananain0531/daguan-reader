"use client";

import {useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {Bookmark, ChevronLeft, ChevronRight, Highlighter, NotebookPen} from 'lucide-react';
import {useMobileBack} from './mobile-back';
import './reader-record-list.css';

export type PanelRecord = {
  id: string;
  kind: '书签' | '笔记' | '高亮';
  location: string;
  quote?: string;
  note?: string;
  color?: string;
};

const icons = {书签: Bookmark, 笔记: NotebookPen, 高亮: Highlighter};

export function ReaderRecordList<T extends PanelRecord>({records, actions, children, empty}: {
  records: T[];
  actions: (record: T) => ReactNode;
  children?: ReactNode;
  empty?: ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const entry = records.find(record => record.id === selected);
  const container = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const origin = useRef<{id: string; index: number; top: number} | null>(null);
  function scroller() {
    return container.current?.closest<HTMLElement>('.en-notes-list, .zh-notes-list, .research-assistant-body');
  }
  useLayoutEffect(() => {
    const pane = scroller();
    if (!pane) return;
    if (entry) {
      pane.scrollTop = 0;
      back.current?.focus({preventScroll:true});
    } else if (origin.current) {
      const {id, index, top} = origin.current;
      origin.current = null;
      const rows = Array.from(container.current!.querySelectorAll<HTMLButtonElement>('[data-record-id]'));
      (rows.find(row => row.dataset.recordId === id) ?? rows[Math.min(index, rows.length - 1)] ?? container.current)?.focus({preventScroll:true});
      pane.scrollTop = top;
      setSelected(null);
    }
  }, [entry?.id]);
  useMobileBack(entry ? () => {setSelected(null); return true;} : undefined);

  return <div ref={container} tabIndex={-1} className="panel-records" onKeyDown={event => {
    if (entry && event.key === 'Escape' && !(event.target instanceof HTMLTextAreaElement)) {
      event.stopPropagation(); setSelected(null);
    }
  }}>
    {entry ? <article className="panel-record-detail">
      <button ref={back} type="button" className="panel-record-back" onClick={() => setSelected(null)}><ChevronLeft size={15}/>返回列表</button>
      <h3>{entry.kind}</h3>
      <p className="panel-record-location">{entry.location}</p>
      {entry.quote && <blockquote>{entry.quote}</blockquote>}
      {entry.note && <p className="panel-record-note">{entry.note}</p>}
      <div className="panel-record-actions">{actions(entry)}</div>
    </article> : <>
      {children}
      {records.length ? <ul className="panel-record-list">{records.map((record, index) => {
        const Icon = icons[record.kind];
        return <li key={record.id}><button type="button" className="panel-record-row" data-record-id={record.id} onClick={() => {
          origin.current = {id:record.id, index, top:scroller()?.scrollTop ?? 0};
          setSelected(record.id);
        }}>
          <span className="panel-record-text">
            <span className="panel-record-meta" data-color={record.color}><Icon size={13} aria-hidden="true"/>{record.kind}<span>{record.location}</span></span>
            {record.note && <span className="panel-record-summary">{record.note.slice(0, 320)}</span>}
            {record.quote && <span className="panel-record-excerpt" data-secondary={!!record.note}>{record.quote.slice(0, 320)}</span>}
          </span>
          <ChevronRight size={14} aria-hidden="true"/>
        </button></li>;
      })}</ul> : empty}
    </>}
  </div>;
}
