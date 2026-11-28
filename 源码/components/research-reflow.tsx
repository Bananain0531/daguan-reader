'use client';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type RefObject} from 'react';
import {ArrowUpRight,ScanLine,Focus,X} from 'lucide-react';
import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {buildResearchReflow,enclosingRegion,renderResearchReflowCrop,researchReflowBody,resolveResearchReflowTranslation,researchReflowContainsBlock,type ResearchReflowBlock} from '@/lib/research-reflow';
import {researchSentenceLinks} from '@/lib/research-sentence-links';
import {researchReflowPresentation} from '@/lib/research-reflow-presentation';
import type {ResearchTranslationBlockState} from '@/lib/research-translation-types';
import type {ResearchReadingPreferences} from '@/lib/research-reading-preferences';
import type {ResearchOcrResult,ResearchImageRegion} from '@/lib/research-ocr';
import {extractResearchPageFigures,type ResearchFigure} from '@/lib/research-figures';
import './research-reflow.css';

export type ResearchReflowAnchor={page:number;blockId?:string;fraction:number};
export type ResearchReflowNavigation={page:number;blockId?:string;fraction?:number;token:number|string};
export type ResearchReflowFocusRequest={page:number;blockId?:string;sentenceId?:string;figureId?:string;region?:ResearchImageRegion;token:number};
export type ResearchReflowFigureTarget={id:string;page:number;region:ResearchImageRegion};
type Position={page:number;blockId?:string;offset?:number;ratio?:number;fraction?:number};
type PageData={source:ResearchReflowBlock[];figures:ResearchFigure[];ocrKey:string};
type Props={
  owner?:string;paperId?:string;pdf:PDFDocumentProxy;page:number;mode:'reflow'|'translation';comparison?:boolean;
  translations:ResearchTranslationBlockState[];ocr:ResearchOcrResult[];preferences:ResearchReadingPreferences;
  hovered?:string;onHover:(id?:string)=>void;onPage:(page:number)=>void;
  onVisiblePage?:(page:number,block?:ResearchReflowBlock)=>void;onVisibleAnchor?:(anchor:ResearchReflowAnchor)=>void;
  navigation?:ResearchReflowNavigation;onOriginal:(block?:ResearchReflowBlock)=>void;onFocusBlock?:(block:ResearchReflowBlock,sentenceId?:string)=>void;
  focusRequest?:ResearchReflowFocusRequest;onFocusFigure?:(figure:ResearchReflowFigureTarget)=>void;onClearFocus?:()=>void;
  locationHint?:{page:number;blockId?:string};onClearLocationHint?:()=>void;
};
const EMPTY_TRANSLATIONS:ResearchTranslationBlockState[]=[];
const EMPTY_OCR:ResearchOcrResult[]=[];
const clamp=(value:number)=>Math.max(0,Math.min(1,value));
const containsBlock=(node:HTMLElement,id:string|undefined)=>!!id&&(node.dataset.blockId===id||node.dataset.blockParts?.split(' ').includes(id));
function linkifyText(text:string){
  const pattern=/https?:\/\/[^\s<>"')\]}]+|\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g;
  if(!pattern.test(text))return [text];
  pattern.lastIndex=0;
  const out:Array<string|React.ReactElement>=[];
  let start=0;
  for(const match of text.matchAll(pattern)){
    const raw=match[0],clean=raw.replace(/[.,;:)\]]+$/,''),trailing=raw.slice(clean.length),index=match.index!;
    if(index>start)out.push(text.slice(start,index));
    const href=/^https?:\/\//i.test(clean)?clean:`https://doi.org/${clean}`;
    out.push(<a key={`link-${index}`} className="research-reflow-external-link" href={href} target="_blank" rel="noopener noreferrer" onClick={event=>{event.stopPropagation();}}>{clean}</a>);
    if(trailing)out.push(trailing);
    start=index+raw.length;
  }
  if(start<text.length)out.push(text.slice(start));
  return out;
}
function attachedMarkers(text:string){
  const result:Array<string|React.ReactElement>=[];let start=0;
  for(const match of text.matchAll(/\S+[ \t]*[∗*†‡⁎⋆](?:[ \t]*[∗*†‡⁎⋆])*/gu)){
    if(match.index!>start)result.push(...linkifyText(text.slice(start,match.index)));
    result.push(<span className="research-reflow-attached-marker" key={match.index}>{match[0]}</span>);start=match.index!+match[0].length;
  }
  if(start<text.length)result.push(...linkifyText(text.slice(start)));
  return result;
}


function Formula({pdf,block}:{pdf:PDFDocumentProxy;block:ResearchReflowBlock}){
  const [image,setImage]=useState('');
  useEffect(()=>{
    const abort=new AbortController(),region=enclosingRegion(block.rects);setImage('');
    if(region)void renderResearchReflowCrop(pdf,block.page,region,abort.signal).then(setImage).catch(()=>{});
    return()=>abort.abort();
  },[pdf,block.page,block.id,block.rects]);
  return image?<img className="research-reflow-formula" src={image} alt={block.text}/>:<p className="research-reflow-formula-loading">{block.text}</p>;
}
type SheetProps=Pick<Props,'pdf'|'mode'|'translations'|'preferences'|'hovered'|'onOriginal'|'locationHint'>&{
  number:number;scroll:RefObject<HTMLDivElement|null>;wakePage:number;ocr:ResearchOcrResult[];
  cache:Map<number,PageData>;focus?:string;activeSentence?:string;onFocus:(block:ResearchReflowBlock,element:HTMLElement,sentenceId?:string)=>void;
  onFigureFocus:(figure:ResearchReflowFigureTarget,element:HTMLElement)=>void;
  onHover:(id?:string)=>void;register:(number:number,element:HTMLElement|null)=>void;
  onReady:(number:number)=>void;onMeasure:()=>void;
};
/** All page slots remain in one document. Only nearby slots retain parsed
 * content and image crops; their measured heights preserve continuous scroll. */
function ReflowSheet({pdf,number,mode,translations,preferences,hovered,onOriginal,locationHint,scroll,wakePage,ocr,cache,focus,activeSentence,onFocus,onFigureFocus,onHover,register,onReady,onMeasure}:SheetProps){
  const element=useRef<HTMLElement|null>(null),height=useRef(0);
  const [near,setNear]=useState(Math.abs(number-wakePage)<=1),[data,setData]=useState<PageData>(),[error,setError]=useState('');
  const ocrKey=useMemo(()=>JSON.stringify(ocr.map(item=>[item.createdAt,item.region,item.text])),[ocr]);
  const retain=near||Math.abs(number-wakePage)<=1;
  const estimatedHeight=Math.max(320,Math.min(2800,translations.length?translations.reduce((sum,block)=>sum+block.text.length+(mode==='reflow'?block.translation?.length||0:0),0)/48*preferences.fontSize*preferences.lineHeight:900));
  const bind=useCallback((node:HTMLElement|null)=>{element.current=node;register(number,node);},[number,register]);
  useEffect(()=>{
    const node=element.current,host=scroll.current;if(!node||!host)return;
    const observer=new IntersectionObserver(entries=>setNear(entries[0].isIntersecting),{root:host,rootMargin:'900px 0px'});
    observer.observe(node);return()=>observer.disconnect();
  },[scroll]);
  useEffect(()=>{
    if(!retain){setData(undefined);return;}
    let live=true;const abort=new AbortController();setError('');
    const cached=cache.get(number);
    if(cached?.ocrKey===ocrKey){cache.delete(number);cache.set(number,cached);setData(cached);return;}
    void Promise.all([
      buildResearchReflow(pdf,number,[],ocr),
      extractResearchPageFigures(pdf,number,abort.signal).catch(()=>[] as ResearchFigure[]),
    ]).then(([source,figures])=>{
      if(!live)return;const value={source,figures,ocrKey};cache.delete(number);cache.set(number,value);
      while(cache.size>10)cache.delete(cache.keys().next().value!);
      setData(value);
    }).catch(problem=>{if(live)setError(problem instanceof Error?problem.message:'本页文字暂时无法整理。');});
    return()=>{live=false;abort.abort();};
  },[pdf,number,retain,cache,ocrKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(()=>{
    const node=element.current;if(!node||(!data&&!error))return;
    onReady(number);
    const measure=()=>{height.current=node.getBoundingClientRect().height;onMeasure();};measure();
    const observer=new ResizeObserver(measure);observer.observe(node);return()=>observer.disconnect();
  },[data,error,number,onReady,onMeasure]);
  const blocks=useMemo(()=>{
    if(!data)return [];
    const byId=new Map(translations.map(block=>[block.id,block]));
    return researchReflowPresentation(researchReflowBody(data.source,data.figures).map(block=>resolveResearchReflowTranslation(block,byId)));
  },[data,translations]);
  const placedFigures=useMemo(()=>{
    const placed=new Map<number,ResearchFigure[]>();
    for(const figure of data?.figures||[]){
      const normalize=(text:string)=>text.normalize('NFKC').replace(/[\s-]/g,'').toLowerCase(),caption=normalize(figure.caption);
      const captionIndex=caption.length>20?blocks.findIndex(block=>normalize(block.text).startsWith(caption.slice(0,80))):-1;
      let after=captionIndex-1;
      if(captionIndex<0){after=-1;for(let i=0;i<blocks.length;i++){const r=enclosingRegion(blocks[i].rects);if(r&&r.y<=figure.region.y&&r.x<figure.region.x+figure.region.width&&r.x+r.width>figure.region.x)after=i;}}
      placed.set(after,[...(placed.get(after)||[]),figure]);
    }
    return placed;
  },[data,blocks]);
  const originalPage=()=>onOriginal({id:'page-'+number,page:number,text:'',kind:'paragraph',rects:[]});
  const figures=(index:number)=>(placedFigures.get(index)||[]).map(figure=>{
    const normalize=(text:string)=>text.normalize('NFKC').replace(/[\s-]/g,'').toLowerCase(),caption=normalize(figure.caption);
    const captionInBody=caption.length>20&&blocks.some(block=>normalize(block.text).startsWith(caption.slice(0,80)));
    return <figure key={figure.id} className={'research-reflow-figure'+(focus===figure.id?' is-focused':'')} data-figure-id={figure.id} data-figure-page={number} data-focus-region={JSON.stringify(figure.region)}>
      {figure.thumbnail&&<button type="button" className="research-reflow-figure-target" aria-label={'聚焦'+figure.label} aria-pressed={focus===figure.id} disabled={!preferences.paragraphFocus} onClick={event=>onFigureFocus({id:figure.id,page:number,region:figure.region},event.currentTarget.closest('figure')!)}><img src={figure.thumbnail} alt={figure.caption||figure.label}/></button>}
      <figcaption>{!captionInBody&&(figure.caption||figure.label)}<button type="button" aria-label={'定位'+figure.label+'原图'} onClick={()=>onOriginal({id:figure.id,page:number,text:figure.caption,kind:'paragraph',rects:[figure.region]})}><ArrowUpRight size={14}/>原图</button></figcaption>
    </figure>;
  });
  return <section ref={bind} className="research-reflow-sheet" data-reflow-page={number} data-ready={Boolean(data||error)} data-retained={retain} aria-label={'论文第 '+number+' 页'} style={!data?{minHeight:height.current||estimatedHeight}:undefined}>
    {error?<div className="research-reflow-empty" role="alert"><p>{error}</p><button type="button" onClick={originalPage}>查看 PDF 原页</button></div>:!data?retain&&<p className="research-reflow-status" role="status">正在整理正文…</p>:!blocks.length?<div className="research-reflow-empty"><ScanLine size={22}/><button type="button" onClick={originalPage}>查看第 {number} 页原文</button></div>:<>
      {figures(-1)}
      {blocks.map((block,index)=>{
        const links=researchSentenceLinks(block);
        const sentence=(side:'source'|'target')=>links.map(link=><span key={link.id} data-sentence-id={link.id} className={[preferences.sentenceHover&&hovered===link.id?'is-sentence-hovered':'',focus===block.id&&activeSentence===link.id?'is-sentence-active':''].filter(Boolean).join(' ')||undefined} onPointerEnter={()=>{if(preferences.sentenceHover)onHover(link.id);}} onPointerLeave={()=>{if(preferences.sentenceHover)onHover(undefined);}}>{block.parts?attachedMarkers(link[side]):linkifyText(link[side])}</span>);
        return <div key={block.id} className={'research-reflow-row'+(block.kind==='heading'?' is-heading':'')+' is-'+block.presentation+(block.continuesTitle?' continues-title':'')+(block.sourceSlices?' is-list-item':'')}>
          <section className={'research-reflow-block'+(focus===block.id?' is-focused':'')+(focus===block.id&&activeSentence?' has-active-sentence':'')+(locationHint?.page===number&&researchReflowContainsBlock(block,locationHint.blockId)?' is-location-target':'')} data-block-id={block.id} data-block-parts={(block.sourceSlices?block.sourceSlices.filter(slice=>slice.start===0).map(slice=>slice.blockId):block.parts?.map(part=>part.id))?.join(' ')} data-block-page={number} onClick={event=>{if(preferences.paragraphFocus&&window.getSelection()?.isCollapsed&&!(event.target as Element).closest('button,a'))onFocus(block,event.currentTarget,(event.target as HTMLElement).closest<HTMLElement>('[data-sentence-id]')?.dataset.sentenceId);}}>
            <div className="research-reflow-actions">
              <button className="research-reflow-locate" type="button" aria-label="定位此段原文" title="定位此段原文" onClick={()=>onOriginal(block)}><ArrowUpRight size={15}/></button>
              {preferences.paragraphFocus&&<button type="button" aria-label={'聚焦第 '+number+' 页第 '+(index+1)+' 段'} title="聚焦此段" aria-pressed={focus===block.id} onClick={event=>onFocus(block,event.currentTarget.closest('section')!)}><Focus size={15}/></button>}
            </div>
            {block.translationStale&&<span className="research-reflow-status" role="status">{block.translationAlignmentPending?'该列表项译文无法对齐，暂显示原文':'旧译文 · 等待替换'}</span>}
            {block.kind==='formula'?<Formula pdf={pdf} block={block}/>:block.kind==='heading'?<div className={'research-reflow-heading'+(block.translation?' has-translation':'')}>
              <h2 className={mode==='translation'&&block.translation?'research-reflow-translation':'research-reflow-source'}>{sentence(mode==='translation'&&block.translation?'target':'source')}</h2>
              {mode==='reflow'&&block.translation&&<h2 className="research-reflow-translation" lang="zh-CN">{sentence('target')}</h2>}
            </div>:mode==='reflow'?<div className={'research-reflow-pair'+(block.translation?' has-translation':'')}>
              <p className="research-reflow-source">{sentence('source')}</p>
              {block.translation&&<p className="research-reflow-translation" lang="zh-CN">{sentence('target')}</p>}
            </div>:<p lang={block.translation?'zh-CN':undefined} className={block.translation?'research-reflow-translation':'research-reflow-source'}>{sentence(block.translation?'target':'source')}</p>}
          </section>{figures(index)}
        </div>;
      })}
    </>}
  </section>;
}

export default function ResearchReflow({owner,paperId,pdf,page,mode,comparison=false,translations,ocr,preferences,hovered,onHover,onPage,onVisiblePage,onVisibleAnchor,navigation,onOriginal,onFocusBlock,focusRequest,onFocusFigure,onClearFocus,locationHint,onClearLocationHint}:Props){
  const scroll=useRef<HTMLDivElement>(null),sheets=useRef(new Map<number,HTMLElement>());
  const cache=useMemo(()=>new Map<number,PageData>(),[pdf]);
  const positionKey=JSON.stringify([owner,paperId,mode,comparison]);
  const [wakePage,setWakePage]=useState(page),[focus,setFocus]=useState<string>(),[activeSentence,setActiveSentence]=useState<string>();
  const pendingFocus=useRef<ResearchReflowFocusRequest|undefined>(undefined),focusKey=useRef(''),lastFocusToken=useRef<number|undefined>(undefined);
  const focusedTarget=useRef<{page:number;id:string;sentenceId?:string}|undefined>(undefined),focusPinned=useRef(false),followingBlocked=useRef(false),focusFrame=useRef(0);
  const focusMotion=useRef(0),focusOperation=useRef(0);
  const resizing=useRef(false);
  const pending=useRef<Position|null>(null),reportedPage=useRef(0),frame=useRef(0),hoverTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const settleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),anchorTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),programmaticUntil=useRef(0),lastNavigation=useRef('');
  const callbacks=useRef({onHover,onVisiblePage,onVisibleAnchor,onPage,onFocusBlock,onFocusFigure,onClearFocus});callbacks.current={onHover,onVisiblePage,onVisibleAnchor,onPage,onFocusBlock,onFocusFigure,onClearFocus};
  const pages=useMemo(()=>Array.from({length:pdf.numPages},(_,i)=>i+1),[pdf]);
  const byPage=useMemo(()=>{const values=new Map<number,ResearchTranslationBlockState[]>();for(const block of translations)values.set(block.page,[...(values.get(block.page)||[]),block]);return values;},[translations]);
  const ocrByPage=useMemo(()=>{const values=new Map<number,ResearchOcrResult[]>();for(const item of ocr)values.set(item.page,[...(values.get(item.page)||[]),item]);return values;},[ocr]);
  const register=useCallback((number:number,node:HTMLElement|null)=>{if(node)sheets.current.set(number,node);else sheets.current.delete(number);},[]);
  const clearHover=useCallback(()=>{clearTimeout(hoverTimer.current);callbacks.current.onHover(undefined);},[]);
  const hover=useCallback((id?:string)=>{clearTimeout(hoverTimer.current);if(!id){callbacks.current.onHover(undefined);return;}hoverTimer.current=setTimeout(()=>callbacks.current.onHover(id),100);},[]);
  const currentPosition=useCallback(()=>{
    const host=scroll.current;if(!host||pending.current)return;
    const top=host.getBoundingClientRect().top,probe=top+host.clientHeight/2;
    const entries=[...sheets.current.entries()].sort(([a],[b])=>a-b);
    const found=entries.find(([,node])=>node.getBoundingClientRect().bottom>probe)||entries.at(-1);if(!found)return;
    const [number,sheet]=found,nodes=[...sheet.querySelectorAll<HTMLElement>('[data-block-id]')];
    const block=nodes.find(node=>node.getBoundingClientRect().bottom>probe)||nodes.at(-1);
    const rect=(block||sheet).getBoundingClientRect(),blockId=block?.dataset.blockId;
    const position:Position={page:number,blockId,offset:rect.top-top,ratio:clamp((top-sheet.getBoundingClientRect().top)/Math.max(1,sheet.clientHeight))};
    const anchor:ResearchReflowAnchor={page:number,blockId,fraction:clamp((probe-rect.top)/Math.max(1,rect.height))};
    return {position,anchor};
  },[]);
  const updatePosition=useCallback(()=>{
    frame.current=0;if(resizing.current)return;const current=currentPosition();if(!current)return;
    try{sessionStorage.setItem('research-reflow-continuous:'+positionKey,JSON.stringify(current.position));}catch{}
    if(reportedPage.current!==current.position.page){
      reportedPage.current=current.position.page;setWakePage(current.position.page);
      const block=cache.get(current.position.page)?.source.find(item=>researchReflowContainsBlock(item,current.position.blockId));
      if(callbacks.current.onVisiblePage)callbacks.current.onVisiblePage(current.position.page,block);else callbacks.current.onPage(current.position.page);
    }
  },[cache,currentPosition,positionKey]);
  const queuePosition=useCallback(()=>{if(!frame.current)frame.current=requestAnimationFrame(updatePosition);},[updatePosition]);
  const cancelFocusMotion=useCallback(()=>{cancelAnimationFrame(focusMotion.current);focusMotion.current=0;++focusOperation.current;},[]);
  const clearFocusPadding=useCallback((host:HTMLDivElement|null)=>{
    if(!host)return;
    host.style.overflowAnchor='auto';
    const paper=host.firstElementChild as HTMLElement|null;
    if(!paper||!paper.style.paddingBlock)return;
    const probe=host.querySelector<HTMLElement>('[data-block-id],[data-reflow-page]');
    const before=probe?.getBoundingClientRect().top;
    paper.style.removeProperty('padding-block');
    if(probe&&before!==undefined)host.scrollTop=Math.max(0,host.scrollTop+probe.getBoundingClientRect().top-before);
  },[]);
  const centerFocus=useCallback((smooth=false)=>{
    const host=scroll.current,target=focusedTarget.current;if(!host||!target||!focusPinned.current)return;
    const sheet=sheets.current.get(target.page);if(!sheet||sheet.dataset.ready!=='true')return;
    const block=[...sheet.querySelectorAll<HTMLElement>('[data-block-id],[data-figure-id]')].find(node=>containsBlock(node,target.id)||node.dataset.figureId===target.id);
    if(!block)return;
    const sentences=target.sentenceId?[...block.querySelectorAll<HTMLElement>('[data-sentence-id]')].filter(node=>node.dataset.sentenceId===target.sentenceId):[];
    const element=sentences.find(node=>node.closest('.research-reflow-translation'))||sentences[0]||block;
    const paper=host.firstElementChild as HTMLElement,inset=host.clientHeight/2+'px';
    followingBlocked.current=true;clearTimeout(anchorTimer.current);
    host.style.overflowAnchor='none';
    // A non-inherited padding property avoids restyling the whole document.
    // Compensate scrollTop synchronously so adding padding never flashes an earlier page.
    if(paper.style.paddingBlock!==inset){
      const before=element.getBoundingClientRect().top;
      paper.style.paddingBlock=inset;
      host.scrollTop=Math.max(0,host.scrollTop+element.getBoundingClientRect().top-before);
    }
    const destination=()=>{const box=element.getBoundingClientRect(),view=host.getBoundingClientRect();return Math.max(0,Math.min(host.scrollHeight-host.clientHeight,host.scrollTop+box.top+box.height/2-view.top-host.clientHeight/2));};
    if(!smooth&&focusMotion.current)return;
    cancelFocusMotion();
    const top=destination();
    const reduced=typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if(!smooth||reduced||Math.abs(top-host.scrollTop)<1){
      host.scrollTo({top,behavior:'instant'});
      return;
    }
    let fromTop=host.scrollTop;
    const span=host.clientHeight;
    if(span>0&&Math.abs(top-fromTop)>span*2){
      fromTop=top-Math.sign(top-fromTop)*span;
      host.scrollTop=fromTop;
    }
    const operation=focusOperation.current;
    let started:number|undefined;
    const step=(now:number)=>{
      if(operation!==focusOperation.current||scroll.current!==host){focusMotion.current=0;return;}
      started??=now;
      const progress=Math.min(1,(now-started)/240);
      const ease=1-(1-progress)**3;
      const goal=destination();
      host.scrollTop=fromTop+(goal-fromTop)*ease;
      if(progress<1)focusMotion.current=requestAnimationFrame(step);
      else focusMotion.current=0;
    };
    focusMotion.current=requestAnimationFrame(step);
  },[cancelFocusMotion]);
  const queueFocusCenter=useCallback(()=>{
    if(!focusPinned.current||focusFrame.current)return;
    focusFrame.current=requestAnimationFrame(()=>{focusFrame.current=0;centerFocus();});
  },[centerFocus]);
  const revealFocus=useCallback((element:HTMLElement,key:string)=>{
    const block=element.closest<HTMLElement>('[data-block-id],[data-figure-id]'),sheet=element.closest<HTMLElement>('[data-reflow-page]');
    if(!block||!sheet)return;
    focusedTarget.current={page:Number(sheet.dataset.reflowPage),id:block.dataset.blockId||block.dataset.figureId!,sentenceId:element.dataset.sentenceId};
    const same=focusKey.current===key;focusKey.current=key;focusPinned.current=true;followingBlocked.current=true;
    centerFocus(!same);
  },[centerFocus]);
  const applyFocus=useCallback(()=>{
    const request=pendingFocus.current;if(!request)return;
    const sheet=sheets.current.get(request.page);if(!sheet||sheet.dataset.ready!=='true')return;
    let target:HTMLElement|undefined;
    if(request.figureId||(!request.blockId&&request.region)){
      const figures=[...sheet.querySelectorAll<HTMLElement>('[data-figure-id]')];
      target=figures.find(node=>node.dataset.figureId===request.figureId);
      if(!target&&request.region){
        const region=request.region;
        let best=0;
        for(const node of figures){try{
          const r=JSON.parse(node.dataset.focusRegion||'null') as ResearchImageRegion;if(!r)continue;
          const overlap=Math.max(0,Math.min(r.x+r.width,region.x+region.width)-Math.max(r.x,region.x))*Math.max(0,Math.min(r.y+r.height,region.y+region.height)-Math.max(r.y,region.y));
          const score=overlap/Math.max(.00001,r.width*r.height+region.width*region.height-overlap);
          if(score>best){best=score;target=node;}
        }catch{}}
      }
    }else target=[...sheet.querySelectorAll<HTMLElement>('[data-block-id]')].find(node=>containsBlock(node,request.blockId));
    pendingFocus.current=undefined;if(!target)return;
    const sentence=request.sentenceId?[...target.querySelectorAll<HTMLElement>('[data-sentence-id]')].find(node=>node.dataset.sentenceId===request.sentenceId):undefined;
    setFocus(target.dataset.figureId||target.dataset.blockId);setActiveSentence(sentence?.dataset.sentenceId);
    revealFocus(sentence||target,[request.page,target.dataset.figureId||target.dataset.blockId,sentence?.dataset.sentenceId||''].join('|'));
  },[revealFocus]);
  const applyPending=useCallback(()=>{
    const target=pending.current,host=scroll.current;if(!target||!host)return;
    const sheet=sheets.current.get(target.page);if(!sheet)return;
    const block=target.blockId?[...sheet.querySelectorAll<HTMLElement>('[data-block-id]')].find(node=>containsBlock(node,target.blockId)):undefined;
    const element=block||sheet,base=element.getBoundingClientRect().top-host.getBoundingClientRect().top+host.scrollTop;
    programmaticUntil.current=performance.now()+180;
    host.scrollTop=target.fraction!==undefined?base+clamp(target.fraction)*element.clientHeight-host.clientHeight/2:block?base-(target.offset||0):base+(target.ratio||0)*sheet.clientHeight;
    clearTimeout(settleTimer.current);
    // Nearby page heights arrive asynchronously. Keep the requested paragraph
    // anchored until all retained slots settle, rather than releasing it as
    // soon as the target page alone has completed.
    if(sheet.dataset.ready==='true'&&[...sheets.current.values()].every(node=>node.dataset.retained!=='true'||node.dataset.ready==='true')){
      settleTimer.current=setTimeout(()=>{pending.current=null;queuePosition();},60);
    }
  },[queuePosition]);
  const ready=useCallback(()=>{if(pending.current)applyPending();else queuePosition();applyFocus();if(resizing.current)centerFocus();else queueFocusCenter();},[applyPending,queuePosition,applyFocus,queueFocusCenter,centerFocus]);
  useLayoutEffect(()=>{
    let saved:Position|undefined;
    try{saved=JSON.parse(sessionStorage.getItem('research-reflow-continuous:'+positionKey)||'null')||undefined;}catch{}
    // An explicit mode/source jump wins over a saved stream position. React
    // StrictMode replays layout effects; replay must not overwrite that jump
    // and then skip the same navigation token.
    lastNavigation.current='';clearTimeout(settleTimer.current);cancelFocusMotion();focusPinned.current=false;focusedTarget.current=undefined;followingBlocked.current=false;focusKey.current='';(scroll.current?.firstElementChild as HTMLElement|undefined)?.style.removeProperty('padding-block');
    pending.current=navigation?{page:Math.max(1,Math.min(pdf.numPages,navigation.page)),blockId:navigation.blockId,fraction:navigation.fraction,offset:24}:saved&&saved.page>=1&&saved.page<=pdf.numPages?saved:{page:Math.max(1,Math.min(pdf.numPages,page))};
    setWakePage(pending.current.page);reportedPage.current=0;setFocus(undefined);applyPending();clearHover();
  },[pdf,positionKey,applyPending,clearHover]); // page is an observation, not a navigation command.
  useLayoutEffect(()=>{
    if(!navigation)return;const key=JSON.stringify(navigation);if(lastNavigation.current===key)return;lastNavigation.current=key;
    focusPinned.current=false;pendingFocus.current=undefined;followingBlocked.current=true;cancelFocusMotion();cancelAnimationFrame(focusFrame.current);focusFrame.current=0;
    pending.current={page:Math.max(1,Math.min(pdf.numPages,navigation.page)),blockId:navigation.blockId,offset:24,fraction:navigation.fraction};
    setWakePage(pending.current.page);applyPending();
  },[navigation,pdf,applyPending]);
  useLayoutEffect(()=>{
    if(!focusRequest){
      if(lastFocusToken.current!==undefined){setFocus(undefined);setActiveSentence(undefined);focusKey.current='';pendingFocus.current=undefined;lastFocusToken.current=undefined;focusedTarget.current=undefined;focusPinned.current=false;cancelFocusMotion();clearFocusPadding(scroll.current);}
      return;
    }
    if(lastFocusToken.current===focusRequest.token)return;
    lastFocusToken.current=focusRequest.token;pendingFocus.current=focusRequest;
    pending.current=null;clearTimeout(settleTimer.current);clearTimeout(anchorTimer.current);
    followingBlocked.current=true;
    setWakePage(focusRequest.page);applyFocus();
  },[focusRequest,applyFocus,clearFocusPadding]);
  useEffect(()=>{if(!preferences.paragraphFocus){setFocus(undefined);focusPinned.current=false;focusedTarget.current=undefined;cancelFocusMotion();clearFocusPadding(scroll.current);}if(!preferences.sentenceHover)clearHover();},[preferences.paragraphFocus,preferences.sentenceHover,clearHover,cancelFocusMotion,clearFocusPadding]);
  useLayoutEffect(()=>{
    const host=scroll.current;if(!host)return;let width=host.clientWidth,height=host.clientHeight,timer:ReturnType<typeof setTimeout>|undefined;
    const finish=()=>{clearTimeout(timer);resizing.current=false;queueFocusCenter();queuePosition();};
    const observer=new ResizeObserver(entries=>{
      const box=entries[0].contentRect;
      // Even a fraction of a pixel can wrap the next word onto another line.
      // Integer clientWidth and a >1px threshold leave that line displaced.
      const changed=width!==box.width||height!==box.height;
      width=box.width;height=box.height;
      if(!changed)return;
      resizing.current=true;clearTimeout(timer);timer=setTimeout(finish,180);
      // ResizeObserver runs before paint. Center against the new line wraps in
      // this same paint, instead of exposing one displaced frame then snapping
      // back in requestAnimationFrame on the following frame.
      if(focusedTarget.current){focusPinned.current=true;followingBlocked.current=true;cancelFocusMotion();centerFocus();}
    });
    // PDF and translated page heights settle independently. Re-check the
    // current geometry at the end of native smooth motion, never its old top.
    host.addEventListener('scrollend',queueFocusCenter);
    window.addEventListener('research-reader-resize-end',finish);
    observer.observe(host);return()=>{observer.disconnect();clearTimeout(timer);resizing.current=false;host.removeEventListener('scrollend',queueFocusCenter);window.removeEventListener('research-reader-resize-end',finish);};
  },[queueFocusCenter,queuePosition,centerFocus,cancelFocusMotion]);
  useEffect(()=>()=>{cancelAnimationFrame(frame.current);cancelAnimationFrame(focusFrame.current);cancelFocusMotion();clearTimeout(hoverTimer.current);clearTimeout(anchorTimer.current);clearTimeout(settleTimer.current);},[cancelFocusMotion]);
  const focusBlock=useCallback((block:ResearchReflowBlock,element:HTMLElement,sentenceId?:string)=>{
    onClearLocationHint?.();
    clearHover();pending.current=null;clearTimeout(settleTimer.current);clearTimeout(anchorTimer.current);
    setFocus(block.id);setActiveSentence(sentenceId);followingBlocked.current=true;
    const sentence=sentenceId?[...element.querySelectorAll<HTMLElement>('[data-sentence-id]')].find(node=>node.dataset.sentenceId===sentenceId):undefined;
    revealFocus(sentence||element,[block.page,block.id,sentenceId||''].join('|'));callbacks.current.onFocusBlock?.(block,sentenceId);
  },[clearHover,revealFocus,onClearLocationHint]);
  const focusFigure=useCallback((figure:ResearchReflowFigureTarget,element:HTMLElement)=>{
    onClearLocationHint?.();
    clearHover();pending.current=null;clearTimeout(settleTimer.current);clearTimeout(anchorTimer.current);
    setFocus(figure.id);setActiveSentence(undefined);followingBlocked.current=true;
    revealFocus(element,[figure.page,figure.id,''].join('|'));callbacks.current.onFocusFigure?.(figure);
  },[clearHover,revealFocus,onClearLocationHint]);
  const clearFocus=()=>{setFocus(undefined);setActiveSentence(undefined);focusKey.current='';pendingFocus.current=undefined;focusedTarget.current=undefined;focusPinned.current=false;cancelFocusMotion();clearFocusPadding(scroll.current);callbacks.current.onClearFocus?.();};
  const userScrollIntent=()=>{
    // A real wheel, scrollbar drag or navigation key takes precedence over
    // a pending restoration. It must not inherit a programmatic scroll guard.
    pending.current=null;pendingFocus.current=undefined;focusPinned.current=false;followingBlocked.current=false;cancelFocusMotion();cancelAnimationFrame(focusFrame.current);focusFrame.current=0;
    clearTimeout(settleTimer.current);programmaticUntil.current=0;clearHover();
    const host=scroll.current;if(host){host.style.overflowAnchor='auto';host.scrollTo({top:host.scrollTop,behavior:'instant'});}
  };
  const scrolled=()=>{
    clearHover();queuePosition();clearTimeout(anchorTimer.current);
    if(followingBlocked.current||performance.now()<programmaticUntil.current)return;
    anchorTimer.current=setTimeout(()=>{if(followingBlocked.current)return;const current=currentPosition();if(current)callbacks.current.onVisibleAnchor?.(current.anchor);},100);
  };
  return <section className={'research-reflow'+(comparison?' is-comparison':'')} aria-label={mode==='reflow'?'论文重排阅读':'论文译文阅读'} onKeyDown={event=>{if(event.key==='Escape'&&focus){event.stopPropagation();clearFocus();}}}>
    {focus&&!comparison&&<button type="button" className="research-reflow-clear-focus" aria-label="退出聚焦" title="退出聚焦" onClick={clearFocus}><X size={16}/></button>}
    <div className="research-reflow-scroll" ref={scroll} tabIndex={0} aria-label={mode==='reflow'?'重排正文':'译文正文'} onWheel={userScrollIntent} onPointerDown={event=>{userScrollIntent();if((event.target as Element).closest('.research-reflow-paper'))onClearLocationHint?.();}} onKeyDown={event=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)&&event.target===event.currentTarget)userScrollIntent();}} onScroll={scrolled}>
      <article className="research-reflow-paper" data-reading-mode={mode} style={{'--reflow-size':preferences.fontSize+'px','--reflow-line':preferences.lineHeight,'--reflow-margin':preferences.margin+'px','--reflow-weight':preferences.bold?650:400} as CSSProperties}>
        {pages.map(number=><ReflowSheet key={number} pdf={pdf} number={number} mode={mode} translations={byPage.get(number)||EMPTY_TRANSLATIONS} preferences={preferences} hovered={hovered} onOriginal={onOriginal} locationHint={locationHint} scroll={scroll} wakePage={wakePage} ocr={ocrByPage.get(number)||EMPTY_OCR} cache={cache} focus={focus} activeSentence={activeSentence} onFocus={focusBlock} onFigureFocus={focusFigure} onHover={hover} register={register} onReady={ready} onMeasure={ready}/>)}
      </article>
    </div>
  </section>;
}






