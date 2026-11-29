'use client';
import {flushSync} from 'react-dom';
import {createResearchRenderStage,measureResearchRenderSpans} from './research-render-stage';
import {readPdfTextContent} from '@/lib/pdf-text-content';
import {forwardRef,useCallback,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import {ChevronLeft,ChevronRight,Maximize2,Minus,Plus} from 'lucide-react';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {useResearchGestureZoom} from './use-research-gesture-zoom';
import {useResearchScrollPaging} from './use-research-scroll-paging';
import {useResearchTouchReading} from './use-research-touch-reading';
import {readResearchPhoneState,saveResearchPhoneState,type ResearchPhoneZoom} from './research-phone-state';
import type {PDFDocumentProxy,RenderTask,TextLayer} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {orderedPdfLines} from '@/lib/research-pdf';
import type {ResearchOcrResult} from '@/lib/research-ocr';
import {researchTranslationOcrWords} from '@/lib/research-translation-layout';
import {mapResearchTranslationRegions,type TranslationTextSpan} from '@/lib/research-translation-geometry';
import type {ResearchTranslationBlockState} from '@/lib/research-translation-types';
import {ResearchPageTranslationOverlay} from './research-page-translations';

type Zoom=ResearchPhoneZoom;
export type TranslatedPanePosition = {page:number; zoom:Zoom; top:number; left:number};
export type ResearchPdfHandle = {
  capturePosition: () => TranslatedPanePosition;
  restorePosition: (position:TranslatedPanePosition) => void;
};
type Loaded={pdf:PDFDocumentProxy;module:typeof import('pdfjs-dist/legacy/build/pdf.mjs')};
export function ResearchPaneZoomControls({translated=false,scale,zoom,disabled,onZoom}:{translated?:boolean;scale:number;zoom:Zoom;disabled?:boolean;onZoom:(zoom:Zoom)=>void}){
 const name=translated?'中文译本':'论文';
 return <div className="rpv-zoom-controls">
  <button type="button" aria-label={'缩小'+name} disabled={disabled||scale<=.2} onClick={()=>onZoom(Math.max(.2,Math.round((scale-.15)*100)/100))}><Minus size={14}/></button>
  <output className="rpv-scale" aria-label={name+'缩放比例'}>{Math.round(scale*100)}%</output>
  <button type="button" aria-label={'放大'+name} disabled={disabled||scale>=3} onClick={()=>onZoom(Math.min(3,Math.round((scale+.15)*100)/100))}><Plus size={14}/></button>
  <button type="button" aria-label={name+'适应宽度'} aria-pressed={zoom==='fit'} disabled={disabled} onClick={()=>onZoom('fit')}><Maximize2 size={13}/><span>适宽</span></button>
  <button type="button" aria-label={name+'适应整页'} aria-pressed={zoom==='page'} disabled={disabled} onClick={()=>onZoom('page')}><span>适页</span></button>
 </div>;
}

export function ResearchMobileZoomMenu({translated=false, scale, zoom, disabled, onZoom}:{
  translated?:boolean;
  scale:number;
  zoom:Zoom;
  disabled?:boolean;
  onZoom:(zoom:Zoom)=>void;
}) {
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" className="rpv-mobile-zoom-trigger" aria-label={(translated?'中文译本':'论文')+'缩放设置'} disabled={disabled}>{Math.round(scale*100)}%</button>
    </PopoverTrigger>
    <PopoverContent align="center" sideOffset={5} collisionPadding={8} className="rpv-mobile-zoom-popover">
      <ResearchPaneZoomControls translated={translated} scale={scale} zoom={zoom} disabled={disabled} onZoom={onZoom}/>
    </PopoverContent>
  </Popover>;
}

/** A scrollbar stays below the viewport while its document scrolls vertically. */
export function ResearchPaneScrollbar({viewportRef,contentWidth,label,className='',active=true,mobile=false}:{viewportRef:RefObject<HTMLDivElement|null>;contentWidth:number;label:string;className?:string;active?:boolean;mobile?:boolean}){
 const trackRef=useRef<HTMLDivElement>(null),[size,setSize]=useState({max:0,width:0,value:0});
 useLayoutEffect(()=>{const viewport=viewportRef.current,track=trackRef.current;if(!viewport||!active||(!track&&!mobile))return;
  const read=()=>{const max=Math.max(0,viewport.scrollWidth-viewport.clientWidth);setSize({max,width:(track?.clientWidth||0)+max,value:viewport.scrollLeft});if(track&&Math.abs(track.scrollLeft-viewport.scrollLeft)>.5)track.scrollLeft=viewport.scrollLeft;};
  const follow=()=>{if(!track)return;if(Math.abs(viewport.scrollLeft-track.scrollLeft)>.5)viewport.scrollLeft=track.scrollLeft;setSize(previous=>({...previous,value:track.scrollLeft}));};
  const observer=new ResizeObserver(read);observer.observe(viewport);if(track)observer.observe(track);if(viewport.firstElementChild)observer.observe(viewport.firstElementChild);viewport.addEventListener('scroll',read,{passive:true});track?.addEventListener('scroll',follow,{passive:true});read();
  return()=>{observer.disconnect();viewport.removeEventListener('scroll',read);track?.removeEventListener('scroll',follow);};
 },[viewportRef,contentWidth,active,mobile]);
 if(mobile)return size.max>=1?<input type="range" className={'rpv-touch-scrollbar '+className} aria-label={label} min={0} max={size.max} step="any" value={Math.min(size.max,size.value)} onChange={event=>{if(viewportRef.current)viewportRef.current.scrollLeft=Number(event.target.value);}}/>:null;
 return <div ref={trackRef} className={'rpv-pane-scrollbar '+className} role="scrollbar" aria-label={label} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.round(size.max)} aria-valuenow={Math.round(size.value)} aria-disabled={size.max<1} tabIndex={0} onKeyDown={event=>{const viewport=viewportRef.current;if(!viewport)return;const step=event.shiftKey?100:40;if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();viewport.scrollLeft+=event.key==='ArrowLeft'?-step:step;}else if(event.key==='Home'||event.key==='End'){event.preventDefault();viewport.scrollLeft=event.key==='Home'?0:size.max;}}}><div style={{width:size.width,height:1}}/></div>;
}

export function ResearchPaneDivider({containerRef,value,onChange,onPreview,stacked=false,mobile=false}:{
  containerRef:RefObject<HTMLDivElement|null>;
  value:number;
  onChange:(value:number)=>void;
  onPreview?:(value:number)=>void;
  stacked?:boolean;
  mobile?:boolean;
}) {
  const drag=useRef<{pointer:number;position:number;value:number;next:number;node:HTMLDivElement}|null>(null),frame=useRef(0);
  const handlers=useRef({onChange,onPreview});handlers.current={onChange,onPreview};
  const [length,setLength]=useState(1000);
  const gap=mobile?14:8;
  useLayoutEffect(()=>{
    const element=containerRef.current;
    if(!element)return;
    const measure=()=>setLength(Math.max(1,(stacked?element.clientHeight:element.clientWidth)-gap));
    const observer=new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return()=>{observer.disconnect();cancelAnimationFrame(frame.current);frame.current=0;drag.current=null;delete document.documentElement.dataset.researchPaneResizing;};
  },[containerRef,gap,stacked]);
  const minimum=mobile&&!stacked
    ? Math.max(Math.min(.35,240/length),Math.min(.5,148/length))
    : Math.min(.35,(stacked?180:240)/length);
  const maximum=1-minimum;
  const clamp=useCallback((next:number)=>Math.max(minimum,Math.min(maximum,next)),[minimum,maximum]);
  useEffect(()=>{const next=clamp(value);if(next!==value)onChange(next);},[clamp,value,onChange]);
  const preview=()=>{
    frame.current=0;const active=drag.current;if(!active)return;
    active.node.setAttribute('aria-valuenow',String(Math.round(active.next*100)));
    if(handlers.current.onPreview)handlers.current.onPreview(active.next);else handlers.current.onChange(active.next);
  };
  const finish=()=>{
    const active=drag.current;if(!active)return;
    cancelAnimationFrame(frame.current);preview();drag.current=null;
    handlers.current.onChange(active.next);
    delete document.documentElement.dataset.researchPaneResizing;
    window.dispatchEvent(new Event('research-reader-resize-end'));
  };
  return <div
    className="rpv-pane-divider"
    role="separator"
    aria-label={stacked?'调整双文档高度':'调整双文档宽度'}
    aria-orientation={stacked?'horizontal':'vertical'}
    aria-valuemin={Math.round(minimum*100)}
    aria-valuemax={Math.round(maximum*100)}
    aria-valuenow={Math.round(value*100)}
    tabIndex={0}
    onPointerDown={event=>{
      if(event.button!==0||drag.current)return;
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current={pointer:event.pointerId,position:stacked?event.clientY:event.clientX,value,next:value,node:event.currentTarget};
      document.documentElement.dataset.researchPaneResizing='true';
    }}
    onPointerMove={event=>{
      const active=drag.current;
      if(!active||active.pointer!==event.pointerId)return;
      event.preventDefault();
      const position=stacked?event.clientY:event.clientX;
      active.next=clamp(active.value+(position-active.position)/length);
      if(!frame.current)frame.current=requestAnimationFrame(preview);
    }}
    onPointerUp={event=>{
      finish();
      if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onLostPointerCapture={finish}
    onPointerCancel={finish}
    onKeyDown={event=>{
      let next=value;
      const step=(event.shiftKey?64:24)/length;
      if(event.key===(stacked?'ArrowUp':'ArrowLeft'))next-=step;
      else if(event.key===(stacked?'ArrowDown':'ArrowRight'))next+=step;
      else if(event.key==='Home')next=minimum;
      else if(event.key==='End')next=maximum;
      else if(event.key==='Enter')next=.5;
      else return;
      event.preventDefault();
      onChange(clamp(next));
    }}
  ><i/></div>;
}

type Props={loaded:Loaded;hidden:boolean;scrollPaging:boolean;initialPage:number;blocks:ResearchTranslationBlockState[];ocrByPage:ReadonlyMap<number,ResearchOcrResult[]>;brightness:number;outline:Array<{title:string;page:number}>;onPageChange?:(page:number)=>void;onCollapse:()=>void;onLocate:(block:ResearchTranslationBlockState)=>void;busy:boolean;onRetranslate?:(id:string)=>void;basis?:number;mobile?:boolean;persistViewState?:boolean;ownerId?:string;paperId?:string};
/** A light display of the same PDF document; no indexing, network, OCR worker or AI task. */
export const ResearchTranslatedPane=forwardRef<ResearchPdfHandle,Props>(function ResearchTranslatedPane({loaded,hidden,scrollPaging,initialPage,blocks,ocrByPage,brightness,outline,onPageChange,onCollapse,onLocate,busy,onRetranslate,basis,mobile=false,persistViewState=true,ownerId='',paperId=''},ref){
 const [savedView]=useState(()=>mobile?readResearchPhoneState(ownerId,paperId,'translation'):undefined);
 const initial=Math.min(loaded.pdf.numPages,savedView?.page??initialPage);
 const [page,setPage]=useState(initial),[input,setInput]=useState(String(initial)),[zoom,setZoom]=useState<Zoom>(savedView?.zoom??'fit'),[scale,setScale]=useState(1),[rendering,setRendering]=useState(true),[error,setError]=useState(''),[outlineOpen,setOutlineOpen]=useState(false);
 const [paintedPage,setPaintedPage]=useState(0);
 const paintedDocument=useRef<Loaded['pdf']|null>(null);
 const [dimensions,setDimensions]=useState({width:600,height:700}),[pageSize,setPageSize]=useState({width:0,height:0}),[nativeSpans,setNativeSpans]=useState<TranslationTextSpan[]>([]),[renderVersion,setRenderVersion]=useState(0);
 const viewportRef=useRef<HTMLDivElement>(null),hostRef=useRef<HTMLDivElement>(null),relativeTop=useRef(savedView?.top??0),horizontal=useRef(savedView?.left??0),restoringScroll=useRef(false),renderingRef=useRef(true),callbackRef=useRef({onPageChange});callbackRef.current={onPageChange};
 const persistView=useCallback(()=>{
   if(mobile&&persistViewState)saveResearchPhoneState(ownerId,paperId,'translation',{
     page,zoom,top:relativeTop.current,left:horizontal.current,
   });
 },[mobile,persistViewState,ownerId,paperId,page,zoom]);
 useEffect(persistView,[persistView]);
 const restoreHorizontal=useCallback((viewport:HTMLDivElement)=>{
   viewport.scrollLeft=mobile
     ? horizontal.current*Math.max(0,viewport.scrollWidth-viewport.clientWidth)
     : horizontal.current;
 },[mobile]);
 const {restore:restoreZoomAnchor,cancel:cancelGestureZoom}=useResearchGestureZoom({
   viewportRef,pageRef:hostRef,page,mobile,enabled:!hidden,rendering,scale,zoom,onZoom:setZoom,
 });
 useResearchTouchReading(viewportRef,mobile&&!hidden);
 useImperativeHandle(ref, () => ({
   capturePosition: () => ({page, zoom, top: relativeTop.current, left: horizontal.current}),
   restorePosition(position) {
     relativeTop.current = position.top;
     horizontal.current = position.left;
     setPage(position.page);
     setInput(String(position.page));
     setZoom(position.zoom);
     const viewport = viewportRef.current;
     if (viewport && !hidden && position.page === page && position.zoom === zoom) {
       viewport.scrollTop = position.top * pageSize.height;
       restoreHorizontal(viewport);
     }
   },
 }), [page, zoom, nativeSpans, hidden, pageSize.height, restoreHorizontal]);
 useLayoutEffect(()=>{const viewport=viewportRef.current;if(!viewport)return;const observer=new ResizeObserver(entries=>{const rect=entries[0]?.contentRect;if(rect&&rect.width>0&&rect.height>0)setDimensions({width:rect.width,height:rect.height});});observer.observe(viewport);return()=>observer.disconnect();},[]);
 useEffect(()=>{callbackRef.current.onPageChange?.(page);},[page]);
 const goTo=useCallback((number:number,atEnd=false)=>{const next=Math.max(1,Math.min(loaded.pdf.numPages,Math.trunc(number)||1));if(next!==page){relativeTop.current=atEnd?1:0;setPage(next);}setInput(String(next));},[loaded.pdf,page]);
 useResearchScrollPaging(viewportRef, scrollPaging && !hidden, {
   page, count: loaded.pdf.numPages, ready: !rendering && paintedPage === page, goTo,
 });
 const suspendRender=mobile&&hidden;
 // Fixed zoom is independent of viewport resize (including its touch scrollbar).
 const renderWidth=typeof zoom==='number'?0:dimensions.width,renderHeight=zoom==='page'?dimensions.height:0;
 useEffect(()=>{
  const host=hostRef.current;if(!host||suspendRender)return;
  let stopped=false,task:RenderTask|undefined,textLayer:TextLayer|undefined,stage:HTMLElement|undefined;
  const samePage=paintedDocument.current===loaded.pdf&&host.querySelector('canvas')?.dataset.renderedPage===String(page);
  renderingRef.current=true;setRendering(true);setError('');
  if(!samePage){setNativeSpans([]);host.style.visibility='hidden';}
  void(async()=>{try{
    const sheet=await loaded.pdf.getPage(page);if(stopped)return;
    const original=sheet.getViewport({scale:1});
    const fit=Math.max(.2,Math.min(2.5,(renderWidth-(mobile?12:48))/original.width));
    const factor=zoom==='fit'?fit:zoom==='page'?Math.max(.2,Math.min(fit,(renderHeight-20)/original.height)):zoom;
    const viewport=sheet.getViewport({scale:factor});
    const canvas=document.createElement('canvas'),layer=document.createElement('div');
    const density=Math.min(2,Math.sqrt((mobile?4_000_000:16_000_000)/(viewport.width*viewport.height)));
    canvas.width=Math.max(1,Math.floor(viewport.width*density));canvas.height=Math.max(1,Math.floor(viewport.height*density));
    canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';canvas.setAttribute('aria-hidden','true');
    layer.className='rpv-translation-measure';
    stage=createResearchRenderStage(host,viewport.width,viewport.height,viewport.scale*sheet.userUnit);stage.append(layer);
    task=sheet.render({canvas,viewport,transform:density===1?undefined:[density,0,0,density,0,0],background:'#ffffff'});
    await task.promise;if(stopped)return;
    const content=await readPdfTextContent(sheet);if(stopped)return;
    const styles=Object.fromEntries(Object.entries(content.styles).map(([name,style])=>[name,{...style,fontFamily:style.fontFamily==='serif'?'"Times New Roman", serif':style.fontFamily==='sans-serif'?'Arial, sans-serif':style.fontFamily==='monospace'?'"Courier New", monospace':style.fontFamily}]));
    const ordered=orderedPdfLines(content.items.filter(item=>'str'in item),sheet.getViewport({scale:1,rotation:0}).width).flatMap(line=>line.map((item,index)=>({...item,hasEOL:index===line.length-1})));
    textLayer=new loaded.module.TextLayer({textContentSource:{...content,styles,items:ordered},container:layer,viewport});await textLayer.render();if(stopped)return;
    const spans=measureResearchRenderSpans(stage,textLayer.textDivs);
    canvas.dataset.renderedPage=String(page);
    host.style.width=viewport.width+'px';host.style.height=viewport.height+'px';host.style.visibility='';
    host.style.setProperty('--total-scale-factor',String(viewport.scale*sheet.userUnit));
    host.replaceChildren(canvas,layer);paintedDocument.current=loaded.pdf;renderingRef.current=false;
    // Canvas, normalized geometry and the translated overlay become visible together.
    flushSync(()=>{setNativeSpans(spans);setPageSize({width:viewport.width,height:viewport.height});setScale(factor);setPaintedPage(page);setRenderVersion(value=>value+1);setRendering(false);});
    
  }catch(failure){if(stopped)return;cancelGestureZoom();renderingRef.current=false;setRendering(false);setError(failure instanceof Error?failure.message:'此页暂时无法显示');}
  finally{stage?.remove();}})();
  return()=>{stopped=true;task?.cancel();textLayer?.cancel();stage?.remove();};
 },[loaded,page,zoom,renderWidth,renderHeight,suspendRender,mobile,restoreHorizontal,cancelGestureZoom]);
 useLayoutEffect(()=>{if(hidden||rendering)return;const viewport=viewportRef.current;if(!viewport)return;restoringScroll.current=true;
   if(restoreZoomAnchor()){
     relativeTop.current=viewport.scrollTop/Math.max(1,pageSize.height);
     const range=viewport.scrollWidth-viewport.clientWidth;
     if(!mobile)horizontal.current=viewport.scrollLeft;
     else if(range>0)horizontal.current=viewport.scrollLeft/range;
     persistView();
   }
   const top=relativeTop.current*pageSize.height;let second=0,release=0;const restore=()=>{viewport.scrollTop=top;restoreHorizontal(viewport);};restore();const first=requestAnimationFrame(()=>{restore();second=requestAnimationFrame(()=>{restore();release=requestAnimationFrame(()=>{restoringScroll.current=false;});});});return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);cancelAnimationFrame(release);restoringScroll.current=false;};},[hidden,rendering,pageSize.height,restoreHorizontal,restoreZoomAnchor,mobile,persistView]);
 const pageBlocks=useMemo(()=>blocks.filter(block=>block.page===page),[blocks,page]);
 const relevantOcr=ocrByPage.get(page);
 const spans=useMemo(()=>{const words=researchTranslationOcrWords(relevantOcr??[],{flow:nativeSpans.length?'figure-label':'prose'});return [...nativeSpans,...words.map(word=>({text:word.text,x:word.x,y:word.y,width:word.width,height:word.height,source:'ocr' as const}))];},[nativeSpans,relevantOcr]);
 const geometry=useMemo(()=>mapResearchTranslationRegions(spans,pageBlocks),[spans,pageBlocks]);
 return <section className="rpv-document-pane rpv-comparison-pane" aria-label="中文译本文档" hidden={hidden} style={basis===undefined?undefined:{flexBasis:'calc('+basis+'% - '+((mobile?14:8)*basis/100)+'px)',flexGrow:0,flexShrink:0}}>
  {!mobile&&<div className="rpv-pane-controls" role="toolbar" aria-label="中文译本阅读控制"><strong className="rpv-pane-caption" data-compact-label="译" title={'第 '+page+' / '+loaded.pdf.numPages+' 页 · '+pageBlocks.filter(block=>block.status==='complete').length+'/'+pageBlocks.length+' 段已译'}>中文译本</strong><div className="rpv-pane-tools"><button type="button" aria-label="中文译本目录" data-research-back-close={mobile&&outlineOpen?'':undefined} aria-expanded={outlineOpen} onClick={()=>setOutlineOpen(value=>!value)}>目录</button>{mobile?<ResearchMobileZoomMenu translated scale={scale} zoom={zoom} onZoom={setZoom}/>:<ResearchPaneZoomControls translated scale={scale} zoom={zoom} onZoom={setZoom}/>}</div><button type="button" className="rpv-pane-collapse" aria-label="收起译文对照" title="收起中文译本" onClick={onCollapse}><ChevronLeft size={15}/></button></div>}
  {outlineOpen&&<div className="rpv-pane-outline"><strong>中文译本目录</strong>{outline.length?outline.map((item,index)=><button key={index} onClick={()=>{goTo(item.page);setOutlineOpen(false);}}>{item.title}<small>{item.page}</small></button>):<p>此 PDF 无内置目录，请使用底部页码。</p>}</div>}
  <div ref={viewportRef} data-research-page-viewport data-touch-reading={mobile&&!hidden?'':undefined} className="rpv-viewport rpv-comparison-viewport" tabIndex={0} aria-label={mobile?'中文译本页面，可独立移动和缩放':'中文译本页面，可独立滚动'} onScroll={()=>{const viewport=viewportRef.current;if(!viewport||renderingRef.current||restoringScroll.current||viewport.hasAttribute('data-pinch-zoom')||hidden)return;relativeTop.current=viewport.scrollTop/Math.max(1,pageSize.height);const range=viewport.scrollWidth-viewport.clientWidth;if(!mobile)horizontal.current=viewport.scrollLeft;else if(range>0)horizontal.current=viewport.scrollLeft/range;persistView();}}>
   <div className="rpv-pan-stage" style={{width:Math.max(dimensions.width,pageSize.width+2),minWidth:'100%'}}><div className="rpv-paper-wrap rpv-translated-paper">
    <div ref={hostRef} className="rpv-translated-page" role="document" aria-label={'中文译本第 '+page+' 页'} aria-busy={rendering} data-render-version={renderVersion} style={{width:pageSize.width,height:pageSize.height,visibility:paintedPage===page?undefined:'hidden',filter:brightness===1?undefined:'brightness('+brightness+')'}}/>
    <ResearchPageTranslationOverlay key={page} blocks={blocks} geometry={geometry} page={page} pageSize={pageSize} scale={scale} brightness={brightness} rendering={paintedPage!==page} busy={busy} mode="translation" dialogViewportRef={viewportRef} onOriginal={onCollapse} onLocate={onLocate} onRetranslate={onRetranslate}/>
    {rendering&&paintedPage!==page&&<div className="rpv-rendering" role="status">正在渲染中文译本第 {page} 页…</div>}
   </div></div>{error&&<div className="rpv-page-error" role="alert">{error}</div>}
  </div>
  <ResearchPaneScrollbar mobile={mobile} viewportRef={viewportRef} active={!hidden} contentWidth={pageSize.width} label="中文译本横向滚动条" className="rpv-comparison-scrollbar"/>
  <nav className="paged-reader-footer rpv-pane-pagination rpv-comparison-pagination" aria-label="中文译本翻页"><button type="button" aria-label="中文译本上一页" disabled={page<=1} onClick={()=>goTo(page-1)}><ChevronLeft size={14}/>{!mobile&&'上一页'}</button><form className="rpv-page-jump" onSubmit={event=>{event.preventDefault();goTo(Number(input));}}><input aria-label="中文译本页码" type="number" min={1} max={loaded.pdf.numPages} value={input} onChange={event=>setInput(event.target.value)} onBlur={()=>{if(Number(input)!==page)goTo(Number(input));}}/><span>/ {loaded.pdf.numPages} 页</span></form><button type="button" aria-label="中文译本下一页" disabled={page>=loaded.pdf.numPages} onClick={()=>goTo(page+1)}>{!mobile&&'下一页'}<ChevronRight size={14}/></button></nav>
 </section>;
});
