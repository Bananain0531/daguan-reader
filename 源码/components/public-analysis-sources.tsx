'use client';
import {useId,useState} from 'react';
import {ChevronDown,ChevronUp,ExternalLink,Globe2} from 'lucide-react';
import {Button} from './ui/button';
import type {AnalysisResult} from '@/lib/analysis-types';
import './public-analysis-sources.css';

type PublicResult=Pick<AnalysisResult,'publicSources'|'webSearch'|'cached'|'provenance'>&{task?:string};
export default function PublicAnalysisSources({result}:{result:PublicResult}){
  const seen=new Set<string>();
  const sources=(result.publicSources||[]).slice(0,5).flatMap(source=>{
    try{
      const url=new URL(source.url);
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password||seen.has(url.href))return [];
      seen.add(url.href);return [{title:source.title.trim()||url.hostname,url:url.href,host:url.hostname.replace(/^www\./,'')}];
    }catch{return [];}
  });
  if(result.task&&result.task!=='question')return sources.length?<ExistingAnalysisSources result={result} sources={sources}/>:null;
  if(!sources.length)return result.webSearch?.status==='unavailable'?<p className="analysis-help public-analysis-source-notice" role="status">{result.webSearch.message}</p>:null;
  return <details className="public-analysis-sources">
    <summary><Globe2 size={14}/><span>外部背景 · {sources.length} 个来源{result.cached||result.webSearch?.status==='cached'?' · 已缓存':''}</span><ChevronDown size={13}/></summary>
    <ul>{sources.map(source=><li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer"><span>{source.title}</span><ExternalLink size={12}/></a><span className="public-analysis-source-host">{source.host}</span></li>)}</ul>
  </details>;
}

// Word/sentence/summary panels keep their existing presentation.
function ExistingAnalysisSources({result,sources}:{result:PublicResult;sources:Array<{title:string;url:string}>}){
  const [open,setOpen]=useState(false),id=useId();
  return <div className="analysis-evidence"><p className="analysis-help">{result.cached||result.webSearch?.status==='cached'?'网络资料来自已保存的缓存。':result.webSearch?.status==='searched'?'本次已检索网络资料。':''}{result.provenance==='public'?'依据公开剧情资料概括整部作品；译本、删节版的章节和细节可能不同。':'公开资料仅作背景，具体解读仍需核对本书原文。'}</p>
    <Button variant="outline" size="sm" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)}>{open?<ChevronUp size={16}/>:<ChevronDown size={16}/>} {open?'收起网络来源':'查看网络来源'}</Button>
    {open&&<ul id={id}>{sources.map(source=><li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>}
  </div>;
}
