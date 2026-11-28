import type {ResearchReflowBlock} from './research-reflow';
export type PresentedResearchReflowBlock=ResearchReflowBlock&{presentation:'title'|'metadata'|'body';continuesTitle?:boolean};
function bounds(block:ResearchReflowBlock){
  if(!block.rects.length)return;
  const left=Math.min(...block.rects.map(r=>r.x)),top=Math.min(...block.rects.map(r=>r.y));
  return {left,top,right:Math.max(...block.rects.map(r=>r.x+r.width)),bottom:Math.max(...block.rects.map(r=>r.y+r.height)),font:Math.max(...block.rects.map(r=>r.height))};
}
/** A presentation-only front matter band. Original paragraph IDs, text,
 * translation associations and PDF annotation anchors remain unchanged. */
export function researchReflowPresentation(source:ResearchReflowBlock[]):PresentedResearchReflowBlock[]{
  const normal=()=>source.map(block=>({...block,presentation:block.metadata?'metadata' as const:'body' as const}));
  if(!source.length||source[0].page!==1)return normal();
  const sizes=source.filter(block=>block.text.length>160&&block.kind==='paragraph').flatMap(block=>block.rects.map(r=>r.height)).sort((a,b)=>a-b);
  const body=sizes[Math.floor(sizes.length/2)];if(!body)return normal();
  const candidates=source.filter(block=>block.kind==='heading'&&bounds(block)?.top!<.35);
  const largest=Math.max(0,...candidates.map(block=>bounds(block)!.font));
  if(largest<body*1.45)return normal();
  const titles=candidates.filter(block=>bounds(block)!.font>=largest*.9);
  const firstTop=Math.min(...titles.map(block=>bounds(block)!.top));
  // Reprint permissions sometimes sit above the actual title and span several
  // parser blocks. Omit only a complete, recognisable notice in this band;
  // source blocks and their cached translations remain available unchanged.
  const preTitle=source.filter(block=>block.kind!=='formula'&&bounds(block)?.bottom!<=firstTop)
    .sort((a,b)=>bounds(a)!.top-bounds(b)!.top||bounds(a)!.left-bounds(b)!.left);
  const preface=preTitle.map(block=>block.text.trim()).join(' ').replace(/\s+/g,' ');
  const isReprintNotice=preface.length<1200&&/^(?:provided proper attribution\b|permission to (?:make|copy|reproduce)\b)/i.test(preface)
    &&/permission to (?:reproduce|make|copy)\b/i.test(preface)
    &&/(?:scholarly works|personal or classroom use)[.!]?$/i.test(preface);
  const noticeIds=new Set(isReprintNotice?preTitle.map(block=>block.id):[]);
  const titleBand=titles.filter(block=>bounds(block)!.top<=firstTop+largest*4);
  const titleIds=new Set(titleBand.map(block=>block.id)),titleBottom=Math.max(...titleBand.map(block=>bounds(block)!.bottom));
  const proseTop=Math.min(1,...source.filter(block=>block.kind==='paragraph'&&block.text.length>160&&bounds(block)?.top!>titleBottom).map(block=>bounds(block)!.top));
  const bandBottom=Math.min(proseTop,titleBottom+.22);
  const metadata=source.filter(block=>{
    if(block.metadata)return true;
    const region=bounds(block);
    return !titleIds.has(block.id)&&block.kind!=='formula'&&block.text.trim().length<240&&region&&region.top>=titleBottom-.003&&region.bottom<=bandBottom+.003&&region.font<largest*.9&&!/^\s*(?:fig(?:ure)?\.?|table)\s*\d/i.test(block.text);
  });
  const metadataIds=new Set(metadata.map(block=>block.id));
  const visualOrder=(a:ResearchReflowBlock,b:ResearchReflowBlock)=>{
    const left=bounds(a)!,right=bounds(b)!;
    return Math.abs(left.top-right.top)<Math.min(left.font,right.font)*.55?left.left-right.left:left.top-right.top;
  };
  const orderedTitles=[...titleBand].sort(visualOrder);
  return [
    ...orderedTitles.map((block,index)=>({...block,presentation:'title' as const,continuesTitle:index>0})),
    ...metadata.sort(visualOrder).map(block=>({...block,presentation:'metadata' as const})),
    ...source.filter(block=>!titleIds.has(block.id)&&!metadataIds.has(block.id)&&!noticeIds.has(block.id)).map(block=>({...block,presentation:'body' as const})),
  ];
}
