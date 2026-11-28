import type {ReaderBook, Chapter} from './sample-book';

const plain=(text:string)=>text.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g,' ').trim();
const informationTitle=/^(?:title page|half title|cover|copyright(?: page)?|colophon|imprint|publication(?: information)?|dedication|contents|table of contents|toc|content warnings?|acknowledg(?:e)?ments?|about the author|also by(?: .*)?|书籍信息|版权(?:页|信息)?|出版信息|封面|扉页|献词|目录|致谢|作者简介)$/i;
const narrativeTitle=/^(?:chapter\s+\w+|第\s*[一二三四五六七八九十百\d]+\s*章|prologue|epilogue|introduction|preface|foreword|序章|序言|前言|引言|后记)$/i;
const headingText=/^(?:(?:chapter\s+)?(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)|prologue|epilogue|第\s*[一二三四五六七八九十百\d]+\s*章)$/i;

// Classification never removes text or changes source coordinates. Existing
// books receive the same presentation without rewriting stored progress.
const layouts = new WeakMap<ReaderBook, ReturnType<typeof classifyBook>>();
export function bookLayout(book:ReaderBook){
  const existing = layouts.get(book);
  if (existing) return existing;
  const layout = classifyBook(book);
  layouts.set(book, layout);
  return layout;
}

function classifyBook(book:ReaderBook){
  const textDocument=/^(?:TXT|DOCX)(?:\s|$)/i.test(book.format);
  let leading=true,promotionalAppendix=false;
  const kinds=book.chapters.map((chapter,index):NonNullable<Chapter['kind']>=>{
    const text=chapter.paragraphs.join(' ').trim(),title=chapter.title.trim();
    // Image-only leaves remain reachable without inventing selectable source text.
    if(!text&&chapter.illustrations?.length)return chapter.kind==='information'||informationTitle.test(title)?'information':'content';
    // Text documents retain their short notes even after server normalization.
    if(textDocument)return chapter.kind==='information'?'information':chapter.kind==='heading'?'heading':'content';
    if(!leading&&/^keep reading for a chapter of\b[\s\S]*(?:previous|next|new|series)/i.test(text)&&text.length<1000)promotionalAppendix=true;
    if(promotionalAppendix)return 'information';
    if(chapter.kind==='information')return 'information';
    // A title leaf containing a real illustration must never be folded away.
    if(chapter.illustrations?.length&&headingText.test(text)){leading=false;return 'content';}
    if(text.length<100&&headingText.test(text)){leading=false;return 'heading';}
    if(chapter.kind==='content'||narrativeTitle.test(title)){leading=false;return 'content';}
    if(informationTitle.test(title)||informationTitle.test(chapter.paragraphs[0]?.trim()||'')||text==='[This page contains no extractable text.]')return 'information';
    const legal=/^(?:copyright\s*(?:©|\(c\)|\d)|©\s*\d{4})/i.test(text)||(/all rights reserved/i.test(text)&&/copyright|publisher|reproduced|ISBN/i.test(text));
    if(legal&&text.length<8000)return 'information';
    if(index<12&&/^(?:content warnings?|dedication|table of contents)\b/i.test(text)&&text.length<4000)return 'information';
    if(leading){
      if(text.length<1500&&/^(?:to anyone|for anyone|to my |for my |to [A-Z][a-z]+[,.])/i.test(text))return 'information';
      const identities=[plain(book.title),plain(book.author)].filter(Boolean);
      const compact=plain(text),titleOnly=text.length<250&&identities.some(value=>compact===value||value.startsWith(compact+' ')||compact.endsWith(' '+value));
      if(titleOnly||(text.length<250&&identities.includes(plain(title))))return 'information';
      // An English short leaf lacking sentence punctuation often contains a
      // title or ornament. Chinese prose can be short and use different or no
      // punctuation; keep it readable after server normalization drops `kind`.
      // Explicit information titles and exact book/author leaves above still fold.
      if(index<12&&text.length<180&&!/[\u3400-\u9FFF]/.test(text)&&!/[.!?。！？]["”'」』]?(?:\s|$)/.test(text))return 'information';
    }
    leading=false;return 'content';
  });
  // Orphaned heading leaves remain readable if there is no following body.
  let hasFollowingContent=false;
  for(let i=kinds.length-1;i>=0;i--){
    if(kinds[i]==='heading'&&!hasFollowingContent)kinds[i]='content';
    if(kinds[i]==='content')hasFollowingContent=true;
  }
  const sections=book.chapters.flatMap((chapter,index)=>{
    if(kinds[index]!=='content')return [];
    const previous=book.chapters[index-1];
    return [{index,title:previous&&kinds[index-1]==='heading'?previous.title:chapter.title}];
  });
  // A non-narrative booklet must still be readable; it simply has no plot range.
  return {kinds,sections,information:book.chapters.flatMap((chapter,index)=>kinds[index]==='information'?[{chapter,index}]:[])};
}
export function annotateBook(book:ReaderBook):ReaderBook{
  const {kinds}=bookLayout(book);return {...book,chapters:book.chapters.map((chapter,i)=>({...chapter,kind:kinds[i]}))};
}
export function contentParagraphs(book:ReaderBook){
  const {kinds}=bookLayout(book);
  return book.chapters.flatMap((chapter,c)=>kinds[c]==='content'?chapter.paragraphs.map((text,p)=>({text,chapter:c,paragraph:p})):[]);
}
export function readingLocationLabel(book:ReaderBook,point:{chapter:number;paragraph:number}){
  const layout=bookLayout(book),ordinal=layout.sections.findIndex(s=>s.index===point.chapter);
  const title=layout.sections[ordinal]?.title||book.chapters[point.chapter]?.title||'书籍信息';
  return `${title} · 第 ${point.paragraph+1} 段`;
}


export type BookNavigationSection={index:number;title:string;label?:string;group?:string;groupId?:string;auxiliary?:boolean;chapterNumber?:number;range?:boolean};
const numberedChapter=/^chapter\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)(?:\b|\s|[:.\-—])/i;
function romanOrdinal(value:string){
  if(!value||!/^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/i.test(value))return;
  let result=0,previous=0;
  for(const letter of value.toUpperCase().split('').reverse()){
    const n=({I:1,V:5,X:10,L:50,C:100,D:500,M:1000} as Record<string,number>)[letter];
    result+=n<previous?-n:n;previous=n;
  }
  return result||undefined;
}
function displayHeading(value:string){
  const text=value.replace(/\s+/g,' ').trim();
  if(text===text.toUpperCase()&&/[A-Z]/.test(text))return romanOrdinal(text)?text:text.toLowerCase().replace(/\b[a-z]+\b/g,(word,index)=>romanOrdinal(word)&&/\b(?:chapter|part|book|volume)\s*$/i.test(text.slice(0,index))?word.toUpperCase():index>0&&/^(?:a|an|and|of|the|in|to|for|with)$/.test(word)?word:word[0].toUpperCase()+word.slice(1));
  return text;
}
function ordinal(value:string){
  const words=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
  if(/^\d+$/.test(value))return Number(value);
  const word=words.indexOf(value.toLowerCase());if(word>0)return word;
  const compound=value.toLowerCase().split(/[- ]/),tens=['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'].indexOf(compound[0]);
  if(tens>=0&&(compound.length===1||compound.length===2&&words.indexOf(compound[1])>0&&words.indexOf(compound[1])<10))return (tens+2)*10+(compound[1]?words.indexOf(compound[1]):0);
  return romanOrdinal(value);
}
type ChapterHeading={number:number;label:string;glued:boolean;explicit?:boolean};
function chapterHeadings(value:string):ChapterHeading[]{
  const title=value.replace(/\s+/g,' ').trim();
  const explicit=title.match(/^chapter\s+([a-z\d]+(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)(?:\b|[:.\-—–])/i);
  if(explicit){const number=ordinal(explicit[1]);return number?[{number,label:title,glued:false,explicit:true}]:[];}
  const separated=title.match(/^([IVXLCDM]+|\d{1,4})(?:\s*[:.\-—–]\s*|\s+)(.+)$/i);
  if(separated){const number=/^\d+$/.test(separated[1])?Number(separated[1]):romanOrdinal(separated[1]);if(number)return [{number,label:separated[2],glued:false}];}
  const bare=romanOrdinal(title);if(bare)return [{number:bare,label:title,glued:false}];
  // Imported headings may concatenate a numeral with a word beginning in I,
  // V, X, L, C, D or M. Keep all valid splits until the chapter sequence decides.
  const candidates:ChapterHeading[]=[];
  if(title===title.toUpperCase())for(let end=1;end<Math.min(title.length,16);end++){
    const prefix=title.slice(0,end);if(!/^[IVXLCDM]+$/.test(prefix))break;
    const number=romanOrdinal(prefix),label=title.slice(end);
    if(number&&/^[A-Z]/.test(label))candidates.push({number,label,glued:true});
  }
  return candidates;
}
function narrativeHeadings(chapters:{index:number;title:string}[]){
  type Node={index:number;heading:ChapterHeading;length:number;anchored:boolean;previous?:Node};
  const rows:Node[][]=[];
  for(const {index,title}of chapters){
    const candidates=chapterHeadings(title);if(!candidates.length)continue;
    const previous=rows.at(-1)||[];
    rows.push(candidates.map(heading=>{
      const parent=previous.filter(node=>node.heading.number===heading.number-1).sort((a,b)=>b.length-a.length)[0];
      return {index,heading,length:(parent?.length||0)+1,anchored:!heading.glued||Boolean(parent?.anchored),previous:parent};
    }));
  }
  const confirmed=new Map<number,ChapterHeading>();
  for(const endpoint of rows.flat().sort((a,b)=>b.length-a.length)){
    if(endpoint.length<3&&!(endpoint.length>=2&&endpoint.anchored)&&!endpoint.heading.explicit)continue;
    for(let node:Node|undefined=endpoint;node;node=node.previous)if(!confirmed.has(node.index))confirmed.set(node.index,node.heading);
  }
  return confirmed;
}
function division(chapter:Chapter){
  const text=chapter.paragraphs.join(' ').replace(/\s+/g,' ').trim();
  for(const candidate of [chapter.title,...chapter.paragraphs.slice(0,2)]){
    const heading=candidate.replace(/\s+/g,' ').trim();
    const match=heading.match(/^(part|book|volume)\s+([a-z\d]+)(?:\s*[:.\-—]\s*(.{1,80}))?$/i);
    if(match){const n=ordinal(match[2]);if(n&&n<=1000){const label=`第 ${n} ${/^part$/i.test(match[1])?'部':'卷'}${match[3]?' · '+displayHeading(match[3]):''}`;return {label,key:match[1].toLowerCase()+'-'+n,leaf:text.length<160&&/^(?:(?:part|book|volume)\s+[a-z\d]+\s*){1,2}$/i.test(text)};}}
    const chinese=heading.match(/^(第\s*[一二三四五六七八九十百\d]+\s*[部卷])$/);if(chinese)return {label:chinese[1],key:chinese[1],leaf:text.length<60&&text.replace(/\s/g,'')===heading.replace(/\s/g,'')};
    if(/^epilogue$/i.test(heading))return {label:'尾声',key:'epilogue',leaf:text.length<100&&/^(?:epilogue\s*){1,2}$/i.test(text)};
  }
}
/** A presentation-only directory: canonical source, classifications and saved positions are untouched. */
export function bookNavigation(book:ReaderBook){
  const layout=bookLayout(book),flow=/^(?:EPUB|MOBI|AZW3)(?:\s|$)/i.test(book.format);
  const divisions=book.chapters.map(division),structured=flow&&divisions.some(value=>value&&value.key!=='epilogue');
  // A standalone heading leaf already belongs to its following readable
  // section. Detect chapter sequences at that section's original coordinate.
  const titles=new Map(layout.sections.map(section=>{
    const previous=section.index-1;
    return [section.index,previous>=0&&layout.kinds[previous]==='heading'&&!divisions[previous]?section.title:book.chapters[section.index].title];
  }));
  const headings=flow?narrativeHeadings([...titles].map(([index,title])=>({index,title}))):new Map<number,ChapterHeading>();
  const narrativeIndices=[...headings.keys()];
  // A prose prologue or epilogue belongs to the story, unlike an empty divider.
  if(headings.size)for(const {index}of layout.sections)if(/^(?:prologue|epilogue|序章|尾声)$/i.test(titles.get(index)?.trim()||'')&&book.chapters[index].paragraphs.some(text=>text.trim()&&!/^(?:prologue|epilogue|序章|尾声)$/i.test(text.trim())))narrativeIndices.push(index);
  narrativeIndices.sort((a,b)=>a-b);
  const firstPart=divisions.findIndex(value=>value&&value.key!=='epilogue');
  const firstNarrative=narrativeIndices[0]??(firstPart>=0?firstPart+1:book.chapters.length),lastNarrative=narrativeIndices.at(-1)??book.chapters.length-1;
  const hasBoundary=flow&&(structured||headings.size>0);
  const authorNames=book.author.split(/[、;,]/).map(plain).filter(name=>name.length>3);
  const identities=[plain(book.title),plain(book.title.replace(/\s*\([^)]*\)\s*/g,' ')),...authorNames].filter(Boolean);
  const information=[...layout.information],informationIndices=new Set(information.map(item=>item.index));
  if(hasBoundary)for(const [index,chapter]of book.chapters.entries()){
    if(index>=firstNarrative&&index<=lastNarrative||informationIndices.has(index))continue;
    const title=plain(chapter.title),text=chapter.paragraphs.join(' ').trim(),preliminary=index<firstNarrative;
    const author=preliminary&&authorNames.some(name=>title===name);
    const editorial=preliminary&&(/^(?:from the pages of|chronology|timeline|about (?:the )?(?:author|translator)|author biography|publication details)\b/i.test(chapter.title.trim())||/^(?:the )?world of\b/i.test(chapter.title.trim())&&authorNames.some(name=>title.includes(name.split(' ').at(-1)!)));
    const titleLeaf=preliminary&&(identities.includes(title)||identities.includes(plain(text))||/^第\s*\d+\s*节$/.test(chapter.title)&&text.length<500);
    if(author||editorial||titleLeaf||preliminary&&!text||informationTitle.test(chapter.title.trim())){information.push({chapter,index});informationIndices.add(index);}
  }
  information.sort((a,b)=>a.index-b.index);
  const available=new Set(layout.sections.map(section=>section.index));
  const sections:BookNavigationSection[]=[];
  let activeGroup:ReturnType<typeof division>,activeGroupId='';
  for(const [index,chapter]of book.chapters.entries()){
    const part=divisions[index];
    if(flow&&part){if(part.key!==activeGroup?.key){activeGroup=part;activeGroupId=`division-${index}`;}if(part.leaf&&!chapter.illustrations?.length)continue;}
    if(!available.has(index)||informationIndices.has(index))continue;
    const auxiliary=hasBoundary&&(index<firstNarrative||index>lastNarrative||Boolean(part?.leaf));
    let title=headings.get(index)?.label||titles.get(index)||chapter.title;
    // Stored generic labels can recover a nearby chapter heading for display.
    if(/^第\s*\d+\s*节$/.test(title))title=chapter.paragraphs.slice(0,3).find(value=>numberedChapter.test(value.trim()))||(auxiliary?(index<firstNarrative?'书前资料':'补充注释'):title);
    const label=displayHeading(title),number=headings.get(index)?.number;
    sections.push({index,title:label,label,...(!auxiliary&&number?{chapterNumber:number}:{}),...(auxiliary?{auxiliary:true,group:index<firstNarrative?'导读与资料':'附录与延伸阅读',groupId:index<firstNarrative?'reading-guide':'reading-appendix'}:flow&&activeGroup?{group:activeGroup.label,groupId:activeGroupId}:hasBoundary?{group:'正文',groupId:'reading-body'}:{})});
  }
  const body=sections.filter(section=>!section.auxiliary);
  // Long, consecutively numbered novels get navigation ranges, not invented
  // source volumes. Real Part/Book divisions always keep their original groups.
  if(!structured&&body.length>40&&body.every((section,index)=>section.chapterNumber===index+1))for(const section of body){
    const start=Math.floor((section.chapterNumber!-1)/20)*20+1,end=Math.min(start+19,body.length);
    section.group=`第 ${start}–${end} 章`;section.groupId=`chapter-range-${start}`;section.range=true;
  }
  return {sections,information,bodyCount:body.length};
}
