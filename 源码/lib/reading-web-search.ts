import {activeLocalWorkspace,localGet,localSet} from './local-data/database';
import {requestReadingWeb} from '../native-app/src/web-search-ipc';
import type {ReadingWebRequest,ReadingWebResult,ReadingWebSource,ReadingWebWireResult} from './reading-web-search-types';
export type {ReadingWebResult,ReadingWebSource} from './reading-web-search-types';

type CacheEntry={version:1;identity:string;expiresAt:number;result:ReadingWebResult};
type Dependencies={request:(body:ReadingWebRequest,signal?:AbortSignal)=>Promise<ReadingWebWireResult>;get:(owner:string,key:string)=>Promise<CacheEntry|undefined>;set:(owner:string,key:string,value:CacheEntry)=>Promise<void>;now:()=>number};
const SEARCH_TTL=86_400_000,PAGE_TTL=604_800_000,FAILURE_TTL=60_000;
const abortError=()=>new DOMException('Aborted','AbortError');
function cacheKey(value:string){let hash=0x811c9dc5;for(const c of value){hash=Math.imul(hash^c.codePointAt(0)!,0x01000193);}return `reading:web:v1:${(hash>>>0).toString(16)}`;}
function cleanUrl(value:string){try{const u=new URL(value);if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.port||value.length>2048)return '';u.hash='';return u.href;}catch{return '';}}
function samePage(a:string,b:string){try{const x=new URL(a),y=new URL(b);return x.hostname.replace(/^www\./,'')===y.hostname.replace(/^www\./,'')&&x.pathname.replace(/\/+$/,'')===y.pathname.replace(/\/+$/,'')&&x.search===y.search&&(x.protocol===y.protocol||x.protocol==='http:'&&y.protocol==='https:');}catch{return false;}}
function cleanResult(wire:ReadingWebWireResult,query:string,kind:ReadingWebSource['kind']):ReadingWebResult{
  if(!wire||!Array.isArray(wire.sources))throw new Error('invalid-web-response');
  const sources:ReadingWebSource[]=[];
  for(const source of wire.sources.slice(0,5)){
    const fetchedUrl=typeof source.url==='string'?cleanUrl(source.url):'';
    // Preserve the search hit's address so callers can merge page evidence,
    // after checking the provider only canonicalized this very same page.
    if(kind==='page'&&!samePage(query,fetchedUrl))continue;
    const url=kind==='page'?cleanUrl(query):fetchedUrl;
    if(!url||typeof source.title!=='string'||typeof source.snippet!=='string'||typeof source.id!=='string'||!Number.isFinite(source.fetchedAt)||sources.some(s=>s.url===url))continue;
    const content=kind==='page'&&typeof source.content==='string'?source.content.slice(0,8000):undefined;
    if(kind==='page'?!content:!source.snippet.trim())continue;
    sources.push({id:source.id.slice(0,80),title:source.title.slice(0,300),url,snippet:source.snippet.slice(0,1800),...(content?{content}:{}),fetchedAt:source.fetchedAt,kind,truncated:source.truncated===true});
  }
  if(kind==='page'&&!sources.length)throw new Error('page-content-unavailable');
  return {status:'searched',provider:'keenable',query,sources};
}

/** Exported factory lets synthetic tests exercise the real cache/abort logic. */
export function createReadingWebSearch(deps:Dependencies){
  type Inflight={controller:AbortController;promise:Promise<ReadingWebResult>;users:number;done:boolean};
  const inflight=new Map<string,Inflight>(),memory=new Map<string,CacheEntry>();
  function subscribe(entry:Inflight,signal?:AbortSignal){
    signal?.throwIfAborted();entry.users++;
    return new Promise<ReadingWebResult>((resolve,reject)=>{
      let settled=false;
      const finish=(fn:()=>void)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',stop);entry.users--;if(!entry.users&&!entry.done)entry.controller.abort();fn();};
      const stop=()=>finish(()=>reject(abortError()));
      signal?.addEventListener('abort',stop,{once:true});
      if(signal?.aborted){stop();return;}
      entry.promise.then(value=>finish(()=>resolve(value)),error=>finish(()=>reject(error)));
    });
  }
  async function run(owner:string,body:ReadingWebRequest,signal?:AbortSignal){
    signal?.throwIfAborted();
    const identity=JSON.stringify(body),key=cacheKey(identity),scope=owner+'\0'+identity;
    let entry=inflight.get(scope);
    if(!entry){
      const controller=new AbortController();
      entry={controller,users:0,done:false,promise:Promise.resolve(null as never)};
      const current=entry;
      current.promise=(async()=>{
        const query=body.kind==='search'?body.query:body.url;
        const stored=memory.get(scope)||await deps.get(owner,key).catch(()=>undefined);
        controller.signal.throwIfAborted();
        if(stored?.version===1&&stored.identity===identity&&stored.expiresAt>deps.now()){
          if(stored.result.status==='unavailable')return structuredClone(stored.result);
          return {...cleanResult(stored.result,query,body.kind==='search'?'search':'page'),status:'cached' as const};
        }
        let result:ReadingWebResult;
        const timeout=setTimeout(()=>controller.abort(new DOMException('Timeout','TimeoutError')),30000);
        try{result=cleanResult(await deps.request(body,controller.signal),query,body.kind==='search'?'search':'page');}
        catch(error){
          if(controller.signal.aborted&&controller.signal.reason?.name!=='TimeoutError')throw abortError();
          result={status:'unavailable',provider:'keenable',query,sources:[],message:'暂时未能获取外部资料。'};
        }finally{clearTimeout(timeout);}
        if(controller.signal.aborted&&controller.signal.reason?.name!=='TimeoutError')throw abortError();
        const cached:CacheEntry={version:1,identity,expiresAt:deps.now()+(result.status==='unavailable'?FAILURE_TTL:body.kind==='search'?SEARCH_TTL:PAGE_TTL),result};
        if(memory.size>=128)memory.delete(memory.keys().next().value!);
        memory.set(scope,cached);await deps.set(owner,key,cached).catch(()=>{});return structuredClone(result);
      })().finally(()=>{current.done=true;if(inflight.get(scope)===current)inflight.delete(scope);});
      inflight.set(scope,current);
    }
    return subscribe(entry,signal);
  }
  return {
    search:({query,limit=4,owner=activeLocalWorkspace()}:{query:string;limit?:number;owner?:string},signal?:AbortSignal)=>{
      query=query.trim().replace(/\s+/g,' ');
      if(!query||[...query].length>256||query.includes('://')||!Number.isInteger(limit)||limit<1||limit>5)return Promise.resolve<ReadingWebResult>({status:'unavailable',provider:'keenable',query,sources:[],message:'检索词无效。'});
      return run(owner,{kind:'search',query,limit},signal);
    },
    read:(source:ReadingWebSource,signal?:AbortSignal,owner=activeLocalWorkspace())=>{
      const url=cleanUrl(source.url);
      if(!url)return Promise.resolve<ReadingWebResult>({status:'unavailable',provider:'keenable',query:source.url,sources:[],message:'来源地址无效。'});
      return run(owner,{kind:'read',url},signal);
    },
  };
}
const service=createReadingWebSearch({request:requestReadingWeb,get:localGet,set:localSet,now:Date.now});
export const searchReadingWeb=service.search;
export const readReadingWeb=service.read;
