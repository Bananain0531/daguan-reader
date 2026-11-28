import type {ResearchReflowBlock} from './research-reflow';
import type {TranslationRegionRect,TranslationTextSpan} from './research-translation-geometry';
import {buildResearchTranslationContinuity} from './research-translation-continuity';
import {researchSentences} from './research-sentence-links';

type GroupBlock=ResearchReflowBlock&{parts?:ResearchReflowBlock[];metadata?:boolean};
type InlineMarker=NonNullable<ResearchReflowBlock['inlineMarkers']>[number];
type MarkerPlacement={marker:ResearchReflowBlock;owner:ResearchReflowBlock;line:number;side:'before'|'after';score:number;offset?:number};
const compact=(text:string)=>text.replace(/\s+/g,' ').trim();
const markerText=(text:string)=>/^[*∗⁎†‡]+$/u.test(text.replace(/\s/g,''));
const emailPattern=/[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const markerPattern=/[*∗⁎†‡]/gu;
function emailMatches(text:string){return [...text.matchAll(emailPattern)];}
function validRect(rect:TranslationRegionRect){return [rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)&&rect.width>0&&rect.height>0;}
function bounds(block:ResearchReflowBlock){
  const rects=block.rects.filter(validRect);if(!rects.length)return;
  const x=Math.min(...rects.map(rect=>rect.x)),y=Math.min(...rects.map(rect=>rect.y));
  return {x,y,width:Math.max(...rects.map(rect=>rect.x+rect.width))-x,height:Math.max(...rects.map(rect=>rect.y+rect.height))-y};
}
function leafParts(block:ResearchReflowBlock):ResearchReflowBlock[]{return (block as GroupBlock).parts?.flatMap(leafParts)||[block];}
function lineHeight(block:ResearchReflowBlock){const heights=block.rects.filter(validRect).map(rect=>rect.height).sort((a,b)=>a-b);return heights[Math.floor(heights.length/2)]||0;}
function authorNames(text:string){
  const names:Array<{text:string;start:number;end:number}>=[];let start=0;
  for(const match of text.matchAll(/[,，、]|\band\b/gu)){
    const end=match.index!,raw=text.slice(start,end),trimmed=raw.trim();
    if(trimmed)names.push({text:trimmed,start:start+raw.indexOf(trimmed),end:start+raw.indexOf(trimmed)+trimmed.length});start=end+match[0].length;
  }
  const raw=text.slice(start),trimmed=raw.trim();if(trimmed)names.push({text:trimmed,start:start+raw.indexOf(trimmed),end:start+raw.indexOf(trimmed)+trimmed.length});
  return names;
}
function isAuthorList(block:ResearchReflowBlock){
  if(block.page!==1||block.kind==='formula'||block.rects.length>4||block.text.length>450)return false;
  const box=bounds(block);if(!box||box.y>.65)return false;
  const names=authorNames(compact(block.text));
  return names.length>=2&&names.every(name=>looksLikeName(name.text));
}
/** Merged line rectangles do not reveal a character's x position. Use the
 * measured PDF fragment ending beside the superscript, never a width guess. */
function interiorMarkerOffset(owner:ResearchReflowBlock,mark:TranslationRegionRect,row:TranslationRegionRect,spans:readonly TranslationTextSpan[]){
  if(!isAuthorList(owner))return;
  const source=compact(owner.text),names=authorNames(source);
  const matches=spans.filter(span=>span.source!=='ocr'&&validRect(span)&&span.height>=row.height*.8&&span.height<=row.height*1.2).flatMap(span=>{
    const center=span.y+span.height/2,gap=mark.x-span.x-span.width;
    if(center<row.y||center>row.y+row.height||span.x<row.x-.002||span.x+span.width>row.x+row.width+.002||gap<-.18*row.height||gap>.5*row.height)return [];
    const text=compact(span.text);if(!text||!/[\p{L}]{2}/u.test(text))return [];
    const at=source.indexOf(text);if(at<0||source.indexOf(text,at+1)>=0)return [];
    const offset=at+text.length;if(!names.some(name=>name.end===offset))return [];
    return [{offset,score:Math.abs(gap)/row.height}];
  }).sort((a,b)=>a.score-b.score);
  if(matches[0]&&(!matches[1]||matches[1].offset===matches[0].offset||matches[1].score-matches[0].score>.12))return matches[0];
}

/** Independent geometry implementation informed by NeoRead's region-first
 * reader (apps/processor/src/layout.ts). No model code or trained weights are
 * included. These are display groups; cached source IDs stay unchanged. */
function markerPlacements(parts:readonly ResearchReflowBlock[],spans:readonly TranslationTextSpan[]=[],inlineMarkers:readonly InlineMarker[]=[]):MarkerPlacement[]{
  const markers=parts.filter(block=>block.kind==='paragraph'&&markerText(block.text)&&block.rects.length===1);
  const ordinary=parts.filter(block=>(block.kind==='paragraph'||isAuthorList(block))&&!markerText(block.text)&&/[\p{L}]{2}/u.test(block.text)&&!/^\s*(?:fig(?:ure)?\.?|table)\s*\d/i.test(block.text));
  const result:MarkerPlacement[]=[];
  for(const marker of markers){
    const mark=bounds(marker);if(!mark||mark.width>.04||mark.height>.03)continue;
    const candidates:MarkerPlacement[]=[];
    for(const owner of ordinary){
      if(owner.page!==marker.page)continue;
      const rows=owner.rects.filter(validRect),sourceLines=owner.text.trim().split(/\n+/);
      for(const [line,row] of rows.entries()){
        // A small note marker must touch this text row, not just share a page.
        if(mark.height>row.height*.92)continue;
        const center=mark.y+mark.height/2;
        if(center<row.y-row.height*.3||center>row.y+row.height*.85)continue;
        if(mark.x>row.x&&mark.x+mark.width<row.x+row.width&&isAuthorList(owner)){
          const saved=inlineMarkers.find(item=>item.markerId===marker.id&&item.ownerId===owner.id);
          const interior=saved?{offset:saved.offset,score:0}:interiorMarkerOffset(owner,mark,row,spans);
          if(interior){candidates.push({marker,owner,line,side:'after',...interior});continue;}
        }
        const rightGap=mark.x-row.x-row.width,leftGap=row.x-mark.x-mark.width;
        const side=rightGap>=-row.height*.18&&rightGap<=row.height*.85?'after':leftGap>=-row.height*.18&&leftGap<=row.height*.55?'before':undefined;
        if(!side)continue;
        // Whole paragraphs with an internal mark need sentence alignment we
        // cannot infer here. Prefix footnotes and explicit author lines are safe.
        if(rows.length>1&&!(side==='before'&&line===0)&&!(sourceLines.length===rows.length&&emailMatches(owner.text).length===1))continue;
        const gap=side==='after'?rightGap:leftGap;
        candidates.push({marker,owner,line,side,score:Math.abs(gap)/row.height+Math.abs(center-row.y-row.height*.4)/row.height*.25});
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    // Equal geometry is ambiguous (for example overlapping extraction copies).
    if(candidates[0]&&(!candidates[1]||candidates[1].score-candidates[0].score>.12))result.push(candidates[0]);
  }
  return result;
}

function insertInteriorMarkers(owner:ResearchReflowBlock,value:string,marks:MarkerPlacement[]){
  const source=compact(owner.text),target=compact(value),sourceNames=authorNames(source),targetNames=authorNames(target);
  const offsets=marks.map(mark=>{
    const nameIndex=sourceNames.findIndex(name=>name.end===mark.offset),name=sourceNames[nameIndex];if(!name)return;
    if(target===source)return mark.offset;
    const at=target.indexOf(name.text);if(at>=0&&target.indexOf(name.text,at+1)<0)return at+name.text.length;
    // Translated names can still retain an unambiguous comma-delimited order.
    // Do not place a symbol by character count or guess inside free prose.
    if(targetNames.length===sourceNames.length&&targetNames.every(item=>item.text.length<=85&&/[\p{L}]{2}/u.test(item.text)&&!/[;!?。！？=∑∫]/u.test(item.text)))return targetNames[nameIndex].end;
  });
  // An unusually reformatted cached author list cannot supply a safe insertion
  // point. Keep its original author names locally; the cached value is untouched.
  let text=offsets.every(offset=>offset!==undefined)?target:source;
  const positioned=marks.map((mark,index)=>({mark,offset:offsets.every(offset=>offset!==undefined)?offsets[index]!:mark.offset!})).sort((a,b)=>b.offset-a.offset);
  for(const {mark,offset} of positioned){
    const symbol=mark.marker.text.replace(/\s/g,'');
    if(text.slice(offset).trimStart().startsWith(symbol))continue;
    text=text.slice(0,offset)+symbol+text.slice(offset);
  }
  return text.replace(/\s+([,，、])/gu,'$1');
}

/** Compose a derived group while retaining every canonical part. The callback
 * can supply live translations; symbol placement is still based on the source.
 * In a combined name/email source block, the marker belongs before the email. */
export function composeResearchReflowGroupText(parts:readonly ResearchReflowBlock[],textForPart?:(part:ResearchReflowBlock)=>string|undefined,inlineMarkers:readonly InlineMarker[]=[]):string{
  const placements=markerPlacements(parts,[],inlineMarkers),attached=new Set(placements.map(placement=>placement.marker));
  return parts.filter(part=>!attached.has(part)).map(part=>{
    const marks=placements.filter(placement=>placement.owner===part).sort((a,b)=>a.line-b.line||(bounds(a.marker)!.x-bounds(b.marker)!.x));
    const inline=marks.filter(mark=>mark.offset!==undefined),provided=textForPart?.(part)??part.text;
    const value=inline.length?insertInteriorMarkers(part,provided,inline):provided,lines=value.trim().split(/\n+/);
    for(const mark of marks){
      if(mark.offset!==undefined)continue;
      const symbol=mark.marker.text.replace(/\s/g,'');
      if(mark.side==='before'){lines[0]=symbol+lines[0];continue;}
      const emails=emailMatches(lines.join('\n'));
      if(lines.length===1&&emails.length===1&&emailMatches(part.text).length===1){
        const index=emails[0].index!;lines[0]=lines[0].slice(0,index).trimEnd()+symbol+' '+lines[0].slice(index);continue;
      }
      const index=Math.min(mark.line,lines.length-1);lines[index]+=symbol;
    }
    return compact(lines.join(' '));
  }).filter(Boolean).join(' ');
}

function makeGroup(primary:ResearchReflowBlock,members:readonly ResearchReflowBlock[],metadata=false,placements:readonly MarkerPlacement[]=[]):GroupBlock{
  const parts=members.flatMap(leafParts);
  const markers=[...members.flatMap(member=>member.inlineMarkers||[]),...placements.filter(mark=>mark.offset!==undefined).map(mark=>({ownerId:mark.owner.id,markerId:mark.marker.id,offset:mark.offset!}))];
  const inlineMarkers=markers.length?[...new Map(markers.map(mark=>[mark.markerId,mark])).values()]:undefined;
  return {...primary,parts,metadata:metadata||undefined,inlineMarkers,text:composeResearchReflowGroupText(parts,undefined,inlineMarkers),rects:parts.flatMap(part=>part.rects)};
}
const listStart=/^[•●▪◦‣]\s+/u;
function continuousText(text:string){
  // Only list-item starts retain a hard break. PDF line endings and immutable
  // cache boundaries inside a sentence do not create displayed paragraphs.
  return text.trim().replace(/([A-Za-z])[-\u00ad][ \t]*\n\s*([a-z])/g,'$1$2').split(/\n(?=\s*[•●▪◦‣]\s+)/u).map(compact).filter(Boolean).join('\n');
}
/** Join already cached paragraph pieces without translating or dropping their
 * words. Projecting a list preserves each bullet even when one source/cache
 * block contains the tail of one item and the beginning of the next. */
export function composeResearchReflowContinuationText(parts:readonly ResearchReflowBlock[],textForPart?:(part:ResearchReflowBlock)=>string|undefined){
  return parts.map(part=>continuousText(textForPart?.(part)??part.text)).filter(Boolean).reduce((text,next)=>{
    if(!text)return next;
    if(listStart.test(next))return text+'\n'+next;
    if(/[A-Za-z][-\u00ad]$/.test(text)&&/^[a-z]/.test(next))return text.slice(0,-1)+next;
    return text+(/[\p{Script=Han}，。；：！？、]$/u.test(text)||/^[\p{Script=Han}，。；：！？、]/u.test(next)?'':' ')+next;
  },'');
}
function adjacentProseRows(previous:ResearchReflowBlock,next:ResearchReflowBlock){
  if(previous.page!==next.page||previous.kind!=='paragraph'||next.kind!=='paragraph'||previous.metadata||next.metadata||previous.inlineMarkers?.length||next.inlineMarkers?.length)return false;
  const before=previous.rects.filter(validRect).at(-1),after=next.rects.filter(validRect)[0];if(!before||!after)return false;
  const height=Math.max(before.height,after.height);if(Math.min(before.height,after.height)<height*.72)return false;
  const y=after.y-before.y,gap=after.y-before.y-before.height;
  if(Math.abs(y)<height*.3)return after.x>=before.x+before.width-height*.15&&after.x-before.x-before.width<height*.75;
  if(y<0||gap>height*.75||gap<-.25*height)return false;
  const overlap=Math.min(before.x+before.width,after.x+after.width)-Math.max(before.x,after.x);
  return overlap>=Math.min(before.width,after.width)*.6&&Math.abs(before.x-after.x)<=Math.max(.035,height*1.5);
}
type SourceSlice=NonNullable<ResearchReflowBlock['sourceSlices']>[number];
function bulletOffsets(text:string,translated=false){
  const starts=[...text.matchAll(translated?/^[ \t]*(?:[•●▪◦‣]|[-*])\s+/gm:/^[ \t]*[•●▪◦‣]\s+/gm)];
  if(!translated)return starts.map(match=>match.index!);
  // Some cached responses flatten an already proven source list to Chinese
  // inline bullets ("。•编码器" or "。 • 编码器"). Only this explicit round
  // bullet gains an inline route; middots, hyphens and asterisks do not.
  const inline=[...text.matchAll(/•/gu)].map(match=>match.index!).filter(index=>!starts.some(start=>index>=start.index!&&index<start.index!+start[0].length));
  return [...starts.map(match=>match.index!),...inline].sort((a,b)=>a-b);
}
/** Project only a proven slice of an immutable cached translation. A legacy
 * model may omit bullets; equal sentence counts plus a completed source
 * sentence at the split provide a second exact alignment route. */
export function researchReflowSliceTranslation(part:ResearchReflowBlock,text:string,slice:SourceSlice):string|undefined{
  const displayed=(value:string)=>listStart.test(part.text.slice(slice.start,slice.end).trimStart())?value.replace(/^\s*•\s*/u,'• '):value;
  if(slice.start===0&&slice.end===part.text.length)return displayed(text);
  const sourceBullets=bulletOffsets(part.text),targetBullets=bulletOffsets(text,true);
  if(sourceBullets.length===targetBullets.length&&(!sourceBullets.length||(sourceBullets[0]===0)===(targetBullets[0]===0))){
    const project=(offset:number)=>offset===0?0:offset===part.text.length?text.length:targetBullets[sourceBullets.indexOf(offset)];
    const start=project(slice.start),end=project(slice.end);if(start!==undefined&&end!==undefined&&start<end)return displayed(text.slice(start,end));
  }
  const source=researchSentences(part.text),target=researchSentences(text);if(source.length!==target.length)return;
  const project=(offset:number)=>{
    if(offset===0)return 0;if(offset===part.text.length)return text.length;
    const before=part.text.slice(0,offset);if(!/[.!?。！？][\s”’"')\]}]*$/u.test(before))return;
    const count=researchSentences(before).length;
    if(source.slice(0,count).join('').trimEnd()!==before.trimEnd())return;
    return target.slice(0,count).join('').length;
  };
  const start=project(slice.start),end=project(slice.end);return start!==undefined&&end!==undefined&&start<end?displayed(text.slice(start,end)):undefined;
}
/** A list is a sequence of independently focusable items. Source ranges can
 * share a canonical cache entry, but never share the item's physical rows. */
function splitContinuousList(members:ResearchReflowBlock[]):ResearchReflowBlock[]|undefined{
  const parts=members.flatMap(leafParts);if(!listStart.test(parts[0].text.trimStart()))return;
  const items:Array<{parts:ResearchReflowBlock[];slices:SourceSlice[]}>=[];
  for(const part of parts){
    const lines=[...part.text.matchAll(/[^\r\n]+(?:\r?\n|$)/g)].filter(match=>match[0].trim());
    if(lines.length!==part.rects.length)return;
    const cuts=[...new Set([0,...bulletOffsets(part.text),part.text.length])].sort((a,b)=>a-b);
    for(let index=0;index<cuts.length-1;index++){
      const start=cuts[index],end=cuts[index+1],text=part.text.slice(start,end);
      if(listStart.test(text.trimStart()))items.push({parts:[],slices:[]});
      const item=items.at(-1);if(!item)return;
      const rects=lines.flatMap((line,at)=>line.index!<end&&line.index!+line[0].length>start?[part.rects[at]]:[]);if(!rects.length)return;
      if(!item.parts.includes(part))item.parts.push(part);item.slices.push({blockId:part.id,start,end,rects});
    }
  }
  if(items.length<2)return;
  return items.map(item=>{
    const first=item.slices[0],primary=item.parts[0];
    return {...primary,id:first.blockId+':list:'+first.start,kind:'paragraph',parts:item.parts,sourceSlices:item.slices,continuation:true,
      text:composeResearchReflowContinuationText(item.slices.map(slice=>({...item.parts.find(part=>part.id===slice.blockId)!,text:item.parts.find(part=>part.id===slice.blockId)!.text.slice(slice.start,slice.end)}))),
      rects:item.slices.flatMap(slice=>slice.rects),translation:undefined,translationRegions:undefined};
  });
}
function groupContinuousLists(source:ResearchReflowBlock[]){
  const continuity=buildResearchTranslationContinuity(source.map((block,index)=>({...block,index}))),positions=new Map(source.map((block,index)=>[block.id,index]));
  const replacements=new Map<string,ResearchReflowBlock[]>(),consumed=new Set<string>();
  for(const chain of continuity.groups){
    const indices=chain.blockIds.map(id=>positions.get(id)!);if(indices.some((at,index)=>index>0&&at!==indices[index-1]+1))continue;
    const members=indices.map(at=>source[at]);if(members.some((block,index)=>index>0&&!adjacentProseRows(members[index-1],block)))continue;
    // Continuity also supplies model context for prose and references. This
    // display repair is narrower: only an explicit list has item boundaries
    // that can be projected without changing existing paragraph focus targets.
    if(!members.some(block=>bulletOffsets(block.text).length))continue;
    const items=splitContinuousList(members);if(!items)continue;
    replacements.set(members[0].id,items);for(const block of members.slice(1))consumed.add(block.id);
  }
  return source.filter(block=>!consumed.has(block.id)).flatMap(block=>replacements.get(block.id)||[block]);
}
const affiliationWords=/\b(?:university|institute|institution|research|researcher|laborator(?:y|ies)|labs?|department|school|college|hospital|corporation|inc|ltd|center|centre|faculty|academy|group|foundation|brain|contact|correspondence|corresponding|email)\b/i;
function looksLikeName(text:string){
  const clean=compact(text.replace(markerPattern,''));
  if(affiliationWords.test(clean)||/[\d@!?;:=∑∫]/u.test(clean)||clean.length>85)return false;
  const words=clean.split(' ');
  return words.length>=2&&words.length<=7&&words.every(word=>/^(?:\p{Lu}[\p{L}\p{M}'’.-]*|(?:de|da|del|der|den|van|von|la|le))$/u.test(word));
}
function metadataFragment(block:ResearchReflowBlock){
  const text=compact(block.text),rect=bounds(block);
  return block.kind==='paragraph'&&!!rect&&rect.width<.65&&block.rects.length<=5&&text.length<=180&&/[\p{L}]{2}/u.test(text)
    &&!/[;!?=∑∫√≤≥]/u.test(text)&&!/^\s*(?:\d|fig(?:ure)?\.?\s|table\s|abstract\b|introduction\b|摘要|引言)/i.test(text);
}
function laneAlignment(a:TranslationRegionRect,b:TranslationRegionRect,height:number){
  const center=Math.abs(a.x+a.width/2-b.x-b.width/2)/Math.max(.006,Math.min(a.width,b.width)*.3);
  const left=Math.abs(a.x-b.x)/Math.max(.004,height*.65);
  const right=Math.abs(a.x+a.width-b.x-b.width)/Math.max(.004,height*.65);
  return Math.min(center,left,right);
}

/** Group safe inline markers and front-matter author lanes. Every input leaf
 * survives exactly once, including uncertain fragments left as separate blocks. */
export function groupResearchReflowBlocks(source:ResearchReflowBlock[],spans:readonly TranslationTextSpan[]=[]):ResearchReflowBlock[]{
  // List items share a cache member when its source straddles a bullet. A
  // second projection starts from that immutable member once, not twice.
  const leaves=[...new Map(source.flatMap(leafParts).map(part=>[part.id,part])).values()],placements=markerPlacements(leaves,spans,source.flatMap(block=>block.inlineMarkers||[])),attached=new Set(placements.map(placement=>placement.marker));
  const marked=leaves.filter(block=>!attached.has(block)).map(block=>{
    const markers=placements.filter(placement=>placement.owner===block).sort((a,b)=>a.line-b.line||bounds(a.marker)!.x-bounds(b.marker)!.x).map(placement=>placement.marker);
    return markers.length?makeGroup(block,[block,...markers],false,placements.filter(placement=>placement.owner===block)):block;
  });
  // Author information is front matter. Never infer it from references, prose
  // contact details or later tables just because an email happens to be present.
  const first=marked.filter(block=>block.page===1);
  const starts=first.filter(block=>/^(?:abstract|摘要|概要|(?:1\s*\.?\s*)?introduction|引言)\s*[:：]?$/i.test(compact(block.text))||block.rects.length>=5&&block.text.length>400).flatMap(block=>{const rect=bounds(block);return rect?[rect.y]:[];});
  const end=Math.min(.7,...starts);
  const candidates=first.filter(block=>metadataFragment(block)&&(bounds(block)!.y+bounds(block)!.height)<=end);
  const emails=candidates.filter(block=>emailMatches(block.text).length===1);
  const consumed=new Set<ResearchReflowBlock>(),replacements=new Map<ResearchReflowBlock,ResearchReflowBlock>();
  for(const email of emails){
    if(consumed.has(email))continue;
    const emailRect=bounds(email)!,matches=emailMatches(email.text),prefix=email.text.slice(0,matches[0].index).trim();
    // Some PDFs already put the complete name and address in one source block.
    if(looksLikeName(prefix)){
      replacements.set(email,makeGroup(email,[email],true));continue;
    }
    if(prefix||compact(email.text.slice(matches[0].index!+matches[0][0].length)))continue;
    const chain:ResearchReflowBlock[]=[email];let current=email,found=false;
    for(let depth=0;depth<4;depth++){
      const at=bounds(current)!,height=lineHeight(current),eligible=candidates.filter(block=>block!==email&&!consumed.has(block)&&!chain.includes(block)&&!emailMatches(block.text).length).flatMap(block=>{
        const rect=bounds(block)!,gap=at.y-rect.y-rect.height,h=Math.max(height,lineHeight(block));
        if(gap<-.25*h||gap>1.2*h||laneAlignment(rect,at,h)>1||laneAlignment(rect,emailRect,h)>1.25)return [];
        return [{block,score:Math.abs(gap)/h+laneAlignment(rect,at,h)*.5}];
      }).sort((a,b)=>a.score-b.score);
      if(!eligible[0]||eligible[1]&&eligible[1].score-eligible[0].score<.18)break;
      current=eligible[0].block;chain.unshift(current);
      if(looksLikeName(current.text)){found=true;break;}
    }
    if(!found||chain.length<2)continue;
    const primary=chain[0];for(const block of chain.slice(1))consumed.add(block);
    replacements.set(primary,makeGroup(primary,chain,true));
  }
  const output=marked.filter(block=>!consumed.has(block)).map(block=>replacements.get(block)||block);
  // Restore visual row/lane order only among confident author groups. Do not
  // reorder ordinary paragraphs or alter their original reading anchors.
  const authors=output.filter(block=>(block as GroupBlock).metadata).sort((a,b)=>bounds(a)!.y-bounds(b)!.y),rows:ResearchReflowBlock[][]=[];
  for(const author of authors){const last=rows.at(-1);if(last&&Math.abs(bounds(last[0])!.y-bounds(author)!.y)<Math.max(lineHeight(last[0]),lineHeight(author))*.6)last.push(author);else rows.push([author]);}
  const ordered=rows.flatMap(row=>row.sort((a,b)=>bounds(a)!.x-bounds(b)!.x));let index=0;
  return groupContinuousLists(output.map(block=>(block as GroupBlock).metadata?ordered[index++]:block));
}
