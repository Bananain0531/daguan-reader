import type {ReaderBook} from '../sample-book';
export type ScenePoint={chapter:number;paragraph:number;offset:number};
export type PreprocessSource={id:string;text:string;anchor:{chapter:number;paragraph:number;start:number;end:number}};
export type PreprocessBatch={id:string;chapter:number;sources:PreprocessSource[];tokens:number;maxAnchor:ScenePoint};
export type SceneRecord={id:string;batchId:string;revision:string;summary:string;entities:string[];locations:string[];events:string[];keywords:string[];sourceIds:string[];quotes:Array<{sourceId:string;quote:string}>;provenanceMaxAnchor:ScenePoint;status:'explicit'|'inferred'|'unresolved';sources:PreprocessSource[]};
export type SceneParseIssue={sceneIndex:number|null;code:'invalid-response'|'empty-scenes'|'too-many-scenes'|'invalid-scene'|'invalid-summary'|'invalid-source'|'missing-quotes'|'invalid-quote';message:string;sourceIds:string[];quoteIndex?:number};
export type SceneParseResult={scenes:SceneRecord[];issues:SceneParseIssue[];inputCount:number;recoveredQuotes:number};
export const PREPROCESS_VERSION='scenes-v1';
export function estimateTokens(text:string){let han=0;for(const char of text)if(/[\u3400-\u9fff]/.test(char))han++;return Math.ceil(han*.7+(text.length-han)*.35);}
export function compareScenePoint(a:ScenePoint,b:ScenePoint){return a.chapter-b.chapter||a.paragraph-b.paragraph||a.offset-b.offset;}
export function preprocessingBatches(book:ReaderBook,chapters?:number[]):PreprocessBatch[]{
  const batches:PreprocessBatch[]=[];
  book.chapters.forEach((chapter,c)=>{
    if(chapters&&!chapters.includes(c))return;
    let sources:PreprocessSource[]=[],tokens=0,chapterBatch=0;
    const flush=()=>{if(!sources.length)return;const last=sources[sources.length-1];batches.push({id:`${PREPROCESS_VERSION}:c${c}:b${chapterBatch++}`,chapter:c,sources,tokens,maxAnchor:{chapter:c,paragraph:last.anchor.paragraph,offset:last.anchor.end}});sources=[];tokens=0;};
    chapter.paragraphs.forEach((text,p)=>{
      for(let start=0;start<text.length;){
        let end=Math.min(text.length,start+5500);
        if(end<text.length){const part=text.slice(start,end),boundary=Math.max(part.lastIndexOf('. '),part.lastIndexOf('。'),part.lastIndexOf('\n'));if(boundary>2500)end=start+boundary+1;}
        // Anchors use UTF-16 offsets, but a source must never contain half a code point.
        if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1])&&/[\uDC00-\uDFFF]/.test(text[end]))end--;
        const part=text.slice(start,end),n=estimateTokens(part);
        if(tokens+n>4200||sources.length>=400)flush();
        sources.push({id:`c${c}p${p}o${start}`,text:part,anchor:{chapter:c,paragraph:p,start,end}});tokens+=n;start=end;
      }
    });flush();
  });return batches;
}
type CanonicalText={text:string;starts:number[];ends:number[]};
const ligatures:Record<string,string>={'ﬀ':'ff','ﬁ':'fi','ﬂ':'fl','ﬃ':'ffi','ﬄ':'ffl','ﬅ':'st','ﬆ':'st'};
// Retain an offset for every canonical UTF-16 unit, including expanded ligatures.
// Only typesetting differences are equivalent: words, case and ordinary punctuation remain exact.
function canonicalQuote(text:string):CanonicalText{
  let normalized='';const starts:number[]=[],ends:number[]=[];
  const append=(value:string,start:number,end:number)=>{normalized+=value;for(let i=0;i<value.length;i++){starts.push(start);ends.push(end);}};
  for(let i=0;i<text.length;){
    const start=i,char=String.fromCodePoint(text.codePointAt(i)!);i+=char.length;
    if(/\s/u.test(char)){
      while(i<text.length&&/\s/u.test(text[i]))i++;
      if(normalized.endsWith(' '))ends[ends.length-1]=i;else append(' ',start,i);
      continue;
    }
    // A line-end hyphen in a split word and a soft hyphen are PDF/EPUB layout artifacts.
    if(char==='\u00ad')continue;
    if((char==='-'||char==='\u2010')&&/[\p{L}\p{M}]$/u.test(normalized)){
      const wrap=/^[\t ]*(?:\r\n|\r|\n)[\t ]*(?=\p{L})/u.exec(text.slice(i));
      if(wrap){i+=wrap[0].length;continue;}
    }
    append(ligatures[char]??(/[‘’‚‛]/u.test(char)?"'":/[“”„‟]/u.test(char)?'"':char),start,i);
  }
  return {text:normalized,starts,ends};
}
function originalQuote(source:PreprocessSource,quote:string,cache:Map<string,CanonicalText>):string|null|undefined{
  if(source.text.includes(quote))return quote;
  let original=cache.get(source.id);if(!original){original=canonicalQuote(source.text);cache.set(source.id,original);}
  const target=canonicalQuote(quote).text.trim();if(target.length<2)return;
  let at=original.text.indexOf(target),match:string|undefined;
  while(at>=0){
    const last=at+target.length-1;
    // Never cite only part of an expanded ligature or surrogate pair.
    if((at===0||original.starts[at]!==original.starts[at-1])&&(last===original.text.length-1||original.ends[last]!==original.ends[last+1])){
      if(match!==undefined)return null; // A canonical repair must identify a unique original span.
      match=source.text.slice(original.starts[at],original.ends[last]);
    }
    at=original.text.indexOf(target,at+1);
  }
  return match;
}
export function parseSceneRecords(raw:unknown,batch:PreprocessBatch,revision:string):SceneParseResult{
  const result:SceneParseResult={scenes:[],issues:[],inputCount:0,recoveredQuotes:0},byId=new Map(batch.sources.map(s=>[s.id,s]));
  const issue=(sceneIndex:number|null,code:SceneParseIssue['code'],message:string,sourceIds:string[]=[],quoteIndex?:number)=>{result.issues.push({sceneIndex,code,message,sourceIds:[...new Set(sourceIds.filter(id=>byId.has(id)))],...(quoteIndex===undefined?{}:{quoteIndex})});};
  if(!raw||typeof raw!=='object'||!Array.isArray((raw as {scenes?:unknown}).scenes)){issue(null,'invalid-response','AI 场景记录未完整返回。');return result;}
  const list=(raw as {scenes:unknown[]}).scenes;result.inputCount=list.length;
  if(!list.length){issue(null,'empty-scenes','AI 未返回可核对的场景记录。');return result;}
  if(list.length>40)issue(null,'too-many-scenes','场景记录数量无效。');
  const cache=new Map<string,CanonicalText>();
  const strings=(v:unknown,max=20)=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'&&x.length>0&&x.length<240).slice(0,max):[];
  list.slice(0,40).forEach((item,index)=>{
    if(!item||typeof item!=='object'||Array.isArray(item)){issue(index,'invalid-scene','场景记录格式无效。');return;}
    const row=item as Record<string,unknown>,sourceIds=Array.isArray(row.sourceIds)?row.sourceIds.filter((id):id is string=>typeof id==='string'):[],summary=typeof row.summary==='string'?row.summary.trim():'';
    if(!summary||summary.length>1600){issue(index,'invalid-summary','场景摘要无效。',sourceIds);return;}
    if(!Array.isArray(row.sourceIds)||!sourceIds.length||sourceIds.length!==row.sourceIds.length||sourceIds.length>20||sourceIds.some(id=>!byId.has(id))){issue(index,'invalid-source','场景原文位置无法核对。',sourceIds);return;}
    const uniqueIds=[...new Set(sourceIds)];
    if(!Array.isArray(row.quotes)||!row.quotes.length){issue(index,'missing-quotes','场景缺少可核对的原文引文。',uniqueIds);return;}
    const quotes:SceneRecord['quotes']=[];let recovered=0,invalid=false;
    row.quotes.forEach((q,quoteIndex)=>{
      if(invalid)return;
      const quote=q as {sourceId?:unknown;quote?:unknown}|null;
      if(!quote||typeof quote.sourceId!=='string'||typeof quote.quote!=='string'||quote.quote.trim().length<2||quote.quote.length>800){issue(index,'invalid-quote','场景引文与原文不一致。',uniqueIds,quoteIndex);invalid=true;return;}
      const declared=uniqueIds.includes(quote.sourceId)?byId.get(quote.sourceId):undefined;
      let sourceId=quote.sourceId,exact=declared?originalQuote(declared,quote.quote,cache):undefined;
      if(exact===undefined){
        // Repair a misplaced quote ID only inside this scene's declared, verified sources.
        const candidates=uniqueIds.map(id=>({sourceId:id,quote:originalQuote(byId.get(id)!,quote.quote as string,cache)}));
        const matches=candidates.filter((match):match is {sourceId:string;quote:string}=>typeof match.quote==='string');
        if(matches.length===1&&!candidates.some(match=>match.quote===null)){sourceId=matches[0].sourceId;exact=matches[0].quote;}
      }
      if(exact==null){issue(index,'invalid-quote','场景引文与原文不一致。',uniqueIds,quoteIndex);invalid=true;return;}
      if(sourceId!==quote.sourceId||exact!==quote.quote)recovered++;
      quotes.push({sourceId,quote:exact});
    });
    if(invalid)return;
    result.recoveredQuotes+=recovered;
    result.scenes.push({id:`${batch.id}:s${index}`,batchId:batch.id,revision,summary,entities:strings(row.entities),locations:strings(row.locations),events:strings(row.events),keywords:strings(row.keywords),sourceIds:uniqueIds,quotes,provenanceMaxAnchor:batch.maxAnchor,status:row.status==='inferred'?'inferred':row.status==='unresolved'?'unresolved':'explicit',sources:uniqueIds.map(id=>byId.get(id)!)});
  });
  return result;
}
export function validateSceneRecords(raw:unknown,batch:PreprocessBatch,revision:string):SceneRecord[]{
  const parsed=parseSceneRecords(raw,batch,revision);if(parsed.issues.length)throw new Error(parsed.issues[0].message);return parsed.scenes;
}
export function estimatePreprocessCost(batches:PreprocessBatch[]){
  const input=batches.reduce((n,b)=>n+b.tokens+400,0),output=batches.length*1000;
  return {input,output,total:input+output,deepseekIdle:input/1e6+output/1e6*4,deepseekPeak:input/1e6*2+output/1e6*8};
}
