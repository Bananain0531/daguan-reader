"use client";
import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,Sparkles,BookOpen,Trash2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import type {Favorite,FavoriteDictionary} from '@/lib/favorite-types';
import type {LocalDictionary} from '@/lib/dictionary-import';
import {lookupFavoriteDictionary,favoriteDictionaryNeedsRefresh} from '@/lib/favorite-dictionary';
import {normalizeContextualWordAnalysis,wordLexemeFromAnalysis,wordLexemeResolved} from '@/lib/word-lexeme';

export default function FavoriteWordCard({item,busy,locating,onLocate,onRemove,onTranslate,localDictionary,onSaveDictionary,detailView=false,onSelect,onBack}:{
  item:Favorite;busy:boolean;locating:string;onLocate:(item:Favorite)=>Promise<void>;onRemove:(id:string)=>Promise<unknown>;onTranslate:(id:string)=>Promise<unknown>;localDictionary:LocalDictionary|null;onSaveDictionary:(id:string,dictionary:FavoriteDictionary)=>Promise<unknown>;
  detailView?:boolean;onSelect?:()=>void;onBack?:()=>void;
}){
  const dictionary=item.details.dictionary,analysis=item.details.ai?normalizeContextualWordAnalysis(item.text,item.details.ai):undefined,mark=item.contextHighlight;
  const [dictionaryBusy,setDictionaryBusy]=useState(false),[dictionaryMessage,setDictionaryMessage]=useState(''),[retry,setRetry]=useState(0),metadataAttempt=useRef('');
  const lexeme=wordLexemeFromAnalysis(analysis,item.text),resolved=wordLexemeResolved(analysis,item.text),baseForms=JSON.stringify({lexeme:analysis?.lexeme,forms:analysis?.modules.filter(module=>module.label==='原形与词性')});
  const needsRefresh=!!localDictionary&&favoriteDictionaryNeedsRefresh(dictionary,localDictionary,item.text,analysis);
  const stale=!!dictionary&&(needsRefresh||!!lexeme&&(dictionary.headword||item.text).trim().toLowerCase()!==lexeme.headword);
  const sourceMissing=stale&&(!localDictionary||dictionary.name!==localDictionary.name.slice(0,300));
  const briefMeaning=(analysis?.primary||item.meaning||dictionary?.meaning||'').split(/\r?\n/)[0]?.trim()||'';
  const hasRichModules=Boolean(analysis?.modules?.length);

  useEffect(()=>{
    if(!detailView||!localDictionary||resolved||busy||dictionary&&dictionary.name!==localDictionary.name.slice(0,300))return;
    const key=item.id+':'+retry;if(metadataAttempt.current===key)return;metadataAttempt.current=key;
    setDictionaryMessage('正在根据原句确认词典词头…');void onTranslate(item.id);
  },[detailView,localDictionary,item.id,resolved,busy,dictionary,retry,onTranslate]);

  useEffect(()=>{if(!detailView||!localDictionary||!resolved||!needsRefresh){setDictionaryBusy(false);return;}let active=true;setDictionaryBusy(true);setDictionaryMessage('');
    void lookupFavoriteDictionary(localDictionary,item.text,analysis).then(async entry=>{if(!active)return;if(!entry){setDictionaryMessage(lexeme?`当前词典未收录词头 ${lexeme.headword}。`:'当前词典未收录原词；原句中的词头暂不能确定。');return;}await onSaveDictionary(item.id,entry);}).catch(error=>{if(active)setDictionaryMessage(error instanceof Error?error.message:'词典释义暂未保存，请重试。');}).finally(()=>{if(active)setDictionaryBusy(false);});
    return()=>{active=false;};
  },[detailView,localDictionary,item.id,item.text,dictionary,baseForms,resolved,needsRefresh,retry,onSaveDictionary]);

  if(!detailView){
    return <article className="favorite-word-item">
      <button type="button" className="favorite-word-row" onClick={onSelect} aria-label={`查看 ${item.text} 的收藏详情`}>
        <div className="favorite-word-row-main">
          <div className="favorite-word-row-head">
            <h4 lang="en">{item.text}</h4>
            {lexeme?.pos&&<span className="dictionary-pos" lang="en">{lexeme.pos}</span>}
            {lexeme?.headword&&lexeme.headword.toLowerCase()!==item.text.toLowerCase()&&<span className="favorite-word-lemma" lang="en">→ {lexeme.headword}</span>}
          </div>
          <p className="favorite-word-row-meaning">{briefMeaning||'点击查看单词详情与 AI 解析'}</p>
        </div>
        <ChevronRight size={17} className="favorite-word-row-chevron" aria-hidden="true"/>
      </button>
    </article>;
  }

  return <article className="favorite-word-detail-page">
    {onBack&&<div className="favorite-detail-topbar">
      <Button variant="ghost" size="sm" className="favorite-detail-back" onClick={onBack}>
        <ChevronLeft size={16}/>返回单词列表
      </Button>
      <span className="favorite-detail-chapter">{item.chapterTitle}</span>
    </div>}

    <header className="favorite-detail-hero">
      <div className="favorite-detail-title-row">
        <h4 lang="en">{item.text}</h4>
        {(lexeme?.pos||dictionary?.phonetic)&&<div className="favorite-detail-badges">
          {dictionary?.phonetic&&<span className="favorite-phonetic-pill" lang="en">{dictionary.phonetic}</span>}
          {lexeme?.pos&&<span className="favorite-pos-pill" lang="en">{lexeme.pos}</span>}
          {lexeme?.headword&&lexeme.headword.toLowerCase()!==item.text.toLowerCase()&&<span className="favorite-lemma-pill" lang="en">原形 {lexeme.headword}</span>}
        </div>}
      </div>
      {(analysis?.primary||item.meaning)&&<p className="favorite-detail-primary">{analysis?.primary||item.meaning}</p>}
    </header>

    {!!item.context&&<section className="favorite-detail-section">
      <h5>原句语境</h5>
      <blockquote className="favorite-context" lang="en">{mark&&mark.end<=item.context.length?<>{item.context.slice(0,mark.start)}<strong className="favorite-word-highlight">{item.context.slice(mark.start,mark.end)}</strong>{item.context.slice(mark.end)}</>:item.context}</blockquote>
    </section>}

    <section className="favorite-detail-section">
      <div className="favorite-detail-section-head">
        <h5>本地词典</h5>
        {dictionary&&!stale&&<span className="definition-tag">{dictionary.name}</span>}
      </div>
      {dictionary&&!stale?<div className="favorite-dictionary-card">
        {(dictionary.headword||lexeme?.pos)&&<p className="favorite-definition-source"><strong lang="en">{dictionary.headword||item.text}</strong>{lexeme?.pos&&<span className="dictionary-pos" lang="en">{' '}{lexeme.pos}</span>}</p>}
        <p className="favorite-dictionary-text">{dictionary.meaning}</p>
      </div>:<div className="favorite-dictionary-empty">
        <p className="favorite-location" role="status">{dictionaryBusy?'正在查询并保存词典释义…':busy&&!resolved?'正在根据原句确认词典词头…':!resolved&&localDictionary?'需要先确认原句中的词头；若未完成，请重试。':dictionaryMessage||(sourceMissing?`已保存词条与当前词头不同，请重新导入 ${dictionary.name} 进行匹配。`:localDictionary?'正在准备词典释义…':'尚未导入自定义词典，可在阅读器「词典」中导入 MDX / CSV / JSON 词库。')}</p>
        {!dictionaryBusy&&!busy&&localDictionary&&<Button variant="outline" size="sm" onClick={()=>setRetry(value=>value+1)}>重试词典释义</Button>}
      </div>}
    </section>

    <section className="favorite-detail-section">
      <div className="favorite-detail-section-head">
        <h5>{analysis?.mode==='demo'?'示例解析':'AI 词汇解析'}</h5>
        {!hasRichModules&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>void onTranslate(item.id)}>
          <Sparkles size={14}/>{busy?'正在生成…':analysis?'补全词汇拓展':'生成 AI 解析'}
        </Button>}
      </div>
      {hasRichModules?<div className="favorite-ai-modules-grid">
        {analysis!.modules.map(module=><div className="favorite-ai-module" key={module.label}>
          <h6>{module.label}</h6>
          <ul className={module.items.some(entry=>entry.entry)?'dictionary-entries':undefined}>
            {module.items.map((entry,index)=><li key={index}>{entry.entry?<div className="dictionary-entry"><div className="dictionary-entry-head"><strong lang="en">{entry.entry.headword}</strong>{entry.entry.pos&&<span className="dictionary-pos" lang="en">{entry.entry.pos}</span>}{entry.entry.label&&<span className="dictionary-form-label">{entry.entry.label}</span>}</div>{entry.entry.gloss&&entry.entry.gloss!==entry.entry.label&&<span className="dictionary-entry-gloss">{entry.entry.gloss}</span>}</div>:entry.text}</li>)}
          </ul>
        </div>)}
      </div>:!analysis&&!item.meaning?<p className="favorite-location">尚未保存 AI 解析，点击右上角按钮即可生成完整词义、派生词与搭配。</p>:<p className="favorite-location">当前仅保存基础词义，点击「补全词汇拓展」可获取原形、派生、搭配与近反义词。</p>}
    </section>

    <footer className="favorite-detail-actions">
      {item.anchor&&<Button variant="outline" size="sm" disabled={!item.available||!!locating} onClick={()=>void onLocate(item)}>
        <BookOpen size={15}/>{locating===item.id?'打开中…':item.available?'查看原文':'书籍已移除'}
      </Button>}
      <Button variant="ghost" size="sm" className="favorite-remove-btn" disabled={busy} onClick={()=>void onRemove(item.id)}>
        <Trash2 size={15}/>取消收藏
      </Button>
    </footer>
  </article>;
}
