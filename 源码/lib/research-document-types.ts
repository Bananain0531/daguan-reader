import {z} from 'zod/v3';
import {researchVisionImageBytes, researchVisionLimits, researchVisionSourceSchema} from './research-vision-types';

export const RESEARCH_DOCUMENT_VISION_VERSION = 'document-vision-v1';
export const researchDocumentLimits = {pages: 500, summaryCharacters: 4000, visualContextCharacters: 20_000} as const;

/** A page-level observation generated from that physical page's actual pixels. */
export const researchVisualPageSchema = z.object({
  page: z.number().int().min(1).max(researchDocumentLimits.pages),
  summary: z.string().trim().min(1).max(researchDocumentLimits.summaryCharacters),
  hasVisuals: z.boolean(),
}).strict();
export type ResearchVisualPage = z.infer<typeof researchVisualPageSchema>;

export const researchDocumentVisionRequestSchema = z.object({
  title: z.string().trim().min(1).max(500),
  sources: z.array(researchVisionSourceSchema).min(1).max(researchVisionLimits.images),
}).strict().superRefine((input, ctx) => {
  if (new Set(input.sources.map(source => source.page)).size !== input.sources.length)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sources'], message: '页面图文读取不能包含重复页码。'});
  if (input.sources.some(source => {
    const region = source.image.region;
    return region.x !== 0 || region.y !== 0 || region.width !== 1 || region.height !== 1;
  })) ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sources'], message: '全文图文读取需要提供完整页面。'});
  if (input.sources.reduce((size, source) => size + researchVisionImageBytes(source.image), 0) > researchVisionLimits.imageBytes)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sources'], message: '本批页面图像合计超过 4 MB，请缩小页面图像后重试。'});
  if (input.sources.reduce((size, source) => size + (source.context?.length || 0), 0) > researchVisionLimits.totalContextCharacters)
    ctx.addIssue({code: z.ZodIssueCode.custom, path: ['sources'], message: '本批页面参考文字过长，请缩短后重试。'});
});
export type ResearchDocumentVisionRequest = z.infer<typeof researchDocumentVisionRequestSchema>;
export const researchDocumentVisionAnswerSchema = z.object({
  pages: z.array(researchVisualPageSchema).min(1).max(researchVisionLimits.images),
}).strict();
export const researchDocumentVisionResponseSchema = researchDocumentVisionAnswerSchema.extend({
  cacheKey: z.string().min(1).max(160),
}).strict();
export type ResearchDocumentVisionResponse = z.infer<typeof researchDocumentVisionResponseSchema>;
