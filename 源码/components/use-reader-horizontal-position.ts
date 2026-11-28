'use client';
import {useCallback,useEffect,useRef,useState,type HTMLAttributes,type KeyboardEvent,type PointerEvent} from 'react';

export type ReaderHorizontalMode='english'|'chinese'|'research';
export type ReaderHorizontalOptions={mode:ReaderHorizontalMode;owner?:string;viewportWidth:number;contentWidth:number;inset?:number;persist?:boolean};
export type ReaderHorizontalPosition={offsetX:number;minOffset:number;maxOffset:number;canMove:boolean;dragging:boolean;moveBy:(pixels:number)=>void;center:()=>void;handleProps:HTMLAttributes<HTMLDivElement>};
// Reader placement is a per-library, per-mode UI preference for this app session.
// It is independent of book positions, annotation anchors, and portable library data.
const placements=new Map<string,number>();
export function readerHorizontalBounds(viewportWidth:number,contentWidth:number,inset=8){
  if(!Number.isFinite(viewportWidth)||!Number.isFinite(contentWidth)||viewportWidth<=0||contentWidth<=0)return {minOffset:0,maxOffset:0};
  const half=(viewportWidth-contentWidth)/2;
  // A fitting sheet stays entirely visible. For a zoomed sheet, either edge can be brought into view.
  const extent=half>=0?Math.max(0,half-Math.max(0,inset)):-half+Math.max(0,inset);
  return {minOffset:-extent,maxOffset:extent};
}
export function useReaderHorizontalPosition({mode,owner='local',viewportWidth,contentWidth,inset=8,persist=true}:ReaderHorizontalOptions):ReaderHorizontalPosition{
  const key=JSON.stringify([owner,mode]),{minOffset,maxOffset}=readerHorizontalBounds(viewportWidth,contentWidth,inset);
  const [saved,setSaved]=useState(()=>({key,value:placements.get(key)||0})),[dragging,setDragging]=useState(false);
  const desired=saved.key===key?saved.value:placements.get(key)||0,offsetX=Math.max(minOffset,Math.min(maxOffset,desired)),canMove=maxOffset-minOffset>=1;
  const active=useRef<{key:string;pointerId:number;startX:number;offset:number;target:HTMLDivElement}|null>(null);
  const latest=useRef({key,minOffset,maxOffset,offsetX,canMove,persist});latest.current={key,minOffset,maxOffset,offsetX,canMove,persist};
  const move=useCallback((value:number)=>{
    const state=latest.current;if(!Number.isFinite(value))return;const next=Math.max(state.minOffset,Math.min(state.maxOffset,value));
    if(state.persist)placements.set(state.key,next);
    setSaved({key:state.key,value:next});
  },[]);
  const end=useCallback(()=>{const drag=active.current;active.current=null;setDragging(false);if(drag?.target.hasPointerCapture(drag.pointerId))drag.target.releasePointerCapture(drag.pointerId);},[]);
  const onPointerDown=useCallback((event:PointerEvent<HTMLDivElement>)=>{
    if(event.button!==0||!latest.current.canMove)return;
    event.preventDefault();event.stopPropagation();const target=event.currentTarget;
    active.current={key:latest.current.key,pointerId:event.pointerId,startX:event.clientX,offset:latest.current.offsetX,target};
    target.setPointerCapture(event.pointerId);target.focus({preventScroll:true});setDragging(true);
  },[]);
  const onPointerMove=useCallback((event:PointerEvent<HTMLDivElement>)=>{
    const drag=active.current;if(!drag||drag.pointerId!==event.pointerId)return;
    if(drag.key!==latest.current.key){end();return;}
    event.preventDefault();event.stopPropagation();move(drag.offset+event.clientX-drag.startX);
  },[end,move]);
  const onKeyDown=useCallback((event:KeyboardEvent<HTMLDivElement>)=>{
    const step=event.shiftKey?64:16;
    if(event.key==='ArrowLeft'){event.preventDefault();event.stopPropagation();move(latest.current.offsetX-step);}
    else if(event.key==='ArrowRight'){event.preventDefault();event.stopPropagation();move(latest.current.offsetX+step);}
    else if(event.key==='Home'||event.key==='Enter'){event.preventDefault();event.stopPropagation();move(0);}
    else if(event.key==='Escape'&&active.current){event.preventDefault();event.stopPropagation();end();}
  },[end,move]);
  useEffect(()=>{if(active.current&&active.current.key!==key)end();},[key,end]);
  useEffect(()=>()=>{const drag=active.current;active.current=null;if(drag?.target.hasPointerCapture(drag.pointerId))drag.target.releasePointerCapture(drag.pointerId);},[]);
  return {offsetX,minOffset,maxOffset,canMove,dragging,moveBy:pixels=>move(latest.current.offsetX+pixels),center:()=>move(0),handleProps:{role:'slider',tabIndex:0,'aria-label':'左右移动阅读页','aria-orientation':'horizontal','aria-valuemin':Math.round(minOffset),'aria-valuemax':Math.round(maxOffset),'aria-valuenow':Math.round(offsetX),'aria-valuetext':Math.abs(offsetX)<1?'居中':`${offsetX<0?'向左':'向右'} ${Math.round(Math.abs(offsetX))} 像素`,'aria-disabled':!canMove,title:canMove?'左右拖动阅读页；方向键微调，Home 居中':'阅读页已占满当前宽度；扩大窗口或缩小页面后可左右移动',onPointerDown,onPointerMove,onPointerUp:event=>{if(event.pointerId===active.current?.pointerId){event.preventDefault();event.stopPropagation();end();}},onPointerCancel:end,onLostPointerCapture:()=>{active.current=null;setDragging(false);},onKeyDown}};
}
