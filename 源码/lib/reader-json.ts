// Long gateway responses include the original status after streaming begins.
// The Cloudflare endpoint still returns its normal JSON response directly.
export async function readerJSON(response: Response, fallback: string): Promise<Record<string, unknown>> {
  let value:Record<string,unknown>;try{value=await response.json() as Record<string,unknown>;}catch{throw Object.assign(new Error(fallback),{status:response.status>=400?response.status:502});}
  const streamed = response.headers.get('content-type')?.startsWith('application/vnd.transight.stream+json');
  const status = streamed ? value.status : response.status;
  const data = streamed ? value.data : value;
  if (typeof status !== 'number' || !data || Array.isArray(data) || typeof data !== 'object') throw Object.assign(new Error(fallback),{status:502});
  const result = data as Record<string, unknown>;
  if (status < 200 || status >= 300) {
    const retryHeader=response.headers.get('retry-after');
    const headerDelay=retryHeader===null?undefined:/^\d+(?:\.\d+)?$/.test(retryHeader)?Number(retryHeader)*1000:Date.parse(retryHeader)-Date.now();
    const retryAfterMs=typeof result.retryAfterMs==='number'?result.retryAfterMs:headerDelay;
    const completedPreprocess=result.errorCode==='preprocess_output_invalid'&&result.providerOutcome==='completed';
    const usage=completedPreprocess&&result.usage&&typeof result.usage==='object'?Object.fromEntries(Object.entries(result.usage).filter(([key,value])=>['prompt_tokens','input_tokens','completion_tokens','output_tokens'].includes(key)&&Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=100_000_000)):{};
    throw Object.assign(new Error(typeof result.error === 'string' ? result.error : fallback),{status,...(typeof result.errorCode==='string'?{code:result.errorCode}:{}),...(['minute','user-day','site-day'].includes(String(result.quotaKind))?{quotaKind:result.quotaKind}:{}),...(typeof result.providerStatus==='number'&&[401,402,403,429].includes(result.providerStatus)?{providerStatus:result.providerStatus}:{}),...(Number.isFinite(retryAfterMs)&&retryAfterMs!>=0?{retryAfterMs}: {}),...(completedPreprocess?{providerOutcome:'completed',usage,...(result.preprocessRecovery&&typeof result.preprocessRecovery==='object'?{preprocessRecovery:result.preprocessRecovery}:{})}:{})});
  }
  return result;
}
