'use client';

import {useEffect, type RefObject} from 'react';

const sourceText = '.rpv-text-layer, .rpv-ocr-text-layer';
const selectableText = sourceText + ', .rpv-page-translation-content';
export const researchSourceTap = 'transight-research-source-tap';

function textPoint(viewport: HTMLElement, x: number, y: number) {
  const caret = document.caretRangeFromPoint?.(x, y);
  const node = caret?.startContainer;
  if (node?.nodeType !== Node.TEXT_NODE || !viewport.contains(node) || !node.parentElement?.closest(selectableText)) return;
  return {node: node as Text, offset: caret!.startOffset};
}

function wordAt(text: string, offset: number) {
  const words = text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu);
  for (const match of words) {
    const start = match.index;
    const end = start + match[0].length;
    if (offset <= end) return {start, end};
  }
}

type TouchOrigin = {id: number; x: number; y: number};
type Gesture = TouchOrigin & (
  {mode: 'pending' | 'panning'} |
  {mode: 'selecting'; node: Text; start: number; end: number}
);

/** Moving first pans the pane. Holding a word first locks that gesture to selection. */
export function useResearchTouchReading(viewportRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const element = viewportRef.current;
    if (!enabled || !element) return;
    const viewport = element;
    let gesture: Gesture | undefined;
    let hold: ReturnType<typeof setTimeout> | undefined;
    let started = 0;

    function cancel() {
      clearTimeout(hold);
      hold = undefined;
      gesture = undefined;
    }

    function start(event: TouchEvent) {
      cancel();
      const target = event.target;
      if (event.touches.length !== 1 || !(target instanceof Element) || target.closest('button, a, input, textarea, select')) return;
      const {identifier: id, clientX: x, clientY: y} = event.touches[0];
      gesture = {mode: 'pending', id, x, y};
      started = performance.now();
      if (!target.closest(selectableText)) return;

      // Use our own selection on the transparent source layer. Translated
      // paragraphs keep their native tap action for opening the full passage.
      if (target.closest(sourceText) && event.cancelable) event.preventDefault();
      hold = setTimeout(() => {
        if (gesture?.mode !== 'pending' || !viewport.querySelector('[aria-busy="false"] canvas[data-rendered-page]')) return;
        const point = textPoint(viewport, x, y);
        const word = point && wordAt(point.node.data, point.offset);
        if (!point || !word) return;
        const selection = window.getSelection();
        if (!selection) return;
        gesture = {mode: 'selecting', id, x, y, node: point.node, ...word};
        selection.setBaseAndExtent(point.node, word.start, point.node, word.end);
      }, 550);
    }

    function move(event: TouchEvent) {
      if (!gesture) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== gesture.id) {
        cancel();
        return;
      }
      const {clientX: x, clientY: y} = touch;

      if (gesture.mode === 'selecting') {
        if (event.cancelable) event.preventDefault();
        const point = textPoint(viewport, x, y);
        if (!point || !viewport.contains(gesture.node)) return;
        const backwards = point.node === gesture.node
          ? point.offset < gesture.start
          : !!(gesture.node.compareDocumentPosition(point.node) & Node.DOCUMENT_POSITION_PRECEDING);
        window.getSelection()?.setBaseAndExtent(
          gesture.node, backwards ? gesture.end : gesture.start, point.node, point.offset,
        );
        return;
      }

      const dx = x - gesture.x;
      const dy = y - gesture.y;
      if (gesture.mode === 'pending' && Math.hypot(dx, dy) <= 9) return;
      clearTimeout(hold);
      if (event.cancelable) event.preventDefault();
      viewport.scrollLeft -= dx;
      viewport.scrollTop -= dy;
      gesture = {mode: 'panning', id: touch.identifier, x, y};
    }

    function end(event: TouchEvent) {
      if (gesture?.mode === 'pending' && event.target instanceof Element && event.target.closest(sourceText)) {
        const selection = window.getSelection();
        // touchstart prevents the native click on the text layer. Forward only a
        // completed stationary tap; drags, pinch and hold-to-select keep their behavior.
        if (selection?.isCollapsed && performance.now()-started < 450 && !event.touches.length) {
          event.target.dispatchEvent(new CustomEvent(researchSourceTap, {bubbles:true, detail:{x:gesture.x,y:gesture.y}}));
        }
        if (selection && viewport.contains(selection.anchorNode)) selection.removeAllRanges();
      } else if (gesture && gesture.mode !== 'pending' && event.cancelable) {
        event.preventDefault();
      }
      cancel();
    }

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
