import {
  forwardRef, Fragment, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type Ref,
} from 'react';
import {
  clearPaperSelection, capturePagedSelection, comparePagedPosition, hidePagedNativeSelection, pagedSourcePoint, pagedTextPoint, safePagedOffset, visiblePagedRanges,
  type PagedPosition, type PagedSelection, type PagedSelectionRect, type PageInfo,
} from '@/lib/paged-reader';
import type {ReaderBook} from '@/lib/sample-book';
import type {PagedReaderHandle, PagedReaderProps} from './paged-reader';
import './mobile-scroll-reader.css';

export type ScrollRangeStage = 'idle' | 'start' | 'end' | 'confirm';
export type MobileScrollReaderHandle = PagedReaderHandle;
type Props = PagedReaderProps & {
  renderChapterHeading?: (chapter: number) => ReactNode;
  renderChapterBeforeParagraph?: (chapter: number, paragraph: number) => ReactNode;
  onRangeStage?: (stage: ScrollRangeStage) => void;
};
type Chunk = {
  chapter: number;
  from: number;
  to: number;
  lengths: number[];
  images: number[];
  heading: boolean;
};
type WindowRange = {first: number; end: number};
type ViewAnchor = {point: PagedPosition; top: number; scroll: number};
type Gesture = {id: number; x: number; y: number; timer: ReturnType<typeof setTimeout>; moved: boolean; held: boolean};
const firstPoint = (chapter: number): PagedPosition => ({chapter, paragraph: 0, offset: 0});
const samePoint = (a: PagedPosition, b: PagedPosition) => comparePagedPosition(a, b) === 0;
const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity: 'word'}) : null;

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

function makeChunks(book: ReaderBook): Chunk[] {
  const imageAssets = new Map(book.assets?.map(asset => [asset.id, asset]));
  const chunks: Chunk[] = [];
  book.chapters.forEach((chapter, index) => {
    let from = 0;
    let lengths: number[] = [];
    let units = 0;
    const ratios = new Map<number, number[]>();
    for (const image of chapter.illustrations || []) {
      const asset = imageAssets.get(image.imageId);
      if (!asset?.width || !asset.height) continue;
      const list = ratios.get(image.beforeParagraph) || [];
      list.push(asset.height / asset.width);
      ratios.set(image.beforeParagraph, list);
    }
    const flush = (to: number) => {
      const images: number[] = [];
      for (let p = from; p < to; p++) images.push(...(ratios.get(p) || []));
      if (to === chapter.paragraphs.length) images.push(...(ratios.get(to) || []));
      chunks.push({chapter: index, from, to, lengths, images, heading: from === 0});
      from = to;
      units = 0;
      lengths = [];
    };
    chapter.paragraphs.forEach((paragraph, p) => {
      let wide = 0;
      for (let i = 0; i < paragraph.length; i++) {
        const code = paragraph.charCodeAt(i);
        if (code >= 0x2e80 && code <= 0xffef) wide++;
      }
      const weight = (paragraph.length - wide) * .55 + wide;
      if (lengths.length && (lengths.length >= 12 || units + weight > 1800)) flush(p);
      lengths.push(weight);
      units += weight;
    });
    flush(chapter.paragraphs.length);
  });
  return chunks;
}

function indexAt(offsets: number[], offset: number) {
  let low = 0, high = Math.max(0, offsets.length - 2);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

function chunkAt(chunks: Chunk[], point: PagedPosition) {
  let low = 0, high = Math.max(0, chunks.length - 1);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    const item = chunks[middle];
    if (item.chapter < point.chapter || (item.chapter === point.chapter && item.from <= point.paragraph)) low = middle;
    else high = middle - 1;
  }
  return low;
}

function rangeAt(offsets: number[], top: number, height: number): WindowRange {
  const extra = Math.max(420, height * .8);
  return {
    first: indexAt(offsets, Math.max(0, top - extra)),
    end: Math.min(offsets.length - 1, 1 + indexAt(offsets, top + height + extra)),
  };
}

function charRect(paragraph: HTMLElement, offset: number): DOMRect | DOMRectReadOnly {
  const length = paragraph.textContent?.length || 0;
  if (!length) return paragraph.getBoundingClientRect();
  const content = paragraph.textContent || '';
  const start = safePagedOffset(content, Math.min(offset, length - 1));
  const end = Math.min(length, start + (content.codePointAt(start)! > 0xffff ? 2 : 1));
  const a = pagedTextPoint(paragraph, start), b = pagedTextPoint(paragraph, end);
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  return range.getClientRects()[0] || paragraph.getBoundingClientRect();
}

function linePoint(paragraph: HTMLElement, y: number, end: boolean): PagedPosition {
  const chapter = Number(paragraph.dataset.chapter), index = Number(paragraph.dataset.paragraph);
  const bounds = paragraph.getBoundingClientRect();
  const text = paragraph.textContent || '';
  if (y <= bounds.top) return {chapter, paragraph: index, offset: 0};
  if (y >= bounds.bottom) return {chapter, paragraph: index, offset: text.length};
  let low = 0, high = text.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const rect = charRect(paragraph, middle);
    if (end ? rect.top < y : rect.bottom <= y) low = middle + 1;
    else high = middle;
  }
  return {chapter, paragraph: index, offset: safePagedOffset(text, low)};
}

function sourceRect(root: HTMLElement, point: PagedPosition, heading: boolean) {
  if (heading && point.paragraph === 0 && point.offset === 0) {
    const title = root.querySelector<HTMLElement>('[data-scroll-chapter="' + point.chapter + '"]');
    if (title) return title.getBoundingClientRect();
  }
  const paragraph = root.querySelector<HTMLElement>(
    'p[data-chapter="' + point.chapter + '"][data-paragraph="' + point.paragraph + '"]',
  );
  return paragraph ? charRect(paragraph, point.offset) : undefined;
}

function wordAt(text: string, offset: number) {
  const part = wordSegmenter?.segment(text).containing(offset);
  if (part?.segment.trim()) return {start: part.index, end: part.index + part.segment.length};
  for (const match of text.matchAll(/\p{Script=Han}|[\p{Script=Latin}\p{M}\p{N}'’-]+|[^\s]/gu)) {
    const index = match.index ?? 0;
    if (index > offset) break;
    if (index + match[0].length > offset) return {start: index, end: index + match[0].length};
  }
  return null;
}

function boundedSelection(book: ReaderBook, seed: PagedSelection, target: PagedPosition | PagedSelection): PagedSelection | null {
  const first = 'start' in target ? target.start : target, last = 'end' in target ? target.end : target;
  const start = comparePagedPosition(first, seed.start) < 0 ? first : seed.start;
  const end = comparePagedPosition(last, seed.end) > 0 ? last : seed.end;
  const parts: string[] = [];
  let size = 0;
  for (let c = start.chapter; c <= end.chapter; c++) {
    const paragraphs = book.chapters[c]?.paragraphs || [];
    for (let p = c === start.chapter ? start.paragraph : 0; p < paragraphs.length && (c !== end.chapter || p <= end.paragraph); p++) {
      const from = c === start.chapter && p === start.paragraph ? start.offset : 0;
      const to = c === end.chapter && p === end.paragraph ? end.offset : paragraphs[p].length;
      size += to - from + (parts.length ? 1 : 0);
      if (size > 12000) return null;
      parts.push(paragraphs[p].slice(from, to));
    }
  }
  return {start, end, text: parts.join('\n')};
}

const MobileScrollReader = forwardRef<MobileScrollReaderHandle, Props>(function MobileScrollReader(props, ref) {
  const {book, contentStyle, contentClassName = '', maxWidth = 740, ariaLabel = '书籍正文', indent} = props;
  const latest = useRef(props);
  latest.current = props;
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(() => ({width: window.innerWidth, height: window.innerHeight}));
  const chunks = useMemo(() => makeChunks(book), [book.chapters, book.assets]);
  const font = Number(contentStyle?.fontSize) || 18;
  const line = font * (Number(contentStyle?.lineHeight) || 1.8);
  const paddingX = props.paddingX ?? 20;
  const width = Math.max(120, Math.min(maxWidth, size.width) - paddingX * 2);
  const measured = useMemo(() => new Map<number, number>(), [chunks, width, line, contentStyle?.fontFamily, contentStyle?.fontWeight, indent]);
  const [measureRevision, bumpMeasure] = useState(0);
  const offsets = useMemo(() => {
    const values = [0];
    for (const [index, chunk] of chunks.entries()) {
      const estimated = chunk.lengths.reduce((sum, units) => sum + (Math.max(1, Math.ceil(units * font / width)) * line) + font * .95, 0)
        + chunk.images.reduce((sum, ratio) => sum + Math.min(width * ratio, 560) + 56, 0)
        + (chunk.heading ? 116 : 0) + 2;
      values.push(values[index] + (measured.get(index) ?? estimated));
    }
    return values;
  }, [chunks, font, line, width, measured, measureRevision]);
  const initial = props.location?.point || props.position || firstPoint(props.chapter);
  const [range, setRange] = useState<WindowRange>(() => rangeAt(offsets, offsets[chunkAt(chunks, initial)], size.height));
  const model = useRef({offsets, chunks, range});
  model.current = {offsets, chunks, range};
  const pending = useRef<PagedPosition | null>(initial);
  // Reapply a requested text anchor while virtual chunks settle, until the reader moves.
  const landed = useRef<{point: PagedPosition; scroll: number} | null>(null);
  const stabilize = useRef<ViewAnchor | null>(null), stable = useRef<ViewAnchor | null>(null);
  const position = useRef(initial), visibleEnd = useRef(initial), lastPublished = useRef<string>('');
  const frame = useRef(0), publishTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [stage, setStage] = useState<ScrollRangeStage>('idle');
  const stageRef = useRef<ScrollRangeStage>('idle');
  const seed = useRef<PagedSelection | null>(null), candidate = useRef<PagedSelection | null>(null);
  const candidateRect = useRef<PagedSelectionRect | undefined>(undefined);
  const selected = useRef<PagedSelection | null>(null);
  const [paint, setPaint] = useState<PagedSelection | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const [marks, setMarks] = useState<Array<{top: number; left: number; width: number; height: number}>>([]);
  const gesture = useRef<Gesture | null>(null), suppressClick = useRef(false);

  const pageInfo = useCallback((point: PagedPosition): PageInfo => {
    const paragraphs = latest.current.book.chapters[point.chapter]?.paragraphs.length || 1;
    return {page: Math.floor(point.paragraph / 3), pageCount: Math.max(1, Math.ceil(paragraphs / 3))};
  }, []);

  const readVisible = useCallback(() => {
    const root = content.current, host = viewport.current;
    if (!root || !host) return null;
    const {top, bottom} = host.getBoundingClientRect();
    const y = top + 6;
    const elements = [...root.querySelectorAll<HTMLElement>('p[data-paged-paragraph]')];
    const first = elements.find(node => {
      const rect = node.getBoundingClientRect();
      return rect.bottom > y && rect.top < bottom;
    });
    const last = elements.findLast(node => node.getBoundingClientRect().top < bottom);
    const index = indexAt(model.current.offsets, host.scrollTop + 6);
    const chunk = model.current.chunks[index];
    const fallback = chunk ? {chapter: chunk.chapter, paragraph: chunk.from, offset: 0} : position.current;
    const start = first ? linePoint(first, y, false) : fallback;
    const end = last ? linePoint(last, bottom, true) : start;
    const rect = sourceRect(root, start, false);
    const anchor = {point: start, top: rect ? rect.top - top : 6, scroll: host.scrollTop};
    return {start, end: comparePagedPosition(end, start) >= 0 ? end : start, anchor: rect ? anchor : null};
  }, []);

  const publish = useCallback((target?: PagedPosition) => {
    const visible = readVisible();
    if (!visible) return;
    const start = target || visible.start, end = visible.end;
    stable.current = visible.anchor;
    position.current = start;
    visibleEnd.current = comparePagedPosition(end, start) >= 0 ? end : start;
    const info = pageInfo(start);
    const key = [start.chapter, start.paragraph, start.offset, end.chapter, end.paragraph, end.offset].join(':');
    if (key === lastPublished.current) return;
    lastPublished.current = key;
    latest.current.onPositionChange?.(start, visibleEnd.current, info, visible.start);
    latest.current.onPageChange?.(info);
  }, [readVisible, pageInfo]);

  const updateWindow = useCallback(() => {
    const host = viewport.current;
    if (!host || pending.current) return;
    const current = model.current;
    const next = rangeAt(current.offsets, host.scrollTop, host.clientHeight);
    if (next.first === current.range.first && next.end === current.range.end) return;
    stabilize.current = readVisible()?.anchor || null;
    setRange(next);
  }, [readVisible]);

  const scroll = useCallback(() => {
    if (landed.current && landed.current.scroll !== viewport.current?.scrollTop) landed.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(updateWindow);
    if (publishTimer.current !== undefined) return;
    publishTimer.current = setTimeout(() => {
      publishTimer.current = undefined;
      if (!pending.current) publish(landed.current?.point);
    }, 95);
  }, [updateWindow, publish]);

  const goTo = useCallback((point: PagedPosition) => {
    pending.current = point;
    landed.current = null;
    position.current = point;
    visibleEnd.current = point;
    stabilize.current = null;
    const host = viewport.current;
    const current = model.current;
    setRange(rangeAt(current.offsets, current.offsets[chunkAt(current.chunks, point)], host?.clientHeight || window.innerHeight));
  }, []);

  useLayoutEffect(() => {
    const root = content.current, host = viewport.current;
    if (!root || !host) return;
    const target = pending.current ?? landed.current?.point;
    if (target) {
      const index = chunkAt(chunks, target);
      if (index < range.first || index >= range.end) {
        // The old window can commit while the new range or width is being measured.
        setRange(rangeAt(offsets, offsets[index], host.clientHeight));
        return;
      }
      const rect = sourceRect(root, target, true);
      if (rect) {
        const inset = target.paragraph === 0 && target.offset === 0 ? 0 : 28;
        const correction = rect.top - host.getBoundingClientRect().top - inset;
        if (Math.abs(correction) > .5) host.scrollTop += correction;
        landed.current = {point: target, scroll: host.scrollTop};
      }
      pending.current = null;
      stabilize.current = null;
      publish(target);
      return;
    }
    const previous = stabilize.current;
    stabilize.current = null;
    if (previous) {
      const rect = sourceRect(root, previous.point, false);
      if (rect) {
        const difference = rect.top - host.getBoundingClientRect().top - previous.top + host.scrollTop - previous.scroll;
        if (Math.abs(difference) > .5) host.scrollTop += difference;
      }
    }
  });

  useLayoutEffect(() => {
    const host = viewport.current;
    if (!host) return;
    const observe = new ResizeObserver(() => {
      const next = {width: host.clientWidth, height: host.clientHeight};
      if (!next.width || !next.height) return;
      setSize(previous => {
        if (previous.width === next.width && previous.height === next.height) return previous;
        stabilize.current ??= stable.current || readVisible()?.anchor || null;
        return next;
      });
      updateWindow();
    });
    observe.observe(host);
    return () => observe.disconnect();
  }, [readVisible, updateWindow]);

  useLayoutEffect(() => {
    const root = content.current, host = viewport.current;
    if (!root || !host) return;
    const observe = new ResizeObserver(entries => {
      let changed = false;
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset.scrollChunk);
        const height = entry.target.getBoundingClientRect().height;
        if (height > 0 && Math.abs((measured.get(index) || 0) - height) > .4) {
          measured.set(index, height);
          changed = true;
        }
      }
      if (changed) {
        const previous = stable.current;
        stabilize.current ??= previous && Math.abs(previous.scroll - host.scrollTop) < 1 ? previous : readVisible()?.anchor || null;
        bumpMeasure(value => value + 1);
      }
    });
    root.querySelectorAll('[data-scroll-chunk]').forEach(element => observe.observe(element));
    return () => observe.disconnect();
  }, [range.first, range.end, measured, readVisible]);

  useLayoutEffect(() => {
    if (props.location?.point) goTo(props.location.point);
  }, [props.location?.nonce, props.location?.point, goTo]);

  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    clearTimeout(publishTimer.current);
    clearTimeout(gesture.current?.timer);
  }, []);

  const notifyStage = useCallback((next: ScrollRangeStage) => {
    stageRef.current = next;
    setStage(next);
    latest.current.onRangeStage?.(next);
  }, []);

  const resetSelection = useCallback(() => {
    if (!selected.current && stageRef.current === 'idle') return false;
    seed.current = candidate.current = selected.current = null;
    candidateRect.current = undefined;
    setPaint(null);
    setTooLong(false);
    notifyStage('idle');
    clearPaperSelection(content.current);
    latest.current.onSelection?.(null, {crossPage: false, phase: 'cleared'});
    return true;
  }, [notifyStage]);

  const applySelection = useCallback((value: PagedSelection, targetRect?: PagedSelectionRect) => {
    if (stageRef.current === 'start') {
      seed.current = value;
      setPaint(value);
      notifyStage('end');
      latest.current.onSelection?.(value, {crossPage: false, phase: 'extending'});
      clearPaperSelection(content.current);
      return;
    }
    if (stageRef.current === 'end' || stageRef.current === 'confirm') {
      if (!seed.current) return;
      const next = boundedSelection(latest.current.book, seed.current, value);
      if (!next) {
        candidate.current = null;
        setTooLong(true);
        setPaint(seed.current);
        notifyStage('end');
        return;
      }
      candidate.current = next;
      candidateRect.current = targetRect;
      setTooLong(false);
      setPaint(next);
      notifyStage('confirm');
      return;
    }
    const previous = selected.current;
    if (previous && samePoint(previous.start, value.start) && samePoint(previous.end, value.end)) return;
    selected.current = value;
    setPaint(value);
    const selection = window.getSelection();
    const rect = targetRect ?? (selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : undefined);
    latest.current.onSelection?.(value, {rect, crossPage: false, phase: 'complete'});
  }, [notifyStage]);

  const readSelection = useCallback(() => content.current && capturePagedSelection(content.current, latest.current.book), []);
  const capture = useCallback(() => {
    const value = readSelection();
    if (value && stageRef.current === 'idle') applySelection(value);
    return stageRef.current === 'idle' ? selected.current : null;
  }, [applySelection, readSelection]);

  const toggleRangeExtension = useCallback((range?:PagedSelection) => {
    if (stageRef.current !== 'idle') {
      resetSelection();
      return;
    }
    seed.current = range || readSelection() || selected.current;
    selected.current = null;
    setPaint(seed.current);
    notifyStage(seed.current ? 'end' : 'start');
    clearPaperSelection(content.current);
    latest.current.onSelection?.(seed.current, {crossPage: false, phase: 'extending'});
  }, [notifyStage, readSelection, resetSelection]);

  function confirmSelection() {
    const value = candidate.current;
    if (!value) return;
    const rect = candidateRect.current;
    candidateRect.current = undefined;
    seed.current = candidate.current = null;
    selected.current = value;
    notifyStage('idle');
    setPaint(value);
    clearPaperSelection(content.current);
    latest.current.onSelection?.(value, {rect, crossPage: true, phase: 'complete'});
  }

  const currentPoint = useCallback(() => {
    if (!pending.current && viewport.current && viewport.current.scrollTop !== stable.current?.scroll) {
      return readVisible()?.start ?? position.current;
    }
    return position.current;
  }, [readVisible]);

  useImperativeHandle(ref, () => ({
    goTo,
    turnPage: delta => {
      const host = viewport.current;
      host?.scrollBy({top: delta * host.clientHeight * .9, behavior: 'instant'});
    },
    getPosition: currentPoint,
    getVisibleEnd: () => visibleEnd.current,
    captureSelection: capture,
    hideNativeSelection: () => hidePagedNativeSelection(content.current, latest.current.book, applySelection),
    getPageInfo: () => pageInfo(currentPoint()),
    dismissSelection: resetSelection,
    toggleRangeExtension,
  }), [goTo, capture, applySelection, pageInfo, currentPoint, resetSelection, toggleRangeExtension]);

  useEffect(() => {
    if (!props.mobile) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const selectionChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const value = readSelection();
        if (value) applySelection(value);
      }, 80);
    };
    document.addEventListener('selectionchange', selectionChanged);
    return () => {document.removeEventListener('selectionchange', selectionChanged);clearTimeout(timer);};
  }, [applySelection, props.mobile, readSelection]);

  useLayoutEffect(() => {
    const root = content.current;
    if (!root || !paint) {
      setMarks(previous => previous.length ? [] : previous);
      return;
    }
    const box = root.getBoundingClientRect();
    const values = visiblePagedRanges(root, paint).flatMap(item => [...item.getClientRects()])
      .filter(rect => rect.width && rect.height)
      .map(rect => ({left: rect.left - box.left, top: rect.top - box.top, width: rect.width, height: rect.height}));
    const unique = [...new Map(values.map(value => [Object.values(value).map(n => n.toFixed(1)).join(':'), value])).values()];
    setMarks(unique);
  }, [paint, range.first, range.end, offsets, contentStyle?.fontFamily]);

  function sourceAt(x: number, y: number) {
    const root = content.current;
    const doc = document as Document & {caretPositionFromPoint?: (x: number, y: number) => {offsetNode: Node; offset: number} | null};
    const caret = doc.caretPositionFromPoint?.(x, y);
    const range = caret ? null : document.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode || range?.startContainer;
    if (!root || !node) return null;
    const point = pagedSourcePoint(root, node, caret?.offset ?? range!.startOffset);
    if (!point) return null;
    const text = book.chapters[point.chapter]?.paragraphs[point.paragraph] || '';
    point.offset = safePagedOffset(text, point.offset);
    return {point, text};
  }

  function touchStart(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (!event.isPrimary || event.button !== 0 || (event.pointerType !== 'touch' && stageRef.current === 'idle')) return;
    clearTimeout(gesture.current?.timer);
    const {pointerId: id, clientX: x, clientY: y} = event;
    const timer = setTimeout(() => {
      const active = gesture.current, hit = sourceAt(x, y);
      if (event.pointerType !== 'touch' || !active || active.id !== id || active.moved || !hit) return;
      const word = wordAt(hit.text, Math.min(hit.text.length - 1, hit.point.offset));
      if (!word) return;
      active.held = true;
      suppressClick.current = true;
      applySelection({
        start: {...hit.point, offset: word.start}, end: {...hit.point, offset: word.end},
        text: hit.text.slice(word.start, word.end),
      });
    }, 470);
    gesture.current = {id, x, y, timer, moved: false, held: false};
  }

  function touchMove(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId || Math.hypot(event.clientX - active.x, event.clientY - active.y) < 9) return;
    active.moved = true;
    clearTimeout(active.timer);
    if (!active.held && stageRef.current === 'idle' && selected.current) resetSelection();
  }

  function cancelTouch() {
    clearTimeout(gesture.current?.timer);
    gesture.current = null;
  }

  function touchEnd(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    cancelTouch();
    if (active.moved || active.held) return;
    if (props.mobile && stageRef.current === 'idle' && selected.current && !readSelection()) {
      resetSelection();
      return;
    }
    if (stageRef.current === 'end' || stageRef.current === 'confirm') {
      const hit = sourceAt(event.clientX, event.clientY);
      if (!hit) return;
      suppressClick.current = true;
      const next = boundedSelection(book, seed.current!, hit.point);
      if (!next) {
        setTooLong(true);
        candidate.current = null;
        setPaint(seed.current);
        notifyStage('end');
        return;
      }
      candidate.current = next;
      candidateRect.current = event.pointerType !== 'touch' && content.current
        ? sourceRect(content.current, hit.point, false) : undefined;
      setTooLong(false);
      setPaint(next);
      notifyStage('confirm');
    }
  }

  function captureMouseSelection(event: MouseEvent<HTMLDivElement>) {
    if (props.mobile || event.button !== 0) return;
    const value = readSelection();
    if (value) {
      const selection = window.getSelection();
      const rect = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : undefined;
      applySelection(value, rect);
    } else if (stageRef.current === 'idle' && event.target instanceof Element && event.target.closest('[data-paged-paragraph]')) {
      resetSelection();
    }
  }

  function renderChunk(chunk: Chunk, index: number) {
    const chapter = book.chapters[chunk.chapter];
    const before = (paragraph: number) => props.renderChapterBeforeParagraph?.(chunk.chapter, paragraph)
      ?? (chunk.chapter === props.chapter ? props.renderBeforeParagraph?.(paragraph) : null);
    return <section className="mobile-scroll-chunk" key={index} data-scroll-chunk={index} data-scroll-chapter={chunk.heading ? chunk.chapter : undefined}>
      {chunk.heading && <div className="mobile-scroll-heading">
        {props.renderChapterHeading?.(chunk.chapter) ?? (chunk.chapter === props.chapter && props.renderHeading ? props.renderHeading() : <h1>{chapter.title}</h1>)}
      </div>}
      {chapter.paragraphs.slice(chunk.from, chunk.to).map((text, relative) => {
        const paragraph = chunk.from + relative;
        return <Fragment key={paragraph}>{before(paragraph)}<p data-paged-paragraph="" data-chapter={chunk.chapter}
          data-paragraph={paragraph} data-zh-chapter={chunk.chapter} data-zh-paragraph={paragraph}
          data-start={0} data-end={text.length} style={{textIndent: indent ? '2em' : undefined}}>
          {text ? props.renderParagraph({chapter: chunk.chapter, paragraph, start: 0, end: text.length, text, isStart: true, isEnd: true}) : <br/>}
        </p></Fragment>;
      })}
      {chunk.to === chapter.paragraphs.length && before(chunk.to)}
    </section>;
  }

  return <div className={'mobile-scroll-reader ' + (props.className || '')} style={props.style} data-scroll-phone={!!props.mobile}>
    <div ref={node => {viewport.current = node;assignRef(props.viewportRef, node);}}
      className="mobile-scroll-reader-viewport" data-mobile-book-surface={props.mobile ? '' : undefined} data-scroll-selection={stage !== 'idle'}
      aria-label="连续阅读区域" tabIndex={0} onScroll={scroll}
      onKeyUp={event => {
        if (props.mobile || (!event.shiftKey && event.key !== 'Shift')) return;
        const value = readSelection();
        if (value) applySelection(value);
      }}
      onKeyDown={event => {if (event.key === 'Escape' && resetSelection()) {event.preventDefault();event.stopPropagation();}}}>
      <div ref={node => {content.current = node;assignRef(props.contentRef, node);}} aria-label={ariaLabel}
        className={'mobile-scroll-content paged-reader-content ' + contentClassName}
        style={{...contentStyle, '--mobile-scroll-width': maxWidth + 'px',...(props.paddingX===undefined?{}:{paddingInline:paddingX})} as CSSProperties}
        onPointerDownCapture={touchStart} onPointerMoveCapture={touchMove} onPointerUpCapture={touchEnd} onPointerCancelCapture={cancelTouch}
        onMouseUpCapture={captureMouseSelection}
        onContextMenu={event => {
          if (stageRef.current !== 'idle' || gesture.current?.held) event.preventDefault();
        }}
        onClickCapture={event => {
          if (!suppressClick.current && stageRef.current === 'idle') return;
          suppressClick.current = false;
          if (!(event.target as HTMLElement).closest('[data-paged-paragraph]')) return;
          event.preventDefault();
          event.stopPropagation();
        }}>
        <div aria-hidden="true" style={{height: offsets[range.first] || 0}}/>
        {chunks.slice(range.first, range.end).map((chunk, index) => renderChunk(chunk, range.first + index))}
        <div aria-hidden="true" style={{height: Math.max(0, (offsets.at(-1) || 0) - (offsets[range.end] || 0))}}/>
        {marks.length > 0 && <div className="mobile-scroll-range-paint" aria-hidden="true">{marks.map((mark, index) => <span key={index} style={mark}/>)}</div>}
      </div>
    </div>
    {stage !== 'idle' && <div className="mobile-scroll-range-tools" role="status">
      <span>{tooLong ? '选段超过 12000 字，请缩小范围' : stage === 'start'
        ? (props.mobile ? '长按要选的起始文字' : '拖选要选的起始文字')
        : stage === 'end' ? (props.mobile ? '上下滑动，点选或长按终点' : '滚动后点选或拖选终点') : '已选终点'}</span>
      {stage === 'confirm' && <button type="button" onClick={confirmSelection}>确认选段</button>}
      <button type="button" onClick={resetSelection}>取消选段</button>
    </div>}
  </div>;
});
export default MobileScrollReader;
