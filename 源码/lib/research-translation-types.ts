import {z} from 'zod/v3';

export const RESEARCH_TRANSLATION_VERSION='research-translation-v1';
export const RESEARCH_TRANSLATION_INCOMPLETE='research_translation_incomplete';
export const researchTranslationLimits={blockCharacters:1800,batchBlocks:12,batchCharacters:5400,pages:500,documentCharacters:2_000_000,translationCharacters:7200,requestBytes:100_000} as const;
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const researchTranslationBlockSchema=z.object({id:z.string().regex(/^p\d+-b\d+-[a-f0-9]{16}$/),page:z.number().int().min(1).max(500),index:z.number().int().min(0).max(2000),text:z.string().min(1).max(researchTranslationLimits.blockCharacters),sourceHash:digest}).strict();
export type ResearchTranslationBlock=z.infer<typeof researchTranslationBlockSchema>;
/** Mixed-page OCR is appended after native text for stable source IDs, but it
 * has a separate reading flow and must not interrupt prose across pages. */
export type ResearchTranslationPage={page:number;text:string;imageTextStart?:number};
export type ResearchTranslationSourceBlock=ResearchTranslationBlock&{flow?:'image'};
const continuationPartSchema=z.object({id:researchTranslationBlockSchema.shape.id,page:researchTranslationBlockSchema.shape.page,text:z.string().trim().min(1).max(900)}).strict();
const continuationSideSchema=z.array(continuationPartSchema).max(2).refine(parts=>parts.reduce((sum,part)=>sum+part.text.length,0)<=900,'接续上下文过长。');
export const researchTranslationContinuationSchema=z.object({previous:continuationSideSchema,next:continuationSideSchema}).strict();
export type ResearchTranslationContinuation=z.infer<typeof researchTranslationContinuationSchema>;
export const researchTranslationRequestBlockSchema=researchTranslationBlockSchema.extend({continuation:researchTranslationContinuationSchema.optional()});
export type ResearchTranslationRequestBlock=z.infer<typeof researchTranslationRequestBlockSchema>;
export const researchTranslationRequestSchema=z.object({documentId:z.string().regex(/^pdf-[a-f0-9]{64}$/),title:z.string().trim().min(1).max(500),targetLanguage:z.literal('zh-CN'),providerRevision:z.string().min(1).max(200),blocks:z.array(researchTranslationRequestBlockSchema).min(1).max(researchTranslationLimits.batchBlocks)}).strict().superRefine((value,ctx)=>{
  if(new Set(value.blocks.map(block=>block.id)).size!==value.blocks.length)ctx.addIssue({code:z.ZodIssueCode.custom,path:['blocks'],message:'翻译段落不能重复。'});
  if(value.blocks.some(block=>!block.text.trim()))ctx.addIssue({code:z.ZodIssueCode.custom,path:['blocks'],message:'空白段落无需请求翻译。'});
  if(value.blocks.reduce((n,block)=>n+block.text.length,0)>researchTranslationLimits.batchCharacters)ctx.addIssue({code:z.ZodIssueCode.custom,path:['blocks'],message:'本批翻译内容过长，请缩小段落。'});
  for(const [index,block] of value.blocks.entries())if(block.continuation){
    const parts=[...block.continuation.previous,...block.continuation.next];
    if(new Set(parts.map(part=>part.id)).size!==parts.length||parts.some(part=>part.id===block.id||Math.abs(part.page-block.page)>2))ctx.addIssue({code:z.ZodIssueCode.custom,path:['blocks',index,'continuation'],message:'接续上下文位置无效。'});
  }
});
export type ResearchTranslationRequest=z.infer<typeof researchTranslationRequestSchema>;
export const researchTranslationAnswerSchema=z.object({translations:z.array(z.object({id:researchTranslationBlockSchema.shape.id,translation:z.string().trim().min(1).max(researchTranslationLimits.translationCharacters)}).strict()).min(1).max(researchTranslationLimits.batchBlocks)}).strict();
export type ResearchTranslationEntry=z.infer<typeof researchTranslationAnswerSchema>['translations'][number];
export type ResearchTranslationIdentity={model:string;providerRevision:string;cacheKey:string};
export type ResearchTranslationResponse=ResearchTranslationIdentity&{translations:ResearchTranslationEntry[];missingBlockIds?:string[]};
export type ResearchTranslationBlockState=ResearchTranslationSourceBlock&{translation?:string;translationStale?:boolean;translationCacheKey?:string;status:'pending'|'translating'|'complete'|'error';error?:string};
export type ResearchTranslationSnapshot={phase:'idle'|'loading'|'translating'|'paused'|'complete'|'error';blocks:ResearchTranslationBlockState[];completed:number;total:number;blockedPages:number[];confirmedEmptyPages:number[];error?:string;retrying?:string;failureKind?:'blocks'|'fatal';model:string;providerRevision:string;cacheWarning?:string;readOnly?:boolean};
export type ResearchTranslationDocument={blocks:ResearchTranslationSourceBlock[];blockedPages:number[];totalPages:number;sourceHash:string};
export async function researchTranslationHash(value:string){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
export function researchTranslationBlockId(page:number,index:number,hash:string){return `p${page}-b${index}-${hash.slice(0,16)}`;}
