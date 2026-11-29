import {z} from 'zod/v3';
import {analysisRequestSchema,analysisResultSchema} from '../analysis-types';
import {AnalysisError,maxSummaryParagraphs,type AnalysisMaterial} from '../analysis-material';
import {maxReadingSources} from './retrieval-core';
import {analyzeDeepSeek} from '../deepseek-analysis';
import type {DeepSeekConfig} from '../deepseek-client';
import {preparedReadingSchema} from './prepared-reading-context';
import {readingBackgroundSchema} from './reading-background-evidence';
import {questionReadingSchema} from './question-reading-context';

const paragraph=z.object({chapter:z.number().int().min(0).max(10000),paragraph:z.number().int().min(0).max(1000000),text:z.string().max(30000),start:z.number().int().nonnegative().optional(),end:z.number().int().nonnegative().optional()}).refine(p=>p.start===undefined&&p.end===undefined||p.start!==undefined&&p.end!==undefined&&p.end>p.start&&p.end-p.start===p.text.length,'原文分片与定位范围不一致。');
const selection=z.object({text:z.string().min(1).max(2000),context:z.string().max(30000),contextStart:z.number().int().min(0),contextEnd:z.number().int().min(0),paragraphs:z.array(paragraph).max(200),cutoff:z.object({chapter:z.number().int().min(0),paragraph:z.number().int().min(0)}),range:z.string().max(300)}).nullable();
const materialSchema=z.discriminatedUnion('task',[
 z.object({task:z.literal('summary'),scope:z.enum(['read','book','chapter']),range:z.string().max(300),paragraphs:z.array(paragraph).max(maxSummaryParagraphs)}),
 z.object({task:z.literal('word'),selection}),z.object({task:z.literal('sentence'),selection}),
 z.object({task:z.literal('question'),scope:z.enum(['book','read']),selection,range:z.string().max(300)}),
 z.object({task:z.literal('depth'),scope:z.enum(['auto','nearby','book','read']),selection:selection.unwrap(),range:z.string().max(300)})
]);
export async function runLocalReading(body:Record<string,unknown>,config:DeepSeekConfig,signal:AbortSignal){
 const input=analysisRequestSchema.safeParse(body.input),parsed=materialSchema.safeParse(body.material),sources=z.array(paragraph).max(maxReadingSources).safeParse(body.sources||[]);
 if(!input.success||!parsed.success||!sources.success||parsed.data.task!==input.data.task)throw new AnalysisError('阅读证据或选区格式无效。');
 const material=parsed.data as AnalysisMaterial;
 const preparedReading=material.task==='question'?preparedReadingSchema.optional().parse(body.preparedReading):undefined;
 const questionReading=material.task==='question'?questionReadingSchema.optional().parse(body.questionReading):undefined;
 const backgroundEvidence=material.task==='question'?readingBackgroundSchema.optional().parse(body.backgroundEvidence):undefined;
 const bookIdentity=material.task==='question'?z.object({title:z.string().max(500),author:z.string().max(300)}).optional().parse(body.bookIdentity):undefined;
 if(input.data.settings.spoilerFree&&preparedReading?.scope==='全书')throw new AnalysisError('预处理资料超出本次阅读边界。');
 if(input.data.settings.spoilerFree&&questionReading?.scope==='全书')throw new AnalysisError('阅读笔记超出本次阅读边界。');
 const length=JSON.stringify({material,sources:sources.data,preparedReading,questionReading,backgroundEvidence,bookIdentity}).length;
 if(length>110000)throw new AnalysisError('本轮原文过长，请分批处理。',413);
 const b=input.data.anchor?.end??input.data.readingBoundary;
 if(material.task==='question'&&!material.selection&&!input.data.readingBoundary)throw new AnalysisError('请先打开书籍正文。');
 if(input.data.settings.spoilerFree&&b){const inScope=(p:{chapter:number;paragraph:number})=>p.chapter<b.chapter||p.chapter===b.chapter&&p.paragraph<=b.paragraph;
   if(sources.data.some(p=>!inScope(p)||p.chapter===b.chapter&&p.paragraph===b.paragraph&&(p.end??p.text.length)>b.offset))throw new AnalysisError('原文超出本次阅读边界。');
 }
 if(input.data.mode==='demo'){
   if(import.meta.env?.PROD)throw new AnalysisError('请在设置中配置 AI 接口。');
   const {analyzeDemo}=await import('../analysis-demo');
   return analysisResultSchema.parse(analyzeDemo(material,input.data));
 }
 let calls=0;const bounded={...config,beforeRequest:()=>{if(++calls>3)throw new AnalysisError('本次解释达到调用上限，请重试。',429);}};
 return analysisResultSchema.parse(await analyzeDeepSeek(material,input.data,bounded,signal,undefined,{retrieved:{paragraphs:sources.data,preparedReading,questionReading,backgroundEvidence,bookIdentity,method:(questionReading?questionReading.coverage==='complete'&&questionReading.method==='original':body.completePrefix)?'full-text':'hybrid',message:questionReading?questionReading.method==='on-demand'?'已结合本轮阅读笔记与原文。':'已结合本轮允许范围的原文。':preparedReading?'已结合预处理的章节笔记和原文。':body.completePrefix?'已结合当前章节的连续前文。':'已结合本地检索的相关场景与相邻原文。'}}));
}
