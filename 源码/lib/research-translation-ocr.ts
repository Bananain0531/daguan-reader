import {readPdfTextContent} from './pdf-text-content';
import type {PDFDocumentProxy,TextContent,TextItem} from 'pdfjs-dist/types/src/display/api';
import type {PageViewport} from 'pdfjs-dist/types/src/display/display_utils';
import {RESEARCH_FULL_PAGE_REGION,RESEARCH_OCR_ENGINE,RESEARCH_OCR_MAX_PIXELS,researchOcrRegionKey,researchOcrResultFromData,type ResearchImageRegion,type ResearchOcrResult} from './research-ocr';

type PdfModule=typeof import('pdfjs-dist/legacy/build/pdf.mjs');
type OcrWorker=import('tesseract.js').Worker;
export type ResearchTranslationOcrPage={page:number;status:'native'|'cached'|'recognized'|'no-text';result?:ResearchOcrResult;addedWords:number};
export type ResearchTranslationOcrProgress=(progress:number,stage:string)=>void;
type Options={pdf:PDFDocumentProxy;module:Pick<PdfModule,'OPS'>;getCachedResults:()=>readonly ResearchOcrResult[]};
type PageOptions={signal:AbortSignal;onProgress?:ResearchTranslationOcrProgress;recheck?:boolean};
type OperatorList={fnArray:number[]};
const imageOperators=['paintImageMaskXObject','paintImageMaskXObjectGroup','paintImageXObject','paintInlineImageXObject','paintInlineImageXObjectGroup','paintImageXObjectRepeat','paintImageMaskXObjectRepeat'] as const;
const aborted=()=>new DOMException('识别已取消','AbortError');
function check(signal:AbortSignal,disposed=false){if(disposed||signal.aborted)throw aborted();}
function raceAbort<T>(pending:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{const cancel=()=>reject(aborted());signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();pending.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));});
}

/** A text layer does not mean a page's embedded figures have a text layer.
 * Inspect its drawing operations separately; ordinary text-only pages avoid
 * rasterization and OCR altogether. Dense paths can contain outlined labels. */
export function researchTranslationOcrKind(nativeCharacters:number,operators:OperatorList,ops:Pick<PdfModule,'OPS'>['OPS']):'scan'|'image'|'drawing'|'native'{
  if(nativeCharacters===0)return 'scan';
  const images=new Set(imageOperators.map(name=>ops[name]).filter(Number.isFinite));
  if(operators.fnArray.some(op=>images.has(op)))return 'image';
  return operators.fnArray.filter(op=>op===ops.constructPath).length>=12?'drawing':'native';
}

/** Native baselines, font metrics and the PDF viewport give page-normalized
 * boxes without creating a hidden DOM text layer or moving the reader. */
export function researchTranslationNativeRects(content:Pick<TextContent,'items'|'styles'>,viewport:Pick<PageViewport,'width'|'height'|'transform'>):ResearchImageRegion[]{
  const output:ResearchImageRegion[]=[];
  const point=(x:number,y:number)=>({x:(viewport.transform[0]*x+viewport.transform[2]*y+viewport.transform[4])/viewport.width,y:(viewport.transform[1]*x+viewport.transform[3]*y+viewport.transform[5])/viewport.height});
  for(const item of content.items){
    if(!('str'in item)||!item.str.trim()||item.transform.length<6)continue;
    const t=item.transform as number[];if(!t.slice(0,6).every(Number.isFinite))continue;
    const font=Math.hypot(t[2],t[3])||Math.abs(item.height),style=content.styles[item.fontName];
    const angle=Math.atan2(t[1],t[0])+(style?.vertical?Math.PI/2:0),along={x:Math.cos(angle),y:Math.sin(angle)},up={x:-Math.sin(angle),y:Math.cos(angle)};
    const width=Math.abs(style?.vertical?item.height:item.width),ascent=Number.isFinite(style?.ascent)?style.ascent:.85,descent=Number.isFinite(style?.descent)?style.descent:-.2;
    if(!font||!width)continue;
    const corners=[0,width].flatMap(advance=>[descent*font,ascent*font].map(rise=>point(t[4]+along.x*advance+up.x*rise,t[5]+along.y*advance+up.y*rise)));
    const x=Math.max(0,Math.min(...corners.map(p=>p.x))),y=Math.max(0,Math.min(...corners.map(p=>p.y))),right=Math.min(1,Math.max(...corners.map(p=>p.x))),bottom=Math.min(1,Math.max(...corners.map(p=>p.y)));
    if(right>x&&bottom>y)output.push({x,y,width:right-x,height:bottom-y});
  }
  return output;
}

const wordKey=(text:string)=>text.normalize('NFKC').toLocaleLowerCase().replace(/[\s\u00ad\u200b-]+/g,'');
function overlap(a:ResearchImageRegion,b:ResearchImageRegion){return Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));}
/** Sparse figure OCR sometimes reads plot strokes as short words. A reliable
 * neighbouring word can support a difficult term in a sentence; isolated low
 * confidence shapes cannot become translated masks over the original figure. */
function reliableImageWords(result:ResearchOcrResult,pageAspect:number){
  const geometric=result.words.filter(word=>{
    if(![word.x,word.y,word.width,word.height,word.confidence].every(Number.isFinite)||word.width<=0||word.height<=0||word.confidence<10)return false;
    const count=[...word.text.replace(/\s/g,'')].length;if(!count)return false;
    const width=word.width*pageAspect,height=word.height;
    if(height>width&&/^[ilI1|.,:;'’!]+$/.test(word.text))return true;
    // Evaluate in physical page units and allow both horizontal and rotated
    // labels. Absolute font size is irrelevant, preserving genuine large titles.
    return Math.max(width,height)/(Math.min(width,height)*count)<=3.2;
  });
  return geometric.filter(word=>{
    if(word.confidence>=70)return true;
    if(word.confidence<20)return false;
    const peers=geometric.filter(other=>other!==word&&other.line===word.line&&other.confidence>=75&&/[\p{L}]{2}/u.test(other.text));
    return peers.some(other=>{
      const heightRatio=word.height/other.height,gap=Math.max(0,Math.max(word.x,other.x)-Math.min(word.x+word.width,other.x+other.width))*pageAspect;
      return heightRatio>=.4&&heightRatio<=2.5&&gap<=Math.max(word.height,other.height)*3;
    });
  });
}
/** Keep image labels, even when the same words appear in the caption/body.
 * Deduplication is positional; text similarity alone would lose figure text. */
export function filterResearchTranslationOcrResult(result:ResearchOcrResult,nativeRects:ResearchImageRegion[],previous:readonly ResearchOcrResult[],pageAspect=1):ResearchOcrResult{
  const priorWords=previous.filter(old=>old.page===result.page).flatMap(old=>old.words);
  const words=reliableImageWords(result,pageAspect).filter(word=>!nativeRects.some(rect=>overlap(word,rect)>=word.width*word.height*.5)&&!priorWords.some(old=>wordKey(old.text)===wordKey(word.text)&&overlap(word,old)>=Math.min(word.width*word.height,old.width*old.height)*.5));
  const lines=new Map<number,string[]>();for(const word of words){const line=lines.get(word.line)||[];line.push(word.text);lines.set(word.line,line);}
  return {...result,words,text:[...lines.values()].map(line=>line.join(' ')).join('\n')};
}

/** One cancellable local worker is reused across the document. Each render is
 * offscreen, and only its OCR copy has native letters removed. The original
 * PDF canvas, images, current page and reading position are never touched. */
export function createResearchTranslationOcrSession(options:Options){
  let disposed=false,worker:OcrWorker|undefined,workerCreation:Promise<OcrWorker>|undefined,progress:ResearchTranslationOcrProgress|undefined;
  let queue=Promise.resolve();
  const completed=new Map<number,ResearchTranslationOcrPage>(),active=new Set<AbortController>();
  const terminate=()=>{const current=worker;worker=undefined;workerCreation=undefined;if(current)void current.terminate().catch(()=>{});};
  async function getWorker(signal:AbortSignal){
    check(signal,disposed);if(worker)return worker;
    if(!workerCreation){const ocrModule=await import('tesseract.js');check(signal,disposed);const creation=ocrModule.createWorker('eng+chi_sim',1,{workerPath:'/vendor/ocr/worker.min.js',corePath:'/vendor/ocr/core',langPath:'/vendor/ocr/lang',workerBlobURL:false,gzip:true,logger:(event:{status:string;progress:number})=>{if(disposed)return;progress?.(Math.max(0,Math.min(1,event.status==='recognizing text'?.2+(event.progress||0)*.8:(event.progress||0)*.18)),event.status==='recognizing text'?'正在识别图片文字':'正在准备本地识别');}});workerCreation=creation;void creation.then(created=>{if(disposed||signal.aborted||workerCreation!==creation)void created.terminate().catch(()=>{});else worker=created;},()=>{if(workerCreation===creation)workerCreation=undefined;});}
    const ready=await raceAbort(workerCreation,signal);check(signal,disposed);return ready;
  }
  async function prepare(number:number,settings:PageOptions):Promise<ResearchTranslationOcrPage>{
    check(settings.signal,disposed);
    if(!Number.isInteger(number)||number<1||number>options.pdf.numPages)throw new Error('图片识别页码无效。');
    const known=completed.get(number);if(known&&!settings.recheck)return {...known,status:known.status==='native'?'native':'cached'};
    const fullKey=researchOcrRegionKey(RESEARCH_FULL_PAGE_REGION),cached=options.getCachedResults().find(result=>result.page===number&&result.engine===RESEARCH_OCR_ENGINE&&researchOcrRegionKey(result.region)===fullKey)??known?.result;
    const controller=new AbortController(),cancel=()=>controller.abort();settings.signal.addEventListener('abort',cancel,{once:true});active.add(controller);
    const signal=controller.signal;progress=settings.onProgress;
    let canvas:HTMLCanvasElement|undefined;
    try{
      check(settings.signal,disposed);const sheet=await raceAbort(options.pdf.getPage(number),signal),content=await raceAbort(readPdfTextContent(sheet),signal);check(signal,disposed);
      const items=content.items.filter((item):item is TextItem=>'str'in item),nativeCharacters=items.reduce((sum,item)=>sum+item.str.trim().length,0);
      const base=sheet.getViewport({scale:1}),nativeRects=researchTranslationNativeRects(content,base);
      const otherResults=options.getCachedResults().filter(result=>result.page===number&&researchOcrRegionKey(result.region)!==fullKey);
      const retained=cached?filterResearchTranslationOcrResult(cached,nativeRects,otherResults,base.width/base.height):undefined;
      if(retained&&!settings.recheck&&(retained.words.length>0||nativeCharacters>0)){
        const value:ResearchTranslationOcrPage={page:number,status:'cached',result:retained,addedWords:retained.words.length};
        completed.set(number,value);return value;
      }
      const operators=await raceAbort(sheet.getOperatorList(),signal),kind=researchTranslationOcrKind(nativeCharacters,operators,options.module.OPS);
      if(kind==='native'){const value:ResearchTranslationOcrPage={page:number,status:retained?'cached':'native',result:retained,addedWords:0};completed.set(number,value);return value;}
      settings.onProgress?.(0,'正在读取第 '+number+' 页图片');
      const scale=Math.max(.1,Math.min(3,Math.sqrt(RESEARCH_OCR_MAX_PIXELS/(base.width*base.height)),3000/Math.max(base.width,base.height))),viewport=sheet.getViewport({scale});
      canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('浏览器暂时无法读取文献图片，请刷新后重试。');
      const task=sheet.render({canvas,canvasContext:ctx,viewport,background:'#ffffff'}),cancelRender=()=>task.cancel();signal.addEventListener('abort',cancelRender,{once:true});
      try{await raceAbort(task.promise,signal);}finally{signal.removeEventListener('abort',cancelRender);}
      check(signal,disposed);
      // Explicit verification reads the unrecognized pixels again. Preserve
      // accepted words, coordinates and line numbers for existing translation anchors.
      const covered=retained?[...nativeRects,...retained.words]:nativeRects;
      ctx.fillStyle='#fff';for(const rect of covered)ctx.fillRect(rect.x*canvas.width-1,rect.y*canvas.height-1,rect.width*canvas.width+2,rect.height*canvas.height+2);
      const image={page:number,width:canvas.width,height:canvas.height,region:{...RESEARCH_FULL_PAGE_REGION}};
      // Lossless asynchronous PNG avoids blocking the reader to create a large
      // base64 string that Tesseract would immediately decode back into bytes.
      const encoded=await raceAbort(new Promise<Blob>((resolve,reject)=>canvas!.toBlob(blob=>blob?resolve(blob):reject(new Error('浏览器暂时无法读取文献图片，请刷新后重试。')),'image/png')),signal);
      check(signal,disposed);
      const cancelWorker=()=>terminate();signal.addEventListener('abort',cancelWorker,{once:true});
      let recognized:ResearchOcrResult;
      try{
        const current=await getWorker(signal);check(signal,disposed);
        await raceAbort(current.setParameters({preserve_interword_spaces:'1',tessedit_pageseg_mode:(kind==='scan'?'3':'11') as import('tesseract.js').PSM}),signal);
        const result=await raceAbort(current.recognize(encoded,{}, {text:true,blocks:true}),signal);check(signal,disposed);recognized=researchOcrResultFromData(image,result.data);
        // An image-only page can be a sparse diagram rather than a scanned
        // paragraph. Retry layout detection locally only when AUTO found none.
        if(kind==='scan'&&!recognized.words.length){await raceAbort(current.setParameters({tessedit_pageseg_mode:'11' as import('tesseract.js').PSM}),signal);const sparse=await raceAbort(current.recognize(encoded,{}, {text:true,blocks:true}),signal);check(signal,disposed);recognized=researchOcrResultFromData(image,sparse.data);}
      }catch(error){terminate();throw error;}finally{signal.removeEventListener('abort',cancelWorker);}
      check(signal,disposed);
      const fresh=filterResearchTranslationOcrResult(recognized,covered,otherResults,base.width/base.height);
      let result=fresh;
      if(retained?.words.length){
        const nextLine=retained.words.reduce((last,word)=>Math.max(last,word.line),0)+1;
        result=fresh.words.length?{...fresh,text:retained.text+'\n'+fresh.text,words:[...retained.words,...fresh.words.map(word=>({...word,line:nextLine+word.line}))]}:retained;
      }
      const value:ResearchTranslationOcrPage={page:number,status:fresh.words.length?'recognized':result.words.length?'cached':'no-text',result,addedWords:fresh.words.length};
      // Empty image-only scans remain retryable after an explicit user resume.
      // Mixed pages with native text and text-free illustrations stay cached.
      if(nativeCharacters>0||result.words.length)completed.set(number,value);
      settings.onProgress?.(1,result.words.length?'图片文字已识别':'本页图片未发现可识别文字');return value;
    }finally{settings.signal.removeEventListener('abort',cancel);active.delete(controller);progress=undefined;if(canvas){canvas.width=0;canvas.height=0;}}
  }
  return {
    preparePage(page:number,settings:PageOptions) {
      const pending=queue.catch(()=>{}).then(()=>prepare(page,settings));
      queue=pending.then(()=>{},()=>{});
      return pending;
    },
    releaseIdleWorker() {
      const pending=queue;
      void pending.then(()=>{if(queue===pending && !active.size)terminate();});
    },
    dispose() {
      disposed=true;
      for(const controller of active)controller.abort();
      active.clear();terminate();completed.clear();
    },
  };
}
