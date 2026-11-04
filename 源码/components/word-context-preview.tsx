import type {TextAnchor} from '@/lib/analysis-types';
import type {ReaderBook} from '@/lib/sample-book';
import {readerWordContext} from '@/lib/reader-word-context';

export default function WordContextPreview({book,anchor,word}:{book:ReaderBook;anchor:TextAnchor|null;word:string}){
  const context=readerWordContext(book,anchor,word);
  if(!context)return null;
  return <blockquote className="dictionary-note">{context.text.slice(0,context.start)}<strong>{context.text.slice(context.start,context.end)}</strong>{context.text.slice(context.end)}</blockquote>;
}
