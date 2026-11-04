"use client";

import {useEffect,useId,useRef,useState} from 'react';
import {BookOpen,ChevronDown} from 'lucide-react';
import './book-navigation.css';

export type BookNavigationSection={
  index:number;
  title:string;
  group?:string;
  groupId?:string;
  label?:string;
  auxiliary?:boolean;
  chapterNumber?:number;
  range?:boolean;
};

type BookNavigationProps={
  bookId:string;
  sections:BookNavigationSection[];
  informationCount:number;
  currentChapter:number;
  onSelect:(index:number)=>void;
  onOpenInformation:()=>void;
};

type NavigationEntry=BookNavigationSection&{ordinal:number};
type NavigationGroup={id:string;identity:string;title:string;entries:NavigationEntry[]};

// Contiguous grouping preserves the source order and original chapter indices.
function navigationGroups(sections:BookNavigationSection[]):NavigationGroup[]{
  const groups:NavigationGroup[]=[];
  for(const [ordinal,section] of sections.entries()){
    const identity=section.groupId||section.group||'';
    const previous=groups[groups.length-1];
    if(previous&&previous.identity===identity)previous.entries.push({...section,ordinal:section.auxiliary?-1:section.group?previous.entries.length:ordinal});
    else groups.push({id:identity+'::'+ordinal,identity,title:section.group||'正文',entries:[{...section,ordinal:section.auxiliary?-1:section.group?0:ordinal}]});
  }
  return groups;
}

function NavigationContents({groups,grouped,currentChapter,onSelect}:{groups:NavigationGroup[];grouped:boolean;currentChapter:number;onSelect:(index:number)=>void}){
  const activeGroup=groups.find(group=>group.entries.some(entry=>entry.index===currentChapter))?.id||groups[0]?.id;
  const [expanded,setExpanded]=useState<Record<string,boolean>>({});
  const listRef=useRef<HTMLDivElement>(null),currentRef=useRef<HTMLButtonElement>(null);
  const prefix=useId();

  useEffect(()=>{
    const frame=requestAnimationFrame(()=>{
      const list=listRef.current,current=currentRef.current;
      if(!list||!current)return;
      const viewport=list.getBoundingClientRect(),item=current.getBoundingClientRect();
      if(item.top<viewport.top+6)list.scrollTop-=viewport.top+6-item.top;
      else if(item.bottom>viewport.bottom-6)list.scrollTop+=item.bottom-viewport.bottom+6;
    });
    return()=>cancelAnimationFrame(frame);
  },[currentChapter,activeGroup]);

  const renderEntry=(entry:NavigationEntry)=>{
    const current=entry.index===currentChapter;
    const number=entry.chapterNumber??entry.ordinal+1;
    return <li className="book-nav-row" key={entry.index}>
      <button type="button" ref={current?currentRef:undefined} className={`book-nav-chapter${current?' book-nav-chapter-current':''}`} onClick={()=>onSelect(entry.index)} aria-current={current?'page':undefined} aria-label={entry.auxiliary?entry.title:`第 ${number} ${entry.chapterNumber!==undefined?'章':'节'}：${entry.title}`} title={entry.title}>
        <span className="book-nav-number" aria-hidden="true">{entry.auxiliary?'·':String(number).padStart(2,'0')}</span>
        <span className="book-nav-title">{entry.label||entry.title}</span>
        {current&&<span className="book-nav-current-dot" aria-hidden="true"/>}
      </button>
    </li>;
  };

  return <div className="book-nav-tree" ref={listRef}>
    {groups.map((group,index)=>{
      const open=expanded[group.id]??group.id===activeGroup;
      const containsCurrent=group.id===activeGroup;
      const groupContentId=`${prefix}-group-${index}`;
      if(!grouped)return <ol className="book-nav-chapters" key={group.id}>{group.entries.map(renderEntry)}</ol>;
      return <section className="book-nav-group" key={group.id}>
        <button type="button" className={`book-nav-group-toggle${containsCurrent?' book-nav-group-current':''}`} aria-expanded={open} aria-controls={groupContentId} onClick={()=>setExpanded(value=>({...value,[group.id]:!open}))} title={group.title}>
          <ChevronDown size={14} className={`book-nav-chevron${open?' book-nav-chevron-open':''}`} aria-hidden="true"/>
          <span className="book-nav-group-title">{group.title}</span>
          <span className="book-nav-group-count">{group.entries.length}</span>
        </button>
        <ol className="book-nav-chapters" id={groupContentId} hidden={!open}>{group.entries.map(renderEntry)}</ol>
      </section>;
    })}
  </div>;
}

export default function BookNavigation({bookId,sections,informationCount,currentChapter,onSelect,onOpenInformation}:BookNavigationProps){
  const groups=navigationGroups(sections);
  const grouped=sections.some(section=>section.group||section.groupId);
  const activeGroup=groups.find(group=>group.entries.some(entry=>entry.index===currentChapter))?.id||groups[0]?.id||'';
  return <nav className="book-nav" aria-label="书籍导航">
    {informationCount>0&&<button type="button" className="book-nav-information" onClick={onOpenInformation}>
      <BookOpen size={16} aria-hidden="true"/>
      <span>书籍信息</span>
      <small>{informationCount} 项</small>
    </button>}
    <div className="book-nav-heading"><h2>章节目录</h2><span>{sections.filter(section=>!section.auxiliary).length} 节</span></div>
    {sections.length?<NavigationContents key={`${bookId}:${activeGroup}`} groups={groups} grouped={grouped} currentChapter={currentChapter} onSelect={onSelect}/>:<p className="book-nav-empty">暂无正文章节</p>}
  </nav>;
}
