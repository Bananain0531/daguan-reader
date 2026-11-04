import {z} from 'zod/v3';
import {researchVisualPageSchema} from './research-document-types';

export const researchLimits = {
  pages: 500, documentCharacters: 2_000_000, pageCharacters: 100_000,
  // Native text + page observations each allow 2M UTF-16 units. Canonical JSON
  // may use six bytes per unit (escaped controls/lone surrogates); allow the
  // bounded history/selection and structural overhead too. Model budgets below
  // remain unchanged: accepting a document does not send all of it to the AI.
  selectionCharacters: 12_000, selectionSegments: 8, requestBytes: 26_000_000,
  overviewCharacters: 36_000, questionCharacters: 22_000,
} as const;
export const researchActionSchema = z.enum(['translate', 'explain', 'overview', 'question']);
export type ResearchAction = z.infer<typeof researchActionSchema>;
export const researchPageSchema = z.object({
  page: z.number().int().min(1).max(researchLimits.pages),
  text: z.string().max(researchLimits.pageCharacters),
}).strict();
export type ResearchPage = z.infer<typeof researchPageSchema>;
export const researchSelectionSegmentSchema = z.object({
  page: z.number().int().min(1).max(researchLimits.pages),
  text: z.string().trim().min(1).max(researchLimits.selectionCharacters),
}).strict();
export type ResearchSelectionSegment = z.infer<typeof researchSelectionSegmentSchema>;
export const researchSelectionSchema = z.object({
  text: z.string().trim().min(1).max(researchLimits.selectionCharacters),
  page: z.number().int().min(1).max(researchLimits.pages),
  context: z.string().max(20_000).optional(),
  segments: z.array(researchSelectionSegmentSchema).min(1).max(researchLimits.selectionSegments).optional(),
}).strict();
export type ResearchSelection = z.infer<typeof researchSelectionSchema>;
export const researchRequestSchema = z.object({
  action: researchActionSchema,
  title: z.string().trim().min(1).max(500),
  pages: z.array(researchPageSchema).min(1).max(researchLimits.pages),
  visualPages: z.array(researchVisualPageSchema).max(researchLimits.pages).optional(),
  selection: researchSelectionSchema.optional(),
  question: z.string().trim().min(1).max(2_000).optional(),
  history: z.array(z.object({role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(6_000)}).strict()).max(12).optional(),
}).strict().superRefine((request, ctx) => {
  const pageNumbers = new Set(request.pages.map(page => page.page));
  if (pageNumbers.size !== request.pages.length)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['pages'], message: 'PDF 页码不能重复。'});
  if (request.pages.reduce((length, page) => length + page.text.length, 0) > researchLimits.documentCharacters)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['pages'], message: '论文文字超过处理上限。'});
  const visualPages = request.visualPages || [];
  const documentAction = request.action === 'overview' || request.action === 'question';
  if (visualPages.length && !documentAction)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['visualPages'], message: '页面图文证据仅用于论文概览和问答。'});
  if (new Set(visualPages.map(page => page.page)).size !== visualPages.length)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['visualPages'], message: '页面图文证据不能包含重复页码。'});
  if (visualPages.some(page => !pageNumbers.has(page.page)))
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['visualPages'], message: '图文证据页码不在本次论文中。'});
  if (!request.pages.some(page => page.text.trim()) && !(documentAction && visualPages.length))
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['pages'], message: 'PDF 没有可提取文字，扫描件需先进行 OCR。'});
  if ((request.action === 'translate' || request.action === 'explain') && !request.selection)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['selection'], message: '请先选中论文中的文字。'});
  if (request.selection && !pageNumbers.has(request.selection.page))
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['selection', 'page'], message: '选文页码不在本次论文中。'});
  if (request.selection?.segments) {
    const segments = request.selection.segments;
    if (segments.length && segments[0].page !== request.selection.page)
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['selection', 'page'], message: '选文起始页码与首段不一致。'});
    if (segments.some(segment => !pageNumbers.has(segment.page)))
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['selection', 'segments'], message: '接续选文的页码不在本次论文中。'});
    if (segments.map(segment => segment.text).join('\n\n').length > researchLimits.selectionCharacters)
      ctx.addIssue({code: z.ZodIssueCode.custom, path: ['selection', 'segments'], message: '接续选文超过 12000 字符，请缩短后重试。'});
  }
  if (request.action === 'question' && !request.question)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['question'], message: '请填写论文问题。'});
});
export type ResearchRequest = z.infer<typeof researchRequestSchema>;

const pageReferences = z.array(z.number().int().min(1).max(researchLimits.pages)).max(40);
export const researchAnswerSchema = z.object({
  title: z.string().trim().min(1).max(160),
  answer: z.string().trim().min(1).max(12_000),
  sections: z.array(z.object({
    heading: z.string().trim().min(1).max(160),
    content: z.string().trim().min(1).max(5_000),
    pages: pageReferences,
  }).strict()).max(10),
  citedPages: pageReferences,
}).strict();
export type ResearchResult = z.infer<typeof researchAnswerSchema> & {scope: string};

