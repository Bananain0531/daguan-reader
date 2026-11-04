"use client";

import {useState} from 'react';
import {Check, ChevronDown, ChevronRight, Highlighter, Trash2} from 'lucide-react';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import type {ResearchHighlight, ResearchHighlightColor, ResearchHighlightRect} from '@/lib/research-highlight-types';

export const highlightColors: Array<{value:ResearchHighlightColor;label:string}> = [
  {value:'yellow',label:'黄色'}, {value:'green',label:'绿色'}, {value:'blue',label:'蓝色'}, {value:'pink',label:'粉色'},
];

export function ResearchHighlightTools({color,onColor,onSave,disabled,savedColor,hint}:{
  color:ResearchHighlightColor;onColor:(color:ResearchHighlightColor)=>void;onSave:(createdAt:number)=>void;disabled:boolean;savedColor?:ResearchHighlightColor;hint?:string;
}) {
  const [open,setOpen]=useState(false);
  const unchanged=savedColor===color;
  const action=unchanged?'已高亮':savedColor?'更新高亮':'高亮选文';
  return <div className="rpv-highlight-tools" aria-label="选文高亮">
    <button type="button" className={`rpv-highlight-apply is-${color}`} aria-label={action} title={hint||action} disabled={disabled||unchanged} onClick={()=>onSave(Date.now())}><Highlighter size={15}/><span className="rpv-tool-label">{unchanged?'已高亮':savedColor?'更新':'高亮'}</span></button>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><button type="button" className="rpv-highlight-color-toggle" aria-label="选择高亮颜色" title={`高亮颜色：${highlightColors.find(item=>item.value===color)?.label}`}><ChevronDown size={12}/></button></PopoverTrigger>
      <PopoverContent className="research-highlight-popover" align="end" sideOffset={8}>
        <p>高亮颜色</p>
        <div className="research-highlight-palette" role="group" aria-label="高亮颜色">
          {highlightColors.map(item=><button key={item.value} type="button" className={`research-highlight-swatch is-${item.value}`} aria-label={`${item.label}高亮`} title={`${item.label}高亮`} aria-pressed={color===item.value} onClick={()=>{onColor(item.value);setOpen(false);}}>{color===item.value&&<Check size={13}/>}</button>)}
        </div>
        <small>拖选原文后，点击工具栏的高亮按钮。</small>
      </PopoverContent>
    </Popover>
  </div>;
}

export function ResearchHighlightsList({highlights,disabled,onDelete,onLocate}:{
  highlights:ResearchHighlight[];disabled:boolean;onDelete:(id:string)=>void;onLocate:(page:number,region:ResearchHighlightRect)=>void;
}) {
  if(!highlights.length)return null;
  return <section className="research-highlights" aria-label="已保存高亮">
    <h3><Highlighter size={15}/>高亮标记 <span>{highlights.length}</span></h3>
    <div className="research-highlights-list">{highlights.map(entry=><article className={`research-highlight is-${entry.color}`} data-highlight-id={entry.id} key={entry.id}>
      <div><div className="research-highlight-sources">{[...new Set(entry.segments.map(segment=>segment.page))].map(page=>{
        const first=entry.segments.find(segment=>segment.page===page)!;
        return <button key={page} onClick={()=>onLocate(page,first.rects[0])}>第 {page} 页 <ChevronRight size={12}/></button>;
      })}</div><button className="research-highlight-delete" aria-label="删除这条高亮" disabled={disabled} onClick={()=>onDelete(entry.id)}><Trash2 size={13}/></button></div>
      <blockquote>{entry.quote}</blockquote>
    </article>)}</div>
  </section>;
}
