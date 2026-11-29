import type {ResearchImageRegion} from './research-ocr';
import type {ResearchReflowBlock} from './research-reflow';

const clamp=(value:number)=>Math.max(0,Math.min(1,value));
const overlap=(a:ResearchImageRegion,b:ResearchImageRegion)=>Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));

/** Resolve saved PDF rectangles against source geometry before moving the
 * translated stream. PDF page fractions do not describe translated layouts,
 * especially for two-column papers and grouped canonical fragments. */
export function researchReflowLocation(blocks:readonly ResearchReflowBlock[],region?:ResearchImageRegion,top?:number):{blockId:string;fraction:number}|undefined {
  // A canonical fragment can cross two list items. Those derived rows already
  // carry sliced geometry and unique IDs; expanding their original parts would
  // make both rows claim the same saved selection.
  const members=(block:ResearchReflowBlock)=>block.sourceSlices?[block]:block.parts||[block];
  const candidates=blocks.flatMap(block=>members(block).flatMap((part,index)=>part.rects.length?[{block,part,index}]:[]));
  if(!candidates.length)return;
  const x=region?region.x+region.width/2:undefined,y=region?region.y+region.height/2:clamp(top??0);
  const distance=(rect:ResearchImageRegion)=>Math.max(rect.y-y,y-rect.y-rect.height,0)+(x===undefined?0:2*Math.max(rect.x-x,x-rect.x-rect.width,0));
  const ranked=candidates.map(candidate=>({...candidate,area:region?candidate.part.rects.reduce((sum,rect)=>sum+overlap(rect,region),0):0,distance:Math.min(...candidate.part.rects.map(distance))})).sort((a,b)=>b.area-a.area||a.distance-b.distance);
  const selected=ranked[0],parts=members(selected.block);
  // Locate within the matched part using its ordered line rectangles, then
  // account for preceding members of a display group. Keeping the canonical
  // child ID also lets existing caches/notes survive later display regrouping.
  const lines=selected.part.rects,closest=lines.map((rect,index)=>({rect,index,area:region?overlap(rect,region):0,distance:distance(rect)})).sort((a,b)=>b.area-a.area||a.distance-b.distance)[0];
  const within=(closest.index+clamp((y-closest.rect.y)/Math.max(.00001,closest.rect.height)))/lines.length;
  const weights=parts.map(part=>Math.max(1,part.text.length)),before=weights.slice(0,selected.index).reduce((sum,value)=>sum+value,0),total=weights.reduce((sum,value)=>sum+value,0);
  return {blockId:selected.part.id,fraction:clamp((before+within*weights[selected.index])/total)};
}
