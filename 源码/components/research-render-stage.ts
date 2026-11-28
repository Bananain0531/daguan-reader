import type {TranslationTextSpan} from '@/lib/research-translation-geometry';

/** Measure a new PDF text layer without replacing the page the reader can see. */
export function createResearchRenderStage(host: HTMLElement, width: number, height: number, totalScale: number) {
  const stage = host.cloneNode(false) as HTMLElement;
  stage.removeAttribute('id');stage.removeAttribute('aria-label');stage.removeAttribute('aria-busy');
  stage.setAttribute('aria-hidden','true');stage.setAttribute('data-render-staging','');
  Object.assign(stage.style,{position:'absolute',left:'0px',top:'0px',width:width+'px',height:height+'px',visibility:'hidden',pointerEvents:'none',transform:'none',scale:'none',margin:'0'});
  stage.style.setProperty('--total-scale-factor',String(totalScale));
  host.parentElement!.appendChild(stage);
  return stage;
}

export function measureResearchRenderSpans(stage: HTMLElement, elements: HTMLElement[]): TranslationTextSpan[] {
  const bounds = stage.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return [];
  return elements.map(element=>{
    const rect=element.getBoundingClientRect();
    return {text:element.textContent||'',x:(rect.left-bounds.left)/bounds.width,y:(rect.top-bounds.top)/bounds.height,width:rect.width/bounds.width,height:rect.height/bounds.height,source:'native' as const};
  }).filter(span=>span.text.trim()&&Number.isFinite(span.x)&&span.width>0&&span.height>0);
}
