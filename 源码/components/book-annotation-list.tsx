import {ChevronRight, Pencil, Trash2} from 'lucide-react';
import {textAnnotationColor, type ChineseAnnotation, type ChinesePosition} from '@/lib/chinese-types';
import type {ReaderBook} from '@/lib/sample-book';
import {ReaderRecordList} from './reader-record-list';

const kinds = {bookmark:'书签', note:'笔记', highlight:'高亮'} as const;

export function BookAnnotationList({annotations, book, busy, onLocate, onEdit, onDelete, editLabel='编辑笔记'}: {
  annotations: ChineseAnnotation[];
  book: ReaderBook;
  busy: boolean;
  onLocate: (point: ChinesePosition) => void;
  onEdit: (record: ChineseAnnotation) => void;
  onDelete: (id: string) => void;
  editLabel?: string;
}) {
  const records = annotations.map(item => {
    const point = (item.range?.start ?? item.position)!;
    const chapter = book.chapters[point.chapter];
    const paragraph = chapter?.paragraphs[point.paragraph]?.slice(point.offset, point.offset+241) ?? '';
    return {
      id:item.id, kind:kinds[item.kind], item, point, note:item.note, color:textAnnotationColor(item),
      location:(chapter?.title || `第 ${point.chapter + 1} 章`) + ` · 第 ${point.paragraph + 1} 段`,
      quote:item.range?.text || (paragraph.length>240 ? paragraph.slice(0, 240).trimEnd()+'…' : paragraph),
    };
  });
  return <ReaderRecordList records={records} actions={({item, point}) => <>
    <button type="button" className="panel-record-source" onClick={() => onLocate(point)}>查看原文<ChevronRight size={14}/></button>
    {item.range && <button type="button" disabled={busy} onClick={() => onEdit(item)}><Pencil size={14}/>{item.kind === 'highlight' && !item.note?.trim() ? '添加批注' : editLabel}</button>}
    <button type="button" aria-label={item.kind === 'bookmark' ? '删除书签' : '删除阅读记录'} disabled={busy} onClick={() => onDelete(item.id)}><Trash2 size={14}/>删除</button>
  </>}/>;
}
