'use client';

import {useCallback, useEffect, useRef, type RefObject} from 'react';

type Point = {x: number; y: number};
type Options = {
  viewportRef: RefObject<HTMLDivElement | null>;
  pageRef: RefObject<HTMLDivElement | null>;
  page: number;
  mobile: boolean;
  enabled: boolean;
  rendering: boolean;
  scale: number;
  zoom: number | 'fit' | 'page';
  onZoom: (scale: number) => void;
};
type Preview = {paper: HTMLElement; page: number; initial: number; next: number; point: Point; position: Point};

/** Composite the complete displayed page during a gesture; rasterize once it settles. */
export function useResearchGestureZoom(options: Options) {
  const {viewportRef, pageRef, mobile, enabled, page} = options;
  const latest = useRef(options); latest.current = options;
  const preview = useRef<Preview | null>(null);
  const pending = useRef(false);
  const cancelCurrent = useRef<(() => void) | null>(null);
  const anchor = useRef<{page: number; scale: number; point: Point; position: Point} | null>(null);
  const clearPreview = useCallback(() => {
    const current = preview.current;
    if (current) {
      current.paper.style.removeProperty('--research-preview-scale');
      current.paper.style.removeProperty('transform-origin');
      current.paper.style.removeProperty('will-change');
    }
    viewportRef.current?.removeAttribute('data-pinch-zoom');
    preview.current = null;
  }, [viewportRef]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let pinch: {distance: number; initial: number} | null = null;
    const begin = (point: Point) => {
      if (preview.current?.page === latest.current.page) return preview.current;
      const host = pageRef.current;
      const paper = host?.closest<HTMLElement>('.rpv-paper-wrap');
      if (!host || !paper || host.querySelector('canvas')?.dataset.renderedPage !== String(latest.current.page)) return null;
      const bounds = host.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return null;
      const position = {x: Math.max(0, Math.min(1, (point.x - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (point.y - bounds.top) / bounds.height))};
      paper.style.transformOrigin = position.x * host.offsetWidth + 'px ' + position.y * host.offsetHeight + 'px';
      paper.style.willChange = 'transform';
      viewport.setAttribute('data-pinch-zoom', '');
      preview.current = {paper, page: latest.current.page, initial: latest.current.scale, next: latest.current.scale, point, position};
      return preview.current;
    };
    const paint = () => {
      frame = 0;
      const current = preview.current;
      if (current) current.paper.style.setProperty('--research-preview-scale', String(current.next / current.initial));
    };
    const update = (next: number) => {
      if (!preview.current) return;
      pending.current = true;
      preview.current.next = Math.max(.2, Math.min(3, next));
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const commit = () => {
      clearTimeout(timer);
      pending.current = false;
      const current = preview.current;
      if (!current || current.page !== latest.current.page) {clearPreview(); return;}
      const next = Math.round(current.next * 100) / 100;
      if (Math.abs(next - latest.current.scale) < .005 && !latest.current.rendering) {clearPreview(); return;}
      anchor.current = {page: current.page, scale: next, point: current.point, position: current.position};
      latest.current.onZoom(next);
    };
    const wheel = (event: WheelEvent) => {
      if (mobile || event.altKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)
        || !(event.target instanceof Element) || !pageRef.current?.parentElement?.contains(event.target)
        || event.target.closest('button,input,textarea,select')) return;
      const current = begin({x:event.clientX,y:event.clientY});
      if (!current) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
      update(current.next * Math.exp(Math.max(-.35, Math.min(.35, -delta * .0015))));
      clearTimeout(timer); timer = setTimeout(commit, 160);
    };
    const pair = (touches: TouchList) => touches.length === 2 && viewport.contains(touches[0].target as Node) && viewport.contains(touches[1].target as Node);
    const distance = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX,touches[0].clientY - touches[1].clientY);
    const start = (event: TouchEvent) => {
      if (!mobile || !pair(event.touches)) return;
      const current = begin({x:(event.touches[0].clientX+event.touches[1].clientX)/2,y:(event.touches[0].clientY+event.touches[1].clientY)/2});
      if (!current) return;
      if (event.cancelable) event.preventDefault();
      clearTimeout(timer);pending.current = true;
      pinch = {distance:Math.max(8,distance(event.touches)),initial:current.next};
    };
    const move = (event: TouchEvent) => {
      if (!pinch || !pair(event.touches)) return;
      if (event.cancelable) event.preventDefault();
      update(pinch.initial * distance(event.touches) / pinch.distance);
    };
    const end = (event: TouchEvent) => {
      if (!pinch || event.touches.length >= 2) return;
      if (event.cancelable) event.preventDefault();
      pinch = null; commit();
    };
    const cancel = () => {clearTimeout(timer);cancelAnimationFrame(frame);frame=0;pinch=null;pending.current=false;anchor.current=null;clearPreview();};
    cancelCurrent.current = cancel;
    viewport.addEventListener('wheel',wheel,{passive:false});
    viewport.addEventListener('touchstart',start,{passive:false});
    viewport.addEventListener('touchmove',move,{passive:false});
    viewport.addEventListener('touchend',end,{passive:false});
    viewport.addEventListener('touchcancel',cancel);
    return () => {
      cancel(); cancelCurrent.current = null;
      viewport.removeEventListener('wheel',wheel);viewport.removeEventListener('touchstart',start);viewport.removeEventListener('touchmove',move);viewport.removeEventListener('touchend',end);viewport.removeEventListener('touchcancel',cancel);
    };
  },[viewportRef,pageRef,mobile,enabled,page,clearPreview]);

  const restore = useCallback((movePaper?: (pixels: number) => void) => {
    const current = latest.current, target = anchor.current;
    if (!target) return false;
    if (pending.current) {
      // A previous raster may finish during a new gesture. Rebase the preview
      // onto that raster before displaying the next frame, without applying zoom twice.
      const active = preview.current, viewport = viewportRef.current, host = pageRef.current;
      if (!active || !viewport || !host || current.rendering || active.initial === current.scale) return false;
      active.paper.style.removeProperty('--research-preview-scale');
      const bounds = host.getBoundingClientRect();
      const dx = bounds.left + bounds.width * active.position.x - active.point.x;
      const dy = bounds.top + bounds.height * active.position.y - active.point.y;
      if (movePaper) movePaper(-dx); else viewport.scrollLeft += dx;
      viewport.scrollTop += dy;
      active.initial = current.scale;
      active.paper.style.transformOrigin = active.position.x * host.offsetWidth + 'px ' + active.position.y * host.offsetHeight + 'px';
      active.paper.style.setProperty('--research-preview-scale', String(active.next / active.initial));
      return true;
    }
    if (target.page !== current.page || target.scale !== current.zoom) {anchor.current=null;clearPreview();return false;}
    if (target.scale !== current.scale || current.rendering) return false;
    const viewport = viewportRef.current;
    clearPreview();
    const bounds = pageRef.current?.getBoundingClientRect();
    if (!viewport || !bounds?.width || !bounds.height) return false;
    anchor.current=null;
    const dx=bounds.left+bounds.width*target.position.x-target.point.x;
    const dy=bounds.top+bounds.height*target.position.y-target.point.y;
    if (movePaper) movePaper(-dx); else viewport.scrollLeft+=dx;
    viewport.scrollTop+=dy;
    return true;
  },[pageRef,viewportRef,clearPreview]);
  const cancel = useCallback(() => cancelCurrent.current?.(), []);
  return {restore, cancel};
}
