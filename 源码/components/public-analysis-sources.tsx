"use client";
import {useState,useId} from 'react';
import {ChevronDown,ChevronUp} from 'lucide-react';
import {Button} from './ui/button';
import type {AnalysisResult} from '@/lib/analysis-types';
import WebSearchNotice from './web-search-notice';
export default function PublicAnalysisSources({result}:{result:AnalysisResult}){
  const [open,setOpen]=useState(false),id=useId();if(!result.publicSources?.length)return result.task==='question'?<WebSearchNotice result={result}/>:null;
  return <div className="analysis-evidence"><p className="analysis-help">{result.cached||result.webSearch?.status==='cached'?'网络资料来自已保存的缓存。':result.webSearch?.status==='searched'?'本次已检索网络资料。':''}{result.provenance==='public'?'依据公开剧情资料概括整部作品；译本、删节版的章节和细节可能不同。':'公开资料仅作背景，具体解读仍需核对本书原文。'}</p>
    <Button variant="outline" size="sm" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(v=>!v)}>{open?<ChevronUp size={16}/>:<ChevronDown size={16}/>}{open?'收起网络来源':'查看网络来源'}</Button>
    {open&&<ul id={id}>{result.publicSources.map(source=><li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>}
  </div>;
}
