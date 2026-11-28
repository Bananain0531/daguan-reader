'use client';

import {useEffect, useRef, type RefObject} from 'react';

type PinchPoint = {x: number; y: number};

function spacing(touches: TouchList) {
  return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
}

/** Preview a two-finger gesture in one pane, then render that pane once. */
export function useResearchTouchZoom(
  viewportRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  scale: number,
  onZoom: (scale: number, point: PinchPoint) => void,
) {
  const current = useRef({scale, onZoom});
  current.current = {scale, onZoom};

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !enabled) return;
    let pinch: {distance: number; initial: number; next: number; paper: HTMLElement; point: PinchPoint} | null = null;

    const localPair = (touches: TouchList) => touches.length === 2
      && viewport.contains(touches[0].target as Node) && viewport.contains(touches[1].target as Node);

    const finish = (commit: boolean) => {
      if (!pinch) return;
      const {paper, initial, next, point} = pinch;
      pinch = null;
      paper.style.removeProperty('scale');
      paper.style.removeProperty('transform-origin');
      viewport.removeAttribute('data-pinch-zoom');
      if (commit && Math.abs(initial - next) >= .02) current.current.onZoom(Math.round(next * 100) / 100, point);
    };

    const start = (event: TouchEvent) => {
      if (!localPair(event.touches)) {
        finish(false);
        return;
      }
      const paper = viewport.querySelector<HTMLElement>('.rpv-paper-wrap');
      if (!paper?.querySelector('canvas[data-rendered-page]')) return;
      if (event.cancelable) event.preventDefault();

      const point = {
        x: (event.touches[0].clientX + event.touches[1].clientX) / 2,
        y: (event.touches[0].clientY + event.touches[1].clientY) / 2,
      };
      const bounds = paper.getBoundingClientRect();
      paper.style.transformOrigin = (point.x - bounds.left) + 'px ' + (point.y - bounds.top) + 'px';
      viewport.setAttribute('data-pinch-zoom', '');
      pinch = {distance: Math.max(8, spacing(event.touches)), initial: current.current.scale, next: current.current.scale, paper, point};
    };

    const move = (event: TouchEvent) => {
      if (!pinch) return;
      if (!localPair(event.touches)) {
        finish(false);
        return;
      }
      if (event.cancelable) event.preventDefault();
      pinch.next = Math.max(.2, Math.min(3, pinch.initial * spacing(event.touches) / pinch.distance));
      pinch.paper.style.scale = String(pinch.next / pinch.initial);
    };

    const end = (event: TouchEvent) => {
      if (event.touches.length < 2) {
        if (pinch && event.cancelable) event.preventDefault();
        finish(true);
      }
    };
    const cancel = () => finish(false);
    viewport.addEventListener('touchstart', start, {passive: false});
    viewport.addEventListener('touchmove', move, {passive: false});
    viewport.addEventListener('touchend', end, {passive: false});
    viewport.addEventListener('touchcancel', cancel);
    return () => {
      cancel();
      viewport.removeEventListener('touchstart', start);
      viewport.removeEventListener('touchmove', move);
      viewport.removeEventListener('touchend', end);
      viewport.removeEventListener('touchcancel', cancel);
    };
  }, [enabled, viewportRef]);
}
