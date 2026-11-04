"use client";
import {useEffect,useId,useRef,useState} from 'react';
import {ChevronDown,ChevronUp} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {Favorite,FavoriteDictionary} from '@/lib/favorite-types';
import type {LocalDictionary} from '@/lib/dictionary-import';
import {lookupFavoriteDictionary,favoriteDictionaryNeedsRefresh} from '@/lib/favorite-dictionary';
import {normalizeContextualWordAnalysis,wordLexemeFromAnalysis,wordLexemeResolved} from '@/lib/word-lexeme';

export default function FavoriteWordCard({item,busy,locating,onLocate,onRemove,onTranslate,localDictionary,onSaveDictionary}:{
  item:Favorite;busy:boolean;locating:string;onLocate:(item:Favorite)=>Promise<void>;onRemove:(id:string)=>Promise<unknown>;onTranslate:(id:string)=>Promise<unknown>;localDictionary:LocalDictionary|null;onSaveDictionary:(id:string,dictionary:FavoriteDictionary)=>Promise<unknown>;
}){
  const [expanded,setExpanded]=useState(false),id=useId(),dictionary=item.details.dictionary,analysis=item.details.ai?normalizeContextualWordAnalysis(item.text,item.details.ai):undefined,mark=item.contextHighlight;
  const [dictionaryBusy,setDictionaryBusy]=useState(false),[dictionaryMessage,setDictionaryMessage]=useState(''),[retry,setRetry]=useState(0),metadataAttempt=useRef('');
  const lexeme=wordLexemeFromAnalysis(analysis,item.text),resolved=wordLexemeResolved(analysis,item.text),baseForms=JSON.stringify({lexeme:analysis?.lexeme,forms:analysis?.modules.filter(module=>module.label==='原形与词性')});
  const needsRefresh=!!localDictionary&&favoriteDictionaryNeedsRefresh(dictionary,localDictionary,item.text,analysis);
  const stale=!!dictionary&&(needsRefresh||!!lexeme&&(dictionary.headword||item.text).trim().toLowerCase()!==lexeme.headword);
  const sourceMissing=stale&&(!localDictionary||dictionary.name!==localDictionary.name.slice(0,300));
  useEffect(()=>{
    if(!expanded||!localDictionary||resolved||busy||dictionary&&dictionary.name!==localDictionary.name.slice(0,300))return;
    const key=item.id+':'+retry;if(metadataAttempt.current===key)return;metadataAttempt.current=key;
    setDictionaryMessage('正在根据原句确认词典词头…');void onTranslate(item.id);
  },[expanded,localDictionary,item.id,resolved,busy,dictionary,retry,onTranslate]);
  useEffect(()=>{if(!expanded||!localDictionary||!resolved||!needsRefresh){setDictionaryBusy(false);return;}let active=true;setDictionaryBusy(true);setDictionaryMessage('');
    void lookupFavoriteDictionary(localDictionary,item.text,analysis).then(async entry=>{if(!active)return;if(!entry){setDictionaryMessage(lexeme?`当前词典未收录词头 ${lexeme.headword}。`:'当前词典未收录原词；原句中的词头暂不能确定。');return;}await onSaveDictionary(item.id,entry);}).catch(error=>{if(active)setDictionaryMessage(error instanceof Error?error.message:'词典释义暂未保存，请重试。');}).finally(()=>{if(active)setDictionaryBusy(false);});
    return()=>{active=false;};
  },[expanded,localDictionary,item.id,item.text,dictionary,baseForms,resolved,needsRefresh,retry,onSaveDictionary]);
  return <article className="favorite-word-card">
    <div className="favorite-word-header"><h4 lang="en">{item.text}</h4><Button variant="ghost" size="icon" aria-label={`${expanded?'收起':'展开'} ${item.text} 的收藏详情`} aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(value=>!value)}>{expanded?<ChevronUp size={19}/>:<ChevronDown size={19}/>}</Button></div>
    {expanded&&<div id={id} className="favorite-word-details">
      <section className="favorite-definition"><h5>词典内容</h5>{(dictionary&&!stale)||lexeme?<p className="favorite-definition-source"><strong lang="en">{dictionary&&!stale?(dictionary.headword||item.text):(lexeme?.headword||item.text)}</strong>{lexeme?.pos&&(!dictionary||stale||(dictionary.headword||item.text).toLowerCase()===lexeme.headword)&&<span className="dictionary-pos" lang="en">{' '}{lexeme.pos}</span>}</p>:null}{dictionary&&!stale?<><p className="favorite-definition-source">{dictionary.name}</p>{dictionary.phonetic&&<p className="favorite-phonetic" lang="en">{dictionary.phonetic}</p>}<p className="favorite-dictionary-text">{dictionary.meaning}</p></>:<><p className="favorite-location" role="status">{dictionaryBusy?'正在查询并保存词典释义…':busy&&!resolved?'正在根据原句确认词典词头…':!resolved&&localDictionary?'需要先确认原句中的词头；若未完成，请重试。':dictionaryMessage||(sourceMissing?`已保存词条与当前词头不同，请重新导入 ${dictionary.name} 进行匹配。`:localDictionary?'正在准备词典释义…':'尚未保存词典释义，请先导入词典。')}</p>{!dictionaryBusy&&!busy&&localDictionary&&<Button variant="outline" size="sm" onClick={()=>setRetry(value=>value+1)}>重试词典释义</Button>}</>}</section>
      {analysis&&<section className="favorite-definition"><h5>{analysis.mode==='demo'?'示例解释':'AI 内容'}</h5><p className="favorite-meaning">{analysis.primary}</p>{analysis.modules.map(module=><div className="favorite-ai-module" key={module.label}><h6>{module.label}</h6><ul>{module.items.map((entry,index)=><li key={index}>{entry.entry?<><span className="dictionary-entry-head"><strong lang="en">{entry.entry.headword}</strong>{entry.entry.pos&&<span className="dictionary-pos" lang="en">{entry.entry.pos}</span>}{entry.entry.label&&<span className="dictionary-form-label">{entry.entry.label}</span>}</span>{entry.entry.gloss&&<p>{entry.entry.gloss}</p>}</>:entry.text}</li>)}</ul></div>)}</section>}
      {!analysis&&item.meaning&&<section className="favorite-definition"><h5>已保存释义</h5><p className="favorite-meaning">{item.meaning}</p></section>}
      {!analysis&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>void onTranslate(item.id)}>补充 AI 释义</Button>}
      {!!item.context&&<blockquote className="favorite-context" lang="en">{mark&&mark.end<=item.context.length?<>{item.context.slice(0,mark.start)}<strong className="favorite-word-highlight">{item.context.slice(mark.start,mark.end)}</strong>{item.context.slice(mark.end)}</>:item.context}</blockquote>}
      <p className="favorite-location">{item.chapterTitle}</p>
      <div className="favorite-actions">{item.anchor&&<Button variant="outline" size="sm" disabled={!item.available||!!locating} onClick={()=>void onLocate(item)}>{locating===item.id?'打开中…':item.available?'返回原文':'书籍已移除'}</Button>}<Button variant="ghost" size="sm" disabled={busy} onClick={()=>void onRemove(item.id)}>取消收藏</Button></div>
    </div>}
  </article>;
}
