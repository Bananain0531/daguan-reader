import type {Favorite} from './favorite-types';
import type {TextAnchor} from './analysis-types';

export type WordContext={text:string;highlight?:{start:number;end:number}};
const contextFormat='leafread-word-context-v1';
const abbreviation=/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|etc|e\.g|i\.e)\.$/i;
function sentenceRanges(text:string){
  const pieces=typeof Intl.Segmenter==='function'
    ?Array.from(new Intl.Segmenter('en',{granularity:'sentence'}).segment(text),part=>({start:part.index,end:part.index+part.segment.length}))
    :Array.from(text.matchAll(/[\s\S]+?(?:[.!?]+["'”’)]*(?:\s+|$)|$)/g),part=>({start:part.index,end:part.index+part[0].length}));
  const ranges:{start:number;end:number}[]=[];
  for(const piece of pieces){
    const previous=ranges.at(-1),before=previous?text.slice(previous.start,previous.end).trim():'';
    const after=text.slice(piece.start,piece.end).trim();
    // Keep honorifics and dialogue attribution attached to their sentence.
    if(previous&&(abbreviation.test(before)||(/[.!?]["”’']$/.test(before)&&/^(?:he|she|they|i|we)\s+(?:asked|said|replied|whispered|shouted|answered)\b/i.test(after))))previous.end=piece.end;
    else ranges.push({...piece});
  }
  return ranges;
}
export function wordSentenceContext(paragraph:string,offset:number,length:number):WordContext{
  if(offset<0||length<1||offset+length>paragraph.length)return {text:''};
  const range=sentenceRanges(paragraph).find(range=>range.start<=offset&&range.end>=offset+length)||{start:0,end:paragraph.length};
  const raw=paragraph.slice(range.start,range.end),leading=raw.length-raw.trimStart().length;
  let text=raw.trim(),start=offset-range.start-leading;
  // A very long unpunctuated PDF sentence remains an excerpt of that sentence.
  if(text.length>2000){const from=Math.max(0,start-500),to=Math.min(text.length,Math.max(from+2000,start+length));const prefix=from?'…':'';text=prefix+text.slice(from,to)+(to<text.length?'…':'');start=start-from+prefix.length;}
  return {text,highlight:{start,end:start+length}};
}
export function encodeWordContext(paragraph:string,offset:number,length:number){
  const value=wordSentenceContext(paragraph,offset,length);
  return JSON.stringify({format:contextFormat,...value});
}
export function decodeWordContext(stored:string,word:string,anchor:TextAnchor|null):WordContext{
  if(!stored)return {text:''};
  if(stored.startsWith('{')){
    try{
      const value=JSON.parse(stored) as {format?:unknown;text?:unknown;highlight?:{start?:unknown;end?:unknown}};
      if(value.format===contextFormat&&typeof value.text==='string'){
        const h=value.highlight;
        if(h&&typeof h.start==='number'&&typeof h.end==='number'&&Number.isInteger(h.start)&&Number.isInteger(h.end)&&h.start>=0&&h.end<=value.text.length&&h.end>h.start&&value.text.slice(h.start,h.end).toLowerCase()===word.toLowerCase())return {text:value.text,highlight:{start:h.start,end:h.end}};
        return {text:value.text};
      }
    }catch{/* Legacy contexts are plain source text. */}
  }
  // Earlier versions saved a 2,000-character paragraph window starting up to
  // 500 characters before the selection. Recover its exact occurrence first.
  const expected=anchor?Math.min(anchor.start.offset,500):0;
  let offset=stored.slice(expected,expected+word.length).toLowerCase()===word.toLowerCase()?expected:-1;
  if(offset<0){const matches=Array.from(stored.matchAll(/[A-Za-z]+(?:['’\-][A-Za-z]+)*/g)).filter(m=>m[0].toLowerCase()===word.toLowerCase());matches.sort((a,b)=>Math.abs(a.index-expected)-Math.abs(b.index-expected));offset=matches[0]?.index??-1;}
  return offset>=0?wordSentenceContext(stored,offset,word.length):{text:''};
}
export function groupFavoritesByBook(items:Favorite[]){
  const grouped=new Map<string,{bookId:string;title:string;available:boolean;items:Favorite[];words:number;sentences:number;lastSaved:number}>();
  for(const item of items){let group=grouped.get(item.bookId);if(!group){group={bookId:item.bookId,title:item.bookTitle,available:false,items:[],words:0,sentences:0,lastSaved:0};grouped.set(item.bookId,group);}group.items.push(item);group.available ||= item.available;group.lastSaved=Math.max(group.lastSaved,item.createdAt);if(item.kind==='word')group.words++;else group.sentences++;}
  const groups=Array.from(grouped.values()).sort((a,b)=>b.lastSaved-a.lastSaved||a.bookId.localeCompare(b.bookId));
  for(const group of groups)group.items.sort((a,b)=>b.createdAt-a.createdAt||a.id.localeCompare(b.id));
  return groups;
}
