import {z} from 'zod/v3';
import type {ResearchPaper,ResearchNote,ResearchPaperPatch} from './research-storage';
import type {ResearchHighlight} from './research-highlight-types';

export class ResearchCloudError extends Error {constructor(message='科研记录无法读取，请重试。',public status=400){super(message);}}
export const researchCloudLimits={requestBytes:16_000_000,documentBytes:8_000_000,annotations:2000} as const;
export const researchPaperIdSchema=z.string().regex(/^pdf-[a-f0-9]{64}$/);
const itemId=z.string().trim().min(1).max(200),time=z.number().finite().nonnegative(),page=z.number().int().min(1).max(500);
export const researchImageRegionSchema=z.object({x:z.number().finite().min(0).max(1),y:z.number().finite().min(0).max(1),width:z.number().finite().positive().max(1),height:z.number().finite().positive().max(1)}).strict().refine(value=>value.x+value.width<=1.000001&&value.y+value.height<=1.000001,'选区超出原页。');
const imageSourceSchema=z.object({page,region:researchImageRegionSchema}).strict();
const regionKey=(value:z.infer<typeof researchImageRegionSchema>)=>[value.x,value.y,value.width,value.height].map(n=>Math.round(n*1_000_000)).join(':');
const colorSchema = z.enum(['yellow','green','blue','pink']);
const segmentsSchema = z.array(z.object({page,text:z.string().trim().min(1).max(12_000),rects:z.array(researchImageRegionSchema).min(1).max(300)}).strict()).min(1).max(8);
export const researchNoteSchema=z.object({id:itemId,kind:z.literal('bookmark').optional(),page,color:colorSchema.optional(),segments:segmentsSchema.optional(),relativeTop:z.number().finite().min(0).max(1).optional(),pages:z.array(page).min(1).max(8).optional(),imageRegion:researchImageRegionSchema.optional(),imageSources:z.array(imageSourceSchema).min(1).max(3).optional(),quote:z.string().max(20_000),content:z.string().max(50_000),createdAt:time}).strict().superRefine((note,ctx)=>{
  if(note.pages&&(note.pages[0]!==note.page||note.pages.some((n,i)=>i>0&&n<=note.pages![i-1])))ctx.addIssue({code:z.ZodIssueCode.custom,message:'跨页笔记位置无效。'});
  if(note.segments){
    const pages=[...new Set(note.segments.map(segment=>segment.page))].sort((a,b)=>a-b);
    const declared=note.pages||[note.page];
    if(pages.length!==declared.length||pages.some((value,index)=>value!==declared[index]))
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'选文位置与笔记页码不一致。'});
    if(note.segments.reduce((length,segment)=>length+segment.text.length,0)>12_000)
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'批注选文过长。'});
  }
  if(note.imageRegion&&note.pages&&note.pages.length!==1)ctx.addIssue({code:z.ZodIssueCode.custom,message:'单张图像位置不能代表多页。'});
  if(note.imageSources){const sources=note.imageSources,pages=[...new Set(sources.map(source=>source.page))].sort((a,b)=>a-b),declared=note.pages||[note.page];
    if(new Set(sources.map(source=>source.page+':'+regionKey(source.region))).size!==sources.length||note.page!==pages[0]||pages.length!==declared.length||pages.some((n,i)=>n!==declared[i]))ctx.addIssue({code:z.ZodIssueCode.custom,message:'图表来源页码无效。'});
    if(note.imageRegion&&(sources.length!==1||regionKey(note.imageRegion)!==regionKey(sources[0].region)))ctx.addIssue({code:z.ZodIssueCode.custom,message:'图表来源区域不一致。'});
  }
});
export const researchHighlightSchema=z.object({id:itemId,color:colorSchema,note:z.string().max(50_000).optional(),quote:z.string().trim().min(1).max(12_000),createdAt:time,segments:segmentsSchema}).strict().refine(value=>value.segments.reduce((n,s)=>n+s.text.length,0)<=12_000,'高亮文字过长。');
export const researchPaperMetadataSchema=z.object({id:researchPaperIdSchema,name:z.string().min(1).max(1000),title:z.string().trim().min(1).max(500),userTitle:z.string().trim().min(1).max(500).optional(),extractedTitle:z.string().trim().min(1).max(500).optional(),lastOpenedAt:time.optional(),zoom:z.union([z.number().finite().min(.2).max(3),z.literal('fit'),z.literal('page')]).optional(),relativeTop:z.number().finite().min(0).max(1).optional(),size:z.number().int().positive().max(60*1024*1024),pageCount:z.number().int().min(0).max(500),page,createdAt:time,updatedAt:time}).strict();
export const researchCloudPaperSchema=researchPaperMetadataSchema.extend({notes:z.array(researchNoteSchema).max(2000),highlights:z.array(researchHighlightSchema).max(2000),fileAvailable:z.boolean().optional(),revision:z.number().int().positive(),noteVersions:z.record(z.number().int().positive()),highlightVersions:z.record(z.number().int().positive())}).strict();
export type ResearchCloudPaper=ResearchPaper&{fileAvailable?:boolean;revision:number;noteVersions:Record<string,number>;highlightVersions:Record<string,number>};
export type ResearchCloudMetadata=Omit<ResearchPaper,'notes'|'highlights'>;
export type ResearchCloudMetadataPatch=Omit<ResearchPaperPatch,'notes'|'highlights'>;
export type ResearchCloudAnnotationMutation={kind:'note';id:string;expectedVersion:number;value:ResearchNote;delete?:never}|{kind:'highlight';id:string;expectedVersion:number;value:ResearchHighlight;delete?:never}|{kind:'note'|'highlight';id:string;expectedVersion:number;delete:true;value?:never};
export type ResearchCloudMutation={expectedRevision:number;metadata:ResearchCloudMetadataPatch;annotation?:never}|{annotation:ResearchCloudAnnotationMutation;metadata?:never;expectedRevision?:never};
const metadataPatchSchema=researchPaperMetadataSchema.pick({title:true,userTitle:true,extractedTitle:true,lastOpenedAt:true,zoom:true,relativeTop:true,pageCount:true,page:true}).partial().strict().refine(value=>Object.keys(value).length>0,'没有需要保存的记录。');
const annotationBase=z.object({kind:z.enum(['note','highlight']),id:itemId,expectedVersion:z.number().int().nonnegative()});
const annotationMutationSchema=z.union([annotationBase.extend({kind:z.literal('note'),value:researchNoteSchema}).strict(),annotationBase.extend({kind:z.literal('highlight'),value:researchHighlightSchema}).strict(),annotationBase.extend({delete:z.literal(true)}).strict()]).superRefine((value,ctx)=>{if('value'in value&&value.value.id!==value.id)ctx.addIssue({code:z.ZodIssueCode.custom,message:'记录编号不一致。'});});
const mutationSchema=z.union([z.object({expectedRevision:z.number().int().positive(),metadata:metadataPatchSchema}).strict(),z.object({annotation:annotationMutationSchema}).strict()]);
const initialPaperSchema=researchPaperMetadataSchema.extend({notes:z.array(researchNoteSchema).max(2000).optional(),highlights:z.array(researchHighlightSchema).max(2000).optional()}).strict();
const registrationSchema=z.object({paper:initialPaperSchema,mode:z.enum(['register','migrate']),restoreDeleted:z.boolean().optional()}).strict();
export type ResearchCloudRegistration=z.infer<typeof registrationSchema>;
function parsed<T>(schema:z.ZodType<T>,value:unknown,message:string):T {const result=schema.safeParse(value);if(!result.success)throw new ResearchCloudError(message);return result.data;}
export function validateResearchCloudPaper(value:unknown):ResearchCloudPaper{return parsed(researchCloudPaperSchema,value,'云端科研记录无法读取，请刷新后重试。') as ResearchCloudPaper;}
export function validateResearchCloudRegistration(value:unknown):ResearchCloudRegistration{return parsed(registrationSchema,value,'文献信息或已有笔记无效，未修改云端记录。');}
export function validateResearchCloudMutation(value:unknown):ResearchCloudMutation{return parsed(mutationSchema,value,'笔记、高亮或版本信息无效，未保存本次修改。') as ResearchCloudMutation;}
export function validateResearchCloudDelete(value:unknown):{expectedRevision:number}{return parsed(z.object({expectedRevision:z.number().int().positive()}).strict(),value,'文献版本无效，请刷新后重试。');}
export function validateResearchCloudPositions(metadata:ResearchCloudMetadata,notes:ResearchNote[],highlights:ResearchHighlight[]){
  if(notes.length>researchCloudLimits.annotations||highlights.length>researchCloudLimits.annotations)
    throw new ResearchCloudError('本篇文献的记录已达上限，请移除不需要的记录后重试。');
  const count=metadata.pageCount;
  if((count>0&&metadata.page>count)||notes.some(note=>(note.pages||[note.page]).some(n=>n>count))||highlights.some(highlight=>highlight.segments.some(s=>s.page>count))||new Set(notes.map(note=>note.id)).size!==notes.length||new Set(highlights.map(h=>h.id)).size!==highlights.length)throw new ResearchCloudError('笔记或高亮超出文献页数，未保存本次修改。');
}
