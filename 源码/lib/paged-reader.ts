import type {ReaderBook} from './sample-book';

/** Persist source positions, never screen/page numbers: offsets are UTF-16. */
export type PagedPosition={chapter:number;paragraph:number;offset:number};
export type PagedSelection={start:PagedPosition;end:PagedPosition;text:string};
export type PagedSelectionRect={left:number;top:number;right:number;bottom:number;width:number;height:number};
export type PagedSelectionMeta={rect?:PagedSelectionRect;crossPage:boolean;phase:'complete'|'extending'|'cleared'};
export type PageFragment={chapter:number;paragraph:number;start:number;end:number;text:string;isStart:boolean;isEnd:boolean};
export type PageInfo={page:number;pageCount:number};

export function pagedTextPoint(element:HTMLElement,offset:number):{node:Node;offset:number}{
  const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);let node:Node|null,last:Node=element,remaining=Math.max(0,offset);
  while((node=walker.nextNode())){last=node;const length=node.textContent?.length||0;if(remaining<=length)return {node,offset:remaining};remaining-=length;}
  return {node:last,offset:last.nodeType===Node.TEXT_NODE?(last.textContent?.length||0):0};
}
export function pagedRangeText(book:ReaderBook,range:Pick<PagedSelection,'start'|'end'>):string{
  const {start,end}=range,parts:string[]=[];
  for(let c=start.chapter;c<=end.chapter;c++){const paragraphs=book.chapters[c]?.paragraphs||[];for(let p=c===start.chapter?start.paragraph:0;p<paragraphs.length&&(c<end.chapter||p<=end.paragraph);p++){const text=paragraphs[p];parts.push(text.slice(c===start.chapter&&p===start.paragraph?start.offset:0,c===end.chapter&&p===end.paragraph?end.offset:text.length));}}
  return parts.join('\n');
}
export function pagedSourcePoint(root:HTMLElement,node:Node,offset:number):PagedPosition|null{
  const element=(node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement)?.closest<HTMLElement>('p[data-paged-paragraph]');
  if(!element||!root.contains(element)||element.closest('[data-paged-measure]'))return null;
  const prefix=document.createRange();prefix.selectNodeContents(element);try{prefix.setEnd(node,offset);}catch{return null;}
  return {chapter:Number(element.dataset.chapter),paragraph:Number(element.dataset.paragraph),offset:Number(element.dataset.start||0)+prefix.toString().length};
}
export function capturePagedSelection(root:HTMLElement,book:ReaderBook):PagedSelection|null{
  const selection=window.getSelection();if(!selection?.rangeCount||selection.isCollapsed)return null;const range=selection.getRangeAt(0);
  const start=pagedSourcePoint(root,range.startContainer,range.startOffset),end=pagedSourcePoint(root,range.endContainer,range.endOffset);
  if(!start||!end)return null;const text=pagedRangeText(book,{start,end});return text.trim()?{start,end,text}:null;
}

/** Only dismiss a selection owned by the page. Clearing an editor caret makes Android hide the IME. */
export function clearPaperSelection(root: HTMLElement | null) {
  if (!root) return;
  const doc = root.ownerDocument;
  const active = doc.activeElement;
  if (active?.matches('input, textarea') || (active instanceof HTMLElement && active.isContentEditable)) return;
  const selection = doc.getSelection();
  if (selection && !selection.isCollapsed && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
    selection.removeAllRanges();
  }
}

/** Release the browser's selection handles while the reader keeps the original range. */
export function hidePagedNativeSelection(
  root: HTMLElement | null,
  book: ReaderBook,
  onCapture: (value: PagedSelection, rect?: PagedSelectionRect) => void,
) {
  const selection = window.getSelection();
  if (!root || !selection?.rangeCount || selection.isCollapsed ||
    (!root.contains(selection.anchorNode) && !root.contains(selection.focusNode))) return null;
  const value = capturePagedSelection(root, book);
  const rect = value ? selection.getRangeAt(0).getBoundingClientRect() : undefined;
  selection.removeAllRanges();
  if (value) onCapture(value, rect);
  return value;
}
/** A cross-page range is assembled from source positions, even when its first page is unmounted. */
export function extendPagedSelection(book:ReaderBook,seed:PagedSelection,target:PagedPosition|PagedSelection):PagedSelection{
  const first='start' in target?target.start:target,last='end' in target?target.end:target;
  const start=comparePagedPosition(first,seed.start)<0?first:seed.start,end=comparePagedPosition(last,seed.end)>0?last:seed.end;
  return {start:{...start},end:{...end},text:pagedRangeText(book,{start,end})};
}
/** Current-page DOM ranges are only presentation; the persisted selection remains in source coordinates. */
export function visiblePagedRanges(root:HTMLElement,selection:PagedSelection):Range[]{
  const ranges:Range[]=[];
  for(const p of root.querySelectorAll<HTMLElement>('p[data-paged-paragraph]')){
    const chapter=Number(p.dataset.chapter),paragraph=Number(p.dataset.paragraph),first=Number(p.dataset.start||0),last=Number(p.dataset.end||0);
    const begin={chapter,paragraph,offset:first},finish={chapter,paragraph,offset:last};
    if(comparePagedPosition(finish,selection.start)<=0||comparePagedPosition(begin,selection.end)>=0)continue;
    const start=chapter===selection.start.chapter&&paragraph===selection.start.paragraph?Math.max(first,selection.start.offset):first;
    const end=chapter===selection.end.chapter&&paragraph===selection.end.paragraph?Math.min(last,selection.end.offset):last;
    if(end<=start)continue;const a=pagedTextPoint(p,start-first),b=pagedTextPoint(p,end-first),range=document.createRange();range.setStart(a.node,a.offset);range.setEnd(b.node,b.offset);ranges.push(range);
  }
  return ranges;
}
export function comparePagedPosition(a:PagedPosition,b:PagedPosition){return a.chapter-b.chapter||a.paragraph-b.paragraph||a.offset-b.offset;}
export function fragmentContains(fragment:PageFragment,point:PagedPosition){return fragment.chapter===point.chapter&&fragment.paragraph===point.paragraph&&point.offset>=fragment.start&&(point.offset<fragment.end||fragment.isEnd&&point.offset===fragment.end);}
/** Include the whole Unicode scalar when a DOM boundary lands inside a surrogate pair. */
export function safePagedOffset(text:string,offset:number){const value=Math.max(0,Math.min(text.length,offset));return value>0&&value<text.length&&/[\uD800-\uDBFF]/.test(text[value-1])&&/[\uDC00-\uDFFF]/.test(text[value])?value-1:value;}
