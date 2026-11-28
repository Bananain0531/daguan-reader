import type {ReactNode} from 'react';
import {ChevronRight, Pencil, Trash2} from 'lucide-react';
import type {ResearchHighlight, ResearchHighlightRect} from '@/lib/research-highlight-types';
import type {ResearchNote, ResearchImageSource} from '@/lib/research-storage';
import {ReaderRecordList, type PanelRecord} from './reader-record-list';

type PaperRecord = PanelRecord & ({entry:ResearchNote; mark?:never} | {mark:ResearchHighlight; entry?:never});
type Props = {
  notes: ResearchNote[];
  highlights: ResearchHighlight[];
  disabled: boolean;
  locate: (page:number, region?:ResearchHighlightRect) => void;
  locateNote: (entry:ResearchNote) => void;
  onEdit: (entry:ResearchNote) => void;
  onDelete: (entry:ResearchNote) => void;
  onAnnotateHighlight: (mark:ResearchHighlight) => void;
  onDeleteHighlight: (mark:ResearchHighlight) => void;
  imageSources: (entry:ResearchNote) => ResearchImageSource[];
  empty?: ReactNode;
};

export function ResearchSavedRecords({notes, highlights, disabled, locate, locateNote, onEdit, onDelete, onAnnotateHighlight, onDeleteHighlight, imageSources, empty}: Props) {
  const pagesLabel = (pages:number[]) => `第 ${pages.join('、')} 页`;
  const records: PaperRecord[] = [
    ...notes.map(entry => ({id:'note:'+entry.id, kind:entry.kind==='bookmark'?'书签' as const:'笔记' as const, color:entry.kind==='bookmark'?entry.color:undefined, createdAt:entry.createdAt, location:pagesLabel(entry.pages || [entry.page]), quote:entry.quote, note:entry.content, entry})),
    ...highlights.map(mark => ({id:'highlight:'+mark.id, kind:'高亮' as const, createdAt:mark.createdAt, location:pagesLabel([...new Set(mark.segments.map(s=>s.page))]), quote:mark.quote, note:mark.note, color:mark.color, mark})),
  ].sort((a,b) => b.createdAt - a.createdAt);
  return <ReaderRecordList records={records} empty={empty} actions={record => {
    if (record.mark) {
      const mark = record.mark;
      const pages = [...new Set(mark.segments.map(s=>s.page))];
      const jump = (page:number) => locate(page, mark.segments.find(segment=>segment.page===page)?.rects[0]);
      return <>
        <button className="panel-record-source" disabled={!pages.length} onClick={()=>jump(pages[0])}>查看原文<ChevronRight size={14}/></button>
        <button type="button" disabled={disabled} onClick={()=>onAnnotateHighlight(mark)}><Pencil size={14}/>{mark.note!==undefined ? '编辑批注' : '添加批注'}</button>
        <button aria-label="删除这条高亮" disabled={disabled} onClick={()=>onDeleteHighlight(mark)}><Trash2 size={14}/>删除</button>
        {pages.length>1 && <div className="research-note-pages">{pages.map(page=><button key={page} onClick={()=>jump(page)}>第 {page} 页</button>)}</div>}
      </>;
    }
    const entry = record.entry;
    const sources = imageSources(entry);
    const pages = entry.pages || [entry.page];
    return <>
      <button type="button" className="panel-record-source" onClick={()=>locateNote(entry)}>查看原文<ChevronRight size={14}/></button>
      <button aria-label={entry.kind==='bookmark'?'重命名书签':'编辑这条笔记'} disabled={disabled} onClick={()=>onEdit(entry)}><Pencil size={14}/>{entry.kind==='bookmark'?'重命名':'编辑'}</button>
      <button aria-label={entry.kind==='bookmark'?'删除书签':'删除这条笔记'} disabled={disabled} onClick={()=>onDelete(entry)}><Trash2 size={14}/>删除</button>
      {(sources.length>0 || pages.length>1) && <div className="research-note-pages">{sources.length ? sources.map((source,index)=>
        <button key={index} onClick={()=>locate(source.page,source.region)}>第 {source.page} 页 · 图表{sources.filter(s=>s.page===source.page).length>1 ? ' '+(index+1) : ''}</button>
      ) : pages.map(page=><button key={page} onClick={()=>locate(page,entry.segments?.find(segment=>segment.page===page)?.rects[0])}>第 {page} 页</button>)}</div>}
    </>;
  }}/>;
}
