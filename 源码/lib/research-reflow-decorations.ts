type Rect={x:number;y:number;width:number;height:number};
export type ResearchDecorationLine=Rect&{text:string};
export type ResearchDecorationPage={page:number;lines:ResearchDecorationLine[]};
export type ResearchDecoration='header'|'footer'|'page-number';
export type ResearchDecorationProfile=ReadonlyArray<{signature:string;edge:'header'|'footer';y:number;height:number}>;

function bounds(rects:readonly Rect[]):Rect|undefined {
  if(!rects.length)return;
  const x=Math.min(...rects.map(rect=>rect.x)),y=Math.min(...rects.map(rect=>rect.y));
  return {x,y,width:Math.max(...rects.map(rect=>rect.x+rect.width))-x,height:Math.max(...rects.map(rect=>rect.y+rect.height))-y};
}
const normalized=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/\d+/g,'#').replace(/\s+/g,' ').trim();
const protectedText=(text:string)=>/^\s*(?:fig(?:ure)?\.?\s*(?:\d|[ivx])|table\s*(?:\d|[ivx])|[图表]\s*[\d一二三四五六七八九十]|notes?\s*[:：]|footnotes?\b|注[：:]|[*†‡]|\[\d+\]|\d+[.)]\s)/i.test(text);
const pageNumber=(text:string)=>/^\s*(?:(?:page|p\.)\s*)?[-–—]?\s*(?:\d{1,5}|[ivxlcdm]{1,8})(?:\s*\/\s*\d{1,5})?\s*[-–—]?\s*$/i.test(text)||/^\s*第\s*\d{1,5}\s*页\s*$/.test(text);
const publicationStart=/\b(?:this (?:work|article|paper|publication) is (?:licensed|distributed)|permission to (?:make|copy)|copyright (?:is|\d)|this is an open access article)|©/i;
const compactPublication=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[\s\u00ad\u2010-\u2014-]/g,'');
function edge(line:Rect):'header'|'footer'|undefined {
  if(line.y+line.height<=.115)return 'header';
  if(line.y>=.83)return 'footer';
}
function bodySize(lines:readonly ResearchDecorationLine[]){
  const values=lines.filter(line=>line.y>.13&&line.y+line.height<.82&&line.text.trim().length>24&&line.height>0).map(line=>line.height).sort((a,b)=>a-b);
  return values[Math.floor(values.length/2)];
}
function candidate(line:ResearchDecorationLine,lines:readonly ResearchDecorationLine[],body:number|undefined){
  const where=edge(line),text=line.text.trim();
  if(!where||!body||!text||text.length>180||line.height<=0||line.height>.032||protectedText(text))return;
  // Large first-page titles are not running headers, even when a shorter title
  // repeats later. Paragraph-sized lower-page prose also stays in the body.
  if(line.height>body*(where==='footer'&&line.y<.91?.95:1.12))return;
  const others=lines.filter(other=>other!==line&&other.text.trim()&&Math.min(line.x+line.width,other.x+other.width)-Math.max(line.x,other.x)>Math.min(line.width,other.width)*.15);
  const towardBody=where==='footer'?others.filter(other=>other.y+other.height<=line.y+.002):others.filter(other=>other.y>=line.y+line.height-.002);
  const gap=towardBody.length?Math.min(...towardBody.map(other=>where==='footer'?line.y-other.y-other.height:other.y-line.y-line.height)):1;
  if(gap<Math.max(.012,line.height*1.15))return;
  return where;
}

/** Infer running marginal text from several pages, not from a fixed list of
 * journal names or preview strings. A single page supplies no repetition proof. */
export function researchDecorationProfile(pages:readonly ResearchDecorationPage[]):ResearchDecorationProfile {
  const groups=new Map<string,{signature:string;edge:'header'|'footer';rows:{page:number;y:number;height:number}[]}>();
  for(const page of pages){const body=bodySize(page.lines);for(const line of page.lines){
    const where=candidate(line,page.lines,body);if(!where)continue;
    const signature=normalized(line.text);if(signature.length<3||pageNumber(line.text))continue;
    const key=where+'|'+signature;
    const group=groups.get(key)||{signature,edge:where,rows:[]};group.rows.push({page:page.page,y:line.y,height:line.height});groups.set(key,group);
  }}
  const profile:{signature:string;edge:'header'|'footer';y:number;height:number}[]=[];
  for(const group of groups.values()){
    for(const row of group.rows){const aligned=group.rows.filter(other=>Math.abs(other.y-row.y)<=.018);
      if(new Set(aligned.map(other=>other.page)).size<2)continue;
      if(profile.some(item=>item.signature===group.signature&&item.edge===group.edge&&Math.abs(item.y-row.y)<.018))continue;
      profile.push({signature:group.signature,edge:group.edge,y:aligned.reduce((sum,item)=>sum+item.y,0)/aligned.length,height:Math.max(...aligned.map(item=>item.height))});
    }
  }
  return profile;
}

/** Classify complete blocks only: mixed body/footer blocks are kept rather than
 * shortening a canonical source block and leaving an unrelated cached translation. */
export function researchBlockDecoration(block:{text:string;kind?:string;rects:readonly Rect[]},lines:readonly ResearchDecorationLine[],profile:ResearchDecorationProfile):ResearchDecoration|undefined {
  if(block.kind==='formula'||protectedText(block.text))return;
  const region=bounds(block.rects);if(!region)return;
  if((region.y<.1||region.y+region.height>.9)&&region.width<.2&&region.height<.045&&pageNumber(block.text))return 'page-number';
  const body=bodySize(lines);
  const repeated=lines.flatMap(line=>{
    const where=candidate(line,lines,body);if(!where)return [];
    const signature=normalized(line.text);
    return profile.some(item=>item.edge===where&&item.signature===signature&&Math.abs(item.y-line.y)<=.022)?[{...line,edge:where}]:[];
  });
  const matching=block.rects.map(rect=>repeated.find(line=>{
    const overlap=Math.max(0,Math.min(rect.x+rect.width,line.x+line.width)-Math.max(rect.x,line.x))*Math.max(0,Math.min(rect.y+rect.height,line.y+line.height)-Math.max(rect.y,line.y));
    return overlap/Math.max(.0000001,rect.width*rect.height)>.72;
  }));
  if(matching.length&&matching.every(Boolean)&&new Set(matching.map(line=>line!.edge)).size===1)return matching[0]!.edge;
}

/** Some extractors append a small-print copyright notice to the preceding
 * paragraph. Remove a suffix only when native PDF geometry AND the complete
 * suffix text prove that it belongs to that publication-furniture band. */
export function researchPublicationFooter(block:{text:string;kind?:string;rects:readonly Rect[]},lines:readonly ResearchDecorationLine[]):{text:string;rects:Rect[]}|undefined {
  if(block.kind==='formula'||protectedText(block.text))return;
  const body=bodySize(lines);if(!body)return;
  const start=lines.find(line=>line.y>=.72&&line.height<body*.94&&publicationStart.test(line.text)&&line.text.search(publicationStart)<5);
  if(!start)return;
  const index=block.text.search(publicationStart);if(index<0)return;
  const footerLines=lines.filter(line=>line.y>=start.y-.002&&line.height<body*.96&&
    Math.min(line.x+line.width,start.x+start.width)-Math.max(line.x,start.x)>Math.min(line.width,start.width)*.55)
    .sort((a,b)=>Math.abs(a.y-b.y)<.003?a.x-b.x:a.y-b.y);
  const suffix=compactPublication(block.text.slice(index)),native=compactPublication(footerLines.map(line=>line.text).join(' '));
  // Reject a mixed suffix containing further substantive text after the notice.
  if(suffix.length<40||!native.includes(suffix))return;
  const inside=(rect:Rect)=>footerLines.some(line=>{
    const overlap=Math.max(0,Math.min(rect.x+rect.width,line.x+line.width)-Math.max(rect.x,line.x))*Math.max(0,Math.min(rect.y+rect.height,line.y+line.height)-Math.max(rect.y,line.y));
    return overlap/Math.max(.0000001,rect.width*rect.height)>.7;
  });
  const rects=block.rects.filter(rect=>!inside(rect));
  if(rects.length===block.rects.length)return;
  const text=block.text.slice(0,index).trimEnd();
  if(text&&!rects.length)return;
  return {text:text?text+'\n\n':'',rects};
}

/** A trimmed source must never be paired with an untrimmed cached translation.
 * Recognisable translated legal notices can be clipped; unknown translations
 * fall back to the retained source without changing the persistent cache. */
export function researchFilteredTranslation(sourceFiltered:boolean|undefined,translation:string|undefined):string|undefined {
  if(!sourceFiltered||!translation)return translation;
  const translatedNotice=/(?:\bthis (?:work|article|paper|publication) is (?:licensed|distributed)|\bpermission to (?:make|copy)|\bcopyright (?:is|\d)|\bthis is an open access article|©|(?:本|该|此)(?:作品|文章|文献|论文|出版物|研究成果|研究工作|工作)(?:(?![。！？\n]).){0,35}(?:许可协议|授权协议|开放许可|知识共享|创作共用|creative\s+commons|cc\s+by)|版权(?:归|属于|由)|著作权(?:归|属于|由))/i;
  const match=translatedNotice.exec(translation);if(!match)return;
  const before=translation.slice(0,match.index).trimEnd();
  return before||undefined;
}
