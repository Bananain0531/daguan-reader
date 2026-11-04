import {billedProviderFetch} from './billed-provider-fetch';
import {z} from 'zod/v3';
import {AnalysisError} from './analysis-material';
import {reserveAIRequest} from './ai-usage';
import {assertPublicAIEndpoint} from './ai-endpoint';
import type {AIServiceId,AISearchProtocol} from './ai-provider-presets';
export type DeepSeekConfig = {key: string; model:string;url?:string;provider?:'platform'|'custom';service?:AIServiceId;webSearch?:boolean;searchProtocol?:AISearchProtocol;cacheIdentity?:string;revision?:string; owner?: string;background?:boolean;beforeRequest?:()=>void;onTiming?:(phase:string,milliseconds:number)=>void;onPrimary?:(text:string|null)=>void;onUsage?:(usage:Record<string,unknown>)=>void};
const completionSchema = z.object({choices: z.array(z.object({finish_reason: z.string(), message: z.object({content: z.string().nullable()})})).min(1)});
const streamChunkSchema=z.object({choices:z.array(z.object({delta:z.object({content:z.string().nullable().optional()}),finish_reason:z.string().nullable().optional()}))});

// Only a fully closed first-field JSON string can be shown early. Never expose
// reasoning_content, fragments, nested fields or an unfinished JSON escape.
export function completedPrimary(content:string):string|null {
  const match=content.match(/^\s*\{\s*"primary"\s*:\s*("(?:\\.|[^"\\])*")/);
  if(!match)return null;
  try{const text:unknown=JSON.parse(match[1]);return typeof text==='string'&&text.trim()&&text.length<=6000?text:null;}catch{return null;}
}
export async function readDeepSeekStream(response:Response,onPrimary:(text:string)=>void,allowFinalWithoutDone=false):Promise<string> {
  const reader=response.body?.getReader();if(!reader)throw new AnalysisError('AI 服务返回内容为空，请重试。',502);
  const decoder=new TextDecoder();let buffer='',content='',wireBytes=0,finish='',done=false,previewed=false;
  const frame=(record:string)=>{
    const data=record.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
    if(!data)return;
    if(data.trim()==='[DONE]'){done=true;return;}
    const value=JSON.parse(data) as Record<string,unknown>;
    // Usage-only terminal frames carry billing metadata, not model output.
    if(value&&typeof value==='object'&&'usage' in value&&!('choices' in value))return;
    const chunk=streamChunkSchema.safeParse(value);if(!chunk.success)throw new AnalysisError('AI 服务的响应格式无法读取，请重试。',502);
    const choice=chunk.data.choices[0];if(!choice)return;
    if(choice.finish_reason)finish=choice.finish_reason;
    content+=choice.delta.content||'';
    if(content.length>250000)throw new AnalysisError('AI 服务返回内容过长，请重试。',502);
    if(!previewed){const primary=completedPrimary(content);if(primary){previewed=true;onPrimary(primary);}}
  };
  try{
    while(!done){const next=await reader.read();if(next.done)break;wireBytes+=next.value.byteLength;if(wireBytes>2000000)throw new AnalysisError('AI 服务返回内容过长，请重试。',502);
      buffer+=decoder.decode(next.value,{stream:true});let boundary:RegExpExecArray|null;
      while((boundary=/\r?\n\r?\n/.exec(buffer))){const record=buffer.slice(0,boundary.index);buffer=buffer.slice(boundary.index+boundary[0].length);frame(record);if(done)break;}
      if(buffer.length>262144)throw new AnalysisError('AI 服务的响应格式无法读取，请重试。',502);
    }
    buffer+=decoder.decode();if(!done&&buffer.trim())frame(buffer);
    if(finish==='length')throw new DeepSeekOutputError('length',content);
    if((!done&&!allowFinalWithoutDone)||finish!=='stop'||!content.trim())throw new AnalysisError('AI 服务未完成本次解析，请重试。',502);
    return content;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
// These failures can be repaired by regenerating a bounded, complete JSON
// response. Authentication, quota and network errors must not trigger retries.
export class DeepSeekOutputError extends AnalysisError {
  readonly content?:string;
  // Bounded model content is available only for task-specific validation and
  // recovery. Error responses must continue to expose the public message only.
  constructor(public readonly kind: 'length' | 'json',content?:string) {
    super(kind === 'length' ? 'AI 输出未完整结束，请缩短内容并返回完整 JSON。' : 'AI 返回的 JSON 不完整，请重新生成完整 JSON。', 502);
    Object.defineProperty(this,'content',{value:content,enumerable:false});
  }
}
/** Distinguish provider credentials/balance/rate limits from an app login or a
 * transient gateway failure without changing the existing public HTTP status. */
export class DeepSeekHTTPError extends AnalysisError {
  constructor(message:string,public readonly providerStatus:401|402|403|429,public readonly retryAfterMs?:number){super(message,providerStatus===429?429:502);}
}
function providerRetryAfter(value:string|null){
  if(!value||value.length>200)return undefined;
  const header=value.trim();let delay:number;
  if(/^\d+(?:\.\d+)?$/.test(header))delay=Number(header)*1000;
  else if(/^[A-Za-z]{3,9},\s/.test(header))delay=Math.max(0,Date.parse(header)-Date.now());
  else return undefined;
  return Number.isFinite(delay)?Math.min(86_400_000,Math.ceil(delay)):undefined;
}
/** Provider-specific fields stay out of generic compatible requests. */
export function completionBody(config:DeepSeekConfig,endpoint:string,system:string,data:unknown,maxTokens:number){
  const host=new URL(endpoint).hostname,officialOpenAI=host==='api.openai.com';
  const reasoningModel=officialOpenAI&&/^(?:o[1-9](?:[-.]|$)|gpt-[5-9](?:[-.]|$))/.test(config.model);
  // Explicit vendor selection plus an official host is required for nonstandard
  // fields. A familiar model name on a relay does not imply this wire protocol.
  const qwen=config.service==='qwen'&&(host==='dashscope.aliyuncs.com'||host==='dashscope-intl.aliyuncs.com'||/^[a-z0-9-]+\.(?:cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(host))&&(['qwen-plus','qwen-flash'].includes(config.model)||/^qwen3\.[78]-(?:flash|plus)(?:-|$)/.test(config.model));
  const doubao=config.service==='doubao'&&host==='ark.cn-beijing.volces.com'&&[
    'doubao-seed-2-1-pro-260915','doubao-seed-2-1-lite-260915','doubao-seed-2-1-pro-260628','doubao-seed-2-1-turbo-260628',
  ].includes(config.model);
  const glm=config.service==='glm'&&host==='open.bigmodel.cn'&&config.model==='glm-4.7';
  const kimi=config.service==='kimi'&&['api.moonshot.cn','api.moonshot.ai'].includes(host)&&['kimi-k2.5','kimi-k2.6'].includes(config.model);
  return {model:config.model,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(data)}],
    response_format:{type:'json_object'},stream:Boolean(config.onPrimary),...(config.onPrimary?{stream_options:{include_usage:true}}:{}),
    ...(qwen?{enable_thinking:false}:{}),
    ...(host==='api.deepseek.com'||doubao||glm||kimi?{thinking:{type:'disabled'}}:{}),
    // Kimi instant mode fixes its sampling temperature; let its documented
    // provider default apply instead of sending our generic 0.2 value.
    ...(!reasoningModel&&!kimi?{temperature:0.2}:{}),
    ...(officialOpenAI?{max_completion_tokens:Math.max(maxTokens,reasoningModel?4096:0)}:{max_tokens:maxTokens})};
}
export async function deepSeekJSON(config: DeepSeekConfig, system: string, data: unknown, signal?: AbortSignal, fetcher: typeof fetch = (url,options)=>globalThis.fetch(url,options), maxTokens = 3500) {
  fetcher=billedProviderFetch(config,fetcher);
  if (signal?.aborted) throw new AnalysisError('本次分析已取消。', 504);
  config.beforeRequest?.();
  config.onTiming?.('provider_calls',1);
  let timed=performance.now();
  await reserveAIRequest(config.owner,Date.now(),config.background);
  config.onTiming?.('quota_ms',performance.now()-timed);
  const abort = new AbortController(), timeout = setTimeout(() => abort.abort('timeout'), 45000);
  const onAbort = () => abort.abort('cancelled'); if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, {once:true});
  try {
    timed=performance.now();
    const endpoint=config.provider==='custom'?await assertPublicAIEndpoint(config.url||'',abort.signal):'https://api.deepseek.com/chat/completions';
    const response = await fetcher(endpoint, {
      method:'POST', redirect:'manual', headers:{'Authorization':`Bearer ${config.key}`, 'Content-Type':'application/json'}, signal:abort.signal,
      body:JSON.stringify(completionBody(config,endpoint,system,data,maxTokens)),
    });
    config.onTiming?.('provider_headers_ms',performance.now()-timed);
    if (!response.ok) {
      await response.body?.cancel();
      const messages: Record<number, string> = {301:'接口发生重定向，请填写最终的 Chat Completions 地址。',302:'接口发生重定向，请填写最终的 Chat Completions 地址。',307:'接口发生重定向，请填写最终的 Chat Completions 地址。',308:'接口发生重定向，请填写最终的 Chat Completions 地址。',401:'AI 接口密钥无效，请检查配置。',402:'AI 服务账号余额不足，请在开放平台检查额度。',403:'AI 服务拒绝了本次请求，请检查账号权限。',429:'AI 服务请求过于频繁，请稍后重试。'};
      const message=messages[response.status] || (response.status >= 500 ? 'AI 服务暂时繁忙，请稍后重试。' : 'AI 接口未接受请求，请确认模型支持 Chat Completions 和 JSON 输出。');
      if(response.status===401||response.status===402||response.status===403||response.status===429)throw new DeepSeekHTTPError(message,response.status,response.status===429?providerRetryAfter(response.headers.get('retry-after')):undefined);
      throw new AnalysisError(message,502);
    }
    if(config.onPrimary&&response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')){
      const bodyStarted=performance.now(),raw=await readDeepSeekStream(response,primary=>{config.onTiming?.('provider_primary_ms',performance.now()-timed);config.onPrimary?.(primary);},config.provider==='custom');
      config.onTiming?.('provider_body_ms',performance.now()-bodyStarted);
      try{return JSON.parse(raw) as unknown;}catch(error){if(error instanceof SyntaxError)throw new DeepSeekOutputError('json',raw);throw error;}
    }
    const reader = response.body?.getReader(); if (!reader) throw new AnalysisError('AI 服务返回内容为空，请重试。',502);
    let size = 0, raw = ''; const decoder = new TextDecoder();
    timed=performance.now();
    while (true) {const {done, value} = await reader.read(); if (done) break; size += value.length; if (size > 250000) {await reader.cancel(); throw new AnalysisError('AI 服务返回内容过长，请重试。',502);} raw += decoder.decode(value, {stream:true});}
    raw += decoder.decode();
    config.onTiming?.('provider_body_ms',performance.now()-timed);
    const envelope=JSON.parse(raw) as Record<string,unknown>;
    if(envelope.usage&&typeof envelope.usage==='object')config.onUsage?.(envelope.usage as Record<string,unknown>);
    const parsed = completionSchema.safeParse(envelope);
    if (!parsed.success) throw new AnalysisError('AI 服务的响应格式无法读取，请重试。',502);
    const choice = parsed.data.choices[0];
    if (choice.finish_reason === 'length') throw new DeepSeekOutputError('length',choice.message.content||undefined);
    if (choice.finish_reason !== 'stop' || !choice.message.content?.trim()) throw new AnalysisError('AI 服务未完成本次解析，请重试。',502);
    try {const value=JSON.parse(choice.message.content) as unknown;if(config.onPrimary){const primary=completedPrimary(choice.message.content);if(primary)config.onPrimary(primary);}return value;}
    catch (error) {if (error instanceof SyntaxError) throw new DeepSeekOutputError('json',choice.message.content); throw error;}
  } catch (error) {
    if (error instanceof AnalysisError) throw error;
    if (abort.signal.aborted) throw new AnalysisError(signal?.aborted ? '本次分析已取消。' : 'AI 服务响应超时，请稍后重试。',504);
    if(error instanceof SyntaxError)throw new AnalysisError('AI 服务的响应格式无法读取，请重试。',502);
    throw new AnalysisError('暂时无法连接 AI 服务，请检查网络后重试。',502);
  } finally {clearTimeout(timeout); signal?.removeEventListener('abort', onAbort);}
}
export async function testDeepSeekConnection(config: DeepSeekConfig, signal?: AbortSignal, fetcher?: typeof fetch) {
  const value = await deepSeekJSON(config, 'Return only JSON, exactly {"ok":true}. This is a connection check.', {test:'connection'}, signal, fetcher, 512);
  if (!z.object({ok:z.literal(true)}).safeParse(value).success) throw new AnalysisError('AI 服务已响应，但连接测试结果无效，请重试。',502);
  return {connected:true, model:config.model, message:'连接测试成功，可以使用真实解析。'};
}
