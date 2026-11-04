import type {ResearchPdfSelectionRect} from './research-pdf';

type ViewportRect = {left: number; top: number; width: number; height: number};
export const RESEARCH_HIGHLIGHT_MAX_RECTS = 300;

/** Store line fragments relative to the original page, independent of zoom/DPR. */
export function normalizeResearchSelectionRects(rectangles: ViewportRect[], bounds: ViewportRect): {rects: ResearchPdfSelectionRect[]; overflow: boolean} {
  if (![bounds.left, bounds.top, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return {rects: [], overflow: false};
  if (rectangles.length > 20000) return {rects: [], overflow: true};
  const seen = new Set<string>();
  const clipped = rectangles.flatMap(rect => {
    if (![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return [];
    const x = Math.max(0, rect.left - bounds.left), y = Math.max(0, rect.top - bounds.top);
    const right = Math.min(bounds.width, rect.left - bounds.left + rect.width), bottom = Math.min(bounds.height, rect.top - bounds.top + rect.height);
    if (right - x < .4 || bottom - y < .4) return [];
    const normalized = {x: x / bounds.width, y: y / bounds.height, width: (right - x) / bounds.width, height: (bottom - y) / bounds.height};
    const key = Object.values(normalized).map(value => Math.round(value * 100000)).join(':');
    if (seen.has(key)) return [];
    seen.add(key);
    return [{x, y, width: right - x, height: bottom - y}];
  });
  // A browser may report both a text fragment and its enclosing container.
  // Remove the broad container, never paint its intervening column/page gaps.
  const fragments = clipped.filter(candidate => {
    if (candidate.width < bounds.width * .7 && candidate.height < bounds.height * .08) return true;
    const inside = clipped.filter(other => other !== candidate && other.x >= candidate.x - .4 && other.y >= candidate.y - .4
      && other.x + other.width <= candidate.x + candidate.width + .4 && other.y + other.height <= candidate.y + candidate.height + .4
      && (other.width < candidate.width * .9 || other.height < candidate.height * .7));
    if (inside.length < 2) return true;
    if (candidate.height > Math.max(...inside.map(rect => rect.height)) * 1.7) return false;
    return !inside.some((left, index) => inside.slice(index + 1).some(right => {
      const gap = Math.max(left.x, right.x) - Math.min(left.x + left.width, right.x + right.width);
      return Math.abs(left.y - right.y) < Math.min(left.height, right.height) * .3 && gap > Math.min(left.height, right.height) * .8;
    }));
  }).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Array<{x: number; y: number; width: number; height: number}> = [];
  for (const fragment of fragments) {
    // Adjacent words and mixed-font spans can share a line; a column gutter cannot.
    const previous = lines.findLast(rect => Math.abs(rect.y - fragment.y) <= Math.min(rect.height, fragment.height) * .22
      && Math.abs(rect.y + rect.height - fragment.y - fragment.height) <= Math.min(rect.height, fragment.height) * .35
      && fragment.x <= rect.x + rect.width + Math.min(rect.height, fragment.height) * .65
      && fragment.x + fragment.width >= rect.x - Math.min(rect.height, fragment.height) * .65);
    if (previous) {
      const right = Math.max(previous.x + previous.width, fragment.x + fragment.width), bottom = Math.max(previous.y + previous.height, fragment.y + fragment.height);
      previous.x = Math.min(previous.x, fragment.x); previous.y = Math.min(previous.y, fragment.y);
      previous.width = right - previous.x; previous.height = bottom - previous.y;
    } else {
      lines.push({...fragment});
      if (lines.length > RESEARCH_HIGHLIGHT_MAX_RECTS) return {rects: [], overflow: true};
    }
  }
  if (lines.length > RESEARCH_HIGHLIGHT_MAX_RECTS) return {rects: [], overflow: true};
  return {rects: lines.map(rect => ({x: rect.x / bounds.width, y: rect.y / bounds.height, width: rect.width / bounds.width, height: rect.height / bounds.height})), overflow: false};
}

/** Read only selected glyph runs; element Range rectangles can span both columns. */
export function captureResearchSelectionRects(selection: Selection, page: HTMLElement): {rects: ResearchPdfSelectionRect[]; overflow: boolean} {
  const rectangles: ViewportRect[] = [];
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.parentElement?.closest('.rpv-text-layer, .rpv-ocr-text-layer')) continue;
    for (let index = 0; index < selection.rangeCount; index++) {
      const selected = selection.getRangeAt(index);
      if (!selected.intersectsNode(node)) continue;
      let start = node === selected.startContainer ? selected.startOffset : 0;
      let end = node === selected.endContainer ? selected.endOffset : node.length;
      while (start < end && /\s/.test(node.data[start])) start++;
      while (end > start && /\s/.test(node.data[end - 1])) end--;
      if (start >= end) continue;
      const fragment = document.createRange();
      fragment.setStart(node, start); fragment.setEnd(node, end);
      for (const rect of fragment.getClientRects()) rectangles.push({left: rect.left, top: rect.top, width: rect.width, height: rect.height});
    }
  }
  return normalizeResearchSelectionRects(rectangles, page.getBoundingClientRect());
}
