"use client";

import {useState} from 'react';
import {Check, ChevronDown, Highlighter} from 'lucide-react';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import type {ResearchHighlightColor} from '@/lib/research-highlight-types';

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
