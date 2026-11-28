import {useEffect, useLayoutEffect, useRef, type RefObject} from 'react';
import {figureLookup, figureMentions, type IndexedFigure} from '@/lib/research-guide';
import {researchSourceTap} from './use-research-touch-reading';

export type FigureCitation = {page: number; text: string};
type OpenFigure = (figure: IndexedFigure, citation?: FigureCitation) => void;

/** Mark the existing PDF text without modifying its text nodes or PDF.js selection geometry. */
export function useResearchFigureLinks(workspace: RefObject<HTMLDivElement | null>, figures: IndexedFigure[] | undefined,
  page: number, enabled: boolean, open: OpenFigure) {
  const latest = useRef(open);
  useLayoutEffect(() => {latest.current = open;}, [open]);
  useEffect(() => {
    const host = workspace.current?.querySelector<HTMLElement>(`.rpv-original-pane .page[data-page-number="${page}"]`);
    if (!host || !enabled || !figures?.length) return;
    const lookup = figureLookup(figures), byId = new Map(figures.map(figure => [figure.id, figure]));
    let marked: HTMLButtonElement[] = [], frame = 0;
    function clear() {for (const button of marked) button.remove(); marked = [];}
    function draw() {
      clear();
      const layer = host!.querySelector<HTMLElement>('.rpv-text-layer');
      const canvas = host!.querySelector('canvas');
      if (!layer || !canvas || Number(canvas.dataset.renderedPage) !== page) return;
      const box = host!.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const chunks: {node: Text; start: number; end: number}[] = [];
      let source = '';
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        if (!text.length) continue;
        // PDF.js may split a figure identifier and its number across runs.
        if (source && !/\s$/.test(source) && !/^\s/.test(text.data)) source += ' ';
        chunks.push({node: text, start: source.length, end: source.length + text.length});
        source += text.data;
      }
      let run = 0;
      for (const mention of figureMentions(source)) {
        const candidate = lookup(mention);
        const figure = candidate && byId.get(candidate.id);
        if (!figure) continue;
        while (run < chunks.length && chunks[run].end <= mention.start) run++;
        if (!chunks[run]) break;
        let end = run;
        while (chunks[end] && chunks[end].end < mention.end) end++;
        if (!chunks[end]) continue;
        const range = document.createRange();
        range.setStart(chunks[run].node, mention.start - chunks[run].start);
        range.setEnd(chunks[end].node, mention.end - chunks[end].start);
        const rect = range.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.width > box.width * .45) continue;
        const link = document.createElement('button');
        link.type = 'button'; link.className = 'research-figure-ref';
        link.setAttribute('aria-label', '查看 ' + mention.label + ' · 原图在第 ' + figure.page + ' 页');
        Object.assign(link.style, {left: (rect.left - box.left) / box.width * 100 + '%',
          top: (rect.top - box.top) / box.height * 100 + '%', width: rect.width / box.width * 100 + '%',
          height: rect.height / box.height * 100 + '%', pointerEvents: 'none'});
        link.onclick = () => latest.current(figure, {page, text: source.slice(Math.max(0, mention.start - 220), mention.end + 380)});
        marked.push(link); host!.append(link);
      }
    }
    const schedule = () => {cancelAnimationFrame(frame); frame = requestAnimationFrame(draw);};
    const at = (x:number,y:number) => marked.find(button => {
      const rect=button.getBoundingClientRect();
      return x>=rect.left && x<=rect.right && y>=rect.top && y<=rect.bottom;
    });
    const clicked = (event: MouseEvent) => {
      if (!window.getSelection()?.isCollapsed || event.button || !event.detail) return;
      const hit = at(event.clientX,event.clientY);
      if (hit) {event.stopPropagation(); hit.click();}
    };
    let pendingTap: ReturnType<typeof setTimeout> | undefined;
    let ignoreNextTap=false;
    function nextTouch() {
      ignoreNextTap=pendingTap!==undefined;
      clearTimeout(pendingTap);pendingTap=undefined;
    }
    const tapped = (event:Event) => {
      if(ignoreNextTap) return;
      const {x,y}=(event as CustomEvent<{x:number;y:number}>).detail;
      const hit=at(x,y);
      if(!hit) return;
      // Leave a second tap free to zoom, without opening the panel between taps.
      pendingTap=setTimeout(()=>{
        pendingTap=undefined;
        const current=at(x,y);
        if(current?.getAttribute('aria-label')===hit.getAttribute('aria-label')) current?.click();
      },280);
    };
    const changes = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        !(node instanceof Element && node.classList.contains('research-figure-ref'))))) schedule();
    });
    changes.observe(host, {childList: true, subtree: true});
    const resize = new ResizeObserver(schedule); resize.observe(host);
    host.addEventListener('click', clicked); host.addEventListener(researchSourceTap, tapped);
    host.addEventListener('touchstart',nextTouch,{passive:true}); schedule();
    return () => {changes.disconnect(); resize.disconnect(); cancelAnimationFrame(frame); clearTimeout(pendingTap);
      host.removeEventListener('click', clicked); host.removeEventListener(researchSourceTap,tapped);
      host.removeEventListener('touchstart',nextTouch); clear();};
  }, [workspace, figures, page, enabled]);
}
