import {z} from 'zod/v3';

export const researchLimits = {
  pages: 500, documentCharacters: 2_000_000, pageCharacters: 100_000,
  // Native text + page observations each allow 2M UTF-16 units. Canonical JSON
  // may use six bytes per unit (escaped controls/lone surrogates); allow the
  // bounded history/selection and structural overhead too. Model budgets below
  // remain unchanged: accepting a document does not send all of it to the AI.
  selectionCharacters: 12_000, selectionSegments: 8, requestBytes: 26_000_000,
  overviewCharacters: 36_000, questionCharacters: 22_000,
} as const;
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
