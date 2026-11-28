import {z} from 'zod/v3';
import {researchVisualPageSchema} from './research-document-types';
import {AnalysisError} from './analysis-material';
import {researchImageRegionSchema, researchVisionSourceSchema} from './research-vision-types';

export const researchFigureDetectionRequestSchema = researchVisionSourceSchema.extend({
  title: z.string().trim().min(1).max(500),
  documentId: z.string().regex(/^pdf-[a-f0-9]{64}$/).optional(),
}).strict().refine(({image: {region}}) =>
  region.x === 0 && region.y === 0 && region.width === 1 && region.height === 1,
  '图表识别需要整页 PDF 图像。');

export type ResearchFigureDetectionRequest = z.infer<typeof researchFigureDetectionRequestSchema>;

const detectionSchema = z.object({
  kind: z.enum(['figure', 'table']),
  label: z.string().trim().max(150),
  caption: z.string().trim().max(3000),
  region: researchImageRegionSchema,
}).strict();
export type DetectedResearchFigure = z.infer<typeof detectionSchema>;

const answerSchema = researchVisualPageSchema.extend({
  figures: z.array(detectionSchema).max(32),
}).strict();

export function validateFigureDetectionAnswer(value: unknown, source: ResearchFigureDetectionRequest) {
  const parsed = answerSchema.safeParse(value);
  if (!parsed.success) throw new AnalysisError('AI 返回的页面摘要或图表信息不完整，可重试这一页。', 502);
  if (parsed.data.page !== source.page) throw new AnalysisError('AI 返回的图表页码与原页不一致，可重试这一页。', 502);
  if (parsed.data.figures.length && !parsed.data.hasVisuals)
    throw new AnalysisError('AI 返回的图表与页面摘要标记不一致，可重试这一页。', 502);
  const {width, height} = source.image;
  if (parsed.data.figures.some(({region}) => region.width * width < 2 || region.height * height < 2))
    throw new AnalysisError('AI 返回的图表区域太小，无法从原页读取。请重试这一页。', 502);
  return parsed.data;
}
