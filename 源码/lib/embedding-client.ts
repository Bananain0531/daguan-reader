import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';
import {reserveAIRequest} from './ai-usage';
export type EmbeddingConfig={url:string;key:string;model:string;owner?:string};
export async function embedTexts(config:EmbeddingConfig,input:string[],signal?:AbortSignal,fetcher:typeof fetch=globalThis.fetch):Promise<number[][]>{
 if(signal?.aborted)throw new AnalysisError('Request cancelled.',504);
 if((env as {BILLING_ENABLED?:string}).BILLING_ENABLED==='true')throw new AnalysisError('Platform embedding billing is not configured.',503);
 await reserveAIRequest(config.owner);
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000),cancel=()=>controller.abort();signal?.addEventListener('abort',cancel,{once:true});
 try{const response=await fetcher(config.url,{method:'POST',redirect:'manual',signal:controller.signal,headers:{Authorization:`Bearer ${config.key}`,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,input,encoding_format:'float'})});
 if(!response.ok){await response.body?.cancel();throw new Error('Embedding provider unavailable');}
 const reader=response.body?.getReader();if(!reader)throw new Error('Empty embedding response');let raw='',size=0;const decoder=new TextDecoder();
 try{while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>8_000_000)throw new Error('Embedding response too large');raw+=decoder.decode(next.value,{stream:true});}raw+=decoder.decode();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const value=JSON.parse(raw) as {data?:{index:number;embedding:number[]}[]};if(!Array.isArray(value.data)||value.data.length!==input.length)throw new Error('Incomplete embeddings');
 const vectors:number[][]=new Array(input.length);let dimensions=0;for(const row of value.data){if(!Number.isInteger(row.index)||row.index<0||row.index>=input.length||vectors[row.index]||!Array.isArray(row.embedding)||row.embedding.length<2||row.embedding.length>4096||row.embedding.some(n=>typeof n!=='number'||!Number.isFinite(n))||!row.embedding.some(n=>n!==0))throw new Error('Invalid embedding');if(dimensions&&dimensions!==row.embedding.length)throw new Error('Mismatched dimensions');dimensions=row.embedding.length;vectors[row.index]=row.embedding;}return vectors;
 }catch(error){if(signal?.aborted)throw new AnalysisError('Request cancelled.',504);if(error instanceof AnalysisError)throw error;throw new AnalysisError('Embedding unavailable; using keyword retrieval.',502);}finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
}
