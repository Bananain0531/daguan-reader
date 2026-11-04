import type {ResearchTranslationBlockState} from './research-translation-types';

export type TranslationTextSpan={text:string;x:number;y:number;width:number;height:number;source?:'native'|'ocr'};
export type TranslationRegionRect={x:number;y:number;width:number;height:number};
export type TranslationMaskRect=TranslationRegionRect&{bottomBleed?:number};
export type ResearchTranslationRegion=TranslationRegionRect&{blockId:string;page:number;rects:TranslationRegionRect[];maskRects?:TranslationMaskRect[];fontHeight?:number;sourceText:string;sourceCharacters:number};
export type ResearchTranslationGeometry={regions:ResearchTranslationRegion[];unmappedIds:string[];coverage:Record<string,number>};
type SourceBlock=Pick<ResearchTranslationBlockState,'id'|'page'|'index'|'text'|'flow'>;
type Normalized={text:string;offsets:number[]};
type Piece=TranslationMaskRect&{sourceStart:number;sourceEnd:number;normStart:number;normEnd:number};
type Line=TranslationRegionRect&{parts:Piece[]};
function median(values:number[]){const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]||0;}
/** A low-confidence OCR word can include the tick directly below a chart
 * title. Use the consistent neighbouring glyph band for its display box;
 * the original OCR text and selection coordinates remain untouched. */
function figurePieces(parts:Piece[]):Piece[]{
  return parts.map(part=>{
    const peers=parts.filter(other=>other!==part&&Math.abs(other.y-part.y)<=Math.min(other.height,part.height)*.4&&part.height>other.height*1.4);
    if(peers.length<2)return part;
    const bandTop=median(peers.map(peer=>peer.y)),bandBottom=median(peers.map(peer=>peer.y+peer.height)),bottom=Math.min(part.y+part.height,bandBottom);
    const y=Math.max(part.y,bandTop);
    return bottom>y?{...part,y,height:bottom-y,bottomBleed:0}:part;
  });
}

/** Whitespace/line-end hyphens are layout artifacts, never geometry anchors. */
function comparable(text:string):Normalized{
  let normalized='',offset=0;const offsets:number[]=[];
  for(const symbol of text){
    for(const char of symbol.normalize('NFKC').toLowerCase()){
      if(/[\s\u0000\u00ad\u200b\ufeff-]/u.test(char))continue;
      normalized+=char;for(let unit=0;unit<char.length;unit++)offsets.push(offset);
    }
    offset+=symbol.length;
  }
  offsets.push(text.length);return {text:normalized,offsets};
}
function rect(span:TranslationTextSpan):TranslationRegionRect|null{
  if(![span.x,span.y,span.width,span.height].every(Number.isFinite)||span.width<=0||span.height<=0)return null;
  const x=Math.max(0,span.x),y=Math.max(0,span.y),right=Math.min(1,span.x+span.width),bottom=Math.min(1,span.y+span.height);
  return right-x>.00001&&bottom-y>.00001?{x,y,width:right-x,height:bottom-y}:null;
}
function union(a:TranslationRegionRect,b:TranslationRegionRect):TranslationRegionRect{
  const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);return {x,y,width:Math.max(a.x+a.width,b.x+b.width)-x,height:Math.max(a.y+a.height,b.y+b.height)-y};
}
function sameLine(a:TranslationRegionRect,b:TranslationRegionRect){
  const overlap=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y),horizontalGap=b.x-(a.x+a.width);
  return overlap>=Math.min(a.height,b.height)*.45&&horizontalGap>=-.015&&horizontalGap<=Math.max(.025,Math.min(a.height,b.height)*2.5);
}
function joinRegion(lines:Line[],next:Line){
  const previous=lines[lines.length-1],bounds=lines.reduce<TranslationRegionRect>((a,b)=>union(a,b),lines[0]);
  // Returning to a higher y normally means the next PDF column, not a new row.
  if(next.y<previous.y-Math.min(next.height,previous.height)*.5)return false;
  const gap=next.y-(previous.y+previous.height),overlap=Math.min(bounds.x+bounds.width,next.x+next.width)-Math.max(bounds.x,next.x);
  if(gap>Math.max(.012,Math.max(next.height,previous.height)*1.3))return false;
  if(overlap<Math.min(bounds.width,next.width)*.55)return false;
  if(Math.max(previous.height,next.height)>Math.min(previous.height,next.height)*1.65)return false;
  // A full-width heading and a narrow body column must not share one backdrop.
  if(bounds.width>.6&&next.width<bounds.width*.65)return false;
  const aligned=Math.abs(next.x-previous.x)<.035;
  return aligned||Math.abs(next.x+next.width/2-(previous.x+previous.width/2))<Math.max(.04,Math.max(next.width,previous.width)*.23);
}

function containedBy(a:TranslationRegionRect,b:TranslationRegionRect){
  const width=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x));
  const height=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
  return width*height>=a.width*a.height*.85;
}
function unclaimedOccurrence(target:string,needle:string,used:Uint8Array,from:number){
  let at=target.indexOf(needle,from);
  while(at>=0){let occupied=false;for(let i=at;i<at+needle.length;i++)if(used[i]){occupied=true;break;}if(!occupied)return at;at=target.indexOf(needle,at+1);}
  return -1;
}

/**
 * Map one physical page's source blocks onto its measured text layer.
 * Prefer the viewer's reading order, but recover unclaimed earlier spans when
 * native/OCR DOM fragments arrive out of order. Incomplete matches are returned
 * for the single unlocated-paragraph entry, never guessed over
 * figures. Original PDF/OCR rectangles remain untouched by this display map.
 */
export function mapResearchTranslationRegions(spans:TranslationTextSpan[],input:SourceBlock[]):ResearchTranslationGeometry{
  const blocks=[...input].sort((a,b)=>a.index-b.index),coverage:Record<string,number>={};
  if(!blocks.length)return {regions:[],unmappedIds:[],coverage};
  if(new Set(blocks.map(block=>block.page)).size!==1||new Set(blocks.map(block=>block.id)).size!==blocks.length)return {regions:[],unmappedIds:blocks.filter(block=>block.text.trim()).map(block=>block.id),coverage};
  const normalized=blocks.map(block=>comparable(block.text)),starts:number[]=[];let target='';
  for(const text of normalized){starts.push(target.length);target+=text.text;}
  const pieces=new Map<string,Piece[]>(),matched=new Map<string,number>(),used=new Uint8Array(target.length),accepted:Array<{text:string;bounds:TranslationRegionRect}>=[];let cursor=0;
  // Native geometry takes precedence over overlapping OCR copies of its text.
  const ordered=[...spans.filter(span=>span.source!=='ocr'),...spans.filter(span=>span.source==='ocr')];
  for(const span of ordered){
    const bounds=rect(span),source=comparable(span.text);if(!bounds||!source.text)continue;
    if(accepted.some(previous=>previous.text.includes(source.text)&&containedBy(bounds,previous.bounds)))continue;
    let start=unclaimedOccurrence(target,source.text,used,cursor);
    if(start<0)start=unclaimedOccurrence(target,source.text,used,0);
    if(start<0)continue;
    const end=start+source.text.length;cursor=Math.max(cursor,end);used.fill(1,start,end);accepted.push({text:source.text,bounds});
    for(let i=0;i<blocks.length;i++){
      const lo=Math.max(start,starts[i]),hi=Math.min(end,starts[i]+normalized[i].text.length);if(hi<=lo)continue;
      const left=(lo-start)/source.text.length,right=(hi-start)/source.text.length;
      const localStart=lo-starts[i],localEnd=hi-starts[i],map=normalized[i].offsets;
      const originalStart=map[localStart],lastOffset=map[localEnd-1];
      // Include the whole last code point, even when NFKC expanded a ligature.
      let originalEnd=lastOffset;while(originalEnd<blocks[i].text.length&&originalEnd<=lastOffset)originalEnd+=String.fromCodePoint(blocks[i].text.codePointAt(originalEnd)!).length;
      const part:Piece={x:bounds.x+bounds.width*left,y:bounds.y,width:bounds.width*(right-left),height:bounds.height,sourceStart:originalStart,sourceEnd:originalEnd,normStart:lo,normEnd:hi};
      const list=pieces.get(blocks[i].id)||[];list.push(part);pieces.set(blocks[i].id,list);matched.set(blocks[i].id,(matched.get(blocks[i].id)||0)+hi-lo);
    }
  }
  const regions:ResearchTranslationRegion[]=[],unmappedIds:string[]=[];
  blocks.forEach((block,i)=>{
    const total=normalized[i].text.length;coverage[block.id]=total?Math.min(1,(matched.get(block.id)||0)/total):1;
    if(!total)return;
    const rawParts=(pieces.get(block.id)||[]).sort((a,b)=>a.normStart-b.normStart),parts=block.flow==='image'?figurePieces(rawParts):rawParts;
    // A 92% match can still leave the last word or whole short tail uncovered.
    // Only place a completed translation when every comparable source character
    // has measured geometry; otherwise retain the original and expose one entry.
    if(matched.get(block.id)!==total||!parts.length){unmappedIds.push(block.id);return;}
    const lines:Line[]=[];
    for(const part of parts){const previous=lines[lines.length-1];if(previous&&sameLine(previous,part)){Object.assign(previous,union(previous,part));previous.parts.push(part);}else lines.push({...part,parts:[part]});}
    const groups:Line[][]=[];
    for(const line of lines){const current=groups[groups.length-1];if(current&&joinRegion(current,line))current.push(line);else groups.push([line]);}
    for(const group of groups){
      const bounds=group.reduce<TranslationRegionRect>((a,b)=>union(a,b),group[0]),sourceParts=group.flatMap(line=>line.parts),start=Math.min(...sourceParts.map(part=>part.sourceStart)),end=Math.max(...sourceParts.map(part=>part.sourceEnd));
      regions.push({...bounds,blockId:block.id,page:block.page,rects:group.map(({x,y,width,height})=>({x,y,width,height})),...(block.flow==='image'?{fontHeight:median(sourceParts.map(part=>part.height)),maskRects:sourceParts.map(({x,y,width,height,bottomBleed})=>({x,y,width,height,...(bottomBleed!==undefined?{bottomBleed}:{})}))}:{}),sourceText:block.text.slice(start,end),sourceCharacters:Math.max(1,sourceParts.reduce((sum,part)=>sum+part.sourceEnd-part.sourceStart,0))});
    }
  });
  return {regions,unmappedIds,coverage};
}

/** Split a complete translation between disjoint source regions without loss. */
export function splitResearchRegionTranslation(text:string,weights:number[]):string[]{
  if(!weights.length)return [];
  const characters=Array.from(text),total=weights.reduce((sum,n)=>sum+Math.max(1,Number.isFinite(n)?n:1),0),output:string[]=[];let start=0,used=0;
  weights.forEach((weight,index)=>{
    used+=Math.max(1,Number.isFinite(weight)?weight:1);let end=index===weights.length-1?characters.length:Math.max(start,Math.round(characters.length*used/total));
    if(index!==weights.length-1){
      const remaining=weights.length-index-1,canFillEveryRegion=characters.length>=weights.length;
      const minimum=canFillEveryRegion?start+1:start,maximum=characters.length-(canFillEveryRegion?remaining:0);
      end=Math.max(minimum,Math.min(maximum,end));
      // Prefer nearby sentence boundaries without moving an entire short
      // translation into its first region or exhausting later source regions.
      const radius=Math.min(20,Math.max(2,Math.floor((end-start)*.25))),lower=Math.max(minimum,end-radius),upper=Math.min(maximum,end+radius);
      let best=-1;for(let at=lower-1;at<upper;at++)if(/[。！？；.!?;\n]/u.test(characters[at])&&(best<0||Math.abs(at+1-end)<Math.abs(best-end)))best=at+1;
      if(best>=minimum&&best<=maximum)end=best;
    }
    output.push(characters.slice(start,end).join(''));start=end;
  });return output;
}
