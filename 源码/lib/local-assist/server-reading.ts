import {z} from 'zod/v3';
import {analysisRequestSchema,analysisResultSchema} from '../analysis-types';
import {AnalysisError,type AnalysisMaterial} from '../analysis-material';
import {analyzeDeepSeek} from '../deepseek-analysis';
import {analyzeDemo} from '../analysis-demo';
import type {DeepSeekConfig} from '../deepseek-client';

const paragraph=z.object({chapter:z.number().int().min(0).max(10000),paragraph:z.number().int().min(0).max(1000000),text:z.string().max(30000)});
const selection=z.object({text:z.string().min(1).max(2000),context:z.string().max(30000),contextStart:z.number().int().min(0),contextEnd:z.number().int().min(0),paragraphs:z.array(paragraph).max(200),cutoff:z.object({chapter:z.number().int().min(0),paragraph:z.number().int().min(0)}),range:z.string().max(300)}).nullable();
const materialSchema=z.discriminatedUnion('task',[
 z.object({task:z.literal('summary'),scope:z.enum(['read','book','chapter']),range:z.string().max(300),paragraphs:z.array(paragraph).max(1000)}),
 z.object({task:z.literal('word'),selection}),z.object({task:z.literal('sentence'),selection}),
 z.object({task:z.literal('question'),scope:z.enum(['auto','nearby','book','read']),selection:selection.unwrap(),range:z.string().max(300)}),
 z.object({task:z.literal('depth'),scope:z.enum(['auto','nearby','book','read']),selection:selection.unwrap(),range:z.string().max(300)})
]);
export async function runLocalReading(body:Record<string,unknown>,config:DeepSeekConfig,signal:AbortSignal){
 const input=analysisRequestSchema.safeParse(body.input),parsed=materialSchema.safeParse(body.material),sources=z.array(paragraph).max(300).safeParse(body.sources||[]);
 if(!input.success||!parsed.success||!sources.success||parsed.data.task!==input.data.task)throw new AnalysisError('阅读证据或选区格式无效。');
 const material=parsed.data as AnalysisMaterial;
 const length=JSON.stringify({material,sources:sources.data}).length;
 if(length>110000)throw new AnalysisError('本轮原文过长，请分批处理。',413);
 if(input.data.settings.spoilerFree&&input.data.anchor){const b=input.data.anchor.end;const inScope=(p:{chapter:number;paragraph:number})=>p.chapter<b.chapter||p.chapter===b.chapter&&p.paragraph<=b.paragraph;
   if(sources.data.some(p=>!inScope(p)||p.chapter===b.chapter&&p.paragraph===b.paragraph&&p.text.length>b.offset))throw new AnalysisError('原文超出本次阅读边界。');
 }
 if(input.data.mode==='demo')return analysisResultSchema.parse(analyzeDemo(material,input.data));
 let calls=0;const bounded={...config,beforeRequest:()=>{if(++calls>3)throw new AnalysisError('本次解释达到调用上限，请重试。',429);}};
 return analysisResultSchema.parse(await analyzeDeepSeek(material,input.data,bounded,signal,undefined,{retrieved:{paragraphs:sources.data,method:body.completePrefix?'full-text':'hybrid',message:body.completePrefix?'已结合当前章节的连续前文。':'已结合本地检索的相关场景与相邻原文。'}}));
}
