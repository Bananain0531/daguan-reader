'use client';

import {useMemo} from 'react';
import {Search} from 'lucide-react';
import type {ReaderBook} from '@/lib/sample-book';
import type {PagedPosition} from '@/lib/paged-reader';

export function BookTextSearch({book, query, onQuery, onLocate}: {book: ReaderBook; query: string; onQuery: (value: string) => void; onLocate: (point: PagedPosition) => void}) {
  const hits = useMemo(() => {
    const results: (PagedPosition & {excerpt: string})[] = [];
    const text = query.trim();
    if (!text) return results;
    const escaped = Array.from(text, char => '\\^$.*+?()[]{}|'.includes(char) ? '\\' + char : char).join('');
    const pattern = new RegExp(escaped, 'iu');
    for (const [chapter, section] of book.chapters.entries()) {
      for (const [paragraph, line] of section.paragraphs.entries()) {
        const match = pattern.exec(line);
        if (!match) continue;
        const offset = match.index;
        results.push({chapter, paragraph, offset, excerpt: line.slice(Math.max(0, offset - 18), offset + 90)});
        if (results.length >= 80) return results;
      }
    }
    return results;
  }, [book, query]);
  return <>
    <label className="zh-search"><Search size={15}/><input aria-label="搜索书中原文" placeholder="搜索书中的文字" value={query} maxLength={200} onChange={event => onQuery(event.target.value)}/></label>
    <div className="zh-search-results">{hits.map(({chapter, paragraph, offset, excerpt}) =>
      <button type="button" key={chapter + ':' + paragraph} onClick={() => onLocate({chapter, paragraph, offset})}>
        <small>{book.chapters[chapter].title}</small><p>{excerpt}</p>
      </button>)}
      {query.trim() && !hits.length && <p role="status">没有找到相关原文。</p>}
    </div>
  </>;
}
