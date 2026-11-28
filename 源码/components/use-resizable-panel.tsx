'use client';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type PointerEvent as ReactPointerEvent,type RefObject} from 'react';
import './resizable-reader-panel.css';

type Options={ownerId?:string;mode:string;defaultWidth?:number;minWidth?:number;maxWidth?:number;minContentWidth?:number;mobileBreakpoint?:number;containerRef?:RefObject<HTMLElement|null>;cssWidthProperty?:`--${string}`};
const prefix='transight-panel-width:v1:';
const stores=new Map<string,WidthStore>();
class WidthStore{
  private value:number;private listeners=new Set<()=>void>();
  constructor(readonly key:string,readonly fallback:number){this.value=fallback;if(typeof window!=='undefined')this.read();}
  private read(){try{const saved=JSON.parse(localStorage.getItem(this.key)||'null');if(saved?.version===1&&Number.isFinite(saved.width)&&saved.width>=240&&saved.width<=1600)this.value=saved.width;}catch{}}
  private changed=()=>{this.read();for(const listener of this.listeners)listener();};
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);const storage=(event:StorageEvent)=>{if(event.key===this.key)this.changed();};window.addEventListener('storage',storage);return()=>{this.listeners.delete(listener);window.removeEventListener('storage',storage);};};
  snapshot=()=>this.value;
  serverSnapshot=()=>this.fallback;
  set=(value:number,persist=true)=>{this.value=value;if(persist)this.persist();for(const listener of this.listeners)listener();};
  persist=()=>{try{localStorage.setItem(this.key,JSON.stringify({version:1,width:this.value}));}catch{/* Resizing remains available when browser storage is disabled. */}};
}
function storeFor(owner:string,mode:string,fallback:number){const key=prefix+encodeURIComponent(owner||'guest')+':'+encodeURIComponent(mode);let store=stores.get(key);if(!store){store=new WidthStore(key,fallback);stores.set(key,store);}return store;}
const viewportSnapshot=()=>typeof window==='undefined'?1395:window.innerWidth;
const subscribeViewport=(listener:()=>void)=>{window.addEventListener('resize',listener);return()=>window.removeEventListener('resize',listener);};
const clamp=(value:number,min:number,max:number)=>Math.round(Math.min(max,Math.max(min,value)));
let cancelActiveDrag:(()=>void)|null=null;

export function useResizablePanel({ownerId,mode,defaultWidth=350,minWidth=320,maxWidth=760,minContentWidth=420,mobileBreakpoint=768,containerRef,cssWidthProperty}:Options){
  const store=useMemo(()=>storeFor(ownerId||'',mode,defaultWidth),[ownerId,mode,defaultWidth]);
  const desired=useSyncExternalStore(store.subscribe,store.snapshot,store.serverSnapshot),viewport=useSyncExternalStore(subscribeViewport,viewportSnapshot,()=>1395);
  const [containerWidth,setContainerWidth]=useState<number|null>(null),[dragging,setDragging]=useState(false);
  // A conditional document container may appear after the hook first mounts.
  // ResizeObserver delivers its initial measurement asynchronously.
  useLayoutEffect(()=>{const element=containerRef?.current;if(!element)return;const observer=new ResizeObserver(()=>setContainerWidth(Math.round(element.getBoundingClientRect().width)));observer.observe(element);return()=>observer.disconnect();});
  const available=containerRef&&containerWidth!==null?containerWidth:viewport;
  const maximum=Math.max(minWidth,Math.min(maxWidth,available-(containerRef||viewport>=1280?minContentWidth:64)));
  const width=clamp(desired,minWidth,maximum),canResize=viewport>=mobileBreakpoint;
  const cleanup=useRef<(()=>void)|null>(null);
  useEffect(()=>()=>cleanup.current?.(),[ownerId,mode]);
  const setWidth=useCallback((value:number)=>{if(Number.isFinite(value))store.set(clamp(value,minWidth,maximum));},[store,minWidth,maximum]);
  const resetWidth=useCallback(()=>store.set(clamp(defaultWidth,minWidth,maximum)),[store,defaultWidth,minWidth,maximum]);
  const onPointerDown=useCallback((event:ReactPointerEvent<HTMLDivElement>)=>{
    if(!canResize||event.button!==0||event.isPrimary===false)return;
    event.preventDefault();event.stopPropagation();cancelActiveDrag?.();
    const element=event.currentTarget,startX=event.clientX,startWidth=width,pointerId=event.pointerId;
    const previousCursor=document.body.style.cursor,previousSelect=document.body.style.userSelect;
    let ended=false;document.body.style.cursor='col-resize';document.body.style.userSelect='none';document.documentElement.dataset.readerPanelResizing='true';setDragging(true);
    try{element.setPointerCapture(pointerId);}catch{}
    let proposedWidth = startWidth;
    let frame = 0;
    const liveContainer=cssWidthProperty?containerRef?.current:null;
    const applyWidth = () => {
      frame = 0;
      // The research workspace contains two long documents. Resize its CSS grid
      // directly during a drag; commit React state and persistence on release.
      if (liveContainer && cssWidthProperty) {
        liveContainer.style.setProperty(cssWidthProperty,proposedWidth+'px');
        element.setAttribute('aria-valuenow',String(proposedWidth));
        element.setAttribute('aria-valuetext',`${proposedWidth} 像素`);
        return;
      }
      if (proposedWidth !== store.snapshot()) store.set(proposedWidth, false);
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      next.preventDefault();
      proposedWidth = clamp(startWidth + startX - next.clientX, minWidth, maximum);
      if (!frame) frame = requestAnimationFrame(applyWidth);
    };
    const finish=()=>{if(ended)return;ended=true;cleanup.current=null;if(cancelActiveDrag===finish)cancelActiveDrag=null;
      window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);window.removeEventListener('blur',finish);window.removeEventListener('resize',finish);document.removeEventListener('visibilitychange',hidden);element.removeEventListener('lostpointercapture',finish);
      try{if(element.hasPointerCapture(pointerId))element.releasePointerCapture(pointerId);}catch{}
      document.body.style.cursor=previousCursor;document.body.style.userSelect=previousSelect;delete document.documentElement.dataset.readerPanelResizing;
      if (frame) {
        cancelAnimationFrame(frame);
        applyWidth();
      }
      if(liveContainer)store.set(proposedWidth);
      else store.persist();
      setDragging(false);
      if(liveContainer)window.dispatchEvent(new Event('research-reader-resize-end'));
    };
    const end=(next:PointerEvent)=>{if(next.pointerId===pointerId)finish();},hidden=()=>{if(document.visibilityState==='hidden')finish();};
    cleanup.current=finish;cancelActiveDrag=finish;window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);window.addEventListener('blur',finish);window.addEventListener('resize',finish);document.addEventListener('visibilitychange',hidden);element.addEventListener('lostpointercapture',finish);
  },[canResize,width,store,minWidth,maximum,containerRef,cssWidthProperty]);
  const onKeyDown=useCallback((event:React.KeyboardEvent<HTMLDivElement>)=>{const step=event.shiftKey?50:20;if(event.key==='ArrowLeft'){event.preventDefault();setWidth(width+step);}else if(event.key==='ArrowRight'){event.preventDefault();setWidth(width-step);}else if(event.key==='Home'){event.preventDefault();resetWidth();}else if(event.key==='End'){event.preventDefault();setWidth(maximum);}},[width,setWidth,resetWidth,maximum]);
  return {width,canResize,dragging,minWidth,maxWidth:maximum,setWidth,resetWidth,onPointerDown,onKeyDown,cssWidthProperty};
}
export type ResizablePanelController=ReturnType<typeof useResizablePanel>;
export function PanelResizeHandle({panel,label='调整阅读助手宽度',rightOffset=0,className=''}:{panel:ResizablePanelController;label?:string;rightOffset?:number;className?:string}){
  if(!panel.canResize)return null;
  return <div role="separator" aria-orientation="vertical" aria-label={label} aria-valuemin={panel.minWidth} aria-valuemax={panel.maxWidth} aria-valuenow={panel.width} aria-valuetext={`${panel.width} 像素`} tabIndex={0} className={`reader-panel-resize-handle ${className}`} style={{right:panel.cssWidthProperty?`calc(var(${panel.cssWidthProperty}) + ${rightOffset-6}px)`:panel.width+rightOffset-6} as CSSProperties} data-dragging={panel.dragging||undefined} title="拖动调整宽度；双击或按 Home 恢复默认" onPointerDown={panel.onPointerDown} onKeyDown={panel.onKeyDown} onDoubleClick={panel.resetWidth}><span aria-hidden="true"/></div>;
}
