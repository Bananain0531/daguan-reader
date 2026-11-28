type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
export type SelectionToolbarPosition = {left: number; top: number; side: 'above' | 'below'};

export function selectionToolbarFrame(host: Bounds, edge: number): Bounds {
  const screen = window.visualViewport;
  const left = screen?.offsetLeft ?? 0, top = screen?.offsetTop ?? 0;
  return {
    left: Math.max(host.left, left) + edge,
    right: Math.min(host.right, left + (screen?.width ?? window.innerWidth)) - edge,
    top: Math.max(host.top, top) + edge,
    bottom: Math.min(host.bottom, top + (screen?.height ?? window.innerHeight)) - edge,
  };
}

/** All rectangles are in viewport coordinates. Only the visible text can anchor the toolbar. */
export function placeSelectionToolbar(
  rects: Bounds[], page: Bounds, frame: Bounds, size: Pick<DOMRect, 'width' | 'height'>,
): SelectionToolbarPosition | null {
  const pageTop = Math.max(frame.top, page.top), pageBottom = Math.min(frame.bottom, page.bottom);
  const pageLeft = Math.max(frame.left, page.left), pageRight = Math.min(frame.right, page.right);
  const visible = rects.filter(rect => rect.right > rect.left && rect.bottom > rect.top &&
    rect.bottom > pageTop && rect.top < pageBottom && rect.right > pageLeft && rect.left < pageRight);
  if (!visible.length || pageBottom <= pageTop || pageRight <= pageLeft) return null;

  const top = Math.max(pageTop, Math.min(...visible.map(rect => rect.top)));
  const bottom = Math.min(pageBottom, Math.max(...visible.map(rect => rect.bottom)));
  const start = Math.max(pageLeft, Math.min(...visible.map(rect => rect.left)));
  const end = Math.min(pageRight, Math.max(...visible.map(rect => rect.right)));
  const left = Math.max(frame.left, Math.min(frame.right - size.width, (start + end - size.width) / 2));
  const gap = 8;
  const above = top - gap - size.height, below = bottom + gap;
  if (above >= pageTop) return {left, top: above, side: 'above'};
  if (below + size.height <= pageBottom) return {left, top: below, side: 'below'};
  // A selection can fill the page. Use the reader's surrounding controls as spare space.
  const roomAbove = top - frame.top, roomBelow = frame.bottom - bottom;
  if (roomBelow >= size.height + gap || (roomBelow >= size.height && roomAbove < size.height + gap))
    return {left, top: Math.min(below, frame.bottom - size.height), side: 'below'};
  if (roomAbove >= size.height || roomAbove > roomBelow) return {left, top: Math.max(frame.top, above), side: 'above'};
  return {left, top: Math.max(frame.top, frame.bottom - size.height), side: 'below'};
}
