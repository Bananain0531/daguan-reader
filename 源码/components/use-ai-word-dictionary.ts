"use client";
import {assistFetch} from '@/lib/local-assist/transport';
import {useEffect,useMemo,useState} from 'react';
import type {WordLexeme} from '@/lib/analysis-types';
import {aiDictionaryRequestSchema,aiDictionaryResultSchema,type AIDictionaryResult} from '@/lib/ai-dictionary-types';
import {refreshAIConnectionOnConflict} from '@/lib/ai-connection-events';
import {readerJSON} from '@/lib/reader-json';
import {readerErrorMessage} from '@/lib/reader-error-message';

export type AIWordDictionaryProps={
  lexeme:WordLexeme|null;
  mode:'demo'|'deepseek';
  model:string;
  providerRevision?:string;
  selectionIdentity:string;
};
type Snapshot={key:string;result:AIDictionaryResult|null;error:string;attempt:number};

export function useAIWordDictionary({lexeme,mode,model,selectionIdentity,providerRevision}:AIWordDictionaryProps){
  const headword=lexeme?.headword||'',pos=lexeme?.pos||'';
  const target=useMemo(()=>({headword,mode,model,providerRevision,key:JSON.stringify({selectionIdentity,headword,pos,mode,model,providerRevision})}),[headword,pos,mode,model,selectionIdentity,providerRevision]);
  const [attempt,setAttempt]=useState(0),[snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const enabled=target.mode==='deepseek'&&!!target.headword;
  useEffect(()=>{
    if(!enabled)return;
    const abort=new AbortController();let active=true;
    const complete=(result:AIDictionaryResult|null,error:string)=>{
      if(active&&!abort.signal.aborted)setSnapshot({key:target.key,result,error,attempt});
    };
    void (async()=>{
      if(typeof navigator!=='undefined'&&navigator.onLine===false)throw new Error('当前网络已断开，联网后可重试 AI 词典。');
      const input=aiDictionaryRequestSchema.safeParse({headword:target.headword,model:target.model,...(target.providerRevision?{connectionRevision:target.providerRevision}:{})});
      if(!input.success)throw new Error('暂时无法确认这个词条，请重新分析文中词义。');
      const response=await assistFetch({task:'dictionary',input:input.data},{signal:abort.signal});
      const data=await readerJSON(response,'AI 词典暂时无法连接，请重试。');
      const parsed=aiDictionaryResultSchema.safeParse(data.result);
      if(!parsed.success||parsed.data.headword!==input.data.headword||parsed.data.model!==target.model)throw new Error('AI 词典返回的词条不完整，请重试。');
      complete(parsed.data,'');
    })().catch(error=>{if(!abort.signal.aborted)refreshAIConnectionOnConflict(error);complete(null,readerErrorMessage(error,'AI 词典暂时无法连接，请重试。'));});
    return()=>{active=false;abort.abort();};
  },[target,attempt,enabled]);
  // Hide stale content at render time, before the next effect's cleanup. A
  // response from an old book, selection, lemma or model cannot flash here.
  const current=snapshot?.key===target.key&&snapshot.attempt===attempt;
  return {headword,result:current?snapshot.result:null,error:current?snapshot.error:'',busy:enabled&&!current,
    retry:()=>setAttempt(value=>value+1)};
}
