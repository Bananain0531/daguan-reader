'use client';

import {Fragment,useLayoutEffect,useRef,useState,type ComponentPropsWithoutRef} from 'react';
import {visiblePagedRanges,type PagedSelection} from '@/lib/paged-reader';
import {placeSelectionToolbar,selectionToolbarFrame,type SelectionToolbarPosition} from '@/lib/reader-selection-position';

type Props = Omit<ComponentPropsWithoutRef<'div'>,'style'> & {
  box:{x:number;y:number};
  mobileSelection?:PagedSelection;
};

const edge=4;

export function ReaderSelectionToolbar({box,mobileSelection,children,...props}:Props) {
  const menuRef=useRef<HTMLDivElement>(null);
  const [position,setPosition]=useState<SelectionToolbarPosition|null>(null);

  useLayoutEffect(()=>{
    const menu=menuRef.current;
    if(!menu)return;
    if(!mobileSelection){
      const place=()=>{
        const {width,height}=menu.getBoundingClientRect();
        const left=Math.max(edge,Math.min(window.innerWidth-edge-width,box.x));
        const top=Math.max(edge,Math.min(window.innerHeight-edge-height,box.y));
        setPosition(previous=>previous?.left===left&&previous.top===top?previous:{left,top,side:'below'});
      };
      place();
      const observer=new ResizeObserver(place);
      observer.observe(menu);
      window.addEventListener('resize',place);
      return ()=>{observer.disconnect();window.removeEventListener('resize',place);};
    }
    const reader=menu.closest('main');
    const viewport=reader?.querySelector<HTMLElement>('.paged-reader-viewport,.mobile-scroll-reader-viewport');
    if(!reader||!viewport)return;

    const place=()=>{
      const content=viewport.querySelector<HTMLElement>('.paged-reader-stack,.mobile-scroll-content');
      if(!content){setPosition(null);return;}
      const frame=selectionToolbarFrame(reader.getBoundingClientRect(),edge);
      menu.style.setProperty('--selection-viewport-width',Math.max(0,frame.right-frame.left)+'px');
      const selected=visiblePagedRanges(content,mobileSelection).flatMap(range=>[...range.getClientRects()]);
      const next=placeSelectionToolbar(selected,viewport.getBoundingClientRect(),frame,menu.getBoundingClientRect());
      setPosition(previous=>previous?.left===next?.left&&previous?.top===next?.top&&previous?.side===next?.side?previous:next);
    };

    let frame=0;
    const queue=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(place);};
    place();
    const observer=new ResizeObserver(queue);
    observer.observe(menu);
    observer.observe(viewport);
    viewport.addEventListener('scroll',queue,{passive:true});
    viewport.addEventListener('animationend',queue);
    window.addEventListener('resize',queue);
    window.visualViewport?.addEventListener('resize',queue);
    window.visualViewport?.addEventListener('scroll',queue);
    return ()=>{
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener('scroll',queue);
      viewport.removeEventListener('animationend',queue);
      window.removeEventListener('resize',queue);
      window.visualViewport?.removeEventListener('resize',queue);
      window.visualViewport?.removeEventListener('scroll',queue);
    };
  },[mobileSelection,box.x,box.y]);

  const rangeKey=mobileSelection&&JSON.stringify([mobileSelection.start,mobileSelection.end]);
  return <div {...props} ref={menuRef} data-selection-placement={mobileSelection?position?.side:undefined}
    style={mobileSelection
      ? {left:position?.left??edge,top:position?.top??edge,visibility:position?'visible':'hidden'}
      : {left:position?.left??box.x,top:position?.top??box.y}}>
    <Fragment key={rangeKey}>{children}</Fragment>
  </div>;
}
