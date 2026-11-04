import {researchTranslationLimits,type ResearchTranslationRequestBlock} from './research-translation-types';

// Leave headroom below the provider's 7,500 output tokens and the 100 KB request
// limit. Continuation is input context, so only source text predicts output.
const OUTPUT_TOKEN_TENTHS=60_000,REQUEST_BLOCK_BYTES=80_000;
const encoder=new TextEncoder();
function estimatedOutputTenths(text:string){
  let estimate=700; // JSON fields, source ID and per-entry translation overhead.
  for(let index=0;index<text.length;index++)estimate+=text.charCodeAt(index)<=0x7f?9:18;
  return estimate;
}

/** Choose a bounded prefix of intact blocks. The caller retains the remaining
 * candidates for later calls; IDs, source text and continuation are never edited.
 * Retries stay alone so one incomplete answer cannot repeatedly truncate peers. */
export function selectResearchTranslationBatch(candidates:readonly ResearchTranslationRequestBlock[],options:{maxBlocks?:number;isolateIds?:ReadonlySet<string>}={}):ResearchTranslationRequestBlock[]{
  const requestedMax=options.maxBlocks??researchTranslationLimits.batchBlocks;
  const maxBlocks=Number.isNaN(requestedMax)?researchTranslationLimits.batchBlocks:Math.min(researchTranslationLimits.batchBlocks,Math.max(1,Math.floor(requestedMax)));
  const selected:ResearchTranslationRequestBlock[]=[];
  let characters=0,outputTenths=0,requestBytes=2; // Serialized array brackets.
  for(const block of candidates){
    if(selected.length>=maxBlocks||(selected.length>0&&options.isolateIds?.has(block.id)))break;
    const nextCharacters=characters+block.text.length,nextOutputTenths=outputTenths+estimatedOutputTenths(block.text);
    const nextRequestBytes=requestBytes+encoder.encode(JSON.stringify(block)).byteLength+(selected.length?1:0);
    if(nextCharacters>researchTranslationLimits.batchCharacters||nextOutputTenths>OUTPUT_TOKEN_TENTHS||nextRequestBytes>REQUEST_BLOCK_BYTES)break;
    selected.push(block);characters=nextCharacters;outputTenths=nextOutputTenths;requestBytes=nextRequestBytes;
    if(options.isolateIds?.has(block.id))break;
  }
  return selected;
}
