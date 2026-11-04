import {readerJSON} from './reader-json';

export const nearbyResponseType='application/vnd.transight.nearby+ndjson';
// Previews remain separate from validated results: they cannot enter caches or
// favorite snapshots. A closed, validated final frame is mandatory for success.
export async function readNearbyResponse(response:Response,onPrimary:(text:string|null)=>void,signal?:AbortSignal):Promise<Record<string,unknown>> {
  const fallback='本次解析未完整返回，请重试。';
  if(!response.ok||!response.headers.get('content-type')?.startsWith(nearbyResponseType))return readerJSON(response,fallback);
  const reader=response.body?.getReader();if(!reader)throw new Error(fallback);
  const decoder=new TextDecoder();let buffer='',size=0,final:Record<string,unknown>|null=null;
  const failure=(message=fallback,status=502)=>Object.assign(new Error(message),{status});
  const line=(raw:string)=>{
    if(!raw.trim())return;
    const value:unknown=JSON.parse(raw);
    if(!value||typeof value!=='object'||Array.isArray(value))throw failure();
    const frame=value as Record<string,unknown>;
    if(final)throw failure();
    if('error' in frame)throw failure(typeof frame.error==='string'?frame.error:fallback,typeof frame.status==='number'?frame.status:502);
    if('result' in frame){if(!frame.result||typeof frame.result!=='object'||Array.isArray(frame.result))throw failure();final=frame;return;}
    if('primary' in frame){if(frame.primary!==null&&(typeof frame.primary!=='string'||!frame.primary.trim()||frame.primary.length>6000))throw failure();onPrimary(frame.primary as string|null);return;}
    if(frame.pending!==true)throw failure();
  };
  try{
    while(true){if(signal?.aborted)throw failure('本次分析已取消。',504);const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>500000)throw failure();buffer+=decoder.decode(next.value,{stream:true});let end:number;
      while((end=buffer.indexOf('\n'))!==-1){line(buffer.slice(0,end));buffer=buffer.slice(end+1);}
    }
    buffer+=decoder.decode();if(buffer.trim())line(buffer);
    if(!final)throw failure();return final;
  }catch(error){onPrimary(null);if(error instanceof SyntaxError)throw failure();throw error;}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
