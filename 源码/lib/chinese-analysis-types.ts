import {z} from 'zod/v3';
import type {ChinesePosition, ChineseRange} from './chinese-types';
import type {AnalysisResult} from './analysis-types';
import type {ProviderActivity} from './local-assist/provider-activity';

export const chineseAnalysisVersion = 'chinese-reading-3';
export const maxChineseEvidenceSources=500;
export const maxChineseEvidenceCharacters=70000;
export const chineseStreamType = 'application/vnd.transight.chinese+ndjson';
const position = z.object({chapter:z.number().int().min(0).max(1499),paragraph:z.number().int().min(0).max(100000),offset:z.number().int().min(0).max(8000000)}).strict();
const range = z.object({start:position,end:position,text:z.string().min(1).max(12000)}).strict();
export const chineseAnalysisRequestSchema = z.object({
  bookId:z.string().min(1).max(200),action:z.enum(['explain','summarize','question']),position,
  scope:z.enum(['read','chapter','book']).default('read'),selection:range.optional(),question:z.string().trim().min(1).max(2000).optional(),
  summaryScope:z.enum(['chapter','book']).optional(),characters:z.boolean().optional(),
  summaryReadOnly:z.boolean().optional(),
  contentRevision:z.string().max(100).optional(),connectionRevision:z.string().max(100).optional(),
  // Older locally saved drafts may contain this field; it no longer controls AI behavior.
  readingType:z.enum(['general','novel','nonfiction','classic']).optional(),
  history:z.array(z.object({question:z.string().max(2000),answer:z.string().max(12000),scopeKey:z.string().max(120)}).strict()).max(12).default([]),
}).strict().superRefine((value,ctx)=>{
  if(value.action==='explain'&&!value.selection)ctx.addIssue({code:'custom',message:'请先选择需要解读的原文。',path:['selection']});
  if(value.action==='question'&&!value.question)ctx.addIssue({code:'custom',message:'请输入关于本书的问题。',path:['question']});
});
export type ChineseAnalysisRequest = z.infer<typeof chineseAnalysisRequestSchema>;
export type ChineseAnalysisInput = Omit<ChineseAnalysisRequest,'scope'|'history'|'readingType'> & Partial<Pick<ChineseAnalysisRequest,'scope'|'history'|'readingType'>>;
export type ChineseCitation={id:string;chapter:number;paragraph:number;start:number;end:number;text:string;chapterTitle:string};
export type ChineseAnalysisResult={
  title:string;primary:string;sections:Array<{heading:string;content:string;citations:string[]}>;
  citations:ChineseCitation[];scope:string;scopeKey:string;contentRevision:string;cached?:boolean;preprocessedSources?:number;
}&Pick<AnalysisResult,'publicSources'|'webSearch'>;
export type ChineseAnalysisProgress={completed:number;total:number;phase:'reading'|'merging';reused?:number};
export type ChineseAnalysisEvents={signal?:AbortSignal;onPrimary?:(text:string|null)=>void;onProgress?:(progress:ChineseAnalysisProgress)=>void;onActivity?:(activity:ProviderActivity)=>void};
export type ChineseAnalysisEnvelope={result?:ChineseAnalysisResult;continuation?:boolean;progress?:ChineseAnalysisProgress};
export const chineseModelAnswerSchema=z.object({
  primary:z.string().trim().min(1).max(6000),title:z.string().trim().min(1).max(120),
  sections:z.array(z.object({heading:z.string().trim().min(1).max(120),content:z.string().trim().min(1).max(6000),citations:z.array(z.string().max(100)).max(60)}).strict()).max(8),
  citations:z.array(z.string().max(100)).max(100),
  externalReferences:z.array(z.string().regex(/^web[1-4]$/)).max(4).optional(),
}).strict();
export type ChineseModelAnswer=z.infer<typeof chineseModelAnswerSchema>;
export type ChineseSourceRange={start:ChinesePosition;end:ChinesePosition;text:string};
export type ChineseSelection=ChineseRange;
