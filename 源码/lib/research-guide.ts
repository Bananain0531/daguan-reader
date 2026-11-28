import {z} from 'zod/v3';
import {researchVisualPageSchema} from './research-document-types';
import {researchAnswerSchema, type ResearchPage} from './research-types';
import {researchImageRegionSchema} from './research-vision-types';
import type {ResearchFigure} from './research-figures';

export const researchGuideKey = (id: string) => 'research:guide:' + id;
const sourceSchema = z.object({page: z.number().int().min(1).max(500), text: z.string().max(850)}).strict();
const figureSchema = z.object({
  id: z.string().min(1).max(200), kind: z.enum(['figure', 'table']), label: z.string().max(150),
  caption: z.string().max(12000), page: z.number().int().min(1).max(500), region: researchImageRegionSchema,
  thumbnail: z.string().max(160000).regex(/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
  references: z.array(sourceSchema).max(4),
}).strict();
export const researchGuideSchema = z.object({
  version: z.literal(1), pageCount: z.number().int().min(1).max(500), figures: z.array(figureSchema),
  scannedPages: z.array(z.number().int().min(1).max(500)).max(500), hasText: z.boolean(),
  visionPages: z.array(z.number().int().min(1).max(500)).max(500).optional(),
  pageEvidence: z.array(researchVisualPageSchema).max(500).optional(),
  overviewIncludesPageEvidence: z.literal(true).optional(),
  overview: researchAnswerSchema.extend({scope: z.string().max(12000)}).nullable(),
}).strict().superRefine((guide, ctx) => {
  const pages = [...guide.scannedPages, ...(guide.visionPages ?? []), ...(guide.overview?.citedPages ?? [])];
  const evidence = guide.pageEvidence || [];
  const checked = new Set(guide.visionPages);
  if (evidence.some(item => !checked.has(item.page)) || new Set(evidence.map(item => item.page)).size !== evidence.length)
    ctx.addIssue({code: 'custom', message: '图文摘要必须对应唯一的已读原页。'});
  if (guide.overviewIncludesPageEvidence && (!guide.overview || evidence.length !== guide.pageCount))
    ctx.addIssue({code: 'custom', message: '图文导读缺少已处理的页面。'});
  for (const section of guide.overview?.sections ?? []) pages.push(...section.pages);
  for (const figure of guide.figures) pages.push(figure.page, ...figure.references.map(ref => ref.page));
  if (pages.some(page => page > guide.pageCount))
    ctx.addIssue({code: 'custom', message: '导读引用了 PDF 范围以外的页码。'});
  if (new Set(guide.figures.map(figure => figure.id)).size !== guide.figures.length ||
      new Set(guide.scannedPages).size !== guide.scannedPages.length ||
      guide.visionPages && new Set(guide.visionPages).size !== guide.visionPages.length)
    ctx.addIssue({code: 'custom', message: '导读中存在重复的图表编号或扫描页。'});
});
export type ResearchGuide = z.infer<typeof researchGuideSchema>;
export type IndexedFigure = ResearchGuide['figures'][number];

/** Merge page checkpoints from the same content-addressed PDF. A checked page
 * with zero figures is a valid result and supersedes its old layout guesses. */
export function mergeResearchGuide(current: ResearchGuide | undefined, incoming: ResearchGuide): ResearchGuide {
  if (!current) return incoming;
  const checked = new Set(current.visionPages || []);
  const evidencePages = new Set(current.pageEvidence?.map(item => item.page));
  const newEvidence = incoming.pageEvidence?.filter(item => !evidencePages.has(item.page)) || [];
  const fresh = new Set([...(incoming.visionPages ?? []).filter(page => !checked.has(page)), ...newEvidence.map(item => item.page)]);
  const base = (!current.hasText && incoming.hasText) ||
    (!current.figures.length && incoming.figures.length && !checked.size) ? incoming : current;
  // A joint overview upgrades a legacy text-only overview after every page is read.
  const upgrade = !current.overviewIncludesPageEvidence && incoming.overviewIncludesPageEvidence;
  const overview = upgrade ? incoming.overview : current.overview ?? incoming.overview;
  const overviewPatch = {overview, ...(upgrade || current.overviewIncludesPageEvidence ? {overviewIncludesPageEvidence: true as const} : {})};
  if (!fresh.size && !(base !== current && checked.size))
    return base.overview === overview && !upgrade ? base : {...base, ...overviewPatch};
  const figures = [
    ...current.figures.filter(figure => checked.has(figure.page) && !fresh.has(figure.page)),
    ...incoming.figures.filter(figure => fresh.has(figure.page)),
    ...base.figures.filter(figure => !checked.has(figure.page) && !fresh.has(figure.page)),
  ].sort((a,b) => a.page-b.page);
  return {...base, figures, ...overviewPatch, visionPages: [...new Set([...checked, ...fresh])].sort((a,b)=>a-b),
    ...(current.pageEvidence || newEvidence.length ? {pageEvidence: [...(current.pageEvidence ?? []), ...newEvidence].sort((a,b)=>a.page-b.page)} : {})};
}

export function hasVisionIndex(guide: ResearchGuide) {
  return guide.visionPages?.length === guide.pageCount;
}

const referencePattern = /(?:\b(fig(?:ure)?|table)\.?\s*|(图|表)\s*)(S?\d+(?:[.-]\d+)*|[IVXLCDM]+)([a-z])?(?![a-z0-9])/gi;
export function figureMentions(text: string) {
  return [...text.matchAll(referencePattern)].map(match => {
    const kind = /table|表/i.test(match[1] || match[2]) ? 'table' : 'figure';
    const number = match[3].toLowerCase();
    return {start: match.index!, end: match.index! + match[0].length, label: match[0],
      key: kind + ':' + number + (match[4] || '').toLowerCase(), group: kind + ':' + number};
  });
}

export function figureLookup(figures: readonly ResearchFigure[]) {
  const labels = new Map<string, ResearchFigure | null>();
  for (const figure of figures) {
    const mention = figureMentions(figure.label)[0];
    if (mention?.start === 0) labels.set(mention.key, labels.has(mention.key) ? null : figure);
  }
  return (mention: ReturnType<typeof figureMentions>[number]) =>
    labels.has(mention.key) ? labels.get(mention.key) : labels.get(mention.group);
}

export function indexFigureReferences(figures: ResearchFigure[], pages: ResearchPage[]): IndexedFigure[] {
  if (!figures.length) return [];
  const lookup = figureLookup(figures);
  const refs = new Map<string, IndexedFigure['references']>();
  for (const page of pages) {
    for (const paragraph of page.text.split(/\n\s*\n/)) {
      const line = paragraph.replace(/\s+/g, ' ').trim();
      for (const mention of figureMentions(line)) {
        const figure = lookup(mention);
        if (!figure) continue;
        const list = refs.get(figure.id) || [];
        if (list.length >= 4) continue;
        const caption = figure.caption.replace(/\s+/g, ' ').trim();
        if (figure.page === page.page && caption && (line.startsWith(caption) || line.slice(mention.start).startsWith(caption))) continue;
        const text = line.slice(Math.max(0, mention.start - 220), mention.end + 380).trim();
        if (!list.some(ref => ref.page === page.page && ref.text === text)) list.push({page: page.page, text});
        refs.set(figure.id, list);
      }
    }
  }
  return figures.map(figure => ({...figure, references: refs.get(figure.id) || []}));
}

export function figureQuestionContext(figure: IndexedFigure, citation?: {page: number; text: string}) {
  const references = citation ? [citation, ...figure.references.filter(ref => ref.text !== citation.text)] : figure.references;
  return [figure.label + '（第 ' + figure.page + ' 页）', figure.caption,
    ...references.map(ref => '正文引用 · 第 ' + ref.page + ' 页\n' + ref.text),
  ].filter(Boolean).join('\n\n');
}
