import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {readPdfTextContent} from './pdf-text-content';
import {orderedPdfLines} from './research-pdf';
import {researchTranslationPageText,mergeResearchTranslationPage,researchTranslationOcrWords} from './research-translation-layout';
import {buildResearchTranslationBlocks} from './research-translation-blocks';
import {mapResearchTranslationRegions,type TranslationTextSpan,type TranslationRegionRect,type ResearchTranslationRegion} from './research-translation-geometry';
import type {ResearchTranslationBlockState} from './research-translation-types';
import type {ResearchOcrResult} from './research-ocr';
import {researchDecorationProfile,researchBlockDecoration,researchPublicationFooter,researchFilteredTranslation,type ResearchDecorationLine,type ResearchDecorationProfile} from './research-reflow-decorations';
import {groupResearchReflowBlocks,composeResearchReflowGroupText,composeResearchReflowContinuationText,researchReflowSliceTranslation} from './research-reflow-grouping';
export type ResearchReflowBlock={id:string;page:number;text:string;translation?:string;translationStale?:boolean;translationAlignmentPending?:boolean;sourceFiltered?:boolean;kind:'heading'|'paragraph'|'formula';rects:TranslationRegionRect[];parts?:ResearchReflowBlock[];metadata?:boolean;continuation?:boolean;sourceSlices?:Array<{blockId:string;start:number;end:number;rects:TranslationRegionRect[]}>;inlineMarkers?:Array<{ownerId:string;markerId:string;offset:number}>;translationRegions?:ResearchTranslationRegion[]};
export function researchReflowTranslation(block:Pick<ResearchReflowBlock,'sourceFiltered'>,translation:string|undefined){return researchFilteredTranslation(block.sourceFiltered,translation);}
/** Layout groups only combine display text. Each member still resolves against
 * its own canonical cache entry; incomplete groups retain their original text. */
export function resolveResearchReflowTranslation(block:ResearchReflowBlock,translations:ReadonlyMap<string,Pick<ResearchTranslationBlockState,'translation'|'translationStale'>>):ResearchReflowBlock{
  if(!block.parts)return {...block,translation:researchReflowTranslation(block,translations.get(block.id)?.translation),translationStale:translations.get(block.id)?.translationStale};
  if(block.sourceSlices){
    const values=block.sourceSlices.map(slice=>{
      const part=block.parts!.find(part=>part.id===slice.blockId)!;
      const translated=researchReflowTranslation(part,translations.get(part.id)?.translation);
      const text=translated?researchReflowSliceTranslation(part,translated,slice):undefined;
      return {part,slice,translated,text};
    });
    const unaligned=values.some(value=>value.translated&&value.text===undefined);
    const joined=unaligned||!values.some(value=>value.text)?undefined:composeResearchReflowContinuationText(values.map(value=>({...value.part,text:value.text??value.part.text.slice(value.slice.start,value.slice.end)})));
    const translation=joined&&(/^[•●▪◦‣]\s+/u.test(block.text)?'• '+joined.replace(/^\s*(?:[•●▪◦‣]|[-*])\s+/u,'').trim():joined);
    return {...block,translation,translationAlignmentPending:unaligned,translationStale:unaligned||block.parts.some(part=>translations.get(part.id)?.translationStale)};
  }
  const translated=block.parts.some(part=>!!translations.get(part.id)?.translation);
  const textForPart=(part:ResearchReflowBlock)=>researchReflowTranslation(part,translations.get(part.id)?.translation)||part.text;
  return {...block,translation:translated?(block.continuation?composeResearchReflowContinuationText(block.parts,textForPart):composeResearchReflowGroupText(block.parts,textForPart,block.inlineMarkers)):undefined,translationStale:block.parts.some(part=>translations.get(part.id)?.translationStale)};
}
export function researchReflowContainsBlock(block:ResearchReflowBlock,id:string|undefined){return !!id&&(block.id===id||(block.sourceSlices?block.sourceSlices.some(slice=>slice.blockId===id&&slice.start===0):!!block.parts?.some(part=>part.id===id)));}
export function enclosingRegion(rects:TranslationRegionRect[]):TranslationRegionRect|undefined {if(!rects.length)return;const x=Math.min(...rects.map(r=>r.x)),y=Math.min(...rects.map(r=>r.y));return {x,y,width:Math.max(...rects.map(r=>r.x+r.width))-x,height:Math.max(...rects.map(r=>r.y+r.height))-y};}
export function researchFormulaText(text:string){const compact=text.replace(/\s/g,'');return compact.length>1&&compact.length<240&&/[=∑∫√≤≥≈∂∇]/u.test(compact)&&(text.match(/[A-Za-z]{3,}/g)?.length??0)<5;}
type NativeItems=Awaited<ReturnType<typeof readPdfTextContent>>['items'];
function decorationLines(items:NativeItems,viewport:ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['getViewport']>,width:number):ResearchDecorationLine[]{
  return orderedPdfLines(items.filter((item):item is Extract<typeof item,{str:string}>=>'str' in item),width).map(line=>{
    const rects=line.map(item=>{const [x,baseline]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]),height=Math.abs(item.height||item.transform[3]);return {x:x/viewport.width,y:(baseline-height)/viewport.height,width:Math.abs(item.width)/viewport.width,height:height/viewport.height};});
    return {...enclosingRegion(rects)!,text:line.map(item=>item.str).join(' ')};
  });
}
const decorationProfiles=new WeakMap<PDFDocumentProxy,Promise<ResearchDecorationProfile>>();
function documentDecorations(pdf:PDFDocumentProxy):Promise<ResearchDecorationProfile>{
  let profile=decorationProfiles.get(pdf);if(profile)return profile;
  profile=(async()=>{
    // Six text-only samples are enough to establish repeated margin furniture;
    // no bitmap rendering, full-document parse or retained page text is needed.
    const numbers=[...new Set([1,2,3,Math.ceil(pdf.numPages/2),pdf.numPages-1,pdf.numPages].filter(number=>number>=1&&number<=pdf.numPages))].sort((a,b)=>a-b);
    const pages:{page:number;lines:ResearchDecorationLine[]}[]=[];
    for(let at=0;at<numbers.length;at+=2)pages.push(...await Promise.all(numbers.slice(at,at+2).map(async number=>{
      const page=await pdf.getPage(number),viewport=page.getViewport({scale:1}),content=await readPdfTextContent(page);
      return {page:number,lines:decorationLines(content.items,viewport,page.view[2]-page.view[0])};
    })));
    return researchDecorationProfile(pages);
  })().catch(()=>[]);
  decorationProfiles.set(pdf,profile);return profile;
}
/** Chart labels remain visible in the original-pixel crop. Only omit a block
 * when every mapped rectangle is inside a confirmed artwork region; captions
 * and mixed prose/chart blocks always remain readable as source text. */
export function researchReflowBody(blocks:ResearchReflowBlock[],figures:ReadonlyArray<{region:TranslationRegionRect}>) {
  return blocks.filter(block=>!block.rects.length||/^\s*(?:fig(?:ure)?\.?|table|图|表)\s*(?:\d|[IVX一二三四五六七八九十])/i.test(block.text)||!figures.some(({region})=>block.rects.every(rect=>{
    const intersection=Math.max(0,Math.min(rect.x+rect.width,region.x+region.width)-Math.max(rect.x,region.x))*Math.max(0,Math.min(rect.y+rect.height,region.y+region.height)-Math.max(rect.y,region.y));
    return intersection/Math.max(.0000001,rect.width*rect.height)>.8;
  })));
}
/** A derived view. Original source, paragraph IDs and annotation anchors stay canonical. */
export async function buildResearchReflow(pdf:PDFDocumentProxy,number:number,translations:ReadonlyArray<Pick<ResearchTranslationBlockState,'id'|'translation'>>,ocr:ResearchOcrResult[]):Promise<ResearchReflowBlock[]> {
  const page=await pdf.getPage(number),viewport=page.getViewport({scale:1}),width=page.view[2]-page.view[0];
  const [content,decorationProfile]=await Promise.all([readPdfTextContent(page),documentDecorations(pdf)]);
  const items=content.items.filter((item):item is Extract<typeof item,{str:string}>=>'str' in item),pageLines=decorationLines(content.items,viewport,width);
  const nativeText=researchTranslationPageText(items,width),source=mergeResearchTranslationPage(number,nativeText,ocr),generated=await buildResearchTranslationBlocks([source],pdf.numPages),available=new Map(translations.map(block=>[block.id,block]));
  const blocks=generated.blocks.map(block=>({...block,translation:available.get(block.id)?.translation}));
  const spans:TranslationTextSpan[]=orderedPdfLines(items,width).flat().map(item=>{const [x,baseline]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]),height=Math.abs(item.height||item.transform[3]);return {text:item.str,x:x/viewport.width,y:(baseline-height)/viewport.height,width:Math.abs(item.width)/viewport.width,height:height/viewport.height,source:'native' as const};});
  // Match the same accepted OCR words used by the translation source. Stray
  // ticks otherwise consume characters belonging to later figure labels.
  for(const word of researchTranslationOcrWords(ocr,{flow:nativeText.trim()?'figure-label':'prose'}))spans.push({text:word.text+' ',x:word.x,y:word.y,width:word.width,height:word.height,source:'ocr'});
  const geometry=mapResearchTranslationRegions(spans,blocks),heights=spans.filter(s=>s.text.trim().length>3).map(s=>s.height).sort((a,b)=>a-b),body=heights[Math.floor(heights.length/2)]||.015;
  const derived:ResearchReflowBlock[]=blocks.filter(block=>block.text.trim()).map(block=>{let rects=geometry.regions.filter(region=>region.blockId===block.id).flatMap(region=>region.rects);
    // A lone union/summation glyph is too short for fuzzy paragraph matching.
    // A unique exact PDF text item can still give it a safe original anchor.
    if(!rects.length){const exact=spans.filter(span=>span.text.trim()===block.text.trim());if(exact.length===1){const {x,y,width,height}=exact[0];rects=[{x,y,width,height}];}}
    return {id:block.id,page:number,text:block.text,translation:block.translation,rects,translationRegions:geometry.regions.filter(region=>region.blockId===block.id),kind:researchFormulaText(block.text)?'formula':rects.length&&(Math.max(...rects.map(rect=>rect.height))>body*1.3||/^\s*(?:abstract|摘要)\s*$/i.test(block.text))&&block.text.length<110&&!/[.!?。！？][\s"'”’]*$/.test(block.text)?'heading':'paragraph'};
  });
  // Displayed equations often arrive as separate text items for the left hand
  // side, large operator, right hand side and subscript. Crop their common
  // mathematical row, staying in the source column and outside nearby prose.
  const formulas=derived.filter(block=>block.kind==='formula'&&block.rects.length);
  for(const formula of formulas){const anchor=enclosingRegion(formula.rects)!;const lane=anchor.width>.49?[0,1]:anchor.x<.5?[0,.5]:[.5,1];const candidates=spans.filter(span=>span.text.trim()&&!/[A-Za-z]{3,}|[\u3400-\u9fff]/u.test(span.text)&&span.x>=lane[0]&&span.x+span.width<=lane[1]+.005&&span.y+span.height/2>=anchor.y-body*.7&&span.y+span.height/2<=anchor.y+anchor.height+body*1.5);const region=enclosingRegion([...formula.rects,...candidates])!,top=Math.max(0,region.y-.002,anchor.y-body*.6);formula.rects=[{x:Math.max(0,region.x-.002),y:top,width:Math.min(1-region.x,region.width+.004),height:Math.min(1-top,region.y+region.height+.002-top)}];}
  const insideFormula=(rect:TranslationRegionRect,other:ResearchReflowBlock)=>formulas.some(formula=>formula!==other&&formula.rects.some(region=>rect.x>=region.x-.001&&rect.y+rect.height/2>=region.y-.001&&rect.x+rect.width<=region.x+region.width+.001&&rect.y+rect.height/2<=region.y+region.height+.001));
  const readable=derived.filter(block=>!researchBlockDecoration(block,pageLines,decorationProfile)).flatMap(block=>{
    const trimmed=researchPublicationFooter(block,pageLines);if(!trimmed)return [block];
    return trimmed.text?[{...block,...trimmed,sourceFiltered:true,translation:researchFilteredTranslation(true,block.translation)}]:[];
  });
  const displayed=readable.flatMap(block=>{
    if(block.kind==='formula'||!block.rects.length)return [block];
    if(block.rects.every(rect=>insideFormula(rect,block)))return [];
    const lines=block.text.trimEnd().split('\n');
    // A subscript can share a translation block with the following prose.
    // Strip only complete mapped leading lines in the derived display; its
    // canonical translation cache ID and stored source stay unchanged.
    if(lines.length===block.rects.length){let leading=0;while(leading<lines.length&&insideFormula(block.rects[leading],block))leading++;if(leading)return [{...block,text:lines.slice(leading).join('\n'),rects:block.rects.slice(leading)}];}
    return [block];
  });
  return groupResearchReflowBlocks(displayed,spans).map(block=>resolveResearchReflowTranslation(block,available));
}
/** Crop from the actual PDF; formulas and illustrations are never synthesized. */
export async function renderResearchReflowCrop(pdf:PDFDocumentProxy,pageNumber:number,region:TranslationRegionRect,signal:AbortSignal):Promise<string> {
  signal.throwIfAborted();const page=await pdf.getPage(pageNumber),base=page.getViewport({scale:1});
  const scale=Math.min(2.5,1200/Math.max(1,base.width*region.width)),viewport=page.getViewport({scale});
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(viewport.width*region.width));canvas.height=Math.max(1,Math.ceil(viewport.height*region.height));
  const context=canvas.getContext('2d');if(!context)throw new Error('原图暂时无法显示。');
  const task=page.render({canvas,canvasContext:context,viewport,transform:[1,0,0,1,-region.x*viewport.width,-region.y*viewport.height]});
  const cancel=()=>task.cancel();signal.addEventListener('abort',cancel,{once:true});
  try{await task.promise;signal.throwIfAborted();return canvas.toDataURL('image/png');}finally{signal.removeEventListener('abort',cancel);canvas.width=canvas.height=0;}
}
