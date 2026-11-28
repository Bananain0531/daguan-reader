import type {PDFDocumentProxy, PDFPageProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {readPdfTextContent} from './pdf-text-content';
import type {ResearchVisualPage} from './research-document-types';
import type {ResearchVisionImage} from './research-vision-types';
import {figureMentions} from './research-guide';
import {normalizedResearchRegion, type ResearchImageRegion, type ResearchOcrResult, type ResearchImageSelection} from './research-ocr';
import {orderedPdfLines, researchPageText, RESEARCH_PDF_MAX_BYTES, RESEARCH_PDF_MAX_PAGES, type PdfTextItem, type ResearchPdfPage} from './research-pdf';

export type ResearchFigure = {
  id: string; kind: 'figure' | 'table'; label: string; caption: string;
  page: number; region: ResearchImageRegion; thumbnail?: string;
};
type Box = {left: number; top: number; right: number; bottom: number};
type Line = Box & {text: string};
type Caption = Line & Pick<ResearchFigure, 'kind' | 'label'>;
type IndexOptions = {signal?: AbortSignal; includeFigures?: boolean; onProgress?: (page: number, total: number) => void};
type Viewport = ReturnType<PDFPageProxy['getViewport']>;
const area = (box: Box) => (box.right - box.left) * (box.bottom - box.top);
const centerY = (box: Box) => (box.top + box.bottom) / 2;
const union = (a: Box, b: Box): Box => ({left: Math.min(a.left,b.left), right: Math.max(a.right,b.right), top: Math.min(a.top,b.top), bottom: Math.max(a.bottom,b.bottom)});
const intersectsX = (a: Box, b: Box) => a.left < b.right && a.right > b.left;
const regionBox = (r: ResearchImageRegion): Box => ({left:r.x, top:r.y, right:r.x+r.width, bottom:r.y+r.height});
const limit = (n: number) => Math.max(0, Math.min(1,n));
function region(box: Box, padding = 0): ResearchImageRegion {
  const x = limit(box.left-padding), y = limit(box.top-padding);
  return {x,y,width:limit(box.right+padding)-x,height:limit(box.bottom+padding)-y};
}

function itemBox(item: PdfTextItem, viewport: Viewport): Box {
  const [a,b,c,d,x,y] = item.transform;
  const baseline = Math.hypot(a,b) || 1;
  const dx = item.width*a/baseline, dy = item.width*b/baseline;
  const points = [[x-.2*c,y-.2*d],[x+.86*c,y+.86*d],[x+dx-.2*c,y+dy-.2*d],[x+dx+.86*c,y+dy+.86*d]]
    .map(([px,py]) => viewport.convertToViewportPoint(px,py));
  return {left:Math.min(...points.map(p=>p[0]))/viewport.width, right:Math.max(...points.map(p=>p[0]))/viewport.width,
    top:Math.min(...points.map(p=>p[1]))/viewport.height, bottom:Math.max(...points.map(p=>p[1]))/viewport.height};
}

function pageLines(items: PdfTextItem[], viewport: Viewport, width: number): Line[] {
  return orderedPdfLines(items,width).map(row => {
    const text = row.map((item,i) => {
      const prev = row[i-1];
      const spaced = prev && item.transform[4]-prev.transform[4]-prev.width > Math.max(.5,item.height*.12);
      return (spaced?' ':'')+item.str;
    }).join('').replace(/\s+/g,' ').trim();
    return {...row.map(item=>itemBox(item,viewport)).reduce(union),text};
  }).filter(line=>line.text).sort((a,b)=>a.top-b.top||a.left-b.left);
}

function captionHeader(line: Line): Caption | undefined {
  // Anchored labels distinguish captions from the more frequent in-text references.
  const match = /^((?:fig(?:ure)?\.?|table|图|表)\s*(?:(?:[SA]\s*[-.]?\s*)?\d+(?:[.\-–]\d+)*[a-z]?|[IVX]+|[一二三四五六七八九十百]+))(?=$|[\s.．:：、|—–()（）\u3400-\u9fff])/i.exec(line.text)
    || /^((?:figure|table|图|表))(?=\s*[:：])/i.exec(line.text);
  if (!match) return;
  const rest = line.text.slice(match[0].length).trimStart();
  if (/^(?:shows?|illustrates?|presents?|displays?|compares?|summari[sz]es?|reports?|depicts?|lists?|demonstrates?|is\b|was\b|and\b|of\b|in\b|所示|显示|展示|表明|中(?:可|的|所)|可见|列出|给出)/i.test(rest)) return;
  return {...line,kind:/^(?:tab|表)/i.test(match[1])?'table':'figure',label:match[1].trim()};
}

function isProse(line: Line): boolean {
  return line.text.split(/\s+/).length >= 7 || (line.text.match(/[\u3400-\u9fff]/g)?.length ?? 0) >= 15;
}

function captions(lines: Line[]): Caption[] {
  return lines.flatMap((line,index) => {
    const head = captionHeader(line);
    if (!head) return [];
    // A wrapped caption keeps its column and baseline spacing. A new paragraph
    // after the caption's closing punctuation belongs to the body.
    let previous=line;
    for (const following of lines.slice(index+1)) {
      const lineHeight=line.bottom-line.top;
      if (following.top-head.bottom > lineHeight*.68 || head.text.length>=4000) break;
      if (following.top < head.bottom-lineHeight*.23 || Math.abs(following.left-line.left)>.046) continue;
      if (captionHeader(following) || Math.abs(following.bottom-following.top-lineHeight)>lineHeight*.22) break;
      const compactCell=!isProse(following) && following.text.length<32 && !/[。.!?)]$/.test(following.text);
      const finished=/[。.!?]$/.test(previous.text);
      if (compactCell || (finished && previous.right-previous.left<.31 && !/^[a-z]/.test(following.text))) break;
      Object.assign(head,union(head,following));
      head.text+=' '+following.text;
      previous=following;
    }
    return [head];
  });
}

// Only actual non-text ink is used as evidence for a figure. This works for
// both raster images and vector plots; prose and captions are masked first.
function artworkMask(canvas: HTMLCanvasElement, words: Box[]): Uint8Array {
  const w=canvas.width,h=canvas.height, pixels=canvas.getContext('2d')!.getImageData(0,0,w,h).data;
  const ink=new Uint8Array(w*h);
  for(let n=0; n<ink.length; n++) ink[n]=Math.min(pixels[n*4],pixels[n*4+1],pixels[n*4+2]) < 211 ? 1 : 0;
  for(const word of words) {
    const x0=Math.max(0,Math.floor(word.left*w)-1),x1=Math.min(w,Math.ceil(word.right*w)+1);
    const y0=Math.max(0,Math.floor(word.top*h)-1),y1=Math.min(h,Math.ceil(word.bottom*h)+1);
    if(x0>=x1) continue;
    for(let y=y0;y<y1;y++) ink.fill(0,y*w+x0,y*w+x1);
  }
  return ink;
}

function columnLane(head: Caption, heads: Caption[], lines: Line[]): {lane:Box;paired:boolean} {
  const whole = {left:0,right:1,top:0,bottom:1};
  if(head.left<.47 && head.right>.53) return {lane:whole,paired:false};
  const leftSide = head.right < .53;
  const beside = (b:Box) => leftSide ? b.left > .5 : b.right < .5;
  const paired = heads.some(other=>beside(other)&&Math.abs(centerY(other)-centerY(head)) < .075);
  const neighbors = lines.filter(line=>beside(line) && isProse(line) && Math.abs(centerY(line)-centerY(head))<.29);
  if(!paired && neighbors.length<2) return {lane:whole,paired};
  return {lane:{...whole,left:leftSide?0:.5,right:leftSide?.5:1},paired};
}

function crossesGutter(ink:Uint8Array,w:number,h:number,box:Box) {
  const x0=Math.floor(w*.48),x1=Math.ceil(w*.52);
  for(let y=Math.max(0,Math.floor(h*box.top));y<Math.min(h,Math.ceil(h*box.bottom));y++) {
    let colored=0;
    for(let x=x0;x<x1;x++) colored+=ink[y*w+x];
    if(colored>=(x1-x0)*.8) return true;
  }
  return false;
}

function cellRows(lines: Line[], lane: Box): Box[] {
  const rows: Line[][]=[];
  for(const line of lines.filter(line=>line.left>=lane.left-.005 && line.right<=lane.right+.005 && !captionHeader(line))) {
    const row=rows.at(-1);
    if(row && Math.abs(centerY(line)-centerY(row[0])) < Math.max(.004,(line.bottom-line.top)*.45)) row.push(line);
    else rows.push([line]);
  }
  const candidates=rows.filter(row=>row.length>=2 && row.every(cell=>!isProse(cell)));
  return candidates.filter(row=>candidates.some(other=>row!==other && Math.abs(centerY(row[0])-centerY(other[0]))<.07 &&
    row.filter(cell=>other.some(o=>Math.abs(o.left-cell.left)<.025||Math.abs(o.right-cell.right)<.025)).length>=2))
    .map(row=>row.reduce<Box>(union,row[0]));
}

function adjacentArt(head: Caption, direction: 1|-1, lane: Box, lines: Line[], heads: Caption[], ink: Uint8Array,w: number,h: number) {
  const edge=direction===1?head.bottom:head.top;
  const distance=(box:Box)=>direction===1?box.top-edge:edge-box.bottom;
  const boundaries=[...lines.filter(isProse),...heads].filter(box=>box!==head && intersectsX(box,lane) && distance(box)>.001);
  const reach=Math.min(.85, ...boundaries.map(distance));
  const cells=head.kind==='table'?cellRows(lines,lane):[];
  const start=Math.round(edge*h), x0=Math.max(0,Math.floor(lane.left*w)), x1=Math.min(w,Math.ceil(lane.right*w));
  let bounds: Box | undefined, firstDistance=1, last=-1;
  for(let step=2;step<reach*h;step++) {
    const y=start+direction*step;
    if(y<0||y>=h || (last<0?step>h*.105:step-last>h*.048)) break;
    let left=x1,right=x0-1, count=0;
    for(let x=x0;x<x1;x++) if(ink[y*w+x]) {left=Math.min(left,x);right=x;count++;}
    const tableRow=cells.find(row=>row.top<=y/h && row.bottom>=y/h);
    if(tableRow) {left=Math.min(left,tableRow.left*w);right=Math.max(right,tableRow.right*w-1);}
    // At the indexing resolution a plotted axis can be a single pixel wide.
    // Keep connected strokes so the top of a narrow axis still anchors a chart
    // whose tallest bar is on the opposite side of the gutter.
    const thinStroke=count===1 && y>0 && y+1<h && (ink[(y-1)*w+left] || ink[(y+1)*w+left]);
    if(count<2 && !thinStroke && !tableRow) continue;
    if(!bounds) firstDistance=step/h;
    const row={left:left/w,right:(right+1)/w,top:y/h,bottom:(y+1)/h};
    bounds=bounds?union(bounds,row):row;
    last=step;
  }
  if(!bounds || bounds.right-bounds.left < .072 || bounds.bottom-bounds.top < .022 || area(bounds)<.0055) return;
  // Include axis labels and legends immediately surrounding the artwork; the
  // caption remains selectable text next to the extracted image.
  const art=bounds;
  for(const line of lines) {
    if(distance(line)<-.001 || distance(line)>reach || !intersectsX(line,lane) || isProse(line) || captionHeader(line)) continue;
    if(line.left<art.right+.042 && line.right>art.left-.042 && line.top<art.bottom+.028 && line.bottom>art.top-.028) bounds=union(bounds,line);
  }
  return {box:bounds,score:firstDistance};
}

function crop(canvas: HTMLCanvasElement, r:ResearchImageRegion, maxSide:number, format:'image/jpeg'|'image/png') {
  const sw=canvas.width*r.width,sh=canvas.height*r.height,scale=Math.min(1,maxSide/Math.max(sw,sh));
  const out=document.createElement('canvas');
  out.width=Math.max(1,Math.round(sw*scale));out.height=Math.max(1,Math.round(sh*scale));
  try {
    const context=out.getContext('2d',{alpha:false});
    if(!context) throw new Error('无法读取图表画布。');
    context.drawImage(canvas,r.x*canvas.width,r.y*canvas.height,sw,sh,0,0,out.width,out.height);
    return {dataUrl:out.toDataURL(format,.85),width:out.width,height:out.height};
  } finally {out.width=out.height=0;}
}

async function withDocument<T>(file:Blob,signal:AbortSignal|undefined,read:(pdf:PDFDocumentProxy)=>Promise<T>):Promise<T> {
  signal?.throwIfAborted();
  if(file.size>RESEARCH_PDF_MAX_BYTES) throw new Error('PDF 超过单篇处理上限。');
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs?v=legacy-'+pdfjs.version;
  const data=new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  const task=pdfjs.getDocument({data,useSystemFonts:true,cMapUrl:'/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/',wasmUrl:'/vendor/pdfjs/wasm/',iccUrl:'/vendor/pdfjs/iccs/'});
  let disposal: Promise<void>|undefined;
  const dispose=()=>disposal??=task.destroy();
  const abort=()=>{void dispose().catch(()=>{});};
  signal?.addEventListener('abort',abort,{once:true});
  try {
    const pdf=await task.promise;
    if(pdf.numPages>RESEARCH_PDF_MAX_PAGES) throw new Error('PDF 页数超过单篇处理上限。');
    const result=await read(pdf);
    signal?.throwIfAborted();
    return result;
  } catch(error) {signal?.throwIfAborted();throw error;}
  finally {signal?.removeEventListener('abort',abort);await dispose();}
}

async function drawPage(page:PDFPageProxy,canvas:HTMLCanvasElement,longEdge:number,signal?:AbortSignal,selected?:ResearchImageRegion) {
  const base=page.getViewport({scale:1});
  const r=selected??{x:0,y:0,width:1,height:1};
  const viewport=page.getViewport({scale:Math.min(8,longEdge/Math.max(base.width*r.width,base.height*r.height))});
  canvas.width=Math.ceil(viewport.width*r.width);canvas.height=Math.ceil(viewport.height*r.height);
  // Render the selected part at its own resolution. Enlarging a thumbnail would
  // make a narrow chart's tick labels illegible to both the reader and the model.
  const transform=selected?[1,0,0,1,-r.x*viewport.width,-r.y*viewport.height]:undefined;
  const render=page.render({canvas,viewport,transform,background:'white',recordImages:!selected});
  const abort=()=>render.cancel();
  signal?.addEventListener('abort',abort,{once:true});
  try {await render.promise;signal?.throwIfAborted();}
  finally {signal?.removeEventListener('abort',abort);}
}

// PDF.js records each bitmap's top-left, bottom-left and top-right points.
// Keep substantial embedded illustrations only; a full-page scan is never a standalone figure.
function embeddedBoxes(coordinates:ArrayLike<number>|null): Box[] {
  const boxes: Box[]=[];
  for(let i=0;coordinates && i+5<coordinates.length;i+=6) {
    const [ax,ay,bx,by,cx,cy]=Array.from({length:6},(_,n)=>coordinates[i+n]);
    const xs=[ax,bx,cx,bx+cx-ax],ys=[ay,by,cy,by+cy-ay];
    const box={left:limit(Math.min(...xs)),right:limit(Math.max(...xs)),top:limit(Math.min(...ys)),bottom:limit(Math.max(...ys))};
    if(area(box)>=.04 && area(box)<=.76 && box.bottom-box.top>=.09 && box.right-box.left>=.15) boxes.push(box);
  }
  return boxes;
}

function captionArtwork(lines:Line[],heads:Caption[],ink:Uint8Array,canvas:HTMLCanvasElement) {
  const found:Array<{head:Caption;box:Box}>=[];
  for(const head of heads) {
    const {lane,paired}=columnLane(head,heads,lines);
    // A short left-aligned caption may accompany a page-wide plot even
    // on an otherwise two-column page. Inspect the plot's complete actual
    // extent, including its far baseline, on whichever side it appears.
    const candidate=(direction:1|-1)=>{
      const art=adjacentArt(head,direction,lane,lines,heads,ink,canvas.width,canvas.height);
      if(paired || lane.right-lane.left===1 || art && !crossesGutter(ink,canvas.width,canvas.height,art.box)) return art;
      const wide=adjacentArt(head,direction,{...lane,left:0,right:1},lines,heads,ink,canvas.width,canvas.height);
      return wide && crossesGutter(ink,canvas.width,canvas.height,wide.box)?wide:art;
    };
    const preferred=head.kind==='table'?1:-1;
    const first=candidate(preferred),alternative=candidate(preferred===1?-1:1);
    const pick=first && (!alternative || first.score<=alternative.score+.023)?first:alternative;
    if(pick)found.push({head,box:pick.box});
  }
  return found;
}

/** Read only figure/table labels for an explicit verification. Reuse the
 * geometry of the figure index for native plots and scanned chart pages. */
export async function readResearchChartLabels(page:PDFPageProxy,results:ResearchOcrResult[],signal:AbortSignal,indexed:ResearchImageRegion[]=[]) {
  signal.throwIfAborted();
  const base=page.getViewport({scale:1}),width=page.view[2]-page.view[0];
  const items=(await readPdfTextContent(page)).items.filter((item):item is Extract<typeof item,{str:string}>=>'str' in item&&!!item.str.trim());
  const words:Line[]=items.map(item=>({...itemBox(item,base),text:item.str}));
  const lines=pageLines(items,base,width);
  for(const result of results) {
    const rows=new Map<number,Line[]>();
    for(const word of result.words) {
      const entry={...regionBox(word),text:word.text};
      words.push(entry);
      const group=rows.get(word.line);
      if(group)group.push(entry);else rows.set(word.line,[entry]);
    }
    for(const row of rows.values()) {
      row.sort((a,b)=>a.left-b.left);
      lines.push({...row.reduce<Box>(union,row[0]),text:row.map(word=>word.text).join(' ')});
    }
  }
  lines.sort((a,b)=>a.top-b.top||a.left-b.left);
  const heads=captions(lines);
  // Mixed-page image OCR has a separate source lane, already selected by
  // the workflow. A normal page without a caption or table needs no repaint.
  const boxes:Box[]=[...indexed.map(regionBox),...embeddedBoxes(page.imageCoordinates)];
  if(heads.length&&!indexed.length) {
    const canvas=document.createElement('canvas');
    try{
      await drawPage(page,canvas,700,signal);
      const ink=artworkMask(canvas,words);
      boxes.push(...captionArtwork(lines,heads,ink,canvas).map(entry=>entry.box),...embeddedBoxes(page.imageCoordinates));
    }finally{canvas.width=canvas.height=0;}
  }
  boxes.push(...heads);
  signal.throwIfAborted();
  const inside=(line:Box)=>boxes.some(box=>(line.left+line.right)/2>=box.left-.006&&(line.left+line.right)/2<=box.right+.006&&centerY(line)>=box.top-.006&&centerY(line)<=box.bottom+.006);
  return [...new Set(lines.filter(inside).map(line=>line.text).filter(text=>/[a-z]{2}/i.test(text)))];
}

/** Read only the displayed page, without cleaning a page shared with the PDF viewer. */
export async function extractResearchPageFigures(pdf:PDFDocumentProxy,number:number,signal?:AbortSignal):Promise<ResearchFigure[]> {
  signal?.throwIfAborted();const page=await pdf.getPage(number),base=page.getViewport({scale:1}),width=page.view[2]-page.view[0];
  const items=(await readPdfTextContent(page)).items.filter((item):item is Extract<typeof item,{str:string}>=>'str' in item&&!!item.str.trim());
  const lines=pageLines(items,base,width),heads=captions(lines),canvas=document.createElement('canvas'),found:ResearchFigure[]=[];
  try{await drawPage(page,canvas,1200,signal);const ink=heads.length?artworkMask(canvas,items.map(item=>itemBox(item,base))):new Uint8Array(0);
    const append=(kind:ResearchFigure['kind'],label:string,caption:string,box:Box)=>{const r=region(box,.006);found.push({id:'p'+number+'-reflow-'+(found.length+1),page:number,kind,label,caption,region:r,thumbnail:crop(canvas,r,1000,'image/png').dataUrl});};
    for(const {head,box} of captionArtwork(lines,heads,ink,canvas))append(head.kind,head.label,head.text,box);
    for(const box of embeddedBoxes(page.imageCoordinates)){if(!found.some(figure=>{const b=regionBox(figure.region);return Math.max(0,Math.min(b.right,box.right)-Math.max(b.left,box.left))*Math.max(0,Math.min(b.bottom,box.bottom)-Math.max(b.top,box.top))>.52*Math.min(area(b),area(box));}))append('figure','第 '+number+' 页插图 '+(found.length+1),'',box);}
    signal?.throwIfAborted();return found;
  }finally{canvas.width=canvas.height=0;}
}

export async function extractResearchFigures(file:Blob,options:IndexOptions={}) {
  return withDocument(file,options.signal,async pdf=>{
    const figures: ResearchFigure[]=[],pages:ResearchPdfPage[]=[],scannedPages:number[]=[];
    const canvas=document.createElement('canvas');
    try {
      for(let number=1;number<=pdf.numPages;number++) {
        options.signal?.throwIfAborted();
        const page=await pdf.getPage(number);
        try {
          const base=page.getViewport({scale:1}),width=page.view[2]-page.view[0];
          const items=(await readPdfTextContent(page)).items.filter((item):item is Extract<typeof item,{str:string}>=>'str' in item && !!item.str.trim());
          const text=researchPageText(items,width);
          pages.push({page:number,text});
          if(!text) {scannedPages.push(number);continue;}
          if(options.includeFigures===false) continue;
          const lines=pageLines(items,base,width),heads=captions(lines);
          await drawPage(page,canvas,880,options.signal);
          const ink=heads.length?artworkMask(canvas,items.map(item=>itemBox(item,base))):new Uint8Array(0);
          const found: ResearchFigure[]=[];
          const append=(kind:ResearchFigure['kind'],label:string,caption:string,box:Box)=>{
            const r=region(box,.006);
            const thumb=crop(canvas,r,156,'image/jpeg');
            found.push({id:'p'+number+'-'+(found.length+1),page:number,kind,label,caption,region:r,thumbnail:thumb.dataUrl});
          };
          for(const {head,box} of captionArtwork(lines,heads,ink,canvas))append(head.kind,head.label,head.text,box);
          for(const box of embeddedBoxes(page.imageCoordinates)) {
            const covered=found.some(figure=>{
              const b=regionBox(figure.region);
              return Math.max(0,Math.min(b.right,box.right)-Math.max(b.left,box.left))*Math.max(0,Math.min(b.bottom,box.bottom)-Math.max(b.top,box.top))>.52*Math.min(area(b),area(box));
            });
            if(!covered) append('figure','第 '+number+' 页插图 '+(found.length+1),'',box);
          }
          figures.push(...found);
        } finally {page.cleanup();options.onProgress?.(number,pdf.numPages);}
      }
    } finally {canvas.width=canvas.height=0;}
    return {figures,pages,scannedPages};
  });
}

export async function renderResearchFigure(file:Blob,figure:ResearchFigure,signal?:AbortSignal):Promise<ResearchImageSelection> {
  return withDocument(file,signal,async pdf=>{
    const r=normalizedResearchRegion(figure.region);
    if(!Number.isInteger(figure.page)||figure.page<1||figure.page>pdf.numPages||r.width<=0||r.height<=0) throw new Error('图表的原页位置无效。');
    const page=await pdf.getPage(figure.page),canvas=document.createElement('canvas');
    try {
      await drawPage(page,canvas,1920,signal,r);
      let dataUrl=canvas.toDataURL('image/png');
      for(const quality of [.88,.74,.56]) {
        if(dataUrl.length<=1_650_000) break;
        dataUrl=canvas.toDataURL('image/jpeg',quality);
      }
      return {page:figure.page,kind:'region',region:r,dataUrl,width:canvas.width,height:canvas.height};
    } finally {canvas.width=canvas.height=0;page.cleanup();}
  });
}

type PageDetection = Pick<ResearchFigure, 'kind' | 'label' | 'caption' | 'region'>;
type VisualIndexOptions = {
  signal: AbortSignal;
  checked: Set<number>;
  layoutFigures?: ResearchFigure[];
  detect: (page: number, image: ResearchVisionImage) => Promise<ResearchVisualPage & {figures: PageDetection[]}>;
  checkpoint: (evidence: ResearchVisualPage, figures: ResearchFigure[]) => Promise<void>;
};

function overlapArea(a: Box, b: Box) {
  return Math.max(0, Math.min(a.right,b.right)-Math.max(a.left,b.left)) *
    Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
}

// Only expand a visual detection when a unique printed figure number and
// overlapping ink-derived bounds both identify the same plot on this page.
function completeDetectedRegion(entry: PageDetection, pageEntries: PageDetection[], layout: ResearchFigure[]) {
  const key = figureMentions(entry.label)[0]?.key;
  if (!key) return entry.region;
  const matches = layout.filter(item => item.kind === entry.kind && figureMentions(item.label)[0]?.key === key);
  if (matches.length !== 1) return entry.region;
  const detected = regionBox(entry.region), local = regionBox(matches[0].region);
  const shared = overlapArea(detected, local);
  if (shared < .85 * area(detected) || shared < .4 * area(local) || shared > .98 * area(local)) return entry.region;
  const combined = union(detected, local);
  const overlaps = (other: PageDetection) => {
    const box = regionBox(other.region);
    return overlapArea(combined, box) > .05 * area(box);
  };
  const includesNeighbor = pageEntries.some(other => other !== entry && overlaps(other)) ||
    layout.some(other => other !== matches[0] && overlaps(other));
  return includesNeighbor ? entry.region : region(combined);
}

/** Render the PDF (including scanned pages) as the reader sees it. Model boxes,
 * thumbnails and on-demand high-resolution crops all use this same orientation. */
export async function indexResearchPageImages(file: Blob, options: VisualIndexOptions) {
  const {signal, checked, detect, checkpoint} = options;
  return withDocument(file, signal, async pdf => {
    const canvas = document.createElement('canvas');
    try {
      for (let number = 1; number <= pdf.numPages; number++) {
        signal.throwIfAborted();
        if (checked.has(number)) continue;
        const page = await pdf.getPage(number);
        try {
          await drawPage(page, canvas, 1600, signal);
          const image = {width: canvas.width, height: canvas.height, dataUrl: canvas.toDataURL('image/jpeg', .86),
            region: {x: 0, y: 0, width: 1, height: 1}};
          const {figures: regions, ...evidence} = await detect(number, image);
          signal.throwIfAborted();
          const layout = options.layoutFigures?.filter(f => f.page === number) ?? [];
          const figures = regions.map((entry, index): ResearchFigure => {
            const region = completeDetectedRegion(entry, regions, layout);
            return {...entry, region, page: number, id: 'vision-' + number + '-' + (index + 1),
              label: entry.label || ('第 ' + number + ' 页 · ' + (entry.kind === 'table' ? '表格 ' : '图表 ') + (index + 1)),
              thumbnail: crop(canvas, region, 156, 'image/jpeg').dataUrl};
          });
          await checkpoint(evidence, figures);
        } finally {page.cleanup();}
      }
    } finally {canvas.width = canvas.height = 0;}
  });
}
