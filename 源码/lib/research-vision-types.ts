import {z} from 'zod/v3';
import {researchLimits, researchSelectionSchema} from './research-source-types';

export const researchVisionLimits={requestBytes:6_000_000,imageBytes:4_000_000,imagePixels:12_000_000,imageSide:8192,images:9,previousImages:8,contextCharacters:8000,totalContextCharacters:16000,historyCharacters:12000,paperCharacters:researchLimits.questionCharacters,paperExcerpts:researchLimits.pages + researchLimits.selectionSegments} as const;
export const researchImageRegionSchema=z.object({
  x:z.number().finite().min(0).max(1),y:z.number().finite().min(0).max(1),
  width:z.number().finite().positive().max(1),height:z.number().finite().positive().max(1),
}).strict().refine(region=>region.x+region.width<=1.000001&&region.y+region.height<=1.000001,'图像选区超出页面范围。');
export type ResearchImageRegion=z.infer<typeof researchImageRegionSchema>;
export const researchVisionImageSchema=z.object({
  dataUrl:z.string().min(1).max(Math.ceil(researchVisionLimits.imageBytes/3)*4+40).regex(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/),
  width:z.number().int().min(1).max(researchVisionLimits.imageSide),
  height:z.number().int().min(1).max(researchVisionLimits.imageSide),
  region:researchImageRegionSchema,
}).strict().refine(image=>image.width*image.height<=researchVisionLimits.imagePixels,'图像像素过多，请缩小选区。');
export type ResearchVisionImage=z.infer<typeof researchVisionImageSchema>;
export const researchVisionSourceSchema=z.object({
  page:z.number().int().min(1).max(500),image:researchVisionImageSchema,
  context:z.string().max(researchVisionLimits.contextCharacters).optional(),
}).strict();
export type ResearchVisionSource=z.infer<typeof researchVisionSourceSchema>;
/** Decoded length without allocating another copy of the base64 payload. */
export function researchVisionImageBytes(image:ResearchVisionImage):number{
  const encoded=image.dataUrl.slice(image.dataUrl.indexOf(',')+1);
  return encoded.length/4*3-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);
}
export const researchVisionRequestSchema=z.object({
  title:z.string().trim().min(1).max(500),page:z.number().int().min(1).max(500),
  image:researchVisionImageSchema,
  context:z.string().max(researchVisionLimits.contextCharacters).optional(),
  sourceExcerpts:z.array(z.object({page:z.number().int().min(1).max(researchLimits.pages),text:z.string().trim().min(1).max(researchVisionLimits.paperCharacters)}).strict()).max(researchVisionLimits.paperExcerpts).optional(),
  selection:researchSelectionSchema.omit({context:true}).optional(),
  previousImages:z.array(researchVisionSourceSchema).max(researchVisionLimits.previousImages).optional(),
  question:z.string().trim().min(1).max(2000).optional(),
  preparationNotes:z.string().max(3500).optional(),
  history:z.array(z.object({role:z.enum(['user','assistant']),content:z.string().trim().min(1).max(3000)}).strict()).max(8).optional(),
}).strict().superRefine((input,ctx)=>{
  if((input.history||[]).reduce((count,turn)=>count+turn.content.length,0)>researchVisionLimits.historyCharacters)
    ctx.addIssue({code:z.ZodIssueCode.custom,path:['history'],message:'图像问答历史过长，请开始新对话。'});
  if ((input.sourceExcerpts ?? []).reduce((size, source) => size + source.text.length, 0) > researchVisionLimits.paperCharacters)
    ctx.addIssue({code:'custom',path:['sourceExcerpts'],message:'本轮提供的论文节选过长。'});
  if (input.selection?.segments?.length && (input.selection.segments[0].page !== input.selection.page ||
      input.selection.segments.map(segment => segment.text).join('\n\n') !== input.selection.text))
    ctx.addIssue({code:'custom',path:['selection'],message:'跨页选文与所附段落不一致。'});
  const sources=[...(input.previousImages||[]),input];
  if(sources.reduce((size,source)=>size+researchVisionImageBytes(source.image),0)>researchVisionLimits.imageBytes)
    ctx.addIssue({code:z.ZodIssueCode.custom,path:['previousImages'],message:'本次图片合计超过 4 MB，请减少图片或缩小选区。'});
  if(sources.reduce((length,source)=>length+(source.context?.length||0),0)>researchVisionLimits.totalContextCharacters)
    ctx.addIssue({code:z.ZodIssueCode.custom,path:['context'],message:'图片参考文字合计超过 16000 字符，请缩短后重试。'});
});
export type ResearchVisionRequest=z.infer<typeof researchVisionRequestSchema>;
