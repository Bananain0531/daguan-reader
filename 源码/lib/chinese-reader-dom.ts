import type {ReaderBook} from './sample-book';
import {chineseRangeText, textAnnotationColor, type ChineseAnnotation, type ChinesePosition, type ChineseRange} from './chinese-types';

/** Text offsets use UTF-16, matching DOM Range and String.slice. */
export function captureChineseSelection(root:HTMLElement,book:ReaderBook):ChineseRange|null {
  const selection=window.getSelection();
  if(!selection?.rangeCount||selection.isCollapsed)return null;
  const range=selection.getRangeAt(0);
  const point=(node:Node,offset:number):ChinesePosition|null=>{
    const p=(node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement)?.closest<HTMLElement>('p[data-zh-paragraph]');
    if(!p||!root.contains(p))return null;
    const prefix=document.createRange();prefix.selectNodeContents(p);prefix.setEnd(node,offset);
    return {chapter:Number(p.dataset.zhChapter),paragraph:Number(p.dataset.zhParagraph),offset:prefix.toString().length};
  };
  const start=point(range.startContainer,range.startOffset),end=point(range.endContainer,range.endOffset);
  if(!start||!end)return null;
  const text=chineseRangeText(book,{start,end});
  return text.trim()&&text.length<=12000?{start,end,text}:null;
}

export function textNodePoint(element:HTMLElement,offset:number):{node:Node;offset:number} {
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);let remaining=offset,node:Node|null,last:Node=element;
  while((node=walker.nextNode())){last=node;const length=node.textContent?.length||0;if(remaining<=length)return {node,offset:remaining};remaining-=length;}
  return {node:last,offset:last.nodeType===Node.TEXT_NODE?(last.textContent?.length||0):0};
}

export function locateChinesePosition(scroller:HTMLElement,position:ChinesePosition) {
  if(position.paragraph===0&&position.offset===0){scroller.scrollTo({top:0,behavior:'instant'});return;}
  const p=scroller.querySelector<HTMLElement>(`p[data-zh-chapter="${position.chapter}"][data-zh-paragraph="${position.paragraph}"]`);
  if(!p)return;
  const point=textNodePoint(p,position.offset),range=document.createRange();range.setStart(point.node,point.offset);range.collapse(true);
  const rect=range.getBoundingClientRect(),fallback=p.getBoundingClientRect(),host=scroller.getBoundingClientRect();
  scroller.scrollTo({top:Math.max(0,scroller.scrollTop+(rect.height?rect.top:fallback.top)-host.top-34),behavior:'instant'});
}

export function visibleChinesePosition(scroller:HTMLElement,chapter:number):ChinesePosition {
  const host=scroller.getBoundingClientRect(),paragraphs=[...scroller.querySelectorAll<HTMLElement>('p[data-zh-paragraph]')];
  const p=paragraphs.find(element=>element.getBoundingClientRect().bottom>host.top+35)||paragraphs.at(-1);
  if(!p)return {chapter,paragraph:0,offset:0};
  const text=p.textContent||'',paragraph=Number(p.dataset.zhParagraph),rect=p.getBoundingClientRect();
  // Find the first visible character by line geometry; no pixel value is persisted.
  let low=0,high=text.length;
  while(low<high){const mid=Math.floor((low+high)/2),point=textNodePoint(p,mid),range=document.createRange();range.setStart(point.node,point.offset);range.collapse(true);const r=range.getBoundingClientRect();if(r.height&&r.top<host.top+33)low=mid+1;else high=mid;}
  return {chapter,paragraph,offset:rect.top>=host.top+33?0:low};
}

/** The AI read boundary ends at the last visible text, while resume stays at the top. */
export function visibleChineseEnd(scroller:HTMLElement,chapter:number):ChinesePosition {
  const bottom=scroller.getBoundingClientRect().bottom-16;
  const paragraphs=[...scroller.querySelectorAll<HTMLElement>('p[data-zh-paragraph]')];
  const p=paragraphs.filter(element=>element.getBoundingClientRect().top<bottom).at(-1)||paragraphs[0];
  if(!p)return {chapter,paragraph:0,offset:0};
  const text=p.textContent||'',paragraph=Number(p.dataset.zhParagraph);
  if(p.getBoundingClientRect().bottom<=bottom)return {chapter,paragraph,offset:text.length};
  let low=0,high=text.length;
  while(low<high){const mid=Math.ceil((low+high)/2),point=textNodePoint(p,mid),range=document.createRange();range.setStart(point.node,point.offset);range.collapse(true);const rect=range.getBoundingClientRect();if(rect.height&&rect.bottom<=bottom)low=mid;else high=mid-1;}
  if(low>0&&/[\uD800-\uDBFF]/.test(text[low-1]))low--;
  return {chapter,paragraph,offset:low};
}

export type ChineseTextPiece={text:string;start:number;annotations:ChineseAnnotation[]};
export function chineseTextPieces(text:string,chapter:number,paragraph:number,annotations:ChineseAnnotation[],revision:string):ChineseTextPiece[]{
  const marks=annotations.flatMap(annotation=>{
    const range=annotation.range;
    if(!range||annotation.contentRevision!==revision||chapter<range.start.chapter||chapter>range.end.chapter||chapter===range.start.chapter&&paragraph<range.start.paragraph||chapter===range.end.chapter&&paragraph>range.end.paragraph)return [];
    const start=chapter===range.start.chapter&&paragraph===range.start.paragraph?range.start.offset:0;
    const end=chapter===range.end.chapter&&paragraph===range.end.paragraph?range.end.offset:text.length;
    return end>start?[{start,end,annotation}]:[];
  });
  const boundaries=[...new Set([0,text.length,...marks.flatMap(mark=>[mark.start,mark.end])])].sort((a,b)=>a-b);
  return boundaries.slice(0,-1).map((start,i)=>({text:text.slice(start,boundaries[i+1]),start,annotations:marks.filter(mark=>mark.start<=start&&mark.end>=boundaries[i+1]).map(mark=>mark.annotation)}));
}

export function exportChineseNotes(book:ReaderBook,annotations:ChineseAnnotation[]) {
  return `# ${book.title}\n\n${book.author?`作者：${book.author}\n\n`:''}`+annotations.map(annotation=>{
    const point=annotation.range?.start||annotation.position!;
    const chapter=book.chapters[point.chapter]?.title||'原文位置需核对';
    const quote=annotation.range?.text.split('\n').map(line=>`> ${line}`).join('\n')||'';
    const color=textAnnotationColor(annotation);
    return `## ${chapter} · 第 ${point.paragraph+1} 段\n\n类型：${annotation.kind==='bookmark'?'书签':annotation.kind==='note'?'批注':'高亮'} · 颜色：${color?{yellow:'黄',green:'绿',blue:'蓝',pink:'粉'}[color]:'无颜色'}\n\n${quote}${quote?'\n\n':''}${annotation.note||''}\n`;
  }).join('\n---\n\n');
}
