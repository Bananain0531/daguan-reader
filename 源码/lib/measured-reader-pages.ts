import {pagedTextPoint, safePagedOffset, type PageFragment, type PagedPosition} from './paged-reader';
import type {ReaderBook} from './sample-book';

type Decoration = {kind:'heading'} | {kind:'before'; paragraph:number; child?:number};
type MeasuredParagraph = {
  kind:'paragraph'; element:HTMLElement; paragraph:number; text:string;
  first:number; last:number; boundaries:Map<number, number>;
};
type PagePart = Decoration | {kind:'paragraph'; fragment:PageFragment};
type Paper = {parts:PagePart[]; start:PagedPosition; end:PagedPosition};
export type MeasuredPages = {
  bookId:string; chapter:number; length:number;
  getPage(index:number):Paper | undefined;
  locate(point:PagedPosition):number;
};

/** Index CSS columns by block. Resolve character offsets only for the page being read. */
export function measureReaderPages(host:HTMLElement, book:ReaderBook, chapter:number, width:number):MeasuredPages {
  const origin = host.getBoundingClientRect().left;
  const column = (x:number, left=origin) => Math.max(0, Math.floor((x-left+0.5)/width));
  const source = book.chapters[chapter]?.paragraphs || [];
  const columns:Array<Array<Decoration | MeasuredParagraph>> = [[]];
  const paragraphs:MeasuredParagraph[] = [];
  const cached = new Map<number, Paper>();
  function append(index:number, part:Decoration | MeasuredParagraph) {
    while(columns.length <= index) columns.push([]);
    columns[index].push(part);
  }
  function columnAt(p:MeasuredParagraph, offset:number) {
    const pos = Math.min(offset,p.text.length-1);
    const range = document.createRange();
    const child = p.element.firstChild;
    if(child?.nodeType === Node.TEXT_NODE && child === p.element.lastChild) {
      range.setStart(child,pos);
      range.setEnd(child,pos+1);
    } else {
      const from = pagedTextPoint(p.element,pos), to = pagedTextPoint(p.element,pos+1);
      range.setStart(from.node,from.offset);
      range.setEnd(to.node,to.offset);
    }
    const rects = range.getClientRects();
    const rect = Array.from(rects).find(r=>r.width>0 && r.height>0) || rects[0] || p.element.getBoundingClientRect();
    // The entire reader may have moved since the block index was created.
    return column(rect.left,host.getBoundingClientRect().left);
  }
  for(const node of Array.from(host.children) as HTMLElement[]) {
    if(node.dataset.pagedExtra === 'heading') {
      append(column(node.getBoundingClientRect().left),{kind:'heading'});
      continue;
    }
    const paragraph = Number(node.dataset.paragraph);
    if(node.dataset.pagedExtra === 'before') {
      const children = Array.from(node.children);
      if(children.length>1) {
        children.forEach((child,index)=>append(column(child.getBoundingClientRect().left),{kind:'before',paragraph,child:index}));
      } else if(children.length || node.textContent?.trim()) {
        append(column((children[0] || node).getBoundingClientRect().left),{kind:'before',paragraph});
      }
      continue;
    }
    const rects = node.getClientRects();
    const first = column(rects[0]?.left ?? origin);
    const last = column(rects[rects.length-1]?.left ?? origin);
    const p:MeasuredParagraph = {kind:'paragraph',element:node,paragraph,text:source[paragraph] || '',first,last,boundaries:new Map()};
    if(first!==last && p.text.length) {
      // A block's final fragment may consist only of its trailing margin.
      p.first = columnAt(p,0);
      p.last = columnAt(p,p.text.length-1);
    }
    paragraphs[paragraph] = p;
    for(let page=p.first;page<=p.last;page++) append(page,p);
  }

  function boundary(p:MeasuredParagraph, page:number) {
    if(page<=p.first) return 0;
    if(page>p.last) return p.text.length;
    const known = p.boundaries.get(page);
    if(known!==undefined) return known;
    let low = p.boundaries.get(page-1) ?? 0;
    let high = p.boundaries.get(page+1) ?? p.text.length;
    while(low<high) {
      const mid = Math.floor((low+high)/2);
      if(columnAt(p,mid)<page) low=mid+1;
      else high=mid;
    }
    const offset = safePagedOffset(p.text,low);
    p.boundaries.set(page,offset);
    return offset;
  }
  function getPage(index:number) {
    if(!columns[index]) return;
    let paper = cached.get(index);
    if(paper) return paper;
    const parts:PagePart[] = [];
    let start:PagedPosition|undefined, end:PagedPosition|undefined;
    for(const part of columns[index]) {
      if(part.kind !== 'paragraph') {parts.push(part);continue;}
      const a = boundary(part,index), b = boundary(part,index+1);
      const {text,paragraph} = part;
      parts.push({kind:'paragraph',fragment:{chapter,paragraph,start:a,end:b,text:text.slice(a,b),isStart:a===0,isEnd:b===text.length}});
      start ??= {chapter,paragraph,offset:a};
      end = {chapter,paragraph,offset:b};
    }
    if(!start) {
      const next = paragraphs.find(p=>p.first>index);
      const last = paragraphs.at(-1);
      start = next ? {chapter,paragraph:next.paragraph,offset:0}
        : {chapter,paragraph:last?.paragraph ?? 0,offset:last?.text.length ?? 0};
    }
    paper={parts,start,end:end ?? start};
    cached.set(index,paper);
    return paper;
  }
  return {bookId:book.id,chapter,length:columns.length,getPage,locate(point) {
    const p = paragraphs[point.paragraph];
    if(!p) return point.paragraph<=0 ? 0 : columns.length-1;
    if(point.offset<=0 || p.first===p.last) return p.first;
    if(point.offset>=p.text.length) return p.last;
    return columnAt(p,point.offset);
  }};
}
