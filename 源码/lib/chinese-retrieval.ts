import type {ReaderBook} from './sample-book';
import {AnalysisError} from './analysis-material';
import {compareChinesePosition,validateChinesePosition,validateChineseRange,chineseContentRevision,ChineseValidationError} from './chinese-types';
import type {ChinesePosition} from './chinese-types';
import type {ChineseAnalysisRequest,ChineseCitation} from './chinese-analysis-types';

export const chineseTokenizerVersion='zh-segmenter-bigram-1';
export const chineseSourceBudgetBytes=36000;
export const utf8Length=(text:string)=>new TextEncoder().encode(text).byteLength;
/** JS and DOM positions remain UTF-16. Normalization is retrieval-only. */
export function chineseTerms(text:string):string[]{
  const normalized=text.normalize('NFKC').toLocaleLowerCase('zh-CN'),words=new Set<string>();
  for(const word of normalized.match(/[a-z][a-z0-9'-]*|\d+(?:\.\d+)?/g)||[])if(word.length>1)words.add(word);
  if(typeof Intl.Segmenter==='function')for(const part of new Intl.Segmenter('zh-CN',{granularity:'word'}).segment(normalized))if(part.isWordLike&&/\p{Script=Han}/u.test(part.segment)&&part.segment.length>1)words.add(part.segment);
  for(const match of normalized.matchAll(/\p{Script=Han}+/gu)){
    const chars=Array.from(match[0]);
    if(chars.length===1)words.add(chars[0]);
    for(let i=0;i<chars.length-1;i++)words.add(chars[i]+chars[i+1]);
    if(chars.length<=12)words.add(match[0]);
  }
  return [...words];
}
export function utf8Prefix(text:string,maximum:number):string{
  if(maximum<=0)return '';
  if(utf8Length(text)<=maximum)return text;
  let low=0,high=text.length;
  while(low<high){const mid=Math.ceil((low+high)/2);if(utf8Length(text.slice(0,mid))<=maximum)low=mid;else high=mid-1;}
  if(low<text.length&&/[\uD800-\uDBFF]/.test(text[low-1]||''))low--;
  return text.slice(0,low);
}
export type ChineseMaterial={sources:ChineseCitation[];boundary:ChinesePosition;scope:string;scopeKey:string;contentRevision:string;complete:boolean;selection?:ChineseAnalysisRequest['selection']};
async function hash(value:unknown){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export {hash as chineseAnalysisHash};
export function sourceId(chapter:number,paragraph:number,start:number,end:number){return `c${chapter}-p${paragraph}-s${start}-e${end}`;}
export function boundedChineseSources(book:ReaderBook,boundary:ChinesePosition):ChineseCitation[]{
  const sources:ChineseCitation[]=[];
  for(let chapter=0;chapter<=boundary.chapter;chapter++)for(let paragraph=0;paragraph<book.chapters[chapter].paragraphs.length;paragraph++){
    if(chapter===boundary.chapter&&paragraph>boundary.paragraph)break;
    const original=book.chapters[chapter].paragraphs[paragraph],allowed=chapter===boundary.chapter&&paragraph===boundary.paragraph?original.slice(0,boundary.offset):original;
    for(let start=0;start<allowed.length;){
      const text=utf8Prefix(allowed.slice(start),2400),end=start+text.length;if(!text)break;
      if(text.trim())sources.push({id:sourceId(chapter,paragraph,start,end),chapter,paragraph,start,end,text,chapterTitle:book.chapters[chapter].title});
      start=end;
    }
  }
  return sources;
}
function bookEnd(book:ReaderBook):ChinesePosition{const chapter=book.chapters.length-1,paragraph=Math.max(0,book.chapters[chapter].paragraphs.length-1);return {chapter,paragraph,offset:book.chapters[chapter].paragraphs[paragraph]?.length||0};}
export async function prepareChineseMaterial(book:ReaderBook,request:ChineseAnalysisRequest):Promise<ChineseMaterial>{
  try{validateChinesePosition(book,request.position);if(request.selection)validateChineseRange(book,request.selection);}
  catch(error){if(error instanceof ChineseValidationError)throw new AnalysisError(error.message,error.status);throw error;}
  const revision=await chineseContentRevision(book);
  if(request.contentRevision&&request.contentRevision!==revision)throw new AnalysisError('书籍内容已更新，请重新打开后再解读。',409);
  const position=request.action==='explain'?request.selection!.end:request.position;
  let boundary=position;
  if(request.scope==='book')boundary=bookEnd(book);
  if(request.scope==='chapter'){const chapter=position.chapter,paragraph=Math.max(0,book.chapters[chapter].paragraphs.length-1);boundary={chapter,paragraph,offset:book.chapters[chapter].paragraphs[paragraph]?.length||0};}
  // The boundary is applied before chunking, tokenization, scoring or summaries.
  const sources=boundedChineseSources(book,boundary);
  if(!sources.length)throw new AnalysisError('当前范围还没有可分析的正文，请继续阅读后再试。');
  // The revision and source boundary are encoded so later read positions may
  // safely retain earlier turns; a previous wider scope is always discarded.
  const scopeKey=`zh1:${revision}:${boundary.chapter}:${boundary.paragraph}:${boundary.offset}`;
  const scope=request.scope==='book'?'全书原文':request.scope==='chapter'?`截至整章 · ${book.chapters[boundary.chapter].title}（含本章后文）`:`读到这里 · ${book.chapters[boundary.chapter].title}`;
  return {sources,boundary,scope,scopeKey,contentRevision:revision,complete:true,...(request.selection?{selection:request.selection}:{})};
}
export function chineseHistoryWithinScope(scopeKey:string,material:Pick<ChineseMaterial,'contentRevision'|'boundary'>):boolean{
  const match=/^zh1:(sha256-[a-f0-9]{64}):(\d+):(\d+):(\d+)$/.exec(scopeKey);
  if(!match||match[1]!==material.contentRevision)return false;
  const boundary={chapter:Number(match[2]),paragraph:Number(match[3]),offset:Number(match[4])};
  return Object.values(boundary).every(Number.isSafeInteger)&&compareChinesePosition(boundary,material.boundary)<=0;
}
function sourcePosition(source:ChineseCitation):ChinesePosition{return {chapter:source.chapter,paragraph:source.paragraph,offset:source.start};}
export function retrieveChineseSources(material:ChineseMaterial,request:ChineseAnalysisRequest,budget=chineseSourceBudgetBytes):ChineseMaterial{
  if(request.action==='summarize')return material;
  const all=material.sources,selection=request.selection;
  const current=chineseTerms(request.action==='explain'?selection!.text:request.question||'').slice(0,160);
  // Only a history produced under this exact range may inform retrieval.
  const history=request.history.filter(turn=>chineseHistoryWithinScope(turn.scopeKey,material)).slice(-3);
  const previous=chineseTerms(history.map(turn=>turn.question).join(' ')).slice(0,100);
  const wanted=[...new Set([...current,...previous])],frequencies=new Map<string,number>();
  const normalized=all.map(source=>source.text.normalize('NFKC').toLocaleLowerCase('zh-CN'));
  for(const term of wanted)frequencies.set(term,normalized.reduce((sum,text)=>sum+Number(text.includes(term)),0));
  const near=(source:ChineseCitation)=>selection&&source.chapter===selection.start.chapter&&source.paragraph>=Math.max(0,selection.start.paragraph-2)&&source.paragraph<=selection.end.paragraph;
  const selected=(source:ChineseCitation)=>selection&&compareChinesePosition(sourcePosition(source),selection.end)<0&&compareChinesePosition({chapter:source.chapter,paragraph:source.paragraph,offset:source.end},selection.start)>0;
  const score=(index:number)=>current.reduce((sum,term)=>sum+(normalized[index].includes(term)?4*Math.log(1+all.length/(1+(frequencies.get(term)||0))):0),0)+previous.reduce((sum,term)=>sum+(normalized[index].includes(term)?Math.log(1+all.length/(1+(frequencies.get(term)||0))):0),0);
  const ranked=all.map((source,index)=>({source,index,score:score(index),selected:Boolean(selected(source)),near:Boolean(near(source))})).sort((a,b)=>Number(b.selected)-Number(a.selected)||Number(b.near)-Number(a.near)||b.score-a.score||a.index-b.index);
  const chosen:ChineseCitation[]=[];let remaining=budget;
  for(const candidate of ranked){if(remaining<60)break;const text=utf8Prefix(candidate.source.text,remaining);if(!text)continue;const end=candidate.source.start+text.length;chosen.push({...candidate.source,id:sourceId(candidate.source.chapter,candidate.source.paragraph,candidate.source.start,end),text,end});remaining-=utf8Length(text);}
  chosen.sort((a,b)=>a.chapter-b.chapter||a.paragraph-b.paragraph||a.start-b.start);
  return {...material,sources:chosen,complete:chosen.length===all.length&&chosen.every((s,i)=>s.text===all[i].text)};
}
