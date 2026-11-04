"use client";
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {ChevronLeft,ChevronRight,LocateFixed,X} from 'lucide-react';
import type {ResearchTranslationBlockState} from '@/lib/research-translation-types';
import {splitResearchRegionTranslation,type ResearchTranslationGeometry,type ResearchTranslationRegion,type TranslationMaskRect} from '@/lib/research-translation-geometry';
import {buildResearchTranslationContinuity,getResearchTranslationLinkedPassage} from '@/lib/research-translation-continuity';
import './research-page-translations.css';

type Props={blocks:ResearchTranslationBlockState[];geometry:ResearchTranslationGeometry;page:number;mode:'translation'|'bilingual';pageSize:{width:number;height:number};scale:number;brightness?:number;rendering?:boolean;busy?:boolean;onRetranslate?:(id:string)=>void;onOriginal:()=>void;onLocate?:(block:ResearchTranslationBlockState)=>void};
type DisplayRegion={region:ResearchTranslationRegion;block:ResearchTranslationBlockState;text:string;index:number};
function median(values:number[]){const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]||0;}
function denseBody(region:ResearchTranslationRegion){return region.rects.length>=2&&region.sourceCharacters>=120&&region.rects.every((line,index)=>!index||line.y-region.rects[index-1].y-region.rects[index-1].height<=Math.max(line.height,region.rects[index-1].height)*1.3);}
function denseMask(region:ResearchTranslationRegion,all:ResearchTranslationRegion[]){const height=median(region.rects.map(line=>line.height)),right=region.x+region.width,bottom=region.y+region.height;const overlaps=(other:ResearchTranslationRegion)=>Math.min(right,other.x+other.width)-Math.max(region.x,other.x)>Math.min(region.width,other.width)*.15;const below=all.filter(other=>other!==region&&overlaps(other)&&other.y>=bottom-.00001).map(other=>Math.max(0,other.y-bottom));const above=all.filter(other=>other!==region&&overlaps(other)&&other.y+other.height<=region.y+.00001).map(other=>Math.max(0,region.y-other.y-other.height));const topBleed=Math.min(height*.12,above.length?Math.min(...above)*.45:1),bottomBleed=Math.min(height*.48,below.length?Math.min(...below)*.45:1),x=Math.max(0,region.x-height*.12),y=Math.max(0,region.y-topBleed);return {x,y,width:Math.min(1-x,region.width+height*.24),height:Math.min(1-y,region.height+topBleed+bottomBleed)};}
function formulaOnly(text:string){const source=text.trim();return source.length<220&&!/[A-Za-z]{3,}/.test(source)&&/[=∑∫√±≤≥≈]/u.test(source);}
function unchangedTranslation(block:ResearchTranslationBlockState){const normalize=(text:string)=>text.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();return !!block.translation&&normalize(block.text)===normalize(block.translation);}

/** Each measured source region gets actual Chinese text. The font follows the
 * PDF scale, while only the opened paragraph uses a full-size reading dialog. */
function TranslatedRegion({item,size,scale,onOpen}:{item:DisplayRegion;size:Props['pageSize'];scale:number;onOpen:(item:DisplayRegion,element:HTMLElement)=>void}){
 const textRef=useRef<HTMLParagraphElement>(null),hostRef=useRef<HTMLDivElement>(null),[overflow,setOverflow]=useState(false);
 const {region,block,text,index}=item,width=region.width*size.width,height=region.height*size.height;
 const sourceHeight=(region.fontHeight||median(region.rects.map(rect=>rect.height)))*size.height,maximum=Math.max(3*scale,sourceHeight*.92),minimum=maximum*.68;
 const availableHeight=height+sourceHeight*(block.flow==='image'?0:.15);
 useLayoutEffect(()=>{const paragraph=textRef.current;if(!paragraph||width<=0||availableHeight<=0)return;const fit=(font:number)=>{paragraph.style.fontSize=font+'px';paragraph.style.lineHeight='1.25';return paragraph.scrollHeight<=availableHeight+.6&&paragraph.scrollWidth<=width+.6;};let lo=minimum,hi=maximum;const atMinimum=fit(minimum);if(atMinimum){for(let i=0;i<7;i++){const mid=(lo+hi)/2;if(fit(mid))lo=mid;else hi=mid;}}const font=Math.floor((atMinimum?lo:minimum)*100)/100;fit(font);const clipped=paragraph.scrollHeight>availableHeight+.6||paragraph.scrollWidth>width+.6,line=font*1.25;paragraph.style.maxHeight=(clipped?Math.max(line,Math.floor(availableHeight/line)*line):availableHeight)+'px';setOverflow(clipped);},[text,width,availableHeight,maximum,minimum]);
 const style:CSSProperties={left:region.x*100+'%',top:region.y*100+'%',width:region.width*100+'%',height:availableHeight};
 return <div ref={hostRef} className="rpv-page-translation-region" style={style} role="button" tabIndex={0} aria-label={'查看第 '+(block.index+1)+' 段完整中英对照'} aria-haspopup="dialog" data-block-id={block.id} data-region-index={index} data-overflow={overflow||undefined} onClick={event=>{if(!window.getSelection()?.isCollapsed)return;onOpen(item,event.currentTarget);}} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onOpen(item,event.currentTarget);}}}>
   <p ref={textRef} className="rpv-page-translation-content" lang="zh-CN" style={{fontSize:maximum,lineHeight:1.25}}>{text}</p>{overflow&&<span className="rpv-page-translation-overflow" aria-label="此区域尚有后续译文，点击查看完整段落">…</span>}
 </div>;
}

/** A display layer over the unchanged native PDF canvas, never a separate copy. */
export function ResearchPageTranslationOverlay({blocks,geometry,page,mode,pageSize,scale,brightness=1,rendering,busy=false,onRetranslate,onOriginal,onLocate}:Props){
 const rootRef=useRef<HTMLDivElement>(null),dialogRef=useRef<HTMLDivElement>(null),opener=useRef<HTMLElement|null>(null),closeRef=useRef<HTMLButtonElement>(null);
 const [activeId,setActiveId]=useState<string|null>(null),[dialogBounds,setDialogBounds]=useState<CSSProperties>({visibility:'hidden'});
 const complete=useMemo(()=>new Map(blocks.filter(block=>block.page===page&&!!block.translation).map(block=>[block.id,block])),[blocks,page]);
 const regions=useMemo(()=>{const groups=new Map<string,ResearchTranslationRegion[]>();for(const region of geometry.regions){const block=complete.get(region.blockId);if(!block||formulaOnly(region.sourceText)||unchangedTranslation(block))continue;const list=groups.get(region.blockId)||[];list.push(region);groups.set(region.blockId,list);}const result:DisplayRegion[]=[];for(const [id,list]of groups){const block=complete.get(id)!,parts=splitResearchRegionTranslation(block.translation!,list.map(region=>region.sourceCharacters));list.forEach((region,index)=>{result.push({region,block,text:parts[index]||'',index});});}return result;},[geometry,complete]);
 const unmapped=useMemo(()=>geometry.unmappedIds.map(id=>complete.get(id)).filter((block):block is ResearchTranslationBlockState=>!!block&&!unchangedTranslation(block)),[geometry,complete]);
 const active=activeId?complete.get(activeId):undefined,unmappedIndex=unmapped.findIndex(block=>block.id===activeId);
 const continuity=useMemo(()=>buildResearchTranslationContinuity(blocks),[blocks]);
 const passage=useMemo(()=>activeId?getResearchTranslationLinkedPassage(continuity,activeId):undefined,[continuity,activeId]);
 const linked=!!passage&&passage.parts.length>1;
 function locate(block:ResearchTranslationBlockState){setActiveId(null);if(onLocate)onLocate(block);else onOriginal();}
 function open(item:DisplayRegion,element:HTMLElement){opener.current=element;setActiveId(item.block.id);}
 function close(){setActiveId(null);opener.current?.focus({preventScroll:true});}
 useEffect(()=>{if(!active)return;const dismiss=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setActiveId(null);opener.current?.focus({preventScroll:true});}};const outside=(event:PointerEvent)=>{const target=event.target as Element;if(!dialogRef.current?.contains(target)&&!target.closest('.rpv-page-translation-region,.rpv-page-translation-unmapped'))setActiveId(null);};document.addEventListener('keydown',dismiss,true);document.addEventListener('pointerdown',outside);return()=>{document.removeEventListener('keydown',dismiss,true);document.removeEventListener('pointerdown',outside);};},[active]);
 useLayoutEffect(()=>{if(!active)return;const viewport=rootRef.current?.closest('.rpv-viewport');const update=()=>{const bounds=viewport?.getBoundingClientRect();if(!bounds)return;const width=Math.max(220,Math.min(660,bounds.width-28)),height=Math.max(150,Math.min(600,bounds.height-28));setDialogBounds({position:'fixed',left:bounds.left+(bounds.width-width)/2,top:bounds.top+14,width,maxHeight:height,visibility:'visible'});};update();closeRef.current?.focus({preventScroll:true});window.addEventListener('resize',update);viewport?.addEventListener('scroll',update,{passive:true});return()=>{window.removeEventListener('resize',update);viewport?.removeEventListener('scroll',update);};},[active]);
 if(rendering||!pageSize.width||!pageSize.height)return null;
 return <div ref={rootRef} className="rpv-page-translation-overlay" data-mode={mode} aria-label={'第 '+page+' 页原位译文'}>
  <div className="rpv-page-translation-masks" aria-hidden="true" style={{filter:brightness===1?undefined:`brightness(${brightness})`}}>{regions.filter(item=>!item.region.maskRects&&denseBody(item.region)).map(({region,block,index})=>{const bounds=denseMask(region,geometry.regions);return <i className="rpv-page-translation-mask rpv-page-translation-body-mask" key={block.id+':'+index+':body'} data-block-id={block.id} style={{left:bounds.x*100+'%',top:bounds.y*100+'%',width:bounds.width*100+'%',height:bounds.height*100+'%'}}/>;})}{regions.flatMap(({region,block,index})=>(region.maskRects||region.rects).map((rect:TranslationMaskRect,line)=>{const image=!!region.maskRects,padX=image?.0003:.0005,padTop=image?Math.min(.0003,rect.height*.04):rect.height*.07,padBottom=image?(rect.bottomBleed??Math.min(.0007,rect.height*.1)):rect.height*.21;return <i className="rpv-page-translation-mask" key={block.id+':'+index+':'+line} data-block-id={block.id} style={{left:Math.max(0,rect.x-padX)*100+'%',top:Math.max(0,rect.y-padTop)*100+'%',width:Math.min(1-rect.x,rect.width+padX*2)*100+'%',height:Math.min(1-rect.y,rect.height+padTop+padBottom)*100+'%'}}/>;}))}</div>
  <div className="rpv-page-translation-regions" style={{filter:brightness===1?undefined:`brightness(${brightness})`}}>{regions.map(item=><TranslatedRegion key={item.block.id+':'+item.index} item={item} size={pageSize} scale={scale} onOpen={open}/>)}</div>
  {!!unmapped.length&&<button type="button" className="rpv-page-translation-unmapped" onClick={event=>{opener.current=event.currentTarget;setActiveId(unmapped[0].id);}}>{unmapped.length} 段未定位</button>}
  {active&&<div ref={dialogRef} className="rpv-page-translation-dialog" role="dialog" aria-modal="false" aria-label="当前译段中英对照" style={dialogBounds}>
    <header><div><strong>{linked?'第 '+passage.pages.join('、')+' 页 · 接续段落':'第 '+page+' 页 · 段落 '+(active.index+1)}</strong><span>{mode==='bilingual'?'中英对照':'完整译文与原文'}</span></div><button ref={closeRef} type="button" aria-label="关闭译段对照" onClick={close}><X size={17}/></button></header>
    <div className="rpv-page-translation-dialog-body" key={active.id}>
      {linked&&<div className="rpv-page-translation-context"><span>已连同前后接续内容展示</span><nav aria-label="接续段落原页">{passage.pages.map(number=><button key={number} type="button" onClick={()=>locate(passage.parts.find(part=>part.page===number)!)}>第 {number} 页原文</button>)}</nav></div>}
      <section><h3>英文原文</h3><p lang="en">{linked?passage.text:active.text}</p></section>
      <section><h3>中文译文</h3>{linked&&!passage.complete&&<div className="rpv-page-translation-pending" role="status">接续段落尚未全部翻译，已保留完整原文。</div>}<p lang="zh-CN">{linked?passage.translation:active.translation}</p></section>
    </div>
    <footer>{unmappedIndex>=0&&<nav aria-label="未定位译段"><button type="button" disabled={unmappedIndex===0} aria-label="上一未定位译段" onClick={()=>setActiveId(unmapped[unmappedIndex-1].id)}><ChevronLeft size={14}/></button><span>{unmappedIndex+1}/{unmapped.length}</span><button type="button" disabled={unmappedIndex===unmapped.length-1} aria-label="下一未定位译段" onClick={()=>setActiveId(unmapped[unmappedIndex+1].id)}><ChevronRight size={14}/></button></nav>}{linked&&onRetranslate&&<button type="button" disabled={busy} onClick={()=>onRetranslate(active.id)}>{busy?'正在翻译…':passage.complete?'连贯重译此段':'翻译完整段落'}</button>}<button type="button" onClick={()=>locate(active)}><LocateFixed size={14}/>定位原文</button></footer>
  </div>}
 </div>;
}


