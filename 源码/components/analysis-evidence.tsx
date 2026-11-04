"use client";
import {useId, useState} from 'react';
import {ChevronDown, ChevronUp} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {readingLocationLabel} from '@/lib/book-content';
import type {ReaderBook} from '@/lib/sample-book';
import type {AnalysisResult, TextAnchor, ReadingCutoff} from '@/lib/analysis-types';
import {displayEvidence, evidenceExcerpt} from '@/lib/analysis-evidence';

export default function AnalysisEvidence({result, book, anchor, onLocate}: {
  result: AnalysisResult; book: ReaderBook; anchor: TextAnchor | null; onLocate: (point: ReadingCutoff) => void;
}) {
  const [expanded, setExpanded] = useState(false), id = useId();
  const evidence = displayEvidence(result);
  if (result.task === 'sentence') return null;
  if (!evidence.length && !result.source) return null;
  return <div className="analysis-evidence">
    <Button variant="outline" size="sm" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
      {expanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}{expanded ? '收起原文依据' : '查看原文依据'}
    </Button>
    {expanded && <div id={id}>
      {!!evidence.length && <p className="analysis-help">{result.task === 'depth' ? '仅展示最直接支持本次解读的原文片段。' : '“回答已引用”表示解释引用了该段；“检索候选”仅供核对，不代表结论已得到证实。'}</p>}
      {evidence.map(item => <article key={item.id}>
        <strong>{readingLocationLabel(book, item)} · {item.used ? '回答已引用' : '检索候选'}</strong>
        <blockquote lang="en">{result.task === 'depth' ? evidenceExcerpt(item.text, result.primary) : item.text}</blockquote>
        <Button variant="outline" size="sm" onClick={() => onLocate(item)}>在阅读区定位</Button>
      </article>)}
      {!evidence.length && <blockquote lang="en">{result.task === 'depth' ? evidenceExcerpt(result.source, result.primary) : result.source}</blockquote>}
      {!!evidence.length && anchor && <Button variant="ghost" size="sm" onClick={() => onLocate(anchor.start)}>返回所选句</Button>}
    </div>}
  </div>;
}
