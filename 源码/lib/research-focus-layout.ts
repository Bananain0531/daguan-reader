import type {ResearchImageRegion} from './research-ocr';

export type ResearchComparisonLayout={stacked:boolean;swapped:boolean;ratio:number};
export const defaultResearchComparisonLayout:ResearchComparisonLayout={stacked:false,swapped:false,ratio:.5};
export function readResearchComparisonLayout(value:string|null):ResearchComparisonLayout {
  try{const parsed=JSON.parse(value||'null');if(parsed)return {stacked:parsed.stacked===true,swapped:parsed.swapped===true,ratio:typeof parsed.ratio==='number'&&Number.isFinite(parsed.ratio)?Math.max(.05,Math.min(.95,parsed.ratio)):.5};}catch{}
  return {...defaultResearchComparisonLayout};
}
/** Text fits its reading column. Artwork additionally fits the available height. */
export function researchFocusScale({region,pageWidth,pageHeight,currentScale,viewportWidth,viewportHeight,image,comparison}:{
  region:ResearchImageRegion;pageWidth:number;pageHeight:number;currentScale:number;viewportWidth:number;viewportHeight:number;image:boolean;comparison:boolean;
}) {
  const width=(viewportWidth-40)/Math.max(1,region.width*pageWidth)*currentScale;
  const height=image?(viewportHeight-40)/Math.max(1,region.height*pageHeight)*currentScale:Infinity;
  return Math.max(.2,Math.min(comparison?2:1.5,Math.floor(Math.min(width,height)*100)/100));
}
