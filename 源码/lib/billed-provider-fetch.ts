import {env} from 'cloudflare:workers';
import {reservePlatformAI,settlePlatformAI,failPlatformAI} from './billing';
import {AnalysisError} from './analysis-material';
/** One reservation per actual attempt. Never interpret an unknown outcome as free. */
export function billedProviderFetch(config:{provider?:string;owner?:string;model:string},fetcher:typeof fetch):typeof fetch{
  if(config.provider==='custom')return fetcher;
  return async (url,init)=>{
    const requestBody=typeof init?.body==='string'?JSON.parse(init.body):{};
    // Native search tool fees have no configured tariff: refuse before sending.
    if((env as {BILLING_ENABLED?:string}).BILLING_ENABLED==='true'&&requestBody.tools)throw new AnalysisError('Platform search billing is not configured.',503);
    const reservation=await reservePlatformAI({owner:config.owner||'',model:config.model,requestId:crypto.randomUUID(),maxOutputTokens:requestBody.max_tokens||requestBody.max_completion_tokens||requestBody.max_output_tokens||0,requestBody});
    let sent=false;
    try{
      init?.signal?.throwIfAborted();sent=true;
      const response=await fetcher(url,init);
      if(!response.ok){await failPlatformAI(reservation,{sent:true,definitiveNoUsage:[400,401,402,403,404,429].includes(response.status),reason:'provider_http_'+response.status});return response;}
      if(response.headers.get('content-type')?.includes('text/event-stream')){
        const reader=response.body?.getReader();if(!reader)throw new Error('Missing response body');
        let buffer='',terminal=false,cancelled=false;const decoder=new TextDecoder();
        let usage:unknown,responseId:string|undefined,responseModel:string|undefined;
        let cleanupPromise:Promise<void>|undefined,finalPromise:Promise<void>|undefined;
        // Cancel also resolves an outstanding read. Release only after cancellation
        // completes; billing must never expose an attempt whose reader is alive.
        const cleanup=()=>cleanupPromise??= (async()=>{try{await reader.cancel();}catch{/* An errored stream rejects cancel too; it is already terminated. */}finally{reader.releaseLock();}})();
        const finish=(reason:string,useUsage:boolean)=>finalPromise??=(async()=>{
          await cleanup();
          if(useUsage&&usage!==undefined){try{await settlePlatformAI(reservation,{usage,responseId,responseModel});}catch(error){await failPlatformAI(reservation,{sent:true,definitiveNoUsage:false,reason:'stream_settlement_failed'});throw error;}return;}
          await failPlatformAI(reservation,{sent:true,definitiveNoUsage:false,reason});
          if(useUsage&&reservation)throw new Error('Provider omitted usage');
        })();
        const frame=(record:string)=>{
          const data=record.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
          if(!data)return;if(data==='[DONE]'){terminal=true;return;}
          const value=JSON.parse(data);if(value&&typeof value==='object'&&Object.prototype.hasOwnProperty.call(value,'usage')){
            usage=value.usage;responseId=typeof value.id==='string'?value.id:undefined;responseModel=typeof value.model==='string'?value.model:undefined;
          }
        };
        const body=new ReadableStream<Uint8Array>({
          async pull(controller){try{
            const next=await reader.read();if(cancelled)return;
            if(next.done){buffer+=decoder.decode();if(buffer.trim())frame(buffer);terminal=true;await finish('missing_stream_usage',true);if(!cancelled)controller.close();return;}
            buffer+=decoder.decode(next.value,{stream:true});let boundary:RegExpExecArray|null;
            while(!terminal&&(boundary=/\r?\n\r?\n/.exec(buffer))){const record=buffer.slice(0,boundary.index);buffer=buffer.slice(boundary.index+boundary[0].length);frame(record);}
            if(buffer.length>262144)throw new Error('Oversized provider frame');
            if(terminal)await finish('missing_stream_usage',true);
            if(!cancelled){controller.enqueue(next.value);if(terminal)controller.close();}
          }catch(error){
            try{await finish('stream_interrupted',false);}catch{/* Keep the original settlement/parser failure. */}
            if(!cancelled)controller.error(error);
          }},
          async cancel(){cancelled=true;await finish('stream_cancelled',false);}
        });return new Response(body,{status:response.status,headers:response.headers});
      }
      const reader=response.body?.getReader();if(!reader)throw new Error('Missing response body');let raw='',bytes=0;const decoder=new TextDecoder();try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>8_000_000)throw new Error('Provider response too large');raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}const value=JSON.parse(raw);
      await settlePlatformAI(reservation,{usage:value.usage,responseId:value.id,responseModel:value.model});
      if(reservation&&!value.usage)throw new Error('Provider omitted usage');
      return new Response(raw,{status:response.status,headers:response.headers});
    }catch(error){await failPlatformAI(reservation,{sent,definitiveNoUsage:!sent,reason:'provider_attempt_failed'});throw error;}
  };
}
