import type {ReaderBook} from '../sample-book';
import {bookLayout} from '../book-content';
import {indexTokens,type Boundary} from './retrieval-core';
import type {LexicalEntry,LocalIndexSource,LocalIndexSpan} from './book-local-index-types';

export const LOCAL_INDEX_FORMAT='local-book-index-v1';
export const LEXICAL_SHARD_SIZE=128;
export const VECTOR_PARAGRAPH_BATCH=24;
export const EMBEDDING_DIMENSIONS=384;
export type RankedLocalSource={span:LocalIndexSpan;score:number};
export const localSpanId=(span:LocalIndexSpan)=>`${span.chapter}:${span.paragraph}:${span.start}:${span.end}`;
const paragraphId=(span:LocalIndexSpan)=>`${span.chapter}:${span.paragraph}`;
export function safeTextOffset(text:string,at:number){
  at=Math.max(0,Math.min(text.length,at));
  return at>0&&at<text.length&&/[\uD800-\uDBFF]/.test(text[at-1])&&/[\uDC00-\uDFFF]/.test(text[at])?at-1:at;
}
export function* lexicalSpans(book:ReaderBook):Generator<LocalIndexSpan & {information:boolean}>{
  const kinds=bookLayout(book).kinds;
  for(let chapter=0;chapter<book.chapters.length;chapter++){
    const paragraphs=book.chapters[chapter].paragraphs;
    for(let paragraph=0;paragraph<paragraphs.length;paragraph++){
      const text=paragraphs[paragraph];
      for(let start=0;start<text.length;){
        let end=safeTextOffset(text,Math.min(text.length,start+1400));
        if(end<text.length){
          const part=text.slice(start,end),stop=Math.max(part.lastIndexOf('。'),part.lastIndexOf('！'),part.lastIndexOf('？'),part.lastIndexOf('. '),part.lastIndexOf('! '),part.lastIndexOf('? '),part.lastIndexOf('\n'));
          if(stop>650)end=safeTextOffset(text,start+stop+1);
        }
        if(end<=start)end=Math.min(text.length,start+2);
        if(text.slice(start,end).trim())yield {chapter,paragraph,start,end,information:kinds[chapter]==='information'};
        if(end===text.length)break;
        start=Math.max(start+1,safeTextOffset(text,end-120));
      }
    }
  }
}
export function localIndexTerms(text:string){
  const counts=new Map<string,number>();
  for(const term of indexTokens(text))if(term.length<=64)counts.set(term,(counts.get(term)||0)+1);
  return [...counts];
}
export function lexicalEntry(book:ReaderBook,span:LocalIndexSpan & {information:boolean}):LexicalEntry{
  const text=book.chapters[span.chapter].paragraphs[span.paragraph].slice(span.start,span.end),terms=localIndexTerms(text);
  return {...span,terms,length:terms.reduce((sum,[,count])=>sum+count,0)};
}
export function originalSource(book:ReaderBook,span:LocalIndexSpan,boundary?:Boundary,requireWhole=false):LocalIndexSource|undefined{
  const {chapter,paragraph,start}=span;let end=span.end;
  if(![chapter,paragraph,start,end].every(n=>Number.isSafeInteger(n)&&n>=0)||end<=start)return;
  const original=book.chapters[chapter]?.paragraphs[paragraph];
  if(typeof original!=='string'||end>original.length||safeTextOffset(original,start)!==start||safeTextOffset(original,end)!==end)return;
  if(boundary){
    if(chapter>boundary.chapter||chapter===boundary.chapter&&paragraph>boundary.paragraph)return;
    if(chapter===boundary.chapter&&paragraph===boundary.paragraph){
      if(requireWhole&&end>boundary.offset)return;
      end=safeTextOffset(original,Math.min(end,boundary.offset));
    }
  }
  if(end<=start)return;
  const text=original.slice(start,end);return text.trim()?{chapter,paragraph,start,end,text}:undefined;
}
export function rankLocalKeywords(book:ReaderBook,entries:LexicalEntry[],question:string,boundary?:Boundary):RankedLocalSource[]{
  const wanted=[...new Set(indexTokens(question.slice(0,6000)))].filter(t=>t.length<=64).slice(0,120);
  if(!wanted.length)return [];
  const wantedSet=new Set(wanted),frequency=new Map<string,number>();
  let totalLength=0;
  const documents=entries.flatMap(entry=>{
    const source=originalSource(book,entry,boundary);if(!source)return [];
    const terms=source.end===entry.end?entry.terms:localIndexTerms(source.text);
    const length=source.end===entry.end?entry.length:terms.reduce((sum,[,count])=>sum+count,0);
    totalLength+=Math.max(1,length);
    const matches=terms.filter(([term])=>wantedSet.has(term));
    for(const [term]of matches)frequency.set(term,(frequency.get(term)||0)+1);
    return [{source,length:Math.max(1,length),matches,information:entry.information}];
  });
  const average=totalLength/Math.max(1,documents.length);
  return documents.map(doc=>({span:doc.source,score:doc.matches.reduce((sum,[term,tf])=>sum+Math.log(1+(documents.length-(frequency.get(term)||0)+.5)/((frequency.get(term)||0)+.5))*(tf*2.2)/(tf+1.2*(.25+.75*doc.length/average)),0)*(doc.information ? .7 : 1)}))
    .filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score).slice(0,80);
}
export function normalizedVector(vector:readonly number[],dimensions=EMBEDDING_DIMENSIONS){
  if(vector.length!==dimensions||vector.some(value=>!Number.isFinite(value)))throw new Error('本地模型返回了无效向量。');
  const norm=Math.sqrt(vector.reduce((sum,value)=>sum+value*value,0));
  if(!Number.isFinite(norm)||norm<1e-8)throw new Error('本地模型返回了空向量。');
  return vector.map(value=>value/norm);
}
export function rankLocalVectors(book:ReaderBook,spans:LocalIndexSpan[],vectors:ArrayBuffer,query:readonly number[],boundary?:Boundary,chapter?:number):RankedLocalSource[]{
  if(query.length!==EMBEDDING_DIMENSIONS||vectors.byteLength!==spans.length*EMBEDDING_DIMENSIONS*4)return [];
  const values=new Float32Array(vectors),ranked:RankedLocalSource[]=[];
  for(let index=0;index<spans.length;index++){
    if(chapter!==undefined&&spans[index].chapter!==chapter)continue;
    // A partial crop cannot make a vector safe: the original encoding may
    // already contain unread text. Only complete permitted spans are scored.
    const source=originalSource(book,spans[index],boundary,true);if(!source)continue;
    let score=0;for(let d=0;d<EMBEDDING_DIMENSIONS;d++)score+=query[d]*values[index*EMBEDDING_DIMENSIONS+d];
    if(Number.isFinite(score))ranked.push({span:source,score});
  }
  return ranked.sort((a,b)=>b.score-a.score).slice(0,40);
}
export function mergeLocalEvidence(book:ReaderBook,keyword:RankedLocalSource[],semantic:RankedLocalSource[],options:{boundary?:Boundary;anchor?:Boundary;maxCharacters?:number;boosted?:RankedLocalSource[]}={}):LocalIndexSource[]{
  const candidates=new Map<string,{score:number;spans:LocalIndexSpan[]}>();
  for(const [listIndex,list] of [keyword,semantic,...(options.boosted?.length?[options.boosted]:[])].entries()){
    const seen=new Set<string>(),weight=listIndex===2?1.6:1;let rank=0;
    for(const hit of list){
      const id=paragraphId(hit.span),entry=candidates.get(id)??{score:0,spans:[]};
      if(!entry.spans.some(span=>localSpanId(span)===localSpanId(hit.span))&&entry.spans.length<3)entry.spans.push(hit.span);
      if(!seen.has(id)){seen.add(id);entry.score+=weight/(60+ ++rank);}
      candidates.set(id,entry);if(rank>=24)break;
    }
  }
  const selected=[...candidates.values()].sort((a,b)=>b.score-a.score).slice(0,12);
  const seeds=selected.flatMap(entry=>entry.spans.slice(0,2)),ranges=new Map<string,LocalIndexSpan[]>();
  let remaining=options.maxCharacters??24000;
  const add=(span:LocalIndexSpan)=>{
    const source=originalSource(book,span,options.boundary);if(!source)return;
    const id=paragraphId(source),existing=ranges.get(id)??[];
    if(existing.some(range=>range.start<=source.start&&range.end>=source.end))return;
    if(source.text.length>remaining)return;
    existing.push(source);ranges.set(id,existing);remaining-=source.text.length;
  };
  // Preserve the actual matching window before spending the budget on context.
  for(const seed of seeds)add(seed);
  for(const seed of seeds){
    const text=book.chapters[seed.chapter].paragraphs[seed.paragraph];
    add({...seed,start:safeTextOffset(text,Math.max(0,seed.start-240)),end:safeTextOffset(text,Math.min(text.length,seed.end+240))});
    for(const delta of [-1,1]){
      const paragraph=seed.paragraph+delta,neighbor=book.chapters[seed.chapter].paragraphs[paragraph];
      if(typeof neighbor!=='string')continue;
      const start=delta<0?safeTextOffset(neighbor,Math.max(0,neighbor.length-1600)):0;
      add({chapter:seed.chapter,paragraph,start,end:safeTextOffset(neighbor,Math.min(neighbor.length,start+1600))});
    }
  }
  if(!ranges.size){
    const anchor=options.anchor??options.boundary;
    if(anchor){const text=book.chapters[anchor.chapter]?.paragraphs[anchor.paragraph];if(text){const start=safeTextOffset(text,Math.max(0,anchor.offset-1200));add({chapter:anchor.chapter,paragraph:anchor.paragraph,start,end:safeTextOffset(text,Math.min(text.length,start+1800))});}}
  }
  const result:LocalIndexSource[]=[];
  for(const group of ranges.values()){
    group.sort((a,b)=>a.start-b.start);const merged:LocalIndexSpan[]=[];
    for(const span of group){const previous=merged.at(-1);if(previous&&span.start<=previous.end)previous.end=Math.max(previous.end,span.end);else merged.push({...span});}
    for(const span of merged){const source=originalSource(book,span,options.boundary);if(source)result.push(source);}
  }
  // Preserve fusion priority for the caller's bounded preferred-source list.
  // The final reading evidence selector restores document order after choosing
  // its sources; sorting here would discard later, stronger semantic matches.
  return result;
}
