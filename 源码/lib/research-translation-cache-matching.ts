import type {CachedResearchTranslation} from './research-translation-cache';
import type {ResearchTranslationBlock} from './research-translation-types';

type SourceIdentity=Pick<ResearchTranslationBlock,'id'|'page'|'index'|'sourceHash'>;
const sourceKey=(block:SourceIdentity)=>block.page+':'+block.sourceHash;
const sourceId=(block:SourceIdentity)=>`p${block.page}-b${block.index}-${block.sourceHash.slice(0,16)}`;
function indexed<T>(rows:readonly T[],key:(row:T)=>string){const index=new Map<string,T[]>();for(const row of rows){const value=key(row),matches=index.get(value)||[];matches.push(row);index.set(value,matches);}return index;}

/** The caller must first select one owner/document/model cache scope. Layout
 * changes may move an unchanged source to a different paragraph index. Only
 * an unambiguous same-page, full-hash match can recover that old translation;
 * identical repeated labels and changed/merged text never guess an identity. */
export function matchResearchTranslationCache(blocks:readonly SourceIdentity[],cached:readonly CachedResearchTranslation[]):{byId:Map<string,CachedResearchTranslation>;aliases:CachedResearchTranslation[]}{
  const currentIds=indexed(blocks,block=>block.id),currentSources=indexed(blocks,sourceKey),cachedIds=indexed(cached,block=>block.id),cachedSources=indexed(cached,sourceKey),byId=new Map<string,CachedResearchTranslation>(),aliases:CachedResearchTranslation[]=[];
  for(const block of blocks){
    if(currentIds.get(block.id)?.length!==1||!/^[a-f0-9]{64}$/.test(block.sourceHash)||block.id!==sourceId(block))continue;
    const idRows=cachedIds.get(block.id)||[];if(idRows.length>1)continue;
    const exact=idRows.filter(row=>row.page===block.page&&row.index===block.index&&row.sourceHash===block.sourceHash&&!!row.translation.trim());
    if(exact.length===1){byId.set(block.id,exact[0]);continue;}
    // A matching ID with inconsistent metadata is corruption, not a moved
    // paragraph. Keep that case fail closed rather than falling back.
    if(idRows.length||currentSources.get(sourceKey(block))?.length!==1)continue;
    const candidates=cachedSources.get(sourceKey(block));if(candidates?.length!==1||!candidates[0].translation.trim())continue;
    const row=candidates[0];if(row.id!==sourceId(row))continue;
    const alias={id:block.id,page:block.page,index:block.index,sourceHash:block.sourceHash,translation:row.translation,...(row.continuityVersion===2?{continuityVersion:2 as const}:{})};byId.set(block.id,alias);aliases.push(alias);
  }
  return {byId,aliases};
}
