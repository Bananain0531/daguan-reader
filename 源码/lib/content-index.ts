import type {ReaderBook} from './sample-book';
import {contentParagraphs} from './book-content';
import type {ReadingCutoff} from './analysis-types';

export type SourceParagraph={chapter:number;paragraph:number;text:string;start?:number;end?:number};
export type ContentBlock={id:string;parts:SourceParagraph[]};
export type ContentIndex={version:2;bookId:string;fingerprint:string;blocks:ContentBlock[]};
export function sourceId(p:ReadingCutoff&{start?:number;end?:number}){return `c${p.chapter+1}p${p.paragraph+1}`+(p.start!==undefined&&p.end!==undefined?`s${p.start}e${p.end}`:'');}
export async function hashContent(value:unknown){const bytes=new TextEncoder().encode(JSON.stringify(value));const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');}
export function beforeOrAt(point:ReadingCutoff,cutoff:ReadingCutoff){return point.chapter<cutoff.chapter||(point.chapter===cutoff.chapter&&point.paragraph<=cutoff.paragraph);}
// Natural paragraph boundaries are retained. An exceptionally long paragraph
// is split at a sentence/word boundary, keeping its original paragraph ID.
function pieces(p:SourceParagraph,limit:number){const result:SourceParagraph[]=[];let text=p.text;while(text.length>limit){const candidate=text.slice(0,limit),sentence=Math.max(candidate.lastIndexOf('. '),candidate.lastIndexOf('! '),candidate.lastIndexOf('? '));const end=sentence>limit/2?sentence+1:Math.max(candidate.lastIndexOf(' '),Math.floor(limit/2));result.push({...p,text:text.slice(0,end)});text=text.slice(end);}if(text.trim())result.push({...p,text});return result;}
export function segmentParagraphs(paragraphs:SourceParagraph[],limit=2600):ContentBlock[]{
  const blocks:ContentBlock[]=[];let parts:SourceParagraph[]=[],size=0,chapter=-1;
  function flush(){if(parts.length){blocks.push({id:`${sourceId(parts[0])}-${blocks.length}`,parts});parts=[];size=0;}}
  for(const p of paragraphs)for(const part of pieces(p,limit)){
    if(part.chapter!==chapter||size+part.text.length>limit)flush();chapter=part.chapter;parts.push(part);size+=part.text.length;
  }
  flush();return blocks;
}
export async function buildContentIndex(book:ReaderBook):Promise<ContentIndex>{return {version:2,bookId:book.id,fingerprint:await hashContent({version:2,paragraphs:contentParagraphs(book)}),blocks:segmentParagraphs(contentParagraphs(book))};}
export function eligibleBlocks(index:ContentIndex,cutoff:ReadingCutoff):ContentBlock[]{
  // Filter before scoring, query expansion and embedding. Crossing blocks are
  // cropped so even their score and vector cannot depend on unread prose.
  return index.blocks.map(block=>({...block,parts:block.parts.filter(p=>beforeOrAt(p,cutoff))})).filter(block=>block.parts.length);
}
const stop=new Set('a an the this that these those he she it they his her their we you i me my our us him them and or but as if then than so to of in on at for from with by is are was were be been being do does did have has had will would shall should can could may might must not no yes what why how who where when which again very just also'.split(' '));
export function terms(text:string){return (text.toLowerCase().match(/[a-z][a-z'’-]{1,40}/g)||[]).filter(word=>!stop.has(word)).map(word=>word.replace(/(?:'s|’s)$/,'').replace(/ies$/,'y').replace(/(\w{3,})s$/,'$1'));}
export type RankedBlock={block:ContentBlock;score:number};
export function keywordRanking(blocks:ContentBlock[],query:string):RankedBlock[]{
  const wanted=[...new Set(terms(query))].slice(0,40);if(!wanted.length)return [];
  const documents=blocks.map(block=>{const list=terms(block.parts.map(p=>p.text).join('\n')),counts=new Map<string,number>();for(const word of list)counts.set(word,(counts.get(word)||0)+1);return {block,counts,length:Math.max(1,list.length)};});
  const average=documents.reduce((n,d)=>n+d.length,0)/Math.max(1,documents.length),frequency=new Map(wanted.map(word=>[word,documents.filter(d=>d.counts.has(word)).length]));
  return documents.map(d=>({block:d.block,score:wanted.reduce((n,word)=>{const count=d.counts.get(word)||0,df=frequency.get(word)||0;return n+Math.log(1+(documents.length-df+.5)/(df+.5))*(count*2.2)/(count+1.2*(.25+.75*d.length/average));},0)})).filter(d=>d.score>0).sort((a,b)=>b.score-a.score);
}
export function cosine(a:number[],b:number[]){if(a.length!==b.length||!a.length)return 0;let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]**2;bb+=b[i]**2;}return aa&&bb?dot/Math.sqrt(aa*bb):0;}
export function combineRankings(keyword:RankedBlock[],semantic:RankedBlock[]):RankedBlock[]{const ranks=new Map<string,RankedBlock>();for(const list of [keyword,semantic])list.forEach((entry,i)=>{const previous=ranks.get(entry.block.id);ranks.set(entry.block.id,{block:entry.block,score:(previous?.score||0)+1/(60+i+1)});});return [...ranks.values()].sort((a,b)=>b.score-a.score);}
