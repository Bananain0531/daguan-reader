import {nearbyMaterial} from '../nearby-analysis';
import RetrievalWorker from './retrieval-worker?worker';
import type {ReaderBook} from '../sample-book';
import type {AnalysisRequest,AnalysisResult} from '../analysis-types';
import {prepareAnalysisMaterial,bookThroughSelection} from '../analysis-material';
import {hashContent,type SourceParagraph} from '../content-index';
import {createLocalIndex,retrieveEvidence} from './retrieval-core';
import {withLocalConnection,localConnectionInfo} from './connection';
import {localGet,localSet,activeLocalWorkspace} from '../local-data/database';
import {assistFetch} from './transport';
import {readerJSON} from '../reader-json';
let worker:Worker|undefined,sequence=0;const loaded=new WeakMap<ReaderBook,string>(),waiters=new Map<number,{resolve:(value:ReturnType<typeof retrieveEvidence>)=>void;reject:(error:Error)=>void}>();
const bookSources=(book:ReaderBook)=>book.chapters.flatMap((chapter,c)=>chapter.paragraphs.map((text,p)=>({chapter:c,paragraph:p,text})));
async function retrieve(book:ReaderBook,input:AnalysisRequest,owner:string){
 const end=input.anchor!.end,bookView=input.settings.spoilerFree?bookThroughSelection(book,input.anchor!):book,question=[input.question||'',...(input.conversation||[]).filter(t=>t.role==='user').slice(-2).map(t=>t.content)].join(' '),selected=prepareAnalysisMaterial(bookView,input);
 const selectedText='selection' in selected?selected.selection?.text||'':'';
 let result:ReturnType<typeof retrieveEvidence>;
 try{
  if(typeof Worker==='undefined')throw new Error('fallback');
  if(!worker){worker=new RetrievalWorker({type:'module'});worker.onmessage=event=>{const pending=waiters.get(event.data.id);if(!pending)return;waiters.delete(event.data.id);if(event.data.error)pending.reject(new Error(event.data.error));else pending.resolve(event.data.result);};worker.onerror=()=>{for(const pending of waiters.values())pending.reject(new Error('worker'));waiters.clear();worker?.terminate();worker=undefined;};}
  let key=loaded.get(book);const first=!key;if(!key){key=crypto.randomUUID();loaded.set(book,key);}
  const id=++sequence;result=await new Promise((resolve,reject)=>{waiters.set(id,{resolve,reject});worker!.postMessage({id,key,...(first?{paragraphs:bookSources(book)}:{}),question,selected:selectedText,anchor:end,...(input.settings.spoilerFree?{boundary:end}:{})});});
 }catch{loaded.delete(book);const paragraphs=bookSources(book);await new Promise(resolve=>setTimeout(resolve,0));result=retrieveEvidence(createLocalIndex(paragraphs),question,selectedText,end,input.settings.spoilerFree?end:undefined);}
 try{const {lookupPreprocessedScenes}=await import('./preprocessing');const extra=await lookupPreprocessedScenes(owner,book,question,input.settings.spoilerFree?end:undefined);const seen=new Set(result.paragraphs.map(p=>`${p.chapter}:${p.paragraph}`));for(const source of extra){const p=source.anchor;if(!seen.has(`${p.chapter}:${p.paragraph}`)&&result.paragraphs.reduce((n,p)=>n+p.text.length,0)+source.text.length<=36000){result.paragraphs.push({chapter:p.chapter,paragraph:p.paragraph,text:source.text});seen.add(`${p.chapter}:${p.paragraph}`);}}}catch{/* A derived index never blocks ordinary reading. */}
 return result;
}
export async function localReadingFetch(book:ReaderBook,input:AnalysisRequest,init:RequestInit={},owner=activeLocalWorkspace()){
 const material=(input.task==='word'||input.task==='sentence')&&input.nearby?nearbyMaterial(input):prepareAnalysisMaterial(book,input),retrieved=input.task==='question'||input.task==='depth'?await retrieve(book,input,owner):undefined;
 if(input.mode==='demo'){const {analyzeDemo}=await import('../analysis-demo');return Response.json({result:analyzeDemo(material,input)});}
 return assistFetch({task:'reading',input,material,sources:retrieved?.paragraphs||[],completePrefix:retrieved?.completePrefix,stream:true},init,owner);
}
export async function runLocalSummary(book:ReaderBook,input:AnalysisRequest,options:{owner?:string;signal?:AbortSignal;onPrimary?:(value:string|null)=>void;onProgress?:(value:{completed:number;total:number;phase:string;message:string})=>void}={}){
 const owner=options.owner||activeLocalWorkspace(),material=prepareAnalysisMaterial(book,input);if(material.task!=='summary')throw new Error('请选择总结范围。');
 if(input.mode==='demo'){const {analyzeDemo}=await import('../analysis-demo');return {result:analyzeDemo(material,input)};}
 const connection=await localConnectionInfo(owner,options.signal),groups:SourceParagraph[][]=[];let group:SourceParagraph[]=[],size=0;
 for(const paragraph of material.paragraphs){for(let start=0;start<paragraph.text.length;start+=16000){const p={...paragraph,text:paragraph.text.slice(start,start+16000)};if(group.length&&size+p.text.length>24000){groups.push(group);group=[];size=0;}group.push(p);size+=p.text.length;}}if(group.length)groups.push(group);
 if(!groups.length)throw new Error('没有可总结的原文。');
 const results:AnalysisResult[]=[];
 const call=async(payload:unknown)=>{if(options.signal?.aborted)throw new DOMException('已暂停','AbortError');const response=await fetch('/api/assist/v2',{method:'POST',headers:{'Content-Type':'application/json'},signal:options.signal,body:JSON.stringify(await withLocalConnection(payload as Record<string,unknown>,owner,options.signal))});return (await readerJSON(response,'总结未完成，已完成部分已保存。') as {result:AnalysisResult}).result;};
 window.dispatchEvent(new Event('transight-assist-start'));
 try{for(let i=0;i<groups.length;i++){const m={...material,paragraphs:groups[i]},key=`assist-summary:${await hashContent({model:connection.model,revision:connection.revision,input:{...input,connectionRevision:undefined},material:m})}`;let value=await localGet<AnalysisResult>(owner,key);if(!value){value=await call({task:'reading',input,material:m,sources:[]});await localSet(owner,key,value);}results.push(value);options.onProgress?.({completed:i+1,total:groups.length,phase:'reading',message:'已在本机保存分段总结。'});}
  let notes=results;while(notes.length>1){const next:AnalysisResult[]=[];for(let i=0;i<notes.length;i+=6){const batch=notes.slice(i,i+6),payload={task:'summary',range:material.range,notes:batch.map(({primary,modules})=>({primary,modules}))},key=`assist-summary-merge:${await hashContent({payload,revision:connection.revision})}`;let value=await localGet<AnalysisResult>(owner,key);if(!value){value=await call({task:'reading-summary-merge',input:payload});await localSet(owner,key,value);}next.push(value);}notes=next;}options.onPrimary?.(notes[0].primary);return {result:notes[0]};
 }finally{window.dispatchEvent(new Event('transight-assist-end'));}
}
