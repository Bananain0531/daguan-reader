"use client";
import {readingLocationLabel} from '@/lib/book-content';
import type {ReaderBook} from '@/lib/sample-book';
import type {AnalysisResult, TextAnchor, ReadingCutoff} from '@/lib/analysis-types';
import {displayEvidence} from '@/lib/analysis-evidence';

export default function AnalysisEvidence({result, book, onLocate}: {
  result: AnalysisResult; book: ReaderBook; anchor?: TextAnchor | null; onLocate: (point: ReadingCutoff&{offset?:number}) => void;
}) {
  if (result.task === 'sentence') return null;
  const evidence = displayEvidence(result);
  const primary = evidence.find(item => item.used) || evidence[0];
  if (!primary) return null;
  return <div className="analysis-evidence analysis-evidence-compact">
    <span>依据：</span>
    <button type="button" className="analysis-evidence-link" onClick={() => onLocate({...primary, offset: primary.start ?? 0})}>
      {readingLocationLabel(book, primary)}
    </button>
  </div>;
}
