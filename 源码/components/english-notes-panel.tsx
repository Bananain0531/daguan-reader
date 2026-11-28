"use client";
import {useState} from 'react';
import {BookAnnotationList} from './book-annotation-list';
import {exportBookNotes} from '@/lib/book-note-export';
import {fileSelectionCancelled} from '@/lib/portable-files';
import {useMobileLayout} from './use-mobile-layout';
import {Download,NotebookPen,X} from 'lucide-react';
import {MobilePanelExpand} from './mobile-book-toolbar';
import {Button} from './ui/button';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from './ui/dialog';
import {exportChineseNotes} from '@/lib/chinese-reader-dom';
import type {ReaderBook} from '@/lib/sample-book';
import type {ChineseAnnotation,ChineseRange,ChinesePosition} from '@/lib/chinese-types';
export type EnglishNoteEditor={range:ChineseRange;id?:string;note:string;highlight?:ChineseAnnotation};
export function EnglishNotesPanel({book,annotations,tab,onTab,onClose,onLocate,onEdit,onDelete,busy,onExportMessage}:{book:ReaderBook;annotations:ChineseAnnotation[];tab:'notes'|'bookmarks';onTab:(tab:'notes'|'bookmarks')=>void;onClose:()=>void;onLocate:(point:ChinesePosition)=>void;onEdit:(item:ChineseAnnotation)=>void;onDelete:(id:string)=>void;busy:boolean;onExportMessage?:(message:string)=>void}){
  const mobile=useMobileLayout();
  const [exporting,setExporting]=useState(false);
  async function download(){
    if(exporting)return;
    setExporting(true);
    try{if(await exportBookNotes(exportChineseNotes(book,annotations),book.title+'-阅读笔记.md',mobile))onExportMessage?.('笔记已导出');}
    catch(error){if(!fileSelectionCancelled(error))onExportMessage?.(error instanceof Error?error.message:'笔记导出失败，请重试。');}
    finally{setExporting(false);}
  }
  const visible=annotations.filter(item=>tab==='bookmarks'?item.kind==='bookmark':item.kind!=='bookmark').sort((a,b)=>{const x=a.range?.start||a.position!,y=b.range?.start||b.position!;return x.chapter-y.chapter||x.paragraph-y.paragraph||x.offset-y.offset;});
  return <aside className="en-notes-panel" aria-label="英文笔记与书签"><div className="en-notes-heading"><h2><NotebookPen size={18}/>阅读记录</h2><MobilePanelExpand/><button aria-label="收起阅读记录" onClick={onClose}><X size={17}/></button></div><div className="en-notes-tabs"><button className={tab==='notes'?'active':''} onClick={()=>onTab('notes')}>划线与笔记</button><button className={tab==='bookmarks'?'active':''} onClick={()=>onTab('bookmarks')}>书签</button><button aria-label="导出阅读笔记" onClick={()=>void download()} disabled={exporting||!annotations.length}><Download size={15}/></button></div><div className="en-notes-list">{!visible.length&&<p className="en-notes-empty">{tab==='bookmarks'?'点击正文上方的书签按钮，保存当前阅读位置。':'在正文中选中文字，可以划线高亮或记录笔记。'}</p>}<BookAnnotationList key={tab} book={book} annotations={visible} busy={busy} onLocate={onLocate} onEdit={onEdit} onDelete={onDelete}/></div></aside>;
}
export function EnglishNoteDialog({editor,onChange,onClose,onSave,busy,error}:{editor:EnglishNoteEditor|null;onChange:(text:string)=>void;onClose:()=>void;onSave:()=>void;busy:boolean;error:string}){
 return <Dialog open={!!editor} onOpenChange={open=>{if(!open&&!busy)onClose();}}><DialogContent className="en-note-dialog"><DialogHeader><DialogTitle>添加笔记</DialogTitle><DialogDescription className="sr-only">为所选原文添加笔记</DialogDescription></DialogHeader><blockquote>{editor?.range.text}</blockquote><textarea aria-label="英文阅读笔记" value={editor?.note||''} maxLength={5000} rows={6} placeholder="写下批注，也可以留空" onChange={e=>onChange(e.target.value)}/>{error&&<p role="alert">{error}</p>}<Button disabled={busy} onClick={onSave}>{busy?'正在保存…':'保存笔记'}</Button></DialogContent></Dialog>;
}
