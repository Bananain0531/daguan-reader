import {estimateQuestionTokens,type QuestionPassage} from './reading-question-plan';

type ChapterGroup={chapter:number;parts:QuestionPassage[];starts:number[];length:number};
export type QuestionEvidenceSelection={
  passages:QuestionPassage[];initialSources:QuestionPassage[];question:string;
  chapterTitles?:string[];chapterKinds?:string[];kind:'overview'|'synthesis'|'focused';
  preferredSources?:QuestionPassage[];
};
export const questionEvidenceLimits={characters:24000,estimatedTokens:8000,sources:250,mapCharacters:6000} as const;
const order=(a:QuestionPassage,b:QuestionPassage)=>a.chapter-b.chapter||a.paragraph-b.paragraph||a.start-b.start;
const sourceKey=(p:QuestionPassage)=>`${p.chapter}:${p.paragraph}`;
const frontMatter=/^(?:cover|title page|half title|copyright(?: page)?|contents|table of contents|toc|dedication|acknowledg(?:e)?ments?|also by(?:\s.*)?|about the author|封面|扉页|版权(?:页|信息)?|目录|献词|致谢|作者简介)$/i;
const synopsisTitle=/^(?:description|synopsis|blurb|about (?:this|the) book|内容简介|作品简介|本书简介|简介|导读|摘要)$/i;
const stopWords=new Set('what why how this that book novel story work about explain summarize summary please the and for with from into their which 本书 这本 小说 什么 为什 为什么 如何 这个 这段 总结 概括 主要 内容 作者 书中 全书'.split(' '));
function queryTerms(question:string){
  const terms=new Set<string>();
  for(const word of question.toLocaleLowerCase().match(/[a-z][a-z'’-]{2,40}|\p{Script=Han}+/gu)||[]){
    if(/^[a-z]/.test(word)){if(!stopWords.has(word))terms.add(word);continue;}
    if(word.length<=10&&!stopWords.has(word))terms.add(word);
    for(let index=0;index+1<word.length;index++){const term=word.slice(index,index+2);if(!stopWords.has(term))terms.add(term);}
  }
  return [...terms].slice(0,40);
}
function safeStart(text:string,at:number){return at>0&&/[\uDC00-\uDFFF]/.test(text[at]||'')?at+1:at;}
function safeEnd(text:string,at:number){return at>0&&/[\uD800-\uDBFF]/.test(text[at-1]||'')?at-1:at;}
function slice(source:QuestionPassage,from:number,to:number):QuestionPassage|undefined{
  from=safeStart(source.text,Math.floor(Math.max(0,from)));to=safeEnd(source.text,Math.floor(Math.min(source.text.length,to)));
  const text=source.text.slice(from,to);if(!text.trim())return;
  const start=source.start+from,end=source.start+to;
  return {...source,id:`c${source.chapter+1}p${source.paragraph+1}s${start}e${end}`,start,end,text};
}
function sentenceStart(text:string,at:number){
  if(at<=0)return 0;
  const before=text.slice(Math.max(0,at-220),at),matches=[...before.matchAll(/[。！？；\n]|[.!?](?:\s|$)/g)];
  const last=matches.at(-1);return last?Math.max(0,at-220)+last.index!+last[0].length:at;
}
function sentenceEnd(text:string,at:number){
  if(at>=text.length)return text.length;
  const match=/[。！？；\n]|[.!?](?:\s|$)/.exec(text.slice(at,at+220));return match?at+match.index+match[0].length:at;
}
function makeGroups(passages:QuestionPassage[]){
  const groups:ChapterGroup[]=[];
  for(const part of [...passages].sort(order)){
    let group=groups.at(-1);if(!group||group.chapter!==part.chapter){group={chapter:part.chapter,parts:[],starts:[],length:0};groups.push(group);}
    group.parts.push(part);group.starts.push(group.length);group.length+=part.text.length;
  }
  return groups;
}
/** A window follows adjacent original paragraphs within one chapter. Keep their
 * identities separate so joins never invent an original quote or position. */
function windowAt(group:ChapterGroup,position:number,length=1400){
  const from=Math.max(0,Math.min(group.length-length,position-length/2)),to=Math.min(group.length,from+length),parts:QuestionPassage[]=[];
  const ends:number[]=[];
  for(let index=0;index<group.parts.length;index++){
    const part=group.parts[index],at=group.starts[index];if(at>=to)break;if(at+part.text.length<=from)continue;
    const short=part.text.length<=650;
    const begin=short?0:sentenceStart(part.text,Math.max(0,from-at));
    const end=short?part.text.length:sentenceEnd(part.text,Math.min(part.text.length,to-at));
    const chosen=slice(part,begin,end);if(chosen){parts.push(chosen);ends.push(at+end);}
  }
  if(parts.length<=64)return parts;
  // Imports can contain hundreds of tiny paragraphs. Reserve a coherent window
  // around the actual target so a source-count cap cannot discard its ending.
  const found=ends.findIndex(end=>end>=position),target=found<0?parts.length-1:found;
  const first=Math.max(0,Math.min(parts.length-64,target-32));
  return parts.slice(first,first+64);
}
function mapFor(groups:ChapterGroup[],titles?:string[]){
  const count=Math.min(groups.length,80),entries:Array<{chapter:number;title:string}>=[];
  const entryBudget=count?Math.floor((questionEvidenceLimits.mapCharacters-2)/count)-1:0;
  for(let index=0;index<count;index++){
    const group=groups[count===1?0:Math.round(index*(groups.length-1)/(count-1))];
    const title=(titles?.[group.chapter]||`章节 ${group.chapter+1}`).trim();
    const entry={chapter:group.chapter+1,title:title.slice(0,safeEnd(title,Math.min(title.length,80)))};
    while(JSON.stringify(entry).length>entryBudget&&entry.title.length)entry.title=entry.title.slice(0,safeEnd(entry.title,entry.title.length-1));
    entries.push(entry);
  }
  return entries;
}

/** Local evidence selection only: no model call and no claim to have read the
 * full book. A bounded, coherent cross-book sample supports the first answer. */
export function selectQuestionEvidence(input:QuestionEvidenceSelection){
  const all=input.passages.filter(p=>p.text.trim()&&p.end-p.start===p.text.length),allGroups=makeGroups(all);
  const eligible=allGroups.filter(group=>{
    if(input.kind==='focused')return true;
    if(synopsisTitle.test((input.chapterTitles?.[group.chapter]||'').trim()))return true;
    if(input.chapterKinds?.[group.chapter]==='information'||input.chapterKinds?.[group.chapter]==='heading')return false;
    const title=input.chapterTitles?.[group.chapter]||'';
    if(frontMatter.test(title.trim()))return false;
    const text=group.parts.map(p=>p.text).join(' ');
    if(group.chapter<12&&text.length<8000&&/^(?:\s*copyright\b|\s*©\s*\d{4})/i.test(text))return false;
    if(text.length<220&&title&&text.trim().toLowerCase()===title.trim().toLowerCase()&&!/[.!?。！？]/.test(text))return false;
    return true;
  });
  // An information-only booklet remains usable; never manufacture new text.
  const groups=eligible.length?eligible:allGroups,byChapter=new Map(groups.map(group=>[group.chapter,group]));
  const allowed=new Map<string,QuestionPassage[]>();for(const group of groups)for(const source of group.parts){const key=sourceKey(source),parts=allowed.get(key)||[];parts.push(source);allowed.set(key,parts);}
  const selected:QuestionPassage[]=[];let characters=0,tokens=0;
  const add=(sources:QuestionPassage[])=>{
    for(const source of sources){
      // Clip every candidate against the allowed original, including preferred
      // cache snippets. Neither stale caches nor initial retrieval widen scope.
      for(const original of allowed.get(sourceKey(source))||[]){
        const start=Math.max(source.start,original.start),end=Math.min(source.end,original.end);if(end<=start)continue;
        const canonical=slice(original,start-original.start,end-original.start);if(!canonical)continue;
        if(source.text.slice(start-source.start,end-source.start)!==canonical.text)continue;
        let ranges:Array<[number,number]>=[[canonical.start,canonical.end]];
        for(const prior of selected.filter(p=>sourceKey(p)===sourceKey(canonical)))ranges=ranges.flatMap(([from,to])=>prior.end<=from||prior.start>=to?[[from,to] as [number,number]]:([[from,Math.min(to,prior.start)],[Math.max(from,prior.end),to]] as Array<[number,number]>).filter(([a,b])=>b>a));
        for(const [from,to] of ranges){
          const part=slice(original,from-original.start,to-original.start);if(!part)continue;
          const cost=estimateQuestionTokens(part.text)+20;
          if(selected.length>=questionEvidenceLimits.sources||characters+part.text.length>questionEvidenceLimits.characters||tokens+cost>questionEvidenceLimits.estimatedTokens)continue;
          selected.push(part);characters+=part.text.length;tokens+=cost;
        }
      }
    }
  };
  const around=(source:QuestionPassage,length=1600)=>{
    const group=byChapter.get(source.chapter);if(!group)return [];
    const at=group.parts.findIndex(part=>part.paragraph===source.paragraph&&part.start<=source.start&&part.end>source.start);
    return at<0?[]:windowAt(group,group.starts[at]+source.start-group.parts[at].start+Math.min(source.text.length/2,600),length);
  };
  const terms=queryTerms(input.question);
  const hits=groups.flatMap(group=>group.parts.map((source,index)=>{
    const text=source.text.toLocaleLowerCase();const matched=terms.filter(term=>text.includes(term));
    return {source,score:matched.reduce((score,term)=>score+Math.min(8,term.length),0),at:matched.length?Math.min(...matched.map(term=>text.indexOf(term))):0,index};
  })).filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score||order(a.source,b.source));
  const hitWindows=()=>{for(const hit of hits.slice(0,5)){const focused=slice(hit.source,hit.at,Math.min(hit.source.text.length,hit.at+350));if(focused)add(around(focused));}};
  if(groups.length){
    // Reserve both real opening and ending before the rest of the budget.
    const synopsis=groups.find(group=>synopsisTitle.test((input.chapterTitles?.[group.chapter]||'').trim()));
    if(synopsis&&input.kind==='overview')add(windowAt(synopsis,0,1600));
    const opening=groups.find(group=>group!==synopsis)||groups[0];
    const ending=[...groups].reverse().find(group=>group!==synopsis)||groups.at(-1)!;
    add(windowAt(opening,0,input.kind==='overview'?2400:900));
    add(windowAt(ending,ending.length,input.kind==='focused'?900:1600));
  }
  if(input.kind==='focused'){
    const pref=input.preferredSources||[];
    const byCh=new Map<number,QuestionPassage[]>();
    for(const source of pref){
      const list=byCh.get(source.chapter)??[];
      if(!list.some(existing=>existing.paragraph===source.paragraph&&existing.start===source.start))list.push(source);
      byCh.set(source.chapter,list);
    }
    const diversePref:QuestionPassage[]=[];
    for(let round=0;diversePref.length<16;round++){
      let addedInRound=false;
      for(const list of byCh.values())if(round<list.length){diversePref.push(list[round]);addedInRound=true;if(diversePref.length>=16)break;}
      if(!addedInRound)break;
    }
    const windowLen=diversePref.length>8?1100:1600;
    for(const source of diversePref)add(around(source,windowLen));
    hitWindows();
    for(const source of input.initialSources.slice(0,10))add(around(source));
  }
  if(input.kind!=='focused'){
    for(const source of (input.preferredSources||[]).slice(0,6))add(around(source));
    if(input.kind==='synthesis')hitWindows();
  }
  const length=groups.reduce((sum,group)=>sum+group.length,0);
  for(const fraction of [.5,.25,.75,.125,.875,.375,.625,.0625,.9375,.1875,.8125]){
    let offset=length*fraction;
    for(const group of groups){if(offset<=group.length){add(windowAt(group,offset));break;}offset-=group.length;}
  }
  if(input.kind==='overview')hitWindows();
  return {sources:selected.sort(order),chapterMap:mapFor(groups,input.chapterTitles),availableChapters:groups.length};
}
