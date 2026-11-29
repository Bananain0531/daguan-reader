import type {ResearchTranslationPage} from './research-translation-types';
/** Geometry-only text ordering; the displayed PDF page is never reflowed. */
export type PdfTextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};
export type ResearchPdfPage = {page: number; text: string};
export type ResearchPdfSelectionRect = {x: number; y: number; width: number; height: number};
export type ResearchPdfSelection = {text: string; page: number; context: string; rects?: ResearchPdfSelectionRect[]};
export type ResearchPdfInfo = {title: string; pageCount: number; pages: ResearchPdfPage[];translationPages?:ResearchTranslationPage[]};

export const RESEARCH_PDF_MAX_BYTES = 60 * 1024 * 1024;
export const RESEARCH_PDF_MAX_PAGES = 500;

type TextLine<T extends PdfTextItem> = {items: T[]; x: number; right: number; y: number; height: number};

export function cleanResearchText(value: string): string {
  return value.replace(/\u0000/g, '').replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2')
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function textLines<T extends PdfTextItem>(items: T[]): TextLine<T>[] {
  const sorted = items.filter(item => item.str && item.transform.length >= 6
    && Number.isFinite(item.transform[4]) && Number.isFinite(item.transform[5]))
    .slice().sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const rows: Array<{y: number; items: T[]}> = [];
  for (const item of sorted) {
    const row = rows.at(-1);
    const tolerance = Math.max(2, Math.min(4, Math.abs(item.height || item.transform[3]) * .28));
    if (row && Math.abs(row.y - item.transform[5]) <= tolerance) row.items.push(item);
    else rows.push({y: item.transform[5], items: [item]});
  }
  const lines: TextLine<T>[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.transform[4] - b.transform[4]);
    let line: TextLine<T> | undefined;
    for (const item of row.items) {
      const x = item.transform[4], right = x + Math.abs(item.width || 0);
      const height = Math.max(1, Math.abs(item.height || item.transform[3]));
      if (line && x - line.right <= Math.max(10, Math.min(line.height, height) * 1.8)) {
        line.items.push(item); line.right = Math.max(line.right, right); line.height = Math.max(line.height, height);
      } else {
        line = {items: [item], x, right, y: row.y, height};
        lines.push(line);
      }
    }
  }
  return lines;
}

function columnSplit<T extends PdfTextItem>(lines: TextLine<T>[], pageWidth: number): number | null {
  if (lines.length < 12 || !Number.isFinite(pageWidth) || pageWidth <= 0) return null;
  const body = lines.filter(line => line.right - line.x > 30 && line.items.some(item => /[A-Za-z]{3}/.test(item.str)));
  if (body.length < 12) return null;
  let best: {split: number; score: number} | undefined;
  for (let ratio = .25; ratio <= .75; ratio += .025) {
    const split = pageWidth * ratio;
    const left = body.filter(line => line.right < split - 4);
    const right = body.filter(line => line.x > split + 4);
    const across = body.length - left.length - right.length;
    if (left.length < 5 || right.length < 5 || across > body.length * .28) continue;
    const overlapTop = Math.min(Math.max(...left.map(line => line.y)), Math.max(...right.map(line => line.y)));
    const overlapBottom = Math.max(Math.min(...left.map(line => line.y)), Math.min(...right.map(line => line.y)));
    if (overlapTop - overlapBottom < 45) continue;
    const paired = left.filter(line => right.some(other => Math.abs(other.y - line.y) < Math.max(8, line.height)));
    if (paired.length < 4) continue;
    const score = Math.min(left.length, right.length) * 3 + paired.length - across * 2 - Math.abs(ratio - .5);
    if (!best || score > best.score) best = {split, score};
  }
  return best?.split ?? null;
}

/** Sort full-width headings first, then each column within the section below. */
export function orderedPdfLines<T extends PdfTextItem>(items: T[], pageWidth: number): T[][] {
  const lines = textLines(items);
  const split = columnSplit(lines, pageWidth);
  if (split === null) return lines.map(line => line.items);
  const output: TextLine<T>[] = [];
  let band: TextLine<T>[] = [];
  const flush = () => {
    output.push(...band.filter(line => line.x + (line.right - line.x) / 2 < split),
      ...band.filter(line => line.x + (line.right - line.x) / 2 >= split));
    band = [];
  };
  for (const line of lines) {
    if (line.x < split - 4 && line.right > split + 4) {flush(); output.push(line);}
    else band.push(line);
  }
  flush();
  return output.map(line => line.items);
}

export function orderedPdfItems<T extends PdfTextItem>(items: T[], pageWidth: number): T[] {
  return orderedPdfLines(items, pageWidth).flat();
}

export function researchPageText<T extends PdfTextItem>(items: T[], pageWidth: number): string {
  return cleanResearchText(orderedPdfLines(items, pageWidth).map(line => {
    let text = '';
    let previous: T | undefined;
    for (const item of line) {
      const gap = previous ? item.transform[4] - previous.transform[4] - Math.abs(previous.width) : 0;
      if (previous && gap > Math.max(.5, Math.abs(item.height) * .12) && !/\s$/.test(text) && !/^\s/.test(item.str)) text += ' ';
      text += item.str;
      previous = item;
    }
    return text;
  }).join('\n'));
}

export function researchSelectionContext(pageText: string, selection: string, limit = 3600): string {
  const text = cleanResearchText(pageText).replace(/\s+/g, ' ');
  const needle = cleanResearchText(selection).replace(/\s+/g, ' ');
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return text.slice(0, limit);
  const start = Math.max(0, index - Math.max(300, Math.floor((limit - needle.length) / 2)));
  return text.slice(start, Math.max(index + needle.length, start + limit)).slice(0, Math.max(limit, needle.length));
}

export function searchResearchPages(pages: ResearchPdfPage[], query: string): Array<{page: number; count: number; excerpt: string}> {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  return pages.flatMap(page => {
    const text = page.text.replace(/\s+/g, ' '), haystack = text.toLocaleLowerCase();
    const first = haystack.indexOf(needle);
    if (first < 0) return [];
    let count = 0, start = 0, found = 0;
    while ((found = haystack.indexOf(needle, start)) >= 0) {
      count++; start = found + needle.length;
      if (count >= 1000) break;
    }
    return [{page: page.page, count, excerpt: `${first > 45 ? '…' : ''}${text.slice(Math.max(0, first - 45), first + needle.length + 85)}${first + needle.length + 85 < text.length ? '…' : ''}`}];
  });
}
