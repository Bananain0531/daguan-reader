import {useEffect, useRef, type RefObject} from 'react';

type Paging = {page: number; count: number; ready: boolean; goTo: (page: number, atEnd: boolean) => void};

/** A fresh vertical gesture at the paper's boundary turns one PDF page. */
export function useResearchScrollPaging(viewportRef: RefObject<HTMLDivElement | null>, enabled: boolean, paging: Paging) {
  const current = useRef(paging);
  current.current = paging;

  useEffect(() => {
    if (!enabled || !viewportRef.current) return;
    const viewport = viewportRef.current;
    const atTop = () => viewport.scrollTop <= 2;
    const atBottom = () => viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2;
    let lastWheel = 0, distance = 0, turned = false;
    let touch: {x: number; y: number; top: boolean; bottom: boolean} | undefined;

    function turn(delta: number) {
      const {ready, page, count, goTo} = current.current;
      const next = page + Math.sign(delta);
      if (!ready || next < 1 || next > count) return;
      goTo(next, delta < 0);
    }

    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const now = performance.now();
      if (now - lastWheel > 180) { distance = 0; turned = false; }
      lastWheel = now;
      if (turned || (event.deltaY < 0 ? !atTop() : !atBottom())) return;
      if (Math.sign(distance) !== Math.sign(event.deltaY)) distance = 0;
      distance += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
      if (Math.abs(distance) >= 40) { turned = true; turn(distance); }
    }

    function start(event: TouchEvent) {
      touch = undefined;
      if (event.touches.length !== 1 || (event.target instanceof Element && event.target.closest('button,input,textarea,a,select'))) return;
      const point = event.touches[0];
      touch = {x: point.clientX, y: point.clientY, top: atTop(), bottom: atBottom()};
    }
    function end(event: TouchEvent) {
      const gesture = touch;
      touch = undefined;
      if (!gesture || event.touches.length || !event.changedTouches.length) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && viewport.contains(selection.anchorNode)) return;
      const point = event.changedTouches[0];
      const dy = gesture.y - point.clientY;
      if (Math.abs(dy) < 48 || Math.abs(dy) <= Math.abs(gesture.x - point.clientX)) return;
      if (dy < 0 ? gesture.top && atTop() : gesture.bottom && atBottom()) turn(dy);
    }
    function cancel() { touch = undefined; }
    viewport.addEventListener('wheel', wheel, {passive: true});
    viewport.addEventListener('touchstart', start, {passive: true});
    viewport.addEventListener('touchend', end, {passive: true});
    viewport.addEventListener('touchcancel', cancel);
    return () => {
      viewport.removeEventListener('wheel', wheel);
      viewport.removeEventListener('touchstart', start);
      viewport.removeEventListener('touchend', end);
      viewport.removeEventListener('touchcancel', cancel);
    };
  }, [enabled, viewportRef]);
}
