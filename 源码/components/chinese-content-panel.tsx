'use client';
import {AIConfigurationAction} from './ai-configuration-action';
import type {ReactNode} from 'react';
import {ChatInput, keepChatInputFocus} from './chat-input';
import {SpoilerOption} from './spoiler-option';
import {ChatHistory, ChatTurnQuoteButton} from './chat-history';
import {excerptLocation,ComposerQuote,chatQuoteLabel,type ChatQuote} from './question-source';
import {ReasoningSelect} from './reasoning-select';
import {ChevronRight,LoaderCircle,NotebookPen,Send,Sparkles,Square,Trash2} from 'lucide-react';
import {Button} from './ui/button';
import type {ReaderBook} from '@/lib/sample-book';
import type {ChinesePosition,ChineseRange} from '@/lib/chinese-types';
import type {ChineseAnalysisProgress,ChineseAnalysisResult} from '@/lib/chinese-analysis-types';
import {cleanChineseInlineIds} from '@/lib/chinese-analysis';
import {chineseHistoryWithinScope} from '@/lib/chinese-retrieval';
import PublicAnalysisSources from './public-analysis-sources';
import {ReadingAnswerActivity,type ReadingActivityEntry} from './reading-answer-activity';

export type ChineseContentView='book'|'chapter'|'question'|'depth';
export type ChineseContentTurn={id:string;question:string;result:ChineseAnalysisResult;selection?:ChineseRange;chatQuote?:ChatQuote|null;view?:ChineseContentView;chapter?:number;characters?:boolean;activity?:ReadingActivityEntry[]};
export type ChineseStoppedAnswer={question:string;text:string;view?:ChineseContentView;activity?:ReadingActivityEntry[]};
type Props={
  book:ReaderBook;chapter:number;revision:string;boundary:ChinesePosition;view:ChineseContentView;onView:(view:ChineseContentView)=>void;
  selected:ChineseRange|null;onClearSelection:()=>void;characters:boolean;onCharacters:(value:boolean)=>void;spoilerFree:boolean;onSpoilerFree:(value:boolean)=>void;
  availableExcerpt:ChineseRange|null;onAttachExcerpt:()=>void;
  chatQuote?:ChatQuote|null;onChatQuote?:(quote:ChatQuote|null)=>void;
  conversationId:string;conversationMenu:ReactNode;question:string;onQuestion:(value:string)=>void;turns:ChineseContentTurn[];busy:boolean;error:string;primary:string|null;progress:ChineseAnalysisProgress|null;pendingQuestion:string;
  stopped?:ChineseStoppedAnswer;onClearStopped:()=>void;onRun:()=>void;onSend:()=>void;onStop:()=>void;onClear:()=>void;
  onSummary:(scope:'book'|'chapter')=>void;
  onExample:()=>void;onLocate:(position:ChinesePosition)=>void;onSave:(turn:ChineseContentTurn)=>void;
};
const viewLabels:Record<ChineseContentView,string>={book:'全书梳理',chapter:'本章梳理',question:'阅读提问',depth:'深度解读'};
function ChineseContentAnswer({turn,onLocate,onSave}:{turn:ChineseContentTurn;onLocate:Props['onLocate'];onSave:Props['onSave']}){
  const value=turn.result;
  const primaryCitation=value.citations[0];
  return <div className="analysis-result zh-content-result">
    <ReadingAnswerActivity entries={turn.activity}/>
    <h3>{cleanChineseInlineIds(value.title)}</h3><p className="analysis-primary">{cleanChineseInlineIds(value.primary)}</p><p className="analysis-citation">{value.scope}{value.cached?' · 本机缓存':''}</p>
    {value.sections.map((section,index)=><section className="analysis-module" key={index}><h4>{cleanChineseInlineIds(section.heading)}</h4><p>{cleanChineseInlineIds(section.content)}</p></section>)}
    {primaryCitation&&<div className="analysis-evidence analysis-evidence-compact">
      <span>依据：</span>
      <button type="button" className="analysis-evidence-link" onClick={()=>onLocate({chapter:primaryCitation.chapter,paragraph:primaryCitation.paragraph,offset:primaryCitation.start})}>
        {primaryCitation.chapterTitle} · 第 {primaryCitation.paragraph+1} 段
      </button>
    </div>}
    <PublicAnalysisSources result={value}/>
    <Button variant="outline" size="sm" className="zh-content-save" onClick={()=>onSave(turn)}><NotebookPen size={14}/>保存为原文笔记</Button>
  </div>;
}
export default function ChineseContentPanel(props:Props){
  const {book,selected,spoilerFree,turns,busy,primary,error,progress,chatQuote,onChatQuote}=props;
  const matching=turns.filter(turn=>!spoilerFree||chineseHistoryWithinScope(turn.result.scopeKey,{contentRevision:props.revision,boundary:selected?.end||props.boundary,startChapter:0}));
  const attachChatQuote=(quote:ChatQuote)=>{onChatQuote?.(quote);setTimeout(()=>document.getElementById('zh-content-question')?.focus(),0);};
  const quote=<>
    {(selected||props.availableExcerpt)&&<ComposerQuote attached={selected&&{text:selected.text,location:excerptLocation(book,selected),onClear:props.onClearSelection}}
      candidate={props.availableExcerpt&&{text:props.availableExcerpt.text,location:excerptLocation(book,props.availableExcerpt),attachLabel:'引用',onAttach:props.onAttachExcerpt}} onDismiss={props.onClearSelection} disabled={busy}/>}
    {chatQuote&&<ComposerQuote attached={{text:chatQuote.text,location:chatQuoteLabel(chatQuote),clearLabel:'移除对话引用',onClear:()=>onChatQuote?.(null)}} disabled={busy}/>}
  </>;
  return <div className="zh-content-scroll"><section className="analysis-section zh-content-panel unified-analysis" aria-label="中文阅读问答">
    <section className="plot-conversation" aria-label="中文阅读对话">
      <div className="conversation-reading-area">
        <div className="chat-thread-heading">{props.conversationMenu}{matching.length>0&&<div className="plot-conversation-toolbar"><Button variant="ghost" size="sm" title="清空这段对话" aria-label="清空中文阅读对话" onClick={props.onClear}><Trash2 size={14}/></Button></div>}</div>
        <ChatHistory key={props.conversationId} label="中文阅读问答记录" onQuote={attachChatQuote}>
          {matching.length<turns.length&&<p className="plot-session-note">已隐藏可能涉及未读内容的对话。</p>}
          {!matching.length&&!busy&&!error&&!props.stopped&&<p className="chat-history-empty">想聊聊书里的哪一段？</p>}
          {matching.map(turn=><article key={turn.id} className="plot-turn"><div className="plot-message plot-message-user"><div className="plot-message-head"><span className="plot-message-label">我</span><ChatTurnQuoteButton role="user" text={turn.question} onQuote={attachChatQuote} disabled={busy}/></div><p>{turn.question}</p>{turn.chatQuote&&<details className="plot-turn-quote"><summary>{chatQuoteLabel(turn.chatQuote)}</summary><blockquote>{turn.chatQuote.text}</blockquote></details>}{turn.selection&&<details className="plot-turn-quote"><summary>引用原文</summary><blockquote>{turn.selection.text}</blockquote></details>}</div><div className="plot-message plot-message-assistant"><div className="plot-message-head"><span className="plot-message-label">阅读助手</span><ChatTurnQuoteButton role="assistant" text={[cleanChineseInlineIds(turn.result.primary),...turn.result.sections.map(s=>cleanChineseInlineIds(s.content))].filter(Boolean).join('\n')} onQuote={attachChatQuote} disabled={busy}/></div><ChineseContentAnswer turn={turn} onLocate={props.onLocate} onSave={props.onSave}/></div></article>)}
          {busy&&props.pendingQuestion&&<p className="plot-message plot-message-user">{props.pendingQuestion}</p>}
          {busy&&<div className="analysis-result analysis-preview" aria-live="polite">{props.stopped?.activity?.length?<ReadingAnswerActivity entries={props.stopped.activity} pending/>:<p className="plot-answer-status" role="status"><LoaderCircle className="animate-spin" size={15}/>正在回答…</p>}{primary&&<p className="analysis-primary">{cleanChineseInlineIds(primary)}</p>}{progress&&<p role="status">{progress.completed}/{progress.total}</p>}</div>}
          {error&&<div className="analysis-error" role="alert">{error}<AIConfigurationAction error={error}/></div>}
          {props.stopped&&!busy&&<div className="analysis-result zh-content-stopped"><ReadingAnswerActivity entries={props.stopped.activity} outcome="cancelled"/><p className="analysis-help">已停止，片段已保留。</p><p>{cleanChineseInlineIds(props.stopped.text)}</p><Button variant="ghost" size="sm" onClick={props.onClearStopped}>清除此片段</Button></div>}
        </ChatHistory>
      </div>
      <div className="conversation-shortcuts"><button type="button" disabled={busy} onClick={()=>props.onSummary('book')}>全书总结</button><button type="button" disabled={busy} title={book.chapters[props.chapter]?.title} onClick={()=>props.onSummary('chapter')}>章节总结</button></div>
      <form className="plot-composer" onPointerDown={keepChatInputFocus} onSubmit={event=>{event.preventDefault();props.onSend();}}>
        <ChatInput id="zh-content-question" label="向中文AI提问" context={selected||props.availableExcerpt||chatQuote?quote:null} value={props.question} maxLength={2000} onChange={props.onQuestion} onDesktopEnter={props.onSend}/>
        <div className="plot-composer-actions"><SpoilerOption checked={spoilerFree} disabled={busy} onChange={props.onSpoilerFree} scope={selected?'只参考所选文字及之前的正文':'只参考当前页及之前的正文'}/><ReasoningSelect scope="chinese-chat" disabled={busy}/>{busy?<Button type="button" variant="outline" size="sm" onClick={event=>{event.preventDefault();props.onStop();}}><Square size={12}/>停止</Button>:<Button type="submit" size="sm" disabled={!props.question.trim()}><Send size={14}/>发送</Button>}</div>
      </form>
    </section>
  </section></div>;
}
