import {loadLocalChineseBook} from './local-data/chinese';
import {localGet,localSet,activeLocalWorkspace} from './local-data/database';
import {prepareChineseMaterial,retrieveChineseSources,chineseAnalysisHash,chineseHistoryWithinScope} from './chinese-retrieval';
import {chineseAnalysisRequestSchema,type ChineseCitation} from './chinese-analysis-types';
import {assistFetch} from './local-assist/transport';
import {readNearbyResponse} from './nearby-response';
import {chineseStreamType,type ChineseAnalysisInput,type ChineseAnalysisResult,type ChineseAnalysisEvents,type ChineseAnalysisEnvelope,type ChineseAnalysisProgress} from './chinese-analysis-types';
import {readerJSON} from './reader-json';

function failure(message='本次中文解读未完整返回，请重试。',status=502){return Object.assign(new Error(message),{status});}
function historyPrefix(text:string,maximumBytes:number):string{
  const encoder=new TextEncoder();if(encoder.encode(text).byteLength<=maximumBytes)return text;
  let low=0,high=text.length;
  while(low<high){const mid=Math.ceil((low+high)/2);if(encoder.encode(text.slice(0,mid)).byteLength<=maximumBytes)low=mid;else high=mid-1;}
  if(low<text.length&&/[\uD800-\uDBFF]/.test(text[low-1]||''))low--;
  return text.slice(0,low);
}
/** UI answers may legitimately contain several long sections. Bound transport
 * history before schema validation, while leaving this turn's user text and
 * exact original selection untouched. The server repeats this budget check. */
export function prepareChineseAnalysisInput(input:ChineseAnalysisInput):ChineseAnalysisInput{
  const history:NonNullable<ChineseAnalysisInput['history']>=[];let remaining=12000;
  for(const turn of (input.history||[]).slice(-6).reverse()){
    if(remaining<300)break;
    const question=historyPrefix(turn.question,Math.min(1500,remaining));
    const answer=historyPrefix(turn.answer,Math.min(4000,remaining-new TextEncoder().encode(question).byteLength));
    history.unshift({...turn,question,answer});remaining-=new TextEncoder().encode(question+answer).byteLength;
  }
  return {...input,history};
}
export async function readChineseAnalysisResponse(response:Response,events:ChineseAnalysisEvents={}):Promise<ChineseAnalysisEnvelope>{
  if(!response.ok||!response.headers.get('content-type')?.startsWith(chineseStreamType))return await readerJSON(response,'中文解读暂时无法连接。') as ChineseAnalysisEnvelope;
  const reader=response.body?.getReader();if(!reader)throw failure();
  const decoder=new TextDecoder();let buffer='',bytes=0,final:ChineseAnalysisEnvelope|null=null;
  const parse=(raw:string)=>{
    if(!raw.trim())return;
    const value=JSON.parse(raw) as Record<string,unknown>;
    if(!value||typeof value!=='object'||Array.isArray(value)||final)throw failure();
    if('error' in value)throw failure(typeof value.error==='string'?value.error:undefined,typeof value.status==='number'?value.status:502);
    if('result' in value){if(!value.result||typeof value.result!=='object')throw failure();final=value as ChineseAnalysisEnvelope;return;}
    if(value.continuation===true){final=value as ChineseAnalysisEnvelope;return;}
    if('primary' in value){if(value.primary!==null&&(typeof value.primary!=='string'||value.primary.length>6000))throw failure();events.onPrimary?.(value.primary as string|null);return;}
    if('progress' in value){const progress=value.progress as ChineseAnalysisProgress;if(!progress||!Number.isInteger(progress.completed)||!Number.isInteger(progress.total)||progress.completed<0||progress.total<progress.completed||!['reading','merging'].includes(progress.phase))throw failure();events.onProgress?.(progress);return;}
    if(value.pending!==true)throw failure();
  };
  try{
    while(true){if(events.signal?.aborted)throw failure('本次解读已取消。',504);const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>2000000)throw failure();buffer+=decoder.decode(part.value,{stream:true});let end:number;while((end=buffer.indexOf('\n'))>=0){parse(buffer.slice(0,end));buffer=buffer.slice(end+1);}}
    buffer+=decoder.decode();if(buffer.trim())parse(buffer);if(!final)throw failure();return final;
  }catch(error){events.onPrimary?.(null);if(error instanceof SyntaxError)throw failure();throw error;}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function runChineseAnalysis(input:ChineseAnalysisInput,events:ChineseAnalysisEvents={},owner=activeLocalWorkspace()):Promise<ChineseAnalysisResult>{
  const request=chineseAnalysisRequestSchema.parse(prepareChineseAnalysisInput(input)),{book}=await loadLocalChineseBook(owner,request.bookId),full=await prepareChineseMaterial(book,request);
  const material=retrieveChineseSources(full,request),history=request.history.filter(turn=>chineseHistoryWithinScope(turn.scopeKey,full)).slice(-6).map(({question,answer})=>({question,answer:answer.slice(0,5000)}));
  const meta={action:request.action,title:book.title,scope:material.scope,scopeKey:material.scopeKey,contentRevision:material.contentRevision,question:request.question,selection:request.selection?.text,history};
  const call=async(sources:ChineseCitation[],summaryNotes?:string[])=>{
    if(events.signal?.aborted)throw failure('本次解读已暂停。',504);
    const payload={task:'chinese',input:{...meta,...(summaryNotes?{summaryNotes}:{})},sources,stream:true},key='chinese:assist:'+await chineseAnalysisHash({...payload,connection:request.connectionRevision});
    const cached=await localGet<ChineseAnalysisResult>(owner,key);if(cached)return {...cached,cached:true};
    const value=await readNearbyResponse(await assistFetch(payload,{signal:events.signal},owner),text=>events.onPrimary?.(text),events.signal) as {result:ChineseAnalysisResult};
    if(!value.result)throw failure();await localSet(owner,key,value.result);return value.result;
  };
  if(request.action!=='summarize')return call(material.sources);
  const groups:ChineseCitation[][]=[];let current:ChineseCitation[]=[],size=0;
  for(const source of full.sources){if(current.length&&(size+source.text.length>20000||current.length>=350)){groups.push(current);current=[];size=0;}current.push(source);size+=source.text.length;}if(current.length)groups.push(current);
  let notes:ChineseAnalysisResult[]=[];
  for(let i=0;i<groups.length;i++){notes.push(await call(groups[i]));events.onProgress?.({completed:i+1,total:groups.length,phase:'reading'});}
  while(notes.length>1){const next:ChineseAnalysisResult[]=[];for(let i=0;i<notes.length;i+=4){const group=notes.slice(i,i+4),byId=new Map(group.flatMap(note=>note.citations).map(source=>[source.id,source]));next.push(await call([...byId.values()].slice(0,450),group.map(note=>[note.primary,...note.sections.map(section=>section.content)].join('\n').slice(0,6000))));}notes=next;}
  if(!notes.length)throw failure('没有可总结的原文。');return notes[0];
}
