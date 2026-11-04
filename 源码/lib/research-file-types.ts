import {z} from 'zod/v3';
import {ResearchCloudError,researchPaperIdSchema} from './research-cloud-types';

export const RESEARCH_FILE_CHUNK_BYTES=262_144;
export const RESEARCH_FILE_MAX_BYTES=60*1024*1024;
export const researchFileGenerationSchema=z.string().uuid();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const researchFileChunkSchema=z.object({index:z.number().int().nonnegative().max(239),size:z.number().int().positive().max(RESEARCH_FILE_CHUNK_BYTES),sha256:digest}).strict();
export const researchFileManifestSchema=z.object({version:z.literal(1),paperId:researchPaperIdSchema,sha256:digest,size:z.number().int().positive().max(RESEARCH_FILE_MAX_BYTES),generation:researchFileGenerationSchema,chunkSize:z.literal(RESEARCH_FILE_CHUNK_BYTES),chunks:z.array(researchFileChunkSchema).min(1).max(240)}).strict().superRefine((value,ctx)=>{
 if(value.sha256!==value.paperId.slice(4)||value.chunks.length!==Math.ceil(value.size/RESEARCH_FILE_CHUNK_BYTES)||value.chunks.some((chunk,index)=>chunk.index!==index||chunk.size!==Math.min(RESEARCH_FILE_CHUNK_BYTES,value.size-index*RESEARCH_FILE_CHUNK_BYTES)))ctx.addIssue({code:z.ZodIssueCode.custom,message:'PDF 分块清单不完整。'});
});
export type ResearchFileManifest=z.infer<typeof researchFileManifestSchema>;
export type ResearchFileUpload={uploadId?:string;manifest?:ResearchFileManifest;chunkSize:typeof RESEARCH_FILE_CHUNK_BYTES};
export function validateResearchFileManifest(value:unknown):ResearchFileManifest{const result=researchFileManifestSchema.safeParse(value);if(!result.success)throw new ResearchCloudError('PDF 文件清单无法读取，请重试。',503);return result.data;}
export function validateResearchFileInit(value:unknown):{size:number}{const result=z.object({size:z.number().int().positive().max(RESEARCH_FILE_MAX_BYTES)}).strict().safeParse(value);if(!result.success)throw new ResearchCloudError('科研阅读支持 60 MB 以内的 PDF 文献。');return result.data;}
