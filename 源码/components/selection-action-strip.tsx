'use client';

import {useLayoutEffect, useRef, type PointerEvent, type ReactNode} from 'react';

function updateScrollEdges(strip: HTMLDivElement) {
  const remaining = strip.scrollWidth - strip.clientWidth - strip.scrollLeft;
  strip.toggleAttribute('data-hidden-start', strip.scrollLeft > 1);
  strip.toggleAttribute('data-hidden-end', remaining > 1);
}

export function SelectionActionStrip({children}: {children: ReactNode}) {
  const ref = useRef<HTMLDivElement>(null);
  const mouseDrag = useRef<{x: number; scroll: number} | null>(null);
  const dragged = useRef(false);
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const measure = () => updateScrollEdges(strip);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);
  // Touch and trackpads use native scrolling. Allow a mouse to drag the phone preview too.
  function beginDrag(event: PointerEvent<HTMLDivElement>) {
    dragged.current = false;
    mouseDrag.current = null;
    const strip = event.currentTarget;
    if (event.pointerType === 'mouse' && event.button === 0 && strip.scrollWidth > strip.clientWidth) {
      mouseDrag.current = {x: event.clientX, scroll: strip.scrollLeft};
    }
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const origin = mouseDrag.current;
    if (!origin || event.buttons !== 1) return;
    const distance = event.clientX - origin.x;
    if (!dragged.current && Math.abs(distance) < 6) return;
    const strip = event.currentTarget;
    if (!dragged.current) strip.setPointerCapture(event.pointerId);
    dragged.current = true;
    strip.scrollLeft = origin.scroll - distance;
  }

  return <div ref={ref} className="reader-selection-scroll" onScroll={event => updateScrollEdges(event.currentTarget)}
    onPointerDown={beginDrag} onPointerMove={moveDrag}
    onPointerUp={() => {mouseDrag.current = null;}} onPointerCancel={() => {mouseDrag.current = null;}}
    onClickCapture={event => {
      if (dragged.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    {children}
  </div>;
}
