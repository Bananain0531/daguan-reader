'use client';

import {useCallback, useEffect, useRef, useState, type RefObject} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {PDFViewer} from 'pdfjs-dist/web/pdf_viewer.mjs';
import {orderedPdfLines} from '@/lib/research-pdf';
import {readPdfTextContent} from '@/lib/pdf-text-content';
import type {ResearchImageRegion} from '@/lib/research-ocr';
import {researchFocusScale} from '@/lib/research-focus-layout';

type Zoom = number | 'fit' | 'page';
export type ContinuousPdfFocus={page:number;region:ResearchImageRegion;image:boolean;comparison:boolean};
export type ContinuousPdfPage = {page:number; host:HTMLDivElement; overlay:HTMLDivElement; textDivs:HTMLElement[]; scale:number; rendered:boolean};
type Options = {
  pdf?:PDFDocumentProxy;
  module?:typeof import('pdfjs-dist/legacy/build/pdf.mjs');
  viewportRef:RefObject<HTMLDivElement|null>;
  pagesRef:RefObject<HTMLDivElement|null>;
  initialPage:number;
  initialTop:number;
  zoom:Zoom;
  onZoom:(zoom:Zoom)=>void;
  focus?:ContinuousPdfFocus;
  fitOnResize?:boolean;
  active?:boolean;
  onProgrammaticScroll?:()=>void;
  onActive:(page:ContinuousPdfPage)=>void;
  onError:(error:unknown)=>void;
};

/** The PDF.js viewer owns page slots and a bounded, ten-page render cache. */
export function useContinuousResearchPdf(options:Options) {
  const latest=useRef(options);latest.current=options;
  const viewerRef=useRef<PDFViewer|null>(null);
  const [hosts,setHosts]=useState(new Map<number,HTMLDivElement>());
  const initial=useRef({page:options.initialPage,top:options.initialTop});
  const initialized=useRef(false);
  const resizing=useRef(false);
  const refreshRef=useRef<()=>void>(()=>{});
  const focusSettleRef=useRef<(()=>void)|undefined>(undefined);
  const offsetOf=useCallback((host:HTMLElement)=>{
    const viewport=latest.current.viewportRef.current;
    return viewport?host.getBoundingClientRect().top-viewport.getBoundingClientRect().top+viewport.scrollTop:0;
  },[]);
  const cancelFocusMotion=useCallback(()=>{
    focusSettleRef.current?.();
  },[]);
  const jump=useCallback((page:number,top=0,midpoint=false)=>{
    cancelFocusMotion();
    const viewer=viewerRef.current,viewport=latest.current.viewportRef.current;
    const target=viewer?.getPageView(page-1);
    if(!viewer||!viewport||!target)return;
    latest.current.onProgrammaticScroll?.();
    // PDF.js resets both axes even when assigning the already-active page.
    // Linked paragraph scrolling owns the vertical axis, never the column.
    const left=viewport.scrollLeft;
    if(viewer.currentPageNumber!==page)viewer.currentPageNumber=page;
    viewport.scrollTop=Math.max(0,offsetOf(target.div)+top*target.div.clientHeight-(midpoint?viewport.clientHeight*.5:0));
    viewport.scrollLeft=left;
    viewer.update();refreshRef.current();
  },[offsetOf,cancelFocusMotion]);
  const clearFocusInsets=useCallback(()=>{
    cancelFocusMotion();
    const element=latest.current.pagesRef.current,viewport=latest.current.viewportRef.current;
    if(!element?.classList.contains('is-focus-reading')||!viewport)return;
    const sheet=viewerRef.current?.getPageView((viewerRef.current?.currentPageNumber||1)-1)?.div,before=sheet?.getBoundingClientRect();
    element.classList.remove('is-focus-reading');
    element.style.removeProperty('padding-inline');element.style.removeProperty('padding-block');
    if(sheet&&before){const after=sheet.getBoundingClientRect();viewport.scrollLeft+=after.left-before.left;viewport.scrollTop+=after.top-before.top;}
  },[cancelFocusMotion]);
  const applyFocusInsets=useCallback(()=>{
    const element=latest.current.pagesRef.current,viewport=latest.current.viewportRef.current;
    if(!element||!viewport)return;
    const inline=viewport.clientWidth/2+'px',block=viewport.clientHeight/2+'px';
    if(element.style.paddingInline!==inline)element.style.paddingInline=inline;
    if(element.style.paddingBlock!==block)element.style.paddingBlock=block;
    element.classList.add('is-focus-reading');
  },[]);
  const focusRegion=useCallback((target:ContinuousPdfFocus,smooth=false,drawingDelay=-1)=>{
    cancelFocusMotion();
    const viewer=viewerRef.current,viewport=latest.current.viewportRef.current,view=viewer?.getPageView(target.page-1),element=latest.current.pagesRef.current;
    if(!viewer||!viewport||!view||!element||!initialized.current||viewport.clientWidth<1||viewport.clientHeight<1)return;
    latest.current.onProgrammaticScroll?.();
    const scale=researchFocusScale({region:target.region,pageWidth:view.div.clientWidth,pageHeight:view.div.clientHeight,
      currentScale:viewer.currentScale,viewportWidth:viewport.clientWidth,viewportHeight:viewport.clientHeight,image:target.image,comparison:target.comparison});
    const reduced=typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if(smooth&&!reduced){
      const initialScale=viewer.currentScale,initial=view.div.getBoundingClientRect(),area=viewport.getBoundingClientRect(),region=target.region;
      const fromX=initial.left-area.left+(region.x+region.width/2)*initial.width;
      const fromY=initial.top-area.top+region.y*initial.height;
      const elementRect=element.getBoundingClientRect(),width=viewport.clientWidth,height=viewport.clientHeight;
      const originalTransform=element.style.transform,originalOrigin=element.style.transformOrigin,originalWillChange=element.style.willChange;
      let started:number|undefined,ease=0,animationFrame=0,settled=false;
      const settle=()=>{
        if(settled)return;
        settled=true;
        focusSettleRef.current=undefined;
        cancelAnimationFrame(animationFrame);
        element.style.transform=originalTransform;
        element.style.transformOrigin=originalOrigin;
        element.style.willChange=originalWillChange;
        if(ease>0){
          latest.current.onProgrammaticScroll?.();
          applyFocusInsets();
          if(viewer.currentPageNumber!==target.page)viewer.currentPageNumber=target.page;
          const zoom=Math.round((initialScale+(scale-initialScale)*ease)*100)/100;
          const zoomed=Math.abs(viewer.currentScale-zoom)>.0001;
          if(zoomed)viewer.updateScale({scaleFactor:zoom/viewer.currentScale,drawingDelay:300});
          const r=view.div.getBoundingClientRect(),v=viewport.getBoundingClientRect();
          const targetY=Math.max(20,(viewport.clientHeight-region.height*r.height)/2);
          viewport.scrollLeft=Math.max(0,viewport.scrollLeft+r.left-v.left+(region.x+region.width/2)*r.width-(fromX+(viewport.clientWidth/2-fromX)*ease));
          viewport.scrollTop=Math.max(0,viewport.scrollTop+r.top-v.top+region.y*r.height-(fromY+(targetY-fromY)*ease));
          if(zoomed)viewer.refresh();
          latest.current.onZoom(viewer.currentScale);
          viewer.update();refreshRef.current();
        }
      };
      focusSettleRef.current=settle;
      element.style.transformOrigin=`${initial.left+(region.x+region.width/2)*initial.width-elementRect.left}px ${initial.top+region.y*initial.height-elementRect.top}px`;
      element.style.willChange='transform';
      const frame=(now:number)=>{
        started??=now;
        const progress=Math.min(1,(now-started)/240);
        ease=1-(1-progress)**3;
        if(progress===1){settle();return;}
        const zoom=initialScale+(scale-initialScale)*ease;
        const targetY=Math.max(20,(height-(region.height*initial.height*zoom)/initialScale)/2);
        element.style.transform=`translate(${(width/2-fromX)*ease}px, ${(targetY-fromY)*ease}px) scale(${zoom/initialScale})`;
        animationFrame=requestAnimationFrame(frame);
      };
      animationFrame=requestAnimationFrame(frame);
      return scale;
    }
    // Pin PDF.js currentPageNumber to target.page BEFORE rescaling so PDF.js's
    // internal #setScale never jumps the viewport to a different page first.
    applyFocusInsets();
    if(viewer.currentPageNumber!==target.page)viewer.currentPageNumber=target.page;
    if(Math.abs(viewer.currentScale-scale)>.001){
      viewer.updateScale({scaleFactor:scale/viewer.currentScale,drawingDelay:drawingDelay>=0?drawingDelay:300});
      if(drawingDelay<0)viewer.refresh();
    }
    const bounds=view.div.getBoundingClientRect(),area=viewport.getBoundingClientRect(),region=target.region;
    const top=viewport.scrollTop+bounds.top-area.top+region.y*bounds.height-Math.max(20,(viewport.clientHeight-region.height*bounds.height)/2);
    const left=viewport.scrollLeft+bounds.left-area.left+(region.x+region.width/2)*bounds.width-viewport.clientWidth/2;
    viewport.scrollTop=Math.max(0,top);
    viewport.scrollLeft=Math.max(0,left);
    if(drawingDelay<0){latest.current.onZoom(viewer.currentScale);viewer.update();refreshRef.current();}
    return scale;
  },[cancelFocusMotion,applyFocusInsets]);
  const restoreView=useCallback((page:number,zoom:Zoom,top=0,left=0)=>{
    cancelFocusMotion();
    const viewer=viewerRef.current,viewport=latest.current.viewportRef.current,element=latest.current.pagesRef.current;
    if(!viewer||!viewport||!initialized.current)return;
    latest.current.onProgrammaticScroll?.();
    if(element?.classList.contains('is-focus-reading')){
      element.classList.remove('is-focus-reading');
      element.style.removeProperty('padding-inline');
      element.style.removeProperty('padding-block');
    }
    const target=viewer.getPageView(page-1);
    if(viewer.currentPageNumber!==page)viewer.currentPageNumber=page;
    if(typeof zoom==='number'){
      if(Math.abs(viewer.currentScale-zoom)>.001){
        viewer.updateScale({scaleFactor:zoom/viewer.currentScale,drawingDelay:300});
        viewer.refresh();
      }
    }else{
      const next=zoom==='fit'?'page-width':'page-fit';
      if(String(viewer.currentScaleValue)!==next)viewer.currentScaleValue=next;
    }
    if(target)viewport.scrollTop=Math.max(0,offsetOf(target.div)+top*target.div.clientHeight);
    viewport.scrollLeft=left*Math.max(0,viewport.scrollWidth-viewport.clientWidth);
    viewer.update();refreshRef.current();
  },[offsetOf,cancelFocusMotion]);
  useEffect(()=>{if(!options.focus)clearFocusInsets();},[options.focus,clearFocusInsets]);
  useEffect(()=>{
    const {pdf,module,viewportRef,pagesRef}=options;
    const container=viewportRef.current,element=pagesRef.current;
    if(!pdf||!module||!container||!element)return;
    let stopped=false,viewer:PDFViewer|undefined;
    const lifecycle=new AbortController();
    initialized.current=false;setHosts(new Map());
    async function start(){
      // The official viewer intentionally shares the already-loaded API/worker.
      (globalThis as typeof globalThis&{pdfjsLib:typeof module}).pdfjsLib=module!;
      const {PDFViewer,EventBus,PDFLinkService}=await import('pdfjs-dist/web/pdf_viewer.mjs');
      if(stopped)return;
      const bus=new EventBus(),linkService=new PDFLinkService({eventBus:bus,externalLinkTarget:2});
      viewer=new PDFViewer({container:container!,viewer:element!,eventBus:bus,linkService,
        textLayerMode:1,annotationMode:module!.AnnotationMode?.ENABLE??1,removePageBorders:true,maxCanvasPixels:4_000_000,maxCanvasDim:4096,
        enableDetailCanvas:false,enableAutoLinking:true,supportsPinchToZoom:true,
        // Newer PDF.js versions use the same signal for scroll and resize cleanup.
        ...{abortSignal:lifecycle.signal}});
      viewerRef.current=viewer;
      linkService.setViewer(viewer);
      const linkDoiInTextLayer=(layer:Element)=>{
        if((layer as HTMLElement).dataset.doiLinked==='true')return;
        (layer as HTMLElement).dataset.doiLinked='true';
        const doiPattern=/\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g;
        for(const span of layer.querySelectorAll<HTMLElement>('span:not(.markedContent)')){
          if(span.querySelector('a')||!span.textContent||!doiPattern.test(span.textContent))continue;
          doiPattern.lastIndex=0;
          const text=span.textContent,fragment=document.createDocumentFragment();
          let last=0;
          for(const match of text.matchAll(doiPattern)){
            const raw=match[0],clean=raw.replace(/[.,;:)\]]+$/,''),trailing=raw.slice(clean.length),index=match.index!;
            if(index>last)fragment.append(text.slice(last,index));
            const anchor=document.createElement('a');
            anchor.href=`https://doi.org/${clean}`;
            anchor.target='_blank';
            anchor.rel='noopener noreferrer';
            anchor.className='rpv-text-doi-link';
            anchor.title=`打开原文 https://doi.org/${clean}`;
            anchor.textContent=clean;
            fragment.append(anchor);
            if(trailing)fragment.append(trailing);
            last=index+raw.length;
          }
          if(last<text.length)fragment.append(text.slice(last));
          span.replaceChildren(fragment);
        }
      };
      let lastActive:{host:HTMLElement;scale:number;rendered:boolean;layer:Element|null;first:Element|null;count:number}|undefined;
      const refresh=()=>{
        // During a divider drag PDF.js scales the already-painted canvases.
        // Rebuilding text geometry/React portals on every scale event defeats
        // its delayed drawing and makes both reading panes visibly judder.
        if(stopped||!viewer||!initialized.current||resizing.current)return;
        const number=viewer.currentPageNumber,view=viewer.getPageView(number-1);
        if(!view)return;
        container!.dataset.visiblePage=String(number);
        const activeHosts=new Map<number,HTMLDivElement>();
        for(const cached of viewer.getCachedPageViews()){
          const host=cached.div as HTMLDivElement;
          host.classList.add('rpv-page');
          host.dataset.researchPage=String(cached.id);
          host.setAttribute('aria-busy',String(cached.renderingState!==3));
          host.querySelector('canvas')?.setAttribute('data-rendered-page',String(cached.id));
          const textLayer=host.querySelector('.textLayer');
          if(textLayer){textLayer.classList.add('rpv-text-layer');linkDoiInTextLayer(textLayer);}
          let overlay=host.querySelector<HTMLDivElement>(':scope > .rpv-page-overlays');
          if(!overlay){overlay=document.createElement('div');overlay.className='rpv-page-overlays';host.append(overlay);}
          activeHosts.set(cached.id,overlay);
        }
        const host=view.div as HTMLDivElement;
        host.classList.add('rpv-page');host.dataset.researchPage=String(number);host.setAttribute('aria-busy',String(view.renderingState!==3));
        let overlay=host.querySelector<HTMLDivElement>(':scope > .rpv-page-overlays');
        if(!overlay){overlay=document.createElement('div');overlay.className='rpv-page-overlays';host.append(overlay);}
        activeHosts.set(number,overlay);
        setHosts(previous=>previous.size===activeHosts.size&&[...activeHosts].every(([n,h])=>previous.get(n)===h)?previous:activeHosts);
        const layer=host.querySelector('.textLayer'),rendered=view.renderingState===3;
        if(lastActive?.host===host&&lastActive.scale===viewer.currentScale&&lastActive.rendered===rendered&&lastActive.layer===layer&&lastActive.first===(layer?.firstElementChild||null)&&lastActive.count===(layer?.childElementCount||0))return;
        lastActive={host,scale:viewer.currentScale,rendered,layer,first:layer?.firstElementChild||null,count:layer?.childElementCount||0};
        latest.current.onActive({page:number,host,overlay,textDivs:[...host.querySelectorAll<HTMLElement>('.textLayer span:not(.markedContent)')],scale:viewer.currentScale,rendered});
      };
      refreshRef.current=refresh;
      bus.on('pagesinit',()=>{
        if(!viewer||stopped)return;
        initialized.current=true;
        const zoom=latest.current.zoom;
        viewer.currentScaleValue=zoom==='fit'?'page-width':zoom==='page'?'page-fit':String(zoom);
        jump(Math.max(1,Math.min(pdf!.numPages,initial.current.page)),initial.current.top);
        refresh();
      });
      bus.on('pagechanging',refresh);
      bus.on('pagerendered',refresh);
      bus.on('textlayerrendered',refresh);
      bus.on('scalechanging',refresh);
      // Retain the reader's column-aware text order and Windows font metrics,
      // without mutating the document shared with OCR and translation workers.
      const pageCache=new WeakMap<object,object>();
      const documentProxy=new Proxy(pdf!,{get(target,key){
        if(key==='getPage')return async(number:number)=>{
          const sheet=await target.getPage(number),cached=pageCache.get(sheet);if(cached)return cached;
          const proxy=new Proxy(sheet,{get(page,key){
            if(key==='streamTextContent')return ()=>new ReadableStream({async start(controller){try{
              const content=await readPdfTextContent(page);
              const styles=Object.fromEntries(Object.entries(content.styles).map(([name,style])=>[name,{...style,fontFamily:style.fontFamily==='serif'?'"Times New Roman", serif':style.fontFamily==='sans-serif'?'Arial, sans-serif':style.fontFamily==='monospace'?'"Courier New", monospace':style.fontFamily}]));
              const items=orderedPdfLines(content.items.filter(item=>'str' in item),page.getViewport({scale:1,rotation:0}).width).flatMap(line=>line.map((item,index)=>({...item,hasEOL:index===line.length-1})));
              controller.enqueue({...content,styles,items});controller.close();
            }catch(error){controller.error(error);}}});
            const value=Reflect.get(page,key,page);return typeof value==='function'?value.bind(page):value;
          }});pageCache.set(sheet,proxy);return proxy;
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
      linkService.setDocument(documentProxy);
      viewer.setDocument(documentProxy);
    }
    const finish=()=>{
      focusSettleRef.current?.();
      stopped=true;lifecycle.abort();initialized.current=false;viewerRef.current=null;refreshRef.current=()=>{};viewer?.setDocument(null as unknown as PDFDocumentProxy);element.replaceChildren();
    };
    const clickLink=(event:MouseEvent)=>{
      const link=(event.target as Element|null)?.closest<HTMLAnchorElement>('.annotationLayer a[href], .textLayer a[href]');
      if(!link||link.matches('.internalLink, [data-internal-link] a')||!container.contains(link)||!/^https?:\/\//i.test(link.href))return;
      event.preventDefault();
      event.stopPropagation();
      window.open(link.href,'_blank','noopener,noreferrer');
    };
    container.addEventListener('click',clickLink,true);
    void start().catch(error=>{if(!stopped)latest.current.onError(error);});
    return()=>{container.removeEventListener('click',clickLink,true);finish();};
    // A viewport update must not reload PDF buffers or destroy live selections.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[options.pdf,options.module,jump]);
  useEffect(()=>{
    const viewer=viewerRef.current,viewport=options.viewportRef.current;
    if(!viewer||!viewport||!initialized.current)return;
    const view=viewer.getPageView(viewer.currentPageNumber-1);
    const top=view?(viewport.scrollTop-offsetOf(view.div))/view.div.clientHeight:0;
    const left=viewport.scrollLeft/Math.max(1,viewport.scrollWidth-viewport.clientWidth);
    const next=options.zoom==='fit'?'page-width':options.zoom==='page'?'page-fit':String(options.zoom);
    if(typeof options.zoom==='number'?Math.abs(viewer.currentScale-options.zoom)<.001:String(viewer.currentScaleValue)===next)return;
    latest.current.onProgrammaticScroll?.();
    if(typeof options.zoom==='number'){
      viewer.updateScale({scaleFactor:options.zoom/viewer.currentScale,drawingDelay:180});
      viewer.refresh();
    }else viewer.currentScaleValue=next;
    if(view)viewport.scrollTop=offsetOf(view.div)+top*view.div.clientHeight;
    viewport.scrollLeft=left*Math.max(0,viewport.scrollWidth-viewport.clientWidth);
    viewer.update();refreshRef.current();
  },[options.zoom,offsetOf,options.viewportRef]);
  useEffect(()=>{
    const viewport=options.viewportRef.current;if(!viewport)return;
    let pinch:{distance:number;scale:number}|undefined;
    const zoomAt=(scale:number,x:number,y:number)=>{
      const viewer=viewerRef.current;if(!viewer||!initialized.current)return;
      const bounded=Math.max(.2,Math.min(3,scale));
      viewer.updateScale({scaleFactor:bounded/viewer.currentScale,origin:[x,y],drawingDelay:160});
      latest.current.onZoom(viewer.currentScale);
    };
    const wheel=(event:WheelEvent)=>{
      if(!(event.ctrlKey||event.metaKey)||!viewerRef.current)return;
      event.preventDefault();zoomAt(viewerRef.current.currentScale*Math.exp(Math.max(-.25,Math.min(.25,-event.deltaY*.002))),event.clientX,event.clientY);
    };
    const distance=(touches:TouchList)=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY);
    const start=(event:TouchEvent)=>{if(event.touches.length!==2||!viewerRef.current)return;event.preventDefault();pinch={distance:Math.max(8,distance(event.touches)),scale:viewerRef.current.currentScale};};
    const move=(event:TouchEvent)=>{if(!pinch||event.touches.length!==2)return;event.preventDefault();zoomAt(pinch.scale*distance(event.touches)/pinch.distance,(event.touches[0].clientX+event.touches[1].clientX)/2,(event.touches[0].clientY+event.touches[1].clientY)/2);};
    const end=()=>{pinch=undefined;};
    viewport.addEventListener('wheel',wheel,{passive:false});viewport.addEventListener('touchstart',start,{passive:false});viewport.addEventListener('touchmove',move,{passive:false});viewport.addEventListener('touchend',end);viewport.addEventListener('touchcancel',end);
    return()=>{viewport.removeEventListener('wheel',wheel);viewport.removeEventListener('touchstart',start);viewport.removeEventListener('touchmove',move);viewport.removeEventListener('touchend',end);viewport.removeEventListener('touchcancel',end);};
  },[options.viewportRef]);
  useEffect(()=>{
    const viewport=options.viewportRef.current;if(!viewport)return;
    let frame=0,timer:ReturnType<typeof setTimeout>|undefined,previousWidth=viewport.clientWidth,previousHeight=viewport.clientHeight;
    const finish=()=>{
      clearTimeout(timer);timer=undefined;
      if(!resizing.current)return;
      resizing.current=false;
      const viewer=viewerRef.current;if(!viewer||!initialized.current)return;
      if(latest.current.focus)focusRegion(latest.current.focus,false);
      else{
        const view=viewer.getPageView(viewer.currentPageNumber-1),top=view?(viewport.scrollTop-offsetOf(view.div))/Math.max(1,view.div.clientHeight):0;
        const zoom=latest.current.fitOnResize?'fit':latest.current.zoom;
        if(zoom==='fit'||zoom==='page'){
          viewer.currentScaleValue=zoom==='fit'?'page-width':'page-fit';
          if(view)viewport.scrollTop=offsetOf(view.div)+top*view.div.clientHeight;
          if(zoom==='fit')viewport.scrollLeft=0;
          if(zoom!==latest.current.zoom)latest.current.onZoom(zoom);
        }
      }
      // Cancel the pending PDF.js raster timer and draw once at final size.
      viewer.refresh();refreshRef.current();
    };
    const commit=()=>{
      frame=0;const viewer=viewerRef.current,width=viewport.clientWidth,height=viewport.clientHeight;
      if(!viewer||!initialized.current||latest.current.active===false||width<1||height<1)return;
      if(width===previousWidth&&height===previousHeight)return;
      previousWidth=width;previousHeight=height;
      resizing.current=true;clearTimeout(timer);timer=setTimeout(finish,180);
      latest.current.onProgrammaticScroll?.();
      if(latest.current.focus){focusRegion(latest.current.focus,false,180);return;}
      const view=viewer.getPageView(viewer.currentPageNumber-1),bounds=view?.div.getBoundingClientRect(),area=viewport.getBoundingClientRect();
      const top=bounds?(area.top-bounds.top)/Math.max(1,bounds.height):0;
      const zoom=latest.current.fitOnResize?'fit':latest.current.zoom;
      if(view&&(zoom==='fit'||zoom==='page')){
        const fitWidth=width/view.div.clientWidth*viewer.currentScale,fitHeight=height/view.div.clientHeight*viewer.currentScale;
        const scale=zoom==='fit'?fitWidth:Math.min(fitWidth,fitHeight);
        viewer.updateScale({scaleFactor:scale/viewer.currentScale,drawingDelay:180});
        if(view)viewport.scrollTop=offsetOf(view.div)+top*view.div.clientHeight;
        if(zoom==='fit')viewport.scrollLeft=0;
      }
    };
    const resize=new ResizeObserver(commit);
    const ended=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{commit();finish();});};
    window.addEventListener('research-reader-resize-end',ended);
    resize.observe(viewport);return()=>{resize.disconnect();cancelAnimationFrame(frame);clearTimeout(timer);resizing.current=false;window.removeEventListener('research-reader-resize-end',ended);};
  },[options.viewportRef,focusRegion,offsetOf]);
  return {hosts,jump,focusRegion,restoreView,clearFocusInsets,cancelFocusMotion,offsetOf,viewerRef};
}
