import {cleanResearchText,orderedPdfLines,type PdfTextItem} from './research-pdf';
import type {ResearchOcrResult} from './research-ocr';
import type {ResearchTranslationPage} from './research-translation-types';

type LayoutLine={text:string;x:number;right:number;y:number;height:number};
export type ResearchTranslationOcrFlow='prose'|'figure-label';
export type ResearchTranslationOcrSegment={text:string;words:ResearchOcrResult['words'];flow:ResearchTranslationOcrFlow};
type OcrLayoutLine=LayoutLine&{words:ResearchOcrResult['words'];separate:boolean};
function spatialGap(previous:{x:number;right:number;height:number},next:{x:number;right:number;height:number},pageWidth:number){
  return Math.max(previous.x,next.x)-Math.min(previous.right,next.right)>Math.max(Math.min(previous.height,next.height)*2,pageWidth*.025);
}
function nativeFragments(items:PdfTextItem[],pageWidth:number):PdfTextItem[][]{
  const fragments:PdfTextItem[][]=[];let previous:PdfTextItem|undefined;
  for(const item of items){
    const height=Math.max(1,Math.abs(item.height||item.transform[3]));
    if(!previous||item.transform[4]-previous.transform[4]-Math.abs(previous.width)>Math.max(Math.min(height,Math.max(1,Math.abs(previous.height||previous.transform[3])))*1.4,pageWidth*.015))fragments.push([]);
    fragments.at(-1)!.push(item);previous=item;
  }
  return fragments;
}
function nativeLine(items:PdfTextItem[]):LayoutLine{
  let text='',previous:PdfTextItem|undefined;
  for(const item of items){const gap=previous?item.transform[4]-previous.transform[4]-Math.abs(previous.width):0;if(previous&&gap>Math.max(.5,Math.abs(item.height)*.12)&&!/\s$/.test(text)&&!/^\s/.test(item.str))text+=' ';text+=item.str;previous=item;}
  return {text,x:Math.min(...items.map(item=>item.transform[4])),right:Math.max(...items.map(item=>item.transform[4]+Math.abs(item.width))),y:Math.max(...items.map(item=>item.transform[5])),height:Math.max(1,...items.map(item=>Math.abs(item.height||item.transform[3])))};
}
function paragraphBoundary(previous:LayoutLine,next:LayoutLine,pageWidth:number){
  const small=Math.min(previous.height,next.height),large=Math.max(previous.height,next.height),delta=previous.y-next.y;
  // Reading returns to the top of the next column; never merge its wording
  // with the previous column merely to fill a model batch.
  if(delta<-small*.45)return true;
  // Sparse OCR may return the right panel before the left panel. The gap is
  // symmetric: either reading direction still describes two separate labels.
  if(Math.abs(delta)<small*.5&&spatialGap(previous,next,pageWidth))return true;
  if(delta>large*1.8)return true;
  if(large>small*1.4)return true;
  if(delta>small*.5&&next.x-previous.x>Math.max(pageWidth>10?5:.008,small*.7))return true;
  const overlap=Math.min(previous.right,next.right)-Math.max(previous.x,next.x);
  return delta>small*.5&&overlap<Math.min(previous.right-previous.x,next.right-next.x)*.3;
}

/** Translation-only paragraph boundaries. Native selection/index text is unchanged. */
export function researchTranslationPageText(items:PdfTextItem[],pageWidth:number):string{
  const lines=orderedPdfLines(items,pageWidth).filter(line=>line.length).flatMap(line=>nativeFragments(line,pageWidth).map((fragment,index)=>({...nativeLine(fragment),separate:index>0})));let text='';
  for(let i=0;i<lines.length;i++){if(i)text+=lines[i].separate||paragraphBoundary(lines[i-1],lines[i],pageWidth)?'\n\n':'\n';text+=lines[i].text;}
  return cleanResearchText(text);
}
const normalized=(text:string)=>text.toLocaleLowerCase().replace(/\s+/g,' ').trim();
function comparableOffsets(text:string){let value='',offset=0;const offsets:number[]=[];for(const symbol of text){for(const char of symbol.normalize('NFKC').toLowerCase()){if(/[\s\u0000\u00ad\u200b\ufeff-]/u.test(char))continue;value+=char;for(let unit=0;unit<char.length;unit++)offsets.push(offset);}offset+=symbol.length;}offsets.push(text.length);return {value,offsets};}
function ocrParagraphText(result:ResearchOcrResult){
  const lines=ocrLayoutLines(result);
  const source=comparableOffsets(result.text),cuts:number[]=[];let cursor=0;
  for(let i=0;i<lines.length;i++){const needle=comparableOffsets(lines[i].text).value;if(!needle)continue;const at=source.value.indexOf(needle,cursor);if(at<0)continue;if(i&&(lines[i].separate||paragraphBoundary(lines[i-1],lines[i],1)))cuts.push(source.offsets[at]);cursor=at+needle.length;}
  let start=0,formatted='';for(const at of [...new Set(cuts)].sort((a,b)=>a-b)){formatted+=result.text.slice(start,at);if(!/\n\s*\n\s*$/.test(formatted))formatted+='\n\n';start=at;}return formatted+result.text.slice(start);
}
/** A sparse OCR line may include an axis tick below a nearby plot title.
 * Shared line IDs do not imply a shared baseline. Keep near-baseline glyphs
 * and attached small super/subscripts, while separating independent rows. */
function figureBaselineGap(previous:ResearchOcrResult['words'][number],next:ResearchOcrResult['words'][number]){
  const small=Math.min(previous.height,next.height),large=Math.max(previous.height,next.height);
  const centerDelta=Math.abs(previous.y+previous.height/2-next.y-next.height/2);
  if(centerDelta>large*1.5)return true;
  const overlap=Math.min(previous.y+previous.height,next.y+next.height)-Math.max(previous.y,next.y);
  if(overlap>=small*.2||Math.abs(previous.y+previous.height-next.y-next.height)<=large*.3)return false;
  const gap=Math.max(0,Math.max(previous.x,next.x)-Math.min(previous.x+previous.width,next.x+next.width));
  if(large>=small*1.5&&gap<=large*.75)return false;
  return Math.abs(previous.y+previous.height/2-next.y-next.height/2)>large*.55;
}
function figureRows(words:ResearchOcrResult['words']){
  const rows:Array<{anchor:ResearchOcrResult['words'][number];entries:Array<{word:ResearchOcrResult['words'][number];index:number}>}>=[];
  for(const entry of words.map((word,index)=>({word,index})).sort((a,b)=>b.word.confidence-a.word.confidence||a.word.height-b.word.height||a.index-b.index)){
    const row=rows.find(row=>!figureBaselineGap(row.anchor,entry.word));
    if(row)row.entries.push(entry);else rows.push({anchor:entry.word,entries:[entry]});
  }
  return rows.map(row=>row.entries.sort((a,b)=>a.index-b.index)).sort((a,b)=>a[0].index-b[0].index).map(row=>row.map(entry=>entry.word));
}
function ocrLayoutLines(result:ResearchOcrResult,flow:ResearchTranslationOcrFlow='prose'):OcrLayoutLine[]{
  const groups=new Map<number,ResearchOcrResult['words']>();for(const word of result.words){const line=groups.get(word.line)||[];line.push(word);groups.set(word.line,line);}
  const lines:OcrLayoutLine[]=[];
  for(const words of groups.values()){
    const rows=flow==='figure-label'?figureRows(words):[words];
    for(const [rowIndex,row] of rows.entries()){
      let fragment:ResearchOcrResult['words']=[];
      const flush=(separate:boolean)=>{if(fragment.length)lines.push({text:fragment.map(word=>word.text).join(' '),words:fragment,x:Math.min(...fragment.map(word=>word.x)),right:Math.max(...fragment.map(word=>word.x+word.width)),y:-Math.min(...fragment.map(word=>word.y)),height:Math.max(...fragment.map(word=>word.height)),separate});fragment=[];};
      let separate=rowIndex>0;
      for(const word of row){const previous=fragment.at(-1);if(previous&&spatialGap({...previous,right:previous.x+previous.width},{...word,right:word.x+word.width},1)){flush(separate);separate=true;}fragment.push(word);}
      flush(separate);
    }
  }
  return lines;
}

function positionedOcrResults(results:ResearchOcrResult[],flow:ResearchTranslationOcrFlow='prose'):ResearchOcrResult[]{
  const acceptedByPage=new Map<number,ResearchOcrResult['words']>(),output:ResearchOcrResult[]=[];
  const same=(a:ResearchOcrResult['words'][number],b:ResearchOcrResult['words'][number])=>{
    if(comparableOffsets(a.text).value!==comparableOffsets(b.text).value)return false;
    const overlap=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
    return overlap>=Math.min(a.width*a.height,b.width*b.height)*.5;
  };
  for(const result of results){
    const accepted=acceptedByPage.get(result.page)||[],words:ResearchOcrResult['words']=[];
    for(const word of result.words)if(word.text.trim()&&[word.x,word.y,word.width,word.height].every(Number.isFinite)&&word.width>0&&word.height>0&&(flow==='figure-label'||!accepted.some(previous=>same(previous,word)))){words.push(word);accepted.push(word);}
    acceptedByPage.set(result.page,accepted);if(!words.length)continue;
    const lines=new Map<number,string[]>();for(const word of words){const line=lines.get(word.line)||[];line.push(word.text);lines.set(word.line,line);}
    output.push({...result,words,text:[...lines.values()].map(line=>line.join(' ')).join('\n')});
  }
  return flow==='figure-label'?resolveFigureOcrOverlaps(output):output;
}

const translatableImageParagraph=(text:string)=>/[A-Za-z]{2,}|\p{Script=Han}/u.test(text);
function isolatedFigureHan(segment:ResearchTranslationOcrSegment,result:ResearchOcrResult){
  if(segment.flow!=='figure-label'||!/^\p{Script=Han}$/u.test(segment.text.trim()))return false;
  const latin=result.words.filter(word=>/[A-Za-z]{2,}/u.test(word.text)),han=result.words.filter(word=>/\p{Script=Han}/u.test(word.text));
  // In an English plot, an unsupported Chinese glyph can be a recognized
  // error bar or crossing data strokes. It needs no Chinese translation in
  // either case: keep the original pixels and selectable OCR, without placing
  // a new mask over it. Chinese pages/phrases and nearby Chinese labels retain
  // their ordinary translation path; no character is globally blacklisted.
  if(latin.length<8||han.length>Math.max(1,latin.length*.1))return false;
  const word=segment.words[0];if(!word)return false;
  return !han.some(other=>other!==word&&other.confidence>=70&&other.width/other.height>=.3&&other.width/other.height<=3&&Math.max(0,Math.max(word.x,other.x)-Math.min(word.x+word.width,other.x+other.width))<=Math.max(word.height,other.height)*4&&Math.max(0,Math.max(word.y,other.y)-Math.min(word.y+word.height,other.y+other.height))<=Math.max(word.height,other.height)*3);
}
const figureComparable=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function alternativeFigureWords(a:ResearchOcrResult['words'][number],b:ResearchOcrResult['words'][number]){
  const horizontal=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x),vertical=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
  if(horizontal<Math.min(a.width,b.width)*.65||vertical<Math.min(a.height,b.height)*.5)return false;
  const left=figureComparable(a.text),right=figureComparable(b.text);if(!left||!right)return false;
  if(left===right||Math.min(left.length,right.length)>=4&&(left.includes(right)||right.includes(left)))return true;
  // Recognitions of the same Latin glyphs can differ by a small OCR typo.
  // Geometry is mandatory; equal words in neighbouring panels remain distinct.
  if(!/^[a-z]{5,}$/.test(left)||!/^[a-z]{5,}$/.test(right)||Math.abs(left.length-right.length)>2)return false;
  let previous=Array.from({length:right.length+1},(_,index)=>index);
  for(let i=0;i<left.length;i++){const next=[i+1];for(let j=0;j<right.length;j++)next.push(Math.min(next[j]+1,previous[j+1]+1,previous[j]+Number(left[i]!==right[j])));previous=next;}
  return previous[right.length]<=Math.min(2,Math.floor(Math.max(left.length,right.length)*.3));
}
/** Overlapping legacy crops may recognize one identifier as a whole token and
 * another as a stem plus suffix. Choose one reliable account of the same ink,
 * then place those exact boxes in coherent rows. Raw OCR is never changed. */
function resolveFigureOcrOverlaps(results:ResearchOcrResult[]):ResearchOcrResult[]{
  const pages=new Map<number,Array<{result:ResearchOcrResult;words:ResearchOcrResult['words']}>>();
  for(const result of results){
    const eligible=ocrLayoutLines(result,'figure-label').filter(line=>translatableImageParagraph(line.text)&&!isolatedFigureHan({...line,flow:'figure-label'},result)).flatMap(line=>line.words);
    const page=pages.get(result.page)||[];page.push({result,words:eligible});pages.set(result.page,page);
  }
  const output:ResearchOcrResult[]=[];
  for(const page of pages.values()){
    const chosen:ResearchOcrResult['words']=[];let changed=false;
    for(const word of page.flatMap(entry=>entry.words)){
      const conflicts=chosen.filter(previous=>alternativeFigureWords(previous,word));
      if(!conflicts.length){chosen.push(word);continue;}
      changed=true;
      if(conflicts.some(previous=>previous.confidence>=word.confidence))continue;
      for(const previous of conflicts)chosen.splice(chosen.indexOf(previous),1);chosen.push(word);
    }
    if(!changed){output.push(...page.map(entry=>entry.result));continue;}
    const ordered=chosen.toSorted((a,b)=>a.y-b.y||a.x-b.x),rows=figureRows(ordered).sort((a,b)=>Math.min(...a.map(word=>word.y))-Math.min(...b.map(word=>word.y)));
    const words=rows.flatMap((row,line)=>row.toSorted((a,b)=>a.x-b.x).map(word=>({...word,line})));
    output.push({...page[0].result,words,text:words.map(word=>word.text).join(' ')});
  }
  return output;
}
/** Each translation fragment owns its actual boxes. Large gaps inside one
 * Tesseract line are boundaries, not spaces joining unrelated panel titles.
 * Word order is preserved to match the viewer's selectable OCR layer. Isolated
 * tick values, panel letters and symbols retain their original figure pixels. */
export function researchTranslationOcrSegments(results:ResearchOcrResult[],options:{flow?:ResearchTranslationOcrFlow}={}):ResearchTranslationOcrSegment[]{
  const output:ResearchTranslationOcrSegment[]=[],flow=options.flow??'figure-label';
  for(const result of positionedOcrResults(results,flow)){
    const paragraphs:ResearchTranslationOcrSegment[]=[];let previous:OcrLayoutLine|undefined;
    for(const line of ocrLayoutLines(result,flow)){
      if(!previous||line.separate||paragraphBoundary(previous,line,1))paragraphs.push({text:line.text,words:[...line.words],flow});
      else{const paragraph=paragraphs.at(-1)!;paragraph.text+='\n'+line.text;paragraph.words.push(...line.words);}
      previous=line;
    }
    output.push(...paragraphs.filter(segment=>translatableImageParagraph(segment.text)&&!isolatedFigureHan(segment,result)));
  }
  return output;
}
export const researchTranslationOcrWordKey=(word:ResearchOcrResult['words'][number])=>JSON.stringify([word.text,word.x,word.y,word.width,word.height]);
/** Geometry must use exactly the OCR words sent for translation. Otherwise an
 * ignored tick or stray panel letter can consume a character in a later label
 * and incorrectly leave that label unlocated. Selection keeps all OCR words. */
export function researchTranslationOcrWords(results:ResearchOcrResult[],options:{flow?:ResearchTranslationOcrFlow}={}):ResearchOcrResult['words']{
  return researchTranslationOcrSegments(results,options).flatMap(segment=>segment.words);
}

/** Keep OCR paragraphs rather than flattening them into arbitrary large chunks.
 * Already position-filtered OCR must retain labels repeated in native prose;
 * only duplicate boxes across overlapping OCR regions are removed. */
export function mergeResearchTranslationText(nativeText:string,results:ResearchOcrResult[],options:{positioned?:boolean;flow?:ResearchTranslationOcrFlow}={}):string{
  let combined=nativeText.trim();
  if(options.positioned){const segments=researchTranslationOcrSegments(results,options);return combined+(combined&&segments.length?'\n\n':'')+segments.map(segment=>segment.text).join('\n\n');}
  for(const result of results){
    const paragraphs=ocrParagraphText(result).split(/\r?\n\s*\r?\n/);
    for(const paragraph of paragraphs){
      const existing=normalized(combined),lines=paragraph.split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!existing.includes(normalized(line)));
      if(lines.length)combined+=(combined?'\n\n':'')+lines.join('\n');
    }
  }
  return combined;
}

/** Keep supplementary picture text in its own semantic lane. Its position in
 * the extraction array must not turn a logo/axis label into the continuation
 * of a body sentence at the page boundary. Image-only scans remain body text. */
export function mergeResearchTranslationPage(page:number,nativeText:string,results:ResearchOcrResult[]):ResearchTranslationPage{
  const native=nativeText.trim(),text=mergeResearchTranslationText(native,results,{positioned:true,flow:native?'figure-label':'prose'});
  return {page,text,...(native&&text.length>native.length?{imageTextStart:native.length+2}:{})};
}
