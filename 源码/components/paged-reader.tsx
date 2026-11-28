"use client";
import {forwardRef,useCallback,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode,type Ref,type MouseEvent as ReactMouseEvent,type PointerEvent as ReactPointerEvent} from 'react';
import {ChevronLeft,ChevronRight,List,TextSelect} from 'lucide-react';
import type {ReaderBook} from '@/lib/sample-book';
import {clearPaperSelection,capturePagedSelection,extendPagedSelection,comparePagedPosition,hidePagedNativeSelection,pagedSourcePoint,safePagedOffset,visiblePagedRanges,type PagedPosition,type PagedSelection,type PagedSelectionMeta,type PagedSelectionRect,type PageFragment,type PageInfo} from '@/lib/paged-reader';
import {measureReaderPages,type MeasuredPages} from '@/lib/measured-reader-pages';
import {activeLocalWorkspace} from '@/lib/local-data/database';
import {useReaderHorizontalPosition,type ReaderHorizontalMode} from './use-reader-horizontal-position';
import ReaderHorizontalControls from './reader-horizontal-controls';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from './ui/sheet';
import './paged-reader.css';
export type {PagedPosition,PagedSelection,PagedSelectionMeta,PagedSelectionRect,PageFragment,PageInfo} from '@/lib/paged-reader';
export type PagedReaderHandle={goTo:(point:PagedPosition)=>void;turnPage:(delta:number)=>void;getPosition:()=>PagedPosition;getVisibleEnd:()=>PagedPosition;captureSelection:()=>PagedSelection|null;hideNativeSelection:()=>PagedSelection|null;getPageInfo:()=>PageInfo;dismissSelection:()=>boolean;toggleRangeExtension:(selection?:PagedSelection)=>void};
export type PagedReaderProps={
  book:ReaderBook;chapter:number;position?:PagedPosition;location?:{point:PagedPosition;nonce:number}|null;
  renderParagraph:(fragment:PageFragment)=>ReactNode;renderMeasurementParagraph?:(fragment:PageFragment)=>ReactNode;renderHeading?:()=>ReactNode;renderBeforeParagraph?:(paragraph:number)=>ReactNode;
  onPositionChange?:(start:PagedPosition,end:PagedPosition,info:PageInfo,visibleStart:PagedPosition)=>void;onPageChange?:(info:PageInfo)=>void;onSelection?:(range:PagedSelection|null,meta?:PagedSelectionMeta)=>void;
  onChapterChange?:(chapter:number,edge:'start'|'end')=>void;hasPreviousChapter?:boolean;hasNextChapter?:boolean;
  contentClassName?:string;contentStyle?:CSSProperties;className?:string;style?:CSSProperties;indent?:boolean;maxWidth?:number;paddingX?:number;ariaLabel?:string;
  mobile?:boolean;immersive?:boolean;showHorizontal?:boolean;externalSelectionControls?:boolean;onOpenContents?:()=>void;progressText?:string;
  viewportRef?:Ref<HTMLDivElement>;contentRef?:Ref<HTMLDivElement>;horizontalMode?:ReaderHorizontalMode;horizontalOwner?:string;persistViewState?:boolean;
};
type PageSlide = {direction: 1|-1; outgoing: HTMLElement; animations: Animation[]};
const assignRef=<T,>(ref:Ref<T>|undefined,value:T|null)=>{if(typeof ref==='function')ref(value);else if(ref)(ref as {current:T|null}).current=value;};
const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity:'word'}) : null;
function wordAt(text:string,offset:number){
  const part=wordSegmenter?.segment(text).containing(offset);
  if(part)return {word:part.segment,index:part.index};
  for(const match of text.matchAll(/\p{Script=Han}|[\p{Script=Latin}\p{M}\p{N}'’-]+|[^\s]/gu)){
    const {index}=match;if(index===undefined||index>offset)break;
    if(index+match[0].length>offset)return {word:match[0],index};
  }
  return null;
}

const PagedReader=forwardRef<PagedReaderHandle,PagedReaderProps>(function PagedReader(props,ref){
  const {book,chapter,contentClassName='',contentStyle={},className='',style,indent=false,maxWidth=860,ariaLabel='书籍正文'}=props;
  const viewport=useRef<HTMLDivElement|null>(null),stack=useRef<HTMLDivElement|null>(null),measure=useRef<HTMLDivElement|null>(null),latest=useRef(props);latest.current=props;
  const [size,setSize]=useState({width:0,height:0}),[papers,setPapers]=useState<MeasuredPages|null>(null),[page,setPage]=useState(0);
  const [extending,setExtending]=useState(false),[awaitingStart,setAwaitingStart]=useState(false),[paint,setPaint]=useState<PagedSelection|null>(null),[selectionRects,setSelectionRects]=useState<Array<{left:number;top:number;width:number;height:number}>>([]);
  const papersRef=useRef(papers),pageRef=useRef(0),anchor=useRef<PagedPosition>(props.position||{chapter,paragraph:0,offset:0}),endRef=useRef(anchor.current);
  const selectedRef=useRef<PagedSelection|null>(null),extension=useRef<PagedSelection|null>(null),pending=useRef<PagedPosition|null>(null),lastIdentity=useRef(''),lastBook=useRef('');
  const armed=useRef(false),pointerStart=useRef<{x:number;y:number}|null>(null),suppressClick=useRef(false);papersRef.current=papers;
  const phone=!!props.mobile;
  const edgePress=useRef<{x:number;y:number;direction:-1|1}|null>(null);
  const slideOverlay=useRef<HTMLDivElement>(null);
  const selectionLayer=useRef<HTMLDivElement>(null);
  const pageSlide=useRef<PageSlide|null>(null);
  const stopPageSlide=useCallback(()=>{
    const slide=pageSlide.current;
    pageSlide.current=null;
    for(const animation of slide?.animations||[])animation.cancel();
    slide?.outgoing.remove();
    viewport.current?.removeAttribute('data-page-sliding');
  },[]);
  const preparePageSlide=useCallback((delta:number)=>{
    stopPageSlide();
    const host=viewport.current,overlay=slideOverlay.current;
    const paper=stack.current?.querySelector<HTMLElement>('.paged-reader-paper');
    if(!latest.current.mobile||!host||!overlay||!paper?.animate||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const pageRect=paper.getBoundingClientRect(),hostRect=host.getBoundingClientRect();
    const outgoing=paper.cloneNode(true) as HTMLElement;
    outgoing.removeAttribute('data-reader-page');
    Object.assign(outgoing.style,{
      position:'absolute',margin:'0',transform:'none',
      width:pageRect.width+'px',height:pageRect.height+'px',
      left:pageRect.left-hostRect.left+'px',top:pageRect.top-hostRect.top+'px',
    });
    overlay.appendChild(outgoing);
    pageSlide.current={direction:delta>0?1:-1,outgoing,animations:[]};
  },[stopPageSlide]);
  useLayoutEffect(()=>stopPageSlide,[stopPageSlide]);
  const [jumpOpen,setJumpOpen]=useState(false),[jumpPage,setJumpPage]=useState(1);
  const [hasTouchEndpoint,setHasTouchEndpoint]=useState(false);
  const touchEndpoint=useRef<{range:PagedSelection;rect?:PagedSelectionRect}|null>(null);
  const touchGesture=useRef<{id:number;x:number;y:number;timer:ReturnType<typeof setTimeout>;time:number;start:PagedSelection|null;moved:boolean;multiple:boolean;nativeSelection:boolean}|null>(null);
  const touchInput=useRef(false),touchTurnedPage=useRef(false);
  const mobile=phone||size.width<=700,stackX=mobile?8:16,stackY=mobile?8:12;
  const paperWidth=Math.max(1,Math.min(maxWidth,size.width-stackX*2)),paperHeight=Math.max(1,size.height-stackY*2);
  const padX=Math.min(props.paddingX??(mobile?18:36),Math.max(0,(paperWidth-100)/2)),padY=Math.min(mobile?20:28,Math.max(0,(paperHeight-80)/2));
  const bodyWidth=Math.max(1,paperWidth-padX*2-2),bodyHeight=Math.max(1,paperHeight-padY*2-2);
  const horizontal=useReaderHorizontalPosition({mode:props.horizontalMode||(ariaLabel.includes('中文')?'chinese':'english'),owner:props.horizontalOwner||activeLocalWorkspace(),viewportWidth:size.width,contentWidth:paperWidth,inset:4,persist:props.persistViewState});
  const typography=JSON.stringify(contentStyle),paragraphs=book.chapters[chapter]?.paragraphs||[];
  const bodyStyle:CSSProperties={...contentStyle,width:'100%',maxWidth:'none',height:'100%',padding:0,margin:0,boxSizing:'border-box'};
  const publish=useCallback((index:number,preserved?:PagedPosition)=>{
    const list=papersRef.current;if(!list||list.bookId!==latest.current.book.id||list.chapter!==latest.current.chapter)return;
    const next=Math.max(0,Math.min(list.length-1,index)),paper=list.getPage(next);if(!paper)return;
    pageRef.current=next;setPage(next);anchor.current=preserved||paper.start;endRef.current=paper.end;
    const info={page:next,pageCount:list.length};latest.current.onPositionChange?.(anchor.current,paper.end,info,paper.start);latest.current.onPageChange?.(info);
  },[]);
  const goPage=useCallback((index:number,preserved?:PagedPosition)=>{
    if(index!==pageRef.current){
      if(touchEndpoint.current){touchEndpoint.current=null;setHasTouchEndpoint(false);setPaint(extension.current);}
      clearPaperSelection(stack.current);
    }
    // Only the current paper is mounted. Page changes never depend on scrolling or old DOM nodes.
    publish(index,preserved);
  },[publish]);
  const goTo=useCallback((point:PagedPosition)=>{
    const list=papersRef.current;
    if(point.chapter!==latest.current.chapter||!list||list.bookId!==latest.current.book.id||list.chapter!==point.chapter){pending.current=point;return;}
    goPage(list.locate(point),point);
  },[goPage]);
  const cancelExtension=useCallback(()=>{extension.current=null;touchEndpoint.current=null;touchTurnedPage.current=false;setHasTouchEndpoint(false);armed.current=false;setAwaitingStart(false);pointerStart.current=null;setExtending(false);selectedRef.current=null;setPaint(null);clearPaperSelection(stack.current);latest.current.onSelection?.(null,{crossPage:false,phase:'cleared'});},[]);
  const discardCompletedSelection=useCallback(()=>{
    if(latest.current.mobile&&!extension.current&&!armed.current)cancelExtension();
  },[cancelExtension]);
  const turnPage=useCallback((delta:number)=>{
    if(touchEndpoint.current){touchEndpoint.current=null;setHasTouchEndpoint(false);setPaint(extension.current);}
    const next=pageRef.current+delta,list=papersRef.current;if(!list)return;
    if(next<0||next>=list.length){
      const {chapter,book,hasPreviousChapter,hasNextChapter,onChapterChange}=latest.current;
      const previous=next<0;
      if(!onChapterChange||!(previous?(hasPreviousChapter??chapter>0):(hasNextChapter??chapter+1<book.chapters.length)))return;
      discardCompletedSelection();
      preparePageSlide(delta);
      touchTurnedPage.current=true;
      clearPaperSelection(stack.current);
      onChapterChange(previous?chapter-1:chapter+1,previous?'end':'start');
      return;
    }
    if(next!==pageRef.current){
      discardCompletedSelection();
      preparePageSlide(delta);
      touchTurnedPage.current=true;
    }
    goPage(next);
  },[goPage,preparePageSlide,discardCompletedSelection]);
  const rectValue=(rect:DOMRect|DOMRectReadOnly):PagedSelectionRect=>({left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height});
  const domSelectionRect=():PagedSelectionRect|undefined=>{
    const selection=window.getSelection(),host=stack.current;if(!selection?.rangeCount||!host)return;
    const range=selection.getRangeAt(0);if(!host.contains(range.startContainer)||!host.contains(range.endContainer))return;
    const rect=range.getBoundingClientRect();return rect.height?rectValue(rect):undefined;
  };
  const capture=useCallback((clearIfEmpty=false)=>{
    // The absence of a DOM selection after a page was unmounted must not erase the stored start.
    if(extension.current||armed.current)return selectedRef.current;
    const range=stack.current?capturePagedSelection(stack.current,latest.current.book):null;
    if(!range&&!clearIfEmpty&&selectedRef.current)return selectedRef.current;
    selectedRef.current=range;setPaint(null);
    latest.current.onSelection?.(range,{rect:domSelectionRect(),crossPage:false,phase:range?'complete':'cleared'});return range;
  },[]);

  useLayoutEffect(()=>{
    const host=viewport.current;if(!host)return;
    const resize=()=>{const next={width:host.clientWidth,height:host.clientHeight};setSize(old=>old.width===next.width&&old.height===next.height?old:next);};
    resize();const observer=new ResizeObserver(resize);observer.observe(host);return()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    if(!measure.current||!size.width||!size.height||bodyWidth<30||bodyHeight<20)return;
    const identity=book.id+':'+chapter;
    if(lastIdentity.current!==identity){
      lastIdentity.current=identity;
      anchor.current=props.location?.point.chapter===chapter?props.location.point:props.position?.chapter===chapter?props.position:{chapter,paragraph:0,offset:0};
      if(lastBook.current!==book.id){lastBook.current=book.id;selectedRef.current=null;extension.current=null;touchEndpoint.current=null;touchTurnedPage.current=false;setHasTouchEndpoint(false);armed.current=false;setAwaitingStart(false);setExtending(false);setPaint(null);latest.current.onSelection?.(null,{crossPage:false,phase:'cleared'});}
    }
    pending.current=anchor.current;
    setPapers(measureReaderPages(measure.current,book,chapter,bodyWidth));
  },[book,chapter,size.width,size.height,bodyWidth,bodyHeight,typography,contentClassName,indent,goTo]);
  useLayoutEffect(()=>{if(!papers)return;papersRef.current=papers;const point=pending.current||anchor.current;pending.current=null;goTo(point);},[papers,goTo]);
  useLayoutEffect(()=>{const point=props.location?.point;if(!point||point.chapter!==chapter)return;pending.current=point;goTo(point);},[props.location?.nonce,props.location?.point,chapter,goTo]);
  useEffect(()=>{
    const host=measure.current;
    if(!host || bodyWidth<30 || bodyHeight<20)return;
    let frame=0;
    const schedule=()=>{
      if(frame)return;
      frame=requestAnimationFrame(()=>{
        frame=0;
        pending.current=anchor.current;
        setPapers(measureReaderPages(host,book,chapter,bodyWidth));
      });
    };
    document.fonts?.addEventListener('loadingdone',schedule);
    host.addEventListener('load',schedule,true);
    for(const image of host.querySelectorAll('img'))image.loading='eager';
    return ()=>{
      cancelAnimationFrame(frame);
      document.fonts?.removeEventListener('loadingdone',schedule);
      host.removeEventListener('load',schedule,true);
    };
  },[bodyWidth,bodyHeight,book,chapter]);
  function renderParagraph(fragment:PageFragment,measurement=false){return <p key={fragment.paragraph+':'+fragment.start} data-paged-paragraph="" data-chapter={fragment.chapter} data-paragraph={fragment.paragraph} data-zh-chapter={fragment.chapter} data-zh-paragraph={fragment.paragraph} data-start={fragment.start} data-end={fragment.end} data-continuation={!fragment.isStart} data-continuing={!fragment.isEnd} style={{textIndent:indent&&fragment.isStart?'2em':'0',marginBottom:fragment.isEnd?'.95em':0}}>{measurement?(latest.current.renderMeasurementParagraph?.(fragment)??fragment.text):latest.current.renderParagraph(fragment)}{fragment.text.length===0?<br/>:null}</p>;}
  const measurement=useMemo(()=>{
    // A 1px preliminary column would lay out an entire chapter before the real viewport is known.
    if(bodyWidth<30 || bodyHeight<20)return null;
    return <div className="paged-reader-measure" data-paged-measure="" aria-hidden="true"><div ref={measure} className={'paged-reader-content '+contentClassName} style={{...bodyStyle,width:bodyWidth,height:bodyHeight,columnWidth:bodyWidth,columnCount:'auto',columnGap:0,columnFill:'auto'}}>{props.renderHeading&&<div data-paged-extra="heading" className="paged-reader-extra paged-reader-heading">{props.renderHeading()}</div>}{paragraphs.map((text,paragraph)=><FragmentParts key={paragraph} before={props.renderBeforeParagraph?.(paragraph)} paragraph={paragraph}>{renderParagraph({chapter,paragraph,start:0,end:text.length,text,isStart:true,isEnd:true},true)}</FragmentParts>)}{props.renderBeforeParagraph&&<div data-paged-extra="before" data-paragraph={paragraphs.length} className="paged-reader-extra paged-reader-before">{props.renderBeforeParagraph(paragraphs.length)}</div>}</div></div>;
  },[book,chapter,bodyWidth,bodyHeight,typography,contentClassName,indent,props.renderHeading,props.renderBeforeParagraph,props.renderMeasurementParagraph]);
  const paperElement=useMemo(()=>{
    if(!papers||papers.bookId!==book.id||papers.chapter!==chapter)return null;
    const paper=papers.getPage(page);if(!paper)return null;
    return <section className="paged-reader-paper" style={{padding:`${padY}px ${padX}px`,transform:`translateX(${horizontal.offsetX}px)`}} data-reader-page={page} aria-label={`第 ${page+1} 页`} key={book.id+':'+chapter+':'+page}><div className={'paged-reader-content '+contentClassName} style={bodyStyle}>{paper.parts.map(part=>part.kind==='paragraph'?renderParagraph(part.fragment):part.kind==='heading'?<div key="heading" className="paged-reader-extra paged-reader-heading">{props.renderHeading?.()}</div>:<div key={'before:'+part.paragraph+':'+(part.child??'all')} className="paged-reader-extra" ref={node=>{if(node&&part.child!==undefined)[...node.children].forEach((child,index)=>{(child as HTMLElement).style.display=index===part.child?'':'none';});}}>{props.renderBeforeParagraph?.(part.paragraph)}</div>)}</div></section>;
  },[papers,page,horizontal.offsetX,book.id,chapter,typography,contentClassName,padX,padY,indent,props.renderParagraph,props.renderHeading,props.renderBeforeParagraph]);
  useLayoutEffect(()=>{
    const root=stack.current,host=viewport.current;if(!paint||!root||!host){setSelectionRects([]);return;}
    const box=host.getBoundingClientRect();
    const rects=visiblePagedRanges(root,paint).flatMap(range=>[...range.getClientRects()]).filter(rect=>rect.width>0&&rect.height>0).map(rect=>({left:Math.max(0,rect.left-box.left),top:Math.max(0,rect.top-box.top),width:Math.min(rect.right,box.right)-Math.max(rect.left,box.left),height:Math.min(rect.bottom,box.bottom)-Math.max(rect.top,box.top)})).filter(rect=>rect.width>0&&rect.height>0);
    // Nested spans can report identical rectangles. Paint each physical text box once.
    const unique=[...new Map(rects.map(rect=>[Object.values(rect).map(value=>Math.round(value*10)).join(':'),rect])).values()];setSelectionRects(unique);
  },[paint,paperElement,size.width,size.height]);
  useLayoutEffect(()=>{
    const slide=pageSlide.current,host=viewport.current;
    const incoming=stack.current?.querySelector<HTMLElement>('.paged-reader-paper');
    if(!slide||slide.animations.length||!host||!incoming)return;
    const distance=host.clientWidth*slide.direction;
    const timing={duration:210,easing:'cubic-bezier(.22,.7,.36,1)'};
    host.dataset.pageSliding=slide.direction>0?'next':'previous';
    const enter=[{translate:distance+'px 0'},{translate:'0 0'}];
    slide.animations=[
      slide.outgoing.animate([{translate:'0 0'},{translate:-distance+'px 0'}],timing),
      incoming.animate(enter,timing),
    ];
    if(selectionLayer.current)slide.animations.push(selectionLayer.current.animate(enter,timing));
    void Promise.allSettled(slide.animations.map(animation=>animation.finished)).then(()=>{
      if(pageSlide.current===slide)stopPageSlide();
    });
  },[paperElement,stopPageSlide]);
  const endpointAt=(x:number,y:number):{point:PagedPosition;rect?:PagedSelectionRect}|null=>{
    const root=stack.current;if(!root)return null;
    const doc=document as Document&{caretPositionFromPoint?:(x:number,y:number)=>{offsetNode:Node;offset:number}|null;caretRangeFromPoint?:(x:number,y:number)=>Range|null};
    const caret=doc.caretPositionFromPoint?.(x,y),range=caret?null:doc.caretRangeFromPoint?.(x,y),node=caret?.offsetNode||range?.startContainer,offset=caret?.offset??range?.startOffset;
    if(!node||offset===undefined)return null;const point=pagedSourcePoint(root,node,offset);if(!point)return null;
    const text=latest.current.book.chapters[point.chapter]?.paragraphs[point.paragraph]||'';point.offset=safePagedOffset(text,point.offset);
    const rect=range?.getBoundingClientRect();return {point,rect:rect?.height?rectValue(rect):{left:x,top:y-18,right:x+1,bottom:y+4,width:1,height:22}};
  };
  const hideNativeSelection=()=>hidePagedNativeSelection(stack.current,latest.current.book,applyTouchRange);
  useImperativeHandle(ref,()=>({goTo,turnPage,getPosition:()=>anchor.current,getVisibleEnd:()=>endRef.current,captureSelection:capture,hideNativeSelection,getPageInfo:()=>({page:pageRef.current,pageCount:papersRef.current?.length || 0}),dismissSelection:()=>{
    if(!extension.current&&!armed.current&&!selectedRef.current)return false;
    cancelExtension();return true;
  },toggleRangeExtension:startExtension}),[goTo,turnPage,capture,cancelExtension]);
  function startExtension(selection?:PagedSelection){
    if(extension.current||armed.current){cancelExtension();return;}
    touchTurnedPage.current=false;
    const seed=selection||(stack.current&&capturePagedSelection(stack.current,latest.current.book))||selectedRef.current;if(!seed){armed.current=true;setAwaitingStart(true);setExtending(true);latest.current.onSelection?.(null,{crossPage:false,phase:'extending'});return;}
    const preserved={start:{...seed.start},end:{...seed.end},text:seed.text};extension.current=preserved;selectedRef.current=preserved;setExtending(true);setPaint(preserved);
    const rect=domSelectionRect();
    if(touchInput.current)clearPaperSelection(stack.current);
    latest.current.onSelection?.(preserved,{rect,crossPage:false,phase:'extending'});
  };
  const finishPointer=(event:React.MouseEvent)=>{
    if(touchInput.current)return;
    if(armed.current){
      const seed=stack.current?capturePagedSelection(stack.current,book):null;if(!seed)return;
      extension.current={start:{...seed.start},end:{...seed.end},text:seed.text};selectedRef.current=extension.current;armed.current=false;setAwaitingStart(false);setPaint(extension.current);suppressClick.current=true;
      latest.current.onSelection?.(extension.current,{rect:domSelectionRect(),crossPage:false,phase:'extending'});event.stopPropagation();return;
    }
    const seed=extension.current;
    if(!seed){if((event.target as HTMLElement).closest('p[data-paged-paragraph]'))capture(true);return;}
    if(!(event.target as HTMLElement).closest('p[data-paged-paragraph]'))return;
    const moved=pointerStart.current?Math.hypot(event.clientX-pointerStart.current.x,event.clientY-pointerStart.current.y):0;
    const local=moved>3&&stack.current?capturePagedSelection(stack.current,book):null,endpoint=endpointAt(event.clientX,event.clientY);
    if(!local&&!endpoint)return;
    const rect=local?domSelectionRect():endpoint?.rect,range=extendPagedSelection(book,seed,local||endpoint!.point);
    extension.current=null;pointerStart.current=null;suppressClick.current=true;setExtending(false);selectedRef.current=range;setPaint(range);
    // Only the local endpoint was selected in the browser. Parents receive the complete source range.
    clearPaperSelection(stack.current);event.preventDefault();event.stopPropagation();latest.current.onSelection?.(range,{rect,crossPage:true,phase:'complete'});
  };
  const finishClick=(event:React.MouseEvent)=>{
    if(suppressClick.current){suppressClick.current=false;event.preventDefault();event.stopPropagation();return;}
    // Keep word/annotation click handlers from consuming a pending endpoint.
    if((extension.current||armed.current)&&(event.target as HTMLElement).closest('p[data-paged-paragraph]')){event.preventDefault();event.stopPropagation();}
  };
  function applyTouchRange(range:PagedSelection,rect?:PagedSelectionRect){
    // The native selection handles may report more changes while the reader is still setting the start.
    if(armed.current||(extension.current&&!touchTurnedPage.current)){
      extension.current=range;selectedRef.current=range;armed.current=false;setAwaitingStart(false);setPaint(range);
      latest.current.onSelection?.(range,{rect,crossPage:false,phase:'extending'});
    }else if(extension.current){
      const combined=extendPagedSelection(latest.current.book,extension.current,range);
      touchEndpoint.current={range:combined,rect};setHasTouchEndpoint(true);setPaint(combined);
    }else{
      selectedRef.current=range;setPaint(range);
      latest.current.onSelection?.(range,{rect,crossPage:false,phase:'complete'});
    }
  }
  function confirmTouchEndpoint(){
    const candidate=touchEndpoint.current;if(!candidate)return;
    touchEndpoint.current=null;extension.current=null;touchTurnedPage.current=false;setHasTouchEndpoint(false);setExtending(false);
    selectedRef.current=candidate.range;setPaint(candidate.range);clearPaperSelection(stack.current);
    latest.current.onSelection?.(candidate.range,{rect:candidate.rect,crossPage:true,phase:'complete'});
  }
  function rangeAtTouch(x:number,y:number){
    const endpoint=endpointAt(x,y);if(!endpoint)return null;
    const {point,rect}=endpoint,text=latest.current.book.chapters[point.chapter]?.paragraphs[point.paragraph]||'';
    const offset=Math.min(point.offset,text.length-1);
    const part=wordAt(text,offset);
    if(!part?.word.trim())return null;
    const start={...point,offset:part.index},end={...point,offset:part.index+part.word.length};
    return {range:{start,end,text:part.word},rect};
  }
  function stopTouch(){
    if(touchGesture.current)clearTimeout(touchGesture.current.timer);
    touchGesture.current=null;
  }
  function startTouch(event:ReactPointerEvent<HTMLDivElement>){
    touchInput.current=phone&&event.pointerType==='touch';
    if(!touchInput.current)return;
    if(!event.isPrimary){if(touchGesture.current){clearTimeout(touchGesture.current.timer);touchGesture.current.multiple=true;}return;}
    stopTouch();stopPageSlide();suppressClick.current=false;
    if((event.target as HTMLElement).closest('button,input,textarea,select,a,[role=button]'))return;
    const {pointerId:id,clientX:x,clientY:y}=event;
    const timer=setTimeout(()=>{
      const gesture=touchGesture.current;
      if(!gesture||gesture.id!==id||gesture.moved)return;
      if(!(event.target as HTMLElement).closest('[data-paged-paragraph]'))return;
      const selected=rangeAtTouch(x,y);if(!selected)return;
      gesture.start=selected.range;suppressClick.current=true;
      if(!armed.current)applyTouchRange(selected.range,selected.rect);
    },460);
    touchGesture.current={id,x,y,timer,time:performance.now(),start:null,moved:false,multiple:false,nativeSelection:!!window.getSelection()?.toString()};
  }
  function moveTouch(event:ReactPointerEvent<HTMLDivElement>){
    const gesture=touchGesture.current;
    if(!gesture||gesture.id!==event.pointerId||Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)<10)return;
    gesture.moved=true;clearTimeout(gesture.timer);
    if(!gesture.start){if(Math.abs(event.clientX-gesture.x)>Math.abs(event.clientY-gesture.y)*1.3)event.preventDefault();return;}
    const endpoint=endpointAt(event.clientX,event.clientY);if(!endpoint)return;
    const range=extendPagedSelection(latest.current.book,gesture.start,endpoint.point);
    if(armed.current)setPaint(range);else applyTouchRange(range,endpoint.rect);
  }
  function finishTouch(event:ReactPointerEvent<HTMLDivElement>){
    const gesture=touchGesture.current;
    if(!gesture||gesture.id!==event.pointerId)return;
    stopTouch();
    if(gesture.multiple)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;
    const threshold=Math.max(44,Math.min(88,(viewport.current?.clientWidth||320)*.14));
    if(!gesture.start&&!gesture.nativeSelection&&performance.now()-gesture.time<800&&Math.abs(dx)>=threshold&&Math.abs(dx)>Math.abs(dy)*1.35){
      suppressClick.current=true;event.preventDefault();turnPage(dx<0?1:-1);return;
    }
    const local=stack.current?capturePagedSelection(stack.current,latest.current.book):null;
    if(local&&!gesture.start){suppressClick.current=true;applyTouchRange(local,domSelectionRect());return;}
    if(gesture.start){
      suppressClick.current=true;
      if(armed.current){
        const endpoint=endpointAt(event.clientX,event.clientY);
        applyTouchRange(endpoint?extendPagedSelection(latest.current.book,gesture.start,endpoint.point):gesture.start,endpoint?.rect);
      }
      return;
    }
    if(gesture.moved)return;
    if(extension.current){
      const endpoint=endpointAt(event.clientX,event.clientY);if(!endpoint)return;
      suppressClick.current=true;
      if(!touchTurnedPage.current)return;
      const range=extendPagedSelection(latest.current.book,extension.current,endpoint.point);
      if(comparePagedPosition(range.start,range.end)<0){touchEndpoint.current={range,rect:endpoint.rect};setHasTouchEndpoint(true);setPaint(range);}
    }else if(!armed.current&&selectedRef.current)cancelExtension();
  }
  useEffect(()=>{
    if(!phone)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    function selectionChanged(){
      if(!touchInput.current)return;
      clearTimeout(timer);
      timer=setTimeout(()=>{
        const range=stack.current?capturePagedSelection(stack.current,latest.current.book):null;
        if(range){suppressClick.current=true;applyTouchRange(range,domSelectionRect());}
      },140);
    }
    document.addEventListener('selectionchange',selectionChanged);
    return()=>{document.removeEventListener('selectionchange',selectionChanged);clearTimeout(timer);stopTouch();};
  },[phone,book.id]);
  const navigate=(delta:number)=>{turnPage(delta);if(!phone)viewport.current?.focus({preventScroll:true});};
  function pageEdge(event: ReactMouseEvent<HTMLDivElement>) {
    if (phone || armed.current || extension.current || window.getSelection()?.toString().trim()) return null;
    if (!(event.target instanceof Element) || event.target.closest(
      '.paged-reader-content, a, button, input, select, textarea, label, [role=button], [role=link], [role=slider], [contenteditable], mark',
    )) return null;
    if (!stack.current?.querySelector('[data-reader-page]')) return null;
    const {left, right, width} = event.currentTarget.getBoundingClientRect();
    if (event.clientX < left + width * .25) return -1;
    if (event.clientX > right - width * .25) return 1;
    return null;
  }
  function pressPageEdge(event: ReactMouseEvent<HTMLDivElement>) {
    edgePress.current = null;
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    const direction = pageEdge(event);
    if (direction) edgePress.current = {x: event.clientX, y: event.clientY, direction};
  }
  function moveOverPageEdge(event: ReactMouseEvent<HTMLDivElement>) {
    if (phone) return;
    const press = edgePress.current;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) edgePress.current = null;
    const direction = pageEdge(event);
    event.currentTarget.toggleAttribute('data-page-edge-hover', !!direction);
  }
  function clickPageEdge(event: ReactMouseEvent<HTMLDivElement>) {
    const press = edgePress.current;
    edgePress.current = null;
    if (!press || event.defaultPrevented || event.detail === 0 || pageEdge(event) !== press.direction ||
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) return;
    navigate(press.direction);
  }
  return <div className={'paged-reader '+className} data-compact={size.width<720} data-phone={phone} data-external-selection={!!props.externalSelectionControls} data-immersive={props.immersive||false} onKeyDownCapture={event=>{if(event.key==='Escape'&&(extension.current||armed.current)){event.preventDefault();event.stopPropagation();cancelExtension();}}} data-selection-phase={awaitingStart?'awaiting-start':extending?'extending':paint?'complete':'idle'} style={{...style,'--paged-paper-width':paperWidth+'px','--paged-paper-height':paperHeight+'px','--paged-content-height':bodyHeight+'px'} as CSSProperties}>
    <div ref={node=>{viewport.current=node;assignRef(props.viewportRef,node);}} className="paged-reader-viewport" tabIndex={0} aria-label="阅读翻页区域"
      onMouseDownCapture={pressPageEdge} onMouseMoveCapture={moveOverPageEdge} onMouseLeave={event=>{
        edgePress.current=null;event.currentTarget.removeAttribute('data-page-edge-hover');
      }} onClick={clickPageEdge} onKeyDown={event=>{
      if(event.key==='Escape'&&(extension.current||armed.current)){event.preventDefault();event.stopPropagation();cancelExtension();return;}
      const target=event.target as HTMLElement;if(target.closest('input,textarea,select,[contenteditable=true]'))return;
      if(['PageDown','ArrowRight'].includes(event.key)){event.preventDefault();turnPage(1);}else if(['PageUp','ArrowLeft'].includes(event.key)){event.preventDefault();turnPage(-1);}
    }}>
      <div ref={node=>{stack.current=node;assignRef(props.contentRef,node);}} className="paged-reader-stack" style={{padding:`${stackY}px ${stackX}px`}} aria-label={ariaLabel}
        onPointerDownCapture={startTouch} onPointerMoveCapture={moveTouch} onPointerUpCapture={finishTouch} onPointerCancelCapture={stopTouch}
        onContextMenu={event=>{if(phone&&touchInput.current)event.preventDefault();}}
        onMouseDownCapture={event=>{if(touchInput.current)return;suppressClick.current=false;if(extension.current||armed.current)pointerStart.current={x:event.clientX,y:event.clientY};}}
        onMouseUpCapture={finishPointer} onClickCapture={finishClick}>
        {paperElement}
      </div>
      {phone&&<div ref={slideOverlay} className="paged-reader-slide-overlay" aria-hidden="true" inert/>}
      <div ref={selectionLayer} className="paged-reader-selection-layer" aria-hidden="true">{selectionRects.map((rect,index)=><span key={index} style={rect}/>)}</div>
      {(!phone||props.showHorizontal)&&<ReaderHorizontalControls control={horizontal} className="paged-reader-horizontal-controls" style={{transform:`translateX(calc(-50% + ${horizontal.offsetX}px))`}}/>}
      {phone&&extending&&<div className="paged-reader-touch-hint" role="status"><span>{awaitingStart?'长按起始文字，可拖动扩大选区':hasTouchEndpoint?'已选终点，可重新点选':'翻页后点选或长按终点'}</span>{hasTouchEndpoint&&<button onClick={confirmTouchEndpoint}>确认选段</button>}{props.externalSelectionControls&&<button type="button" onClick={cancelExtension}>取消选段</button>}</div>}
    </div>
    <div className="paged-reader-footer">
      {phone&&<button aria-label="章节目录" onClick={props.onOpenContents}><List size={19}/></button>}
      <button aria-label="上一页" disabled={page===0&&!(props.hasPreviousChapter??chapter>0)} onMouseDown={event=>event.preventDefault()} onClick={()=>navigate(-1)}><ChevronLeft size={phone?20:15}/>{!phone&&'上一页'}</button>
      {phone?<button className="paged-reader-page-jump" aria-label="跳转本章页码" onPointerDown={event=>event.preventDefault()} onClick={()=>{hideNativeSelection();setJumpPage(page+1);setJumpOpen(true);}}>{page+1} / {Math.max(1,papers?.length||0)}</button>:<span className="paged-reader-counter" aria-live="polite">本章 {page+1} / {Math.max(1,papers?.length||0)} 页</span>}
      <button aria-label="下一页" disabled={page>=(papers?.length ?? 0)-1&&!(props.hasNextChapter??chapter+1<book.chapters.length)} onMouseDown={event=>event.preventDefault()} onClick={()=>navigate(1)}>{!phone&&'下一页'}<ChevronRight size={phone?20:15}/></button>
      {!props.externalSelectionControls&&<button aria-label="跨页选择" aria-pressed={extending} onMouseDown={event=>event.preventDefault()} onPointerDown={event=>{if(phone)touchInput.current=event.pointerType==='touch';}} onClick={()=>startExtension()}><TextSelect size={phone?18:14}/>{phone?(extending?'取消':'跨页'):(extending?'取消跨页':'跨页选择')}</button>}
      {!phone&&extending&&props.externalSelectionControls&&<button type="button" onClick={cancelExtension}>取消选段</button>}
      {!phone&&<span className="paged-reader-hint" role="status">{awaitingStart?'请在本页拖选起点文字':extending?'已保存起点，翻页后点选或拖选终点':paint?`已选 ${paint.text.length} 字符`:'先选中文字，再点“跨页选择”'}</span>}
    </div>
    {phone&&<Sheet open={jumpOpen} onOpenChange={setJumpOpen}>
      <SheetContent side="bottom" className="mobile-book-sheet paged-reader-jump-sheet">
        <SheetHeader><SheetTitle>跳转本章页码</SheetTitle><SheetDescription>第 {Math.min(jumpPage,papers?.length||1)} 页，共 {papers?.length||1} 页{props.progressText?' · '+props.progressText:''}</SheetDescription></SheetHeader>
        <input type="range" aria-label="本章页码" min={1} max={papers?.length||1} value={Math.min(jumpPage,papers?.length||1)} onChange={event=>setJumpPage(Number(event.target.value))}/>
        <button onClick={()=>{if(jumpPage-1!==pageRef.current){discardCompletedSelection();touchTurnedPage.current=true;}goPage(jumpPage-1);setJumpOpen(false);}}>前往此页</button>
      </SheetContent>
    </Sheet>}
    {measurement}
  </div>;
});
function FragmentParts({before,paragraph,children}:{before:ReactNode;paragraph:number;children:ReactNode}){return <>{before&&<div data-paged-extra="before" data-paragraph={paragraph} className="paged-reader-extra paged-reader-before">{before}</div>}{children}</>;}
export default PagedReader;
