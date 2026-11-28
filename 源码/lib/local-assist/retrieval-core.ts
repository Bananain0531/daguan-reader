import type {SourceParagraph} from '../content-index';
import {terms} from '../content-index';
import {backgroundQueryTerms} from './reading-background-clues';
export type Boundary={chapter:number;paragraph:number;offset:number};
export const maxReadingSources=300;
export type LocalRetrievalIndex={paragraphs:SourceParagraph[];postings:Map<string,Map<number,number>>;lengths:number[]};
const concepts:Array<[RegExp,string[]]>=[
 [/超市|杂货|购物|采购|结账|买东西|商店|grocery|supermarket|shopping|checkout|store/i,['grocery','supermarket','shopping','checkout','cart','aisle','store','market','purchase','buy','bought']],
 [/想起|记起|忘|提醒|约定|记得|remember|forgot|remind|appointment/i,['remember','remembered','realize','realized','forgot','forgotten','remind','reminded','appointment','meeting','promise','想起','忘记','记起','提醒','约定']],
 [/匆忙|赶|着急|迟到|突然|悠闲|急忙|hurr|rush|late/i,['hurried','hurry','rushed','rush','late','suddenly','relaxed','leisurely','calm','time']],
 [/为什么|原因|动机|因为|why|because|reason/i,['because','reason','therefore','since','realized','remembered','noticed']],
 [/读书|俱乐部|聚会|club|meeting/i,['book','club','meeting','meet','gathering']],
 [/医院|医生|病|治疗|hospital|doctor/i,['hospital','doctor','patient','ill','treatment']],
 [/车|开车|驾驶|停车|drive|car|park/i,['car','driving','drove','drive','parked','parking']],
 [/信件|信封|邮|letter|envelope/i,['letter','envelope','mail','postcard']],
 [/电话|消息|手机|call|phone|message/i,['call','called','phone','message','text','rang']],
 [/学校|课堂|老师|school|teacher/i,['school','class','teacher','lesson','student','学校','老师','课堂','上课','课']],
 [/钥匙|房间|房子|key|room|house/i,['key','room','house','door','home']],
 [/人物|关系|兄弟|父亲|母亲|家人|brother|father|mother/i,['brother','sister','father','mother','family','friend','relationship']],
 [/时间|何时|什么时候|之前|前面|过去|when|before|earlier/i,['before','earlier','after','when','then','morning','evening','yesterday']],
 [/方法|实验|设计|流程/i,['method','methods','experiment','design','protocol']],
 [/结果|发现|结论/i,['result','results','finding','conclusion','discussion']]
];
function eventQueryTerms(question:string){return concepts.filter(([test])=>test.test(question)).map(([,words])=>words);}
export function questionConcepts(question:string){return [...eventQueryTerms(question),...backgroundQueryTerms(question)];}
export function indexTokens(text:string){const english=terms(text);const chinese=text.match(/[\u3400-\u9fff]+/g)||[];return [...english,...chinese.flatMap(word=>{const result:string[]=[];for(let i=0;i<word.length-1;i++)result.push(word.slice(i,i+2));return result;})];}
export function createLocalIndex(paragraphs:SourceParagraph[]):LocalRetrievalIndex{
 const postings=new Map<string,Map<number,number>>(),lengths:number[]=[];
 paragraphs.forEach((p,i)=>{const words=indexTokens(p.text);lengths.push(words.length);for(const word of words){let found=postings.get(word);if(!found){found=new Map();postings.set(word,found);}found.set(i,(found.get(i)||0)+1);}});
 return {paragraphs,postings,lengths};
}
export function eligibleParagraph(p:SourceParagraph,boundary?:Boundary){if(!boundary)return p;const earlier=p.chapter<boundary.chapter||p.chapter===boundary.chapter&&p.paragraph<boundary.paragraph;if(earlier)return p;if(p.chapter===boundary.chapter&&p.paragraph===boundary.paragraph){const text=p.text.slice(0,boundary.offset);return text.trim()?{...p,text}:null;}return null;}
export function estimateTokens(text:string){const c=(text.match(/[\u3400-\u9fff]/g)||[]).length;return Math.ceil(c*.6+(text.length-c)*.3);}
export function retrieveEvidence(index:LocalRetrievalIndex,question:string,selected:string,anchor:Boundary,boundary?:Boundary){
 const eligible=new Map<number,SourceParagraph>();index.paragraphs.forEach((p,i)=>{const value=eligibleParagraph(p,boundary);if(value)eligible.set(i,value);});
 const average=[...eligible.values()].reduce((n,p)=>n+Math.max(1,p.text.length),0)/Math.max(1,eligible.size);
 const rank=(query:string)=>{const scores=new Map<number,number>();for(const term of new Set(indexTokens(query))){const hits=index.postings.get(term);if(!hits)continue;const allowed=[...hits].filter(([i])=>{const p=eligible.get(i);return !!p&&(p.text.length===index.paragraphs[i].text.length||indexTokens(p.text).includes(term));});const idf=Math.log(1+(eligible.size-allowed.length+.5)/(allowed.length+.5));for(const [i,stored] of allowed){const p=eligible.get(i)!;const tf=p.text.length===index.paragraphs[i].text.length?stored:indexTokens(p.text).filter(w=>w===term).length;if(!tf)continue;scores.set(i,(scores.get(i)||0)+idf*tf*2.2/(tf+1.2*(.25+.75*p.text.length/average)));}}const unique=new Set<string>();return [...scores].sort((a,b)=>b[1]-a[1]).map(([i])=>i).filter(i=>{const signature=[...new Set(eligible.get(i)!.text.toLowerCase().split(/[.!?。！？]\s*/).filter(Boolean))].join('.');if(unique.has(signature))return false;unique.add(signature);return true;});};
 const current=[...eligible].filter(([,p])=>p.chapter===anchor.chapter&&p.paragraph<=anchor.paragraph).map(([i])=>i);
 const prefix=current.map(i=>eligibleParagraph(eligible.get(i)!,anchor)).filter((p):p is SourceParagraph=>!!p);const fullPrefix=prefix.length>0&&prefix.length<=maxReadingSources&&estimateTokens(prefix.map(p=>p.text).join('\n'))<=6000;
 if(fullPrefix){const byPosition=new Map(prefix.map(p=>[`${p.chapter}:${p.paragraph}`,p]));for(const i of current){const p=eligible.get(i)!,clipped=byPosition.get(`${p.chapter}:${p.paragraph}`);if(clipped)eligible.set(i,clipped);}}
 const prefixIds=new Set(current);
 const chosen=new Set<number>();let chars=0;const add=(i:number,limit=30000)=>{let p=eligible.get(i);if(!p||chosen.has(i)||chosen.size>=maxReadingSources)return;
  if(p.text.length>10000&&!(fullPrefix&&prefixIds.has(i))){const words=[...indexTokens(question),...questionConcepts(question).flat()];const at=p.chapter===anchor.chapter&&p.paragraph===anchor.paragraph?Math.max(0,anchor.offset-2000):Math.max(0,...words.map(w=>p!.text.toLowerCase().indexOf(w.toLowerCase())).filter(v=>v>=0).slice(0,1));let start=Math.max(0,at-1800),end=Math.min(p.text.length,start+8000);const before=p.text.lastIndexOf('. ',start);if(before>=start-300)start=Math.max(0,before+2);const after=p.text.indexOf('. ',end);if(after>=0&&after<end+300)end=after+1;p={...p,text:p.text.slice(start,end)};}
  if(chars+p.text.length>limit)return;eligible.set(i,p);chosen.add(i);chars+=p.text.length;};
 // Reserve comparison sides and transition evidence before selection vocabulary.
 if(fullPrefix){for(const i of current)add(i);}
 const backgroundGroups=backgroundQueryTerms(question),groups=eventQueryTerms(question);if(/为什么|原因|突然|何时|什么时候|why|when|reason|suddenly/i.test(question))groups.push(['remember','realized','discovered','noticed','reminded','because','forgot','想起','提醒','发现','因为','原来','临时','电话']);for(const words of groups)for(const hit of rank(words.join(' ')).slice(0,2)){add(hit);add(hit-1);add(hit+1);}
 for(const hit of rank(question).slice(0,4)){add(hit);add(hit-1);add(hit+1);}
 if(fullPrefix){for(const i of current)add(i);}else {for(const i of current.slice(0,4))add(i);for(const i of current.slice(-5))add(i);}
 for(const hit of rank(selected).slice(0,3)){add(hit);add(hit-1);add(hit+1);}
 // Background vocabulary is only a candidate search, never an external fact.
 // Fill missing thematic evidence after direct/selected sources, within the
 // same total budget; no preprocessing or additional model request is needed.
 const supplementLimit=Math.min(30000,chars+10000);let supplementSeeds=0;
 for(const words of backgroundGroups){const hits=rank(words.join(' '));if(hits.filter(i=>chosen.has(i)).length>=2)continue;for(const hit of hits.filter(i=>!chosen.has(i)).slice(0,2)){if(supplementSeeds>=4)break;add(hit,supplementLimit);if(chosen.has(hit)){supplementSeeds++;add(hit-1,supplementLimit);add(hit+1,supplementLimit);}}}
 return {paragraphs:[...chosen].sort((a,b)=>a-b).map(i=>eligible.get(i)!),completePrefix:fullPrefix&&current.every(i=>chosen.has(i))&&prefix.every(p=>[...chosen].some(i=>{const selected=eligible.get(i)!;return selected.chapter===p.chapter&&selected.paragraph===p.paragraph&&selected.text===p.text;})),facets:groups.length+backgroundGroups.length};
}
