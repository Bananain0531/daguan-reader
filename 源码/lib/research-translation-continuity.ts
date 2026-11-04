/** Semantic links between immutable translation blocks. These links only add
 * reading/model context: physical page anchors, hashes and cached entries stay
 * attached to their original blocks. */
export type ResearchTranslationContinuityBlock={id:string;page:number;index:number;text:string;translation?:string;status?:string;flow?:'image'};
export type ResearchTranslationContinuationPart={id:string;page:number;text:string};
export type ResearchTranslationContinuation={previous:ResearchTranslationContinuationPart[];next:ResearchTranslationContinuationPart[]};
export type ResearchTranslationContinuityGroup={id:string;blockIds:string[];pages:number[];text:string};
export type ResearchTranslationContinuity<T extends ResearchTranslationContinuityBlock=ResearchTranslationContinuityBlock>={groups:ResearchTranslationContinuityGroup[];byBlock:Record<string,{groupId:string;previousIds:string[];nextIds:string[]}>;blocks:ReadonlyMap<string,T>};
export type ResearchTranslationLinkedPassage<T extends ResearchTranslationContinuityBlock=ResearchTranslationContinuityBlock>={groupId:string;blockIds:string[];pages:number[];text:string;translation:string;complete:boolean;parts:T[]};
export const researchTranslationContinuityLimits={contextBlocks:2,contextCharacters:900,groupBlocks:8,groupCharacters:14400,groupPageSpan:2,skippedArtifacts:8,floatingParts:32} as const;
export const researchTranslationContinuityVersion=2 as const;
type Role='body'|'heading'|'caption'|'reference'|'artifact'|'formula';
const compact=(text:string)=>text.replace(/\s+/g,' ').trim();
const key=(text:string)=>compact(text).toLocaleLowerCase();
const words=(text:string)=>text.match(/[\p{L}\p{N}][\p{L}\p{N}’'−-]*/gu)||[];
const terminal=(text:string)=>/[.!?。！？][”’"')\]}]*\s*$/u.test(text);
const abbreviation=(text:string)=>/\b(?:e\.g|i\.e|vs|cf|fig|eq|no|vol|approx|resp)\.\s*$/i.test(text);
const citationAuthor=String.raw`(?:(?:[Dd]e|[Dd]el|[Dd]a|[Dd]os|[Vv]an|[Vv]on|[Dd]er|[Ll]a|[Ll]e)\s+)*\p{Lu}[\p{L}’'.-]*`;
const authorYearCitation=new RegExp(String.raw`^(?:(?:see|cf\.|e\.g\.,?)\s+)?${citationAuthor}(?:\s+et\s+al\.?|(?:,\s+${citationAuthor})*(?:,?\s+(?:and|&)\s+${citationAuthor})?)?(?:,\s*|\s+)(?:18|19|20)\d{2}[a-z]?(?::\s*\d+(?:[-–]\d+)?)?$`,'u');
function startsWithAuthorYearCitation(text:string){
  const prefix=text.match(/^(?:\(([^()\[\]]{1,600})\)|\[([^()\[\]]{1,600})\])(?=$|[\s.,;:!?])/u);
  // An opening parenthesis alone is not a continuation signal: equations,
  // list items and bibliography labels must retain their existing barriers.
  return !!prefix&&(prefix[1]||prefix[2]).split(';').every(entry=>authorYearCitation.test(entry.trim()));
}

function explicitRole(text:string):Role|undefined{
  // These are safe to skip while linking across a column/page boundary. A
  // real section heading, caption or reference must instead stop the search.
  if(!text||/^\d{1,4}$/.test(text)||/^(?:page\s+)?\d{1,4}\s*(?:of|\/)\s*\d{1,4}$/i.test(text))return 'artifact';
  if(/^(?:doi\s*:?\s*)?(?:https?:\/\/(?:dx\.)?doi\.org\/)?10\.\d{4,9}\/\S+$/i.test(text)||/^(?:(?:https?:\/\/|www\.)\S+|[\w.-]+\.(?:org|com|net|edu|ac\.[a-z]{2})(?:\/\S*)?)$/i.test(text)||/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(text))return 'artifact';
  if(/^(?:figure|fig\.?|table|supplementary\s+(?:figure|table)|panel)\s*(?:\d+|[A-Z])(?:\b|[.:])/i.test(text))return 'caption';
  if(/^\[\d+(?:\s*[-–,]\s*\d+)*\]\s*\S/.test(text)||/^[A-Z][\p{L}’'.-]+,\s+(?:[A-Z]\.\s*)+/u.test(text))return 'reference';
  const withoutNumber=text.replace(/^\d+(?:\.\d+)*\.?\s+/,''),short=words(text).length<=24&&text.length<=220;
  if(short&&/^(?:abstract|key\s*words?|introduction|background|materials?(?:\s+and\s+methods?)?|methods?|results?(?:\s+and\s+discussion)?|discussion|conclusions?|references|bibliography|acknowledg(?:e)?ments?|funding|conflicts?\s+of\s+interest|data\s+availability|author\s+contributions?|supplementary\s+material)\s*[:.]?$/i.test(withoutNumber))return 'heading';
  if(short&&(/^(?:\d+(?:\.\d+)+\.?\s+\p{L}|\d+\.?\s+\p{Lu})/u.test(text))&&!terminal(text))return 'heading';
  if(short&&(/^(?:issn\b|e-?issn\b)/i.test(text)||/^[\p{Lu}][\p{L}’'-]+(?:\s+[\p{Lu}][\p{L}’'-]+){0,2}\s+et\s+al\.$/u.test(text)))return 'artifact';
  // Isolated expressions/axis labels do not provide prose continuation. Keep
  // them as a barrier rather than silently skipping an equation or table row.
  const tokens=words(text),numeric=tokens.filter(token=>/^\p{N}/u.test(token)).length,alphabetic=tokens.filter(token=>/^\p{L}/u.test(token)).length;
  if(numeric>=2&&(alphabetic<=2||(numeric/tokens.length>=.65&&alphabetic<=5)))return 'formula';
  if(!/[\p{L}]{3}/u.test(text)&&/[=<>±∑∫α-ωΑ-Ω]/u.test(text))return 'formula';
  return undefined;
}
function role(text:string,repeated:Set<string>):Role{
  const value=compact(text),explicit=explicitRole(value);if(explicit)return explicit;
  const list=words(value),titleCase=list.length>0&&list.length<=18&&list.filter(word=>/^\p{Lu}/u.test(word)).length/list.length>=.65;
  if(value.length<=160&&list.length<=18&&!terminal(value)&&repeated.has(key(value)))return 'artifact';
  if(value.length<=180&&titleCase&&!terminal(value)&&!startsWithAuthorYearCitation(value))return 'heading';
  return 'body';
}
function repeatedRunningText(blocks:readonly ResearchTranslationContinuityBlock[]){
  const pages=new Map<string,Set<number>>(),numbered=new Map<string,{pages:Set<number>;ids:string[]}>(),edges=new Map<number,{first:number;last:number}>();
  for(const block of blocks){const old=edges.get(block.page);if(block.text.trim())edges.set(block.page,{first:Math.min(old?.first??block.index,block.index),last:Math.max(old?.last??block.index,block.index)});}
  for(const block of blocks){
    const text=compact(block.text),list=words(text),edge=edges.get(block.page);
    // PDF extraction may put the running journal name and page counter into
    // one block. Reading order can place that footer between two columns, so
    // an interior candidate needs a stronger title-case signal. Counters must
    // equal the physical page and the canonical title must repeat on pages.
    // Original source text and IDs remain untouched.
    if(text.length<=160){
      const trailing=text.match(/^(.+?)\s+(?:[|·•–—-]\s*)?(?:page\s+)?(\d{1,4})$/i),leading=text.match(/^(?:page\s+)?(\d{1,4})\s+(?:[|·•–—-]\s*)?(.+)$/i),base=trailing&&Number(trailing[2])===block.page?trailing[1]:leading&&Number(leading[1])===block.page?leading[2]:undefined;
      if(base){const alpha=words(base).filter(word=>/^\p{L}/u.test(word)),upper=alpha.filter(word=>/^\p{Lu}/u.test(word)).length,atEdge=edge&&(block.index===edge.first||block.index===edge.last);if(alpha.length>=3&&alpha.length<=16&&upper/alpha.length>=(atEdge?.5:.65)&&!terminal(base)&&!explicitRole(base)&&!/[%,;:!?=<>±]|\b(?:hz|khz|mhz|db|ms|mmhg|mmol|mm|cm|kg|ml|mg|mv|uv)\b/i.test(base)&&!/^(?:mean|median|average|minimum|maximum|standard\s+deviation|measured|measurement)\b/i.test(base)){const candidateKey=key(base),candidate=numbered.get(candidateKey)||{pages:new Set<number>(),ids:[]};candidate.pages.add(block.page);candidate.ids.push(block.id);numbered.set(candidateKey,candidate);}}
    }
    if(text.length>160||list.length>18||terminal(text)||explicitRole(text))continue;const upper=list.filter(word=>/^\p{Lu}/u.test(word)).length;if(!list.length||upper/list.length<.25)continue;const textKey=key(text),seen=pages.get(textKey)||new Set<number>();seen.add(block.page);pages.set(textKey,seen);
  }
  return {keys:new Set([...pages].filter(([,seen])=>seen.size>=2).map(([text])=>text)),numberedIds:new Set([...numbered.values()].filter(candidate=>candidate.pages.size>=2).flatMap(candidate=>candidate.ids))};
}
function continues(previous:ResearchTranslationContinuityBlock,next:ResearchTranslationContinuityBlock){
  const before=compact(previous.text),after=compact(next.text),priorWords=words(before);
  if(before.length<24||priorWords.length<4||!after)return false;
  // A size-limited piece may end at a complete sentence while the paragraph
  // itself continues. Its missing blank-line separator is a reliable signal.
  if(previous.page===next.page&&next.index===previous.index+1&&previous.text.length>=900&&!/\n\s*\n\s*$/.test(previous.text))return true;
  if(terminal(before)&&!abbreviation(before))return false;
  // A column may begin with the citation belonging to the unfinished clause
  // at the end of the previous column ("... and stress (Fan et al., 2019)").
  if(startsWithAuthorYearCitation(after))return true;
  if(/[\p{L}][-\u00ad]$/u.test(before)&&/^\p{L}/u.test(after))return true;
  const opening=(before.match(/[(\[]/g)||[]).length-(before.match(/[)\]]/g)||[]).length;
  if(opening>0&&/^[\p{L}\p{N}]/u.test(after))return true;
  if(/^[,;:)\]]/.test(after))return true;
  if(/^\p{Ll}/u.test(after)&&(words(after).length>=2||terminal(after)))return true;
  if(/\b(?:a|an|the|of|with|and|or|but|to|for|from|between|by|in|on|at|than|as|into|is|are|was|were|be|being|including|using|respectively)\s*$/i.test(before)&&/^[\p{L}\p{N}]/u.test(after))return true;
  return /^\p{N}/u.test(after)&&/(?:[,;:=]|\b(?:of|with|and|at|was|were|is|are|than|between))\s*$/i.test(before);
}
function joinedText(parts:readonly {text:string}[]){return compact(parts.map(part=>part.text.trim()).filter(Boolean).join('\n').replace(/([A-Za-z])[-\u00ad]\s*\n\s*([a-z])/g,'$1$2'));}
function captionLabel(text:string){return /^(?:figure|fig\.?|table|supplementary\s+(?:figure|table)|panel)\s*(?:\d+|[A-Z])\s*[:.]?$/i.test(compact(text));}
function captionDescription(text:string){const value=compact(text);return /^(?:\p{Lu}|\([A-Z]\))/u.test(value)&&terminal(value)&&(/\([A-Z](?:[-–][A-Z])?\)/.test(value)||/^(?:overview|overall|summary|comparison|relationship|distribution|characteristics|effects?|experimental\s+(?:procedure|design|setup))\b/i.test(value));}
function tableCell(text:string){
  const value=compact(text),explicit=explicitRole(value),tokens=words(value);if(value.length>160||tokens.length>14||terminal(value)||(explicit&&explicit!=='formula'))return false;if(explicit==='formula')return true;
  if(/^\p{L}$/u.test(value))return true;
  const sentenceStart=/^(?:and|or|but|the|a|an|we|it|this|these|those|our|their|because|although|while|which|that|of|with|using|from|to|for|in|on|at)\b/i.test(value);
  if(tokens.length<=2&&!sentenceStart)return true;
  const upper=tokens.filter(token=>/^\p{Lu}/u.test(token)).length;
  if(!sentenceStart&&upper/tokens.length>=.65)return true;
  // Sentence-case noun labels such as "Vowels used for prediction" are common
  // table headers. Lowercase prose and clauses with finite verbs must resume
  // the body lane even when they are short or interrupted again at a column.
  return tokens.length<=6&&/^\p{Lu}/u.test(value)&&!sentenceStart&&!/\b(?:is|are|was|were|has|have|had|did|does|will|would|can|could|must|should)\b/i.test(value);
}

/** Conservative prose links across columns, page furniture and adjacent pages.
 * Headings, independent equations and bibliography entries stop prose links.
 * Confirmed floating captions/tables stay in a separate reading lane and are
 * never included as part of the interrupted body paragraph. */
export function buildResearchTranslationContinuity<T extends ResearchTranslationContinuityBlock>(input:readonly T[]):ResearchTranslationContinuity<T>{
  const all=[...input].sort((a,b)=>a.page-b.page||a.index-b.index),blocks=new Map(all.map(block=>[block.id,block]));
  // An appended image label is not the paragraph following the page's body.
  // Keep it inspectable as its own source, while native prose links directly
  // across physical pages. Pure scans carry no image marker and retain normal
  // paragraph continuity within their OCR text.
  const ordered=all.filter(block=>block.flow!=='image'),repeated=repeatedRunningText(ordered),chains:T[][]=[];
  let chain:T[]|undefined,previous:T|undefined,skipped=0,floating:'figure'|'table'|undefined,floatConfirmed=false,floatParts=0;
  for(const block of ordered){
    const kind=repeated.numberedIds.has(block.id)?'artifact':role(block.text,repeated.keys);
    if(kind==='artifact'){skipped++;if(skipped>researchTranslationContinuityLimits.skippedArtifacts){previous=undefined;chain=undefined;floating=undefined;}continue;}
    // A confirmed floating caption is a parallel reading lane: its own text
    // remains inspectable, but is never inserted into the interrupted prose.
    if(kind==='caption'){if(previous){floating=/^(?:supplementary\s+)?table\b/i.test(compact(block.text))?'table':'figure';floatConfirmed=!captionLabel(block.text);floatParts++;if(floatParts>researchTranslationContinuityLimits.floatingParts){previous=undefined;chain=undefined;floating=undefined;}}continue;}
    if(floating){
      if((floating==='table'&&(kind==='formula'||tableCell(block.text)))||(kind==='body'&&!floatConfirmed&&captionDescription(block.text))){floatConfirmed=true;floatParts++;if(floatParts>researchTranslationContinuityLimits.floatingParts){previous=undefined;chain=undefined;floating=undefined;}continue;}
      if(!floatConfirmed){previous=undefined;chain=undefined;}
      floating=undefined;floatConfirmed=false;
    }
    if(kind!=='body'){previous=undefined;chain=undefined;skipped=0;continue;}
    const close=previous&&block.page>=previous.page&&block.page<=previous.page+1;
    const canJoin=!!previous&&!!close&&continues(previous,block)&&(!chain||(chain.length<researchTranslationContinuityLimits.groupBlocks&&chain.reduce((sum,part)=>sum+part.text.length,block.text.length)<=researchTranslationContinuityLimits.groupCharacters&&block.page-chain[0].page<=researchTranslationContinuityLimits.groupPageSpan));
    if(canJoin){if(!chain){chain=[previous!,block];chains.push(chain);}else chain.push(block);}else chain=undefined;
    previous=block;skipped=0;floatParts=0;
  }
  const groups:ResearchTranslationContinuityGroup[]=[],byBlock:ResearchTranslationContinuity<T>['byBlock']=Object.create(null);
  for(const chain of chains){const group={id:'continuation:'+chain[0].id,blockIds:chain.map(block=>block.id),pages:[...new Set(chain.map(block=>block.page))],text:joinedText(chain)};groups.push(group);chain.forEach((block,index)=>{byBlock[block.id]={groupId:group.id,previousIds:group.blockIds.slice(0,index),nextIds:group.blockIds.slice(index+1)};});}
  return {groups,byBlock,blocks};
}
function resolved<T extends ResearchTranslationContinuityBlock>(value:readonly T[]|ResearchTranslationContinuity<T>):ResearchTranslationContinuity<T>{return Array.isArray(value)?buildResearchTranslationContinuity(value as readonly T[]):value as ResearchTranslationContinuity<T>;}
/** Only these newly recognized citation-led chains need refreshed translations
 * from a legacy cache. Other complete paragraphs retain their existing state. */
export function getResearchTranslationCitationContinuationIds<T extends ResearchTranslationContinuityBlock>(value:readonly T[]|ResearchTranslationContinuity<T>):ReadonlySet<string>{
  const index=resolved(value),ids=new Set<string>();
  for(const group of index.groups)if(group.blockIds.slice(1).some(id=>startsWithAuthorYearCitation(compact(index.blocks.get(id)?.text||''))))for(const id of group.blockIds)ids.add(id);
  return ids;
}
function boundedContext<T extends ResearchTranslationContinuityBlock>(ids:string[],index:ResearchTranslationContinuity<T>,direction:'previous'|'next'){
  const chosen=direction==='previous'?[...ids].reverse():ids,parts:ResearchTranslationContinuationPart[]=[];let remaining:number=researchTranslationContinuityLimits.contextCharacters;
  for(const id of chosen){if(parts.length>=researchTranslationContinuityLimits.contextBlocks||remaining<=0)break;const block=index.blocks.get(id);if(!block)continue;const source=joinedText([block]);let text=(direction==='previous'?source.slice(-remaining):source.slice(0,remaining)).trim();
    // Do not split a surrogate pair at the bounded context edge.
    if(direction==='previous'&&/^[\uDC00-\uDFFF]/.test(text))text=text.slice(1);if(direction==='next'&&/[\uD800-\uDBFF]$/.test(text))text=text.slice(0,-1);
    if(!text)continue;parts.push({id:block.id,page:block.page,text});remaining-=text.length;
  }
  return direction==='previous'?parts.reverse():parts;
}
/** Adjacent material is context only, not another translation target. Each
 * side is bounded to 900 characters and two source-labelled blocks. */
export function getResearchTranslationContinuation<T extends ResearchTranslationContinuityBlock>(value:readonly T[]|ResearchTranslationContinuity<T>,id:string):ResearchTranslationContinuation|undefined{
  const index=resolved(value),link=index.byBlock[id];if(!link)return undefined;
  return {previous:boundedContext(link.previousIds,index,'previous'),next:boundedContext(link.nextIds,index,'next')};
}
/** A dialog can immediately join existing cache entries without changing their
 * identity or pretending a missing translation is already complete. */
export function getResearchTranslationLinkedPassage<T extends ResearchTranslationContinuityBlock>(value:readonly T[]|ResearchTranslationContinuity<T>,id:string):ResearchTranslationLinkedPassage<T>|undefined{
  const index=resolved(value),block=index.blocks.get(id);if(!block)return undefined;const link=index.byBlock[id],ids=link?[...link.previousIds,id,...link.nextIds]:[id],parts=ids.map(key=>index.blocks.get(key)).filter((part):part is T=>!!part),complete=parts.length===ids.length&&parts.every(part=>!!part.translation?.trim()&&(!part.status||part.status==='complete'));
  const translations=parts.map(part=>part.translation?.trim()||'【第 '+part.page+' 页此段译文尚未完成】'),translation=translations.reduce((joined,next)=>joined+(/[A-Za-z0-9]$/.test(joined)&&/^[A-Za-z0-9]/.test(next)?' ':'')+next,'');
  return {groupId:link?.groupId||'continuation:'+id,blockIds:parts.map(part=>part.id),pages:[...new Set(parts.map(part=>part.page))],text:joinedText(parts),translation,complete,parts};
}
