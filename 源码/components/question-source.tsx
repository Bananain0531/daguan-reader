import {useState, type ReactNode} from 'react';
import {Check, ChevronDown, ChevronUp, LocateFixed, Quote, X} from 'lucide-react';
import type {ReaderBook} from '@/lib/sample-book';
import type {TextAnchor} from '@/lib/analysis-types';
import './question-source.css';

export type ChatQuote = {
  role: 'user' | 'assistant';
  text: string;
};

export function chatQuoteLabel(quote: ChatQuote): string {
  return quote.role === 'user' ? '引用我的提问' : '引用 AI 回答';
}

export function excerptLocation(book:ReaderBook,{start,end}:TextAnchor) {
  const chapter=book.chapters[start.chapter]?.title||`第 ${start.chapter+1} 章`;
  const first=`第 ${start.paragraph+1} 段`;
  if(start.chapter!==end.chapter){
    const lastChapter=book.chapters[end.chapter]?.title||`第 ${end.chapter+1} 章`;
    return `${chapter} · ${first} 至 ${lastChapter} · 第 ${end.paragraph+1} 段`;
  }
  return `${chapter} · ${start.paragraph===end.paragraph?first:`第 ${start.paragraph+1}–${end.paragraph+1} 段`}`;
}

type Excerpt = {text:string; location:string};
type Props = {
  attached?: (Excerpt & {onClear:()=>void; clearLabel?:string; onLocate?:()=>void}) | null;
  candidate?: (Excerpt & {onAttach:()=>void; attachLabel:string}) | null;
  disabled?:boolean;
  onPick?:()=>void;
  onDismiss?:()=>void;
};

export function ComposerQuote({attached,candidate,disabled,onDismiss}:Props) {
  const [expandedKey,setExpandedKey]=useState<string|null>(null);
  const excerpt=attached||candidate;
  if(!excerpt)return null;
  const key=excerpt.location+'\n'+excerpt.text;
  const expanded=expandedKey===key;
  const replacement=attached&&candidate&&(candidate.text!==attached.text||candidate.location!==attached.location)?candidate:null;
  return <div className="composer-quote" aria-label={attached?'本次提问引用':'待引用选文'}>
    <Quote size={14} aria-hidden="true"/>
    <div><span className="composer-quote-location">{excerpt.location}</span><blockquote className={expanded?'is-expanded':undefined} tabIndex={expanded?0:undefined}>{excerpt.text}</blockquote>
      {replacement&&<button className="composer-quote-replace" type="button" disabled={disabled} aria-label="更换引用" onPointerDown={event=>event.preventDefault()} onClick={replacement.onAttach}><span>{replacement.text}</span><strong>更换引用</strong></button>}
    </div>
    {!attached&&candidate&&<button type="button" disabled={disabled} onPointerDown={event=>event.preventDefault()} onClick={candidate.onAttach}>引用</button>}
    <button type="button" aria-label={expanded?'收起引用全文':'展开引用全文'} aria-expanded={expanded} onClick={()=>setExpandedKey(expanded?null:key)}>{expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button>
    {(attached||onDismiss)&&<button type="button" disabled={disabled} title="移除引用" aria-label="移除提问引用" onClick={attached?.onClear||onDismiss}><X size={14}/></button>}
  </div>;
}

export function QuestionSource({attached,candidate,disabled,onPick}:Props) {
  const [inspected,setInspected] = useState<typeof candidate>(null);
  const inspectingCurrent = !!attached && !!candidate && inspected?.text===candidate.text && inspected.location===candidate.location;
  const pending = !!candidate && !inspectingCurrent;
  const excerpt = pending ? candidate : attached;
  const Icon = !pending && attached ? Check : Quote;
  return <section className="question-source" data-empty={!excerpt || undefined} data-pending={pending || undefined}
    aria-label={pending?'待引用选文':attached?'本次提问引用':'选文引用'}>
    <div className="question-source-heading">
      <Icon size={15} aria-hidden="true"/>
      <span role="status">{pending?'待引用':attached?'已引用':'选文引用'}{excerpt && <small title={excerpt.location}>{excerpt.location}</small>}</span>
      {candidate && attached && <button type="button" onClick={()=>setInspected(inspectingCurrent?null:candidate)}>{inspectingCurrent?'看新选文':'看已引用'}</button>}
      {pending && <button className="question-source-action" type="button" disabled={disabled} onPointerDown={event=>event.preventDefault()} onClick={candidate.onAttach}>{candidate.attachLabel}</button>}
      {!pending && attached?.onLocate && <button type="button" title="定位原文" aria-label="定位原文" onClick={attached.onLocate}><LocateFixed size={15}/></button>}
      {!pending && onPick && <button type="button" disabled={disabled} onClick={onPick}>{attached?'更换引用':'引用选文'}</button>}
      {!pending && attached && <button type="button" title="移除引用" aria-label={attached.clearLabel??'移除提问引用'} disabled={disabled} onClick={attached.onClear}><X size={15}/></button>}
    </div>
    {excerpt ? <blockquote tabIndex={0} aria-label={pending?'待引用原文内容':'引用原文内容'}>{excerpt.text}</blockquote>
      : <p className="question-source-empty">可以选一段原文，也可以直接提问。</p>}
  </section>;
}

export function DepthExcerpt({text,location,onExample,actions}:{text?:string;location?:string;onExample:()=>void;actions?:ReactNode}) {
  return <section className="depth-excerpt" aria-label="解读选文">
    <div><span><Quote size={14} aria-hidden="true"/>{location || '解读选文'}</span>
      <div className="depth-excerpt-actions">{actions}<button type="button" aria-label="选中当前页首句" onClick={onExample}>选用页首句</button></div></div>
    {text ? <blockquote tabIndex={0}>{text}</blockquote> : <p>选取一段原文来解读。</p>}
  </section>;
}
