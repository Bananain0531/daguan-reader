"use client";

import {useMemo, useState} from 'react';
import {Bookmark, BookOpen, ChevronLeft, LoaderCircle, RotateCcw} from 'lucide-react';
import WordReview from './word-review';
import FavoriteWordCard from './favorite-word-card';
import {Button} from '@/components/ui/button';
import {Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription} from '@/components/ui/sheet';
import type {Favorite} from '@/lib/favorite-types';
import {useFavorites} from './use-favorites';
import {useMobileLayout} from './use-mobile-layout';
import {usePersistedDictionary} from './use-persisted-dictionary';
import {groupFavoritesByBook} from '@/lib/favorite-context';
import type {LocalDictionary} from '@/lib/dictionary-import';

type FavoriteContentProps = {
  favorites: ReturnType<typeof useFavorites>;
  onLocate: (item: Favorite) => Promise<void>;
  dictionary: LocalDictionary | null;
};

function FavoritesContent({favorites, onLocate, dictionary}: FavoriteContentProps) {
  const [kind, setKind] = useState<'word' | 'sentence'>('word');
  const [bookId, setBookId] = useState<string | null>(null);
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [locating, setLocating] = useState('');
  const [error, setError] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const books = useMemo(() => groupFavoritesByBook(favorites.items), [favorites.items]);
  const book = books.find(group => group.bookId === bookId);
  const items = book?.items.filter(item => item.kind === kind) || [];
  const activeWord = kind === 'word' && selectedWordId ? items.find(item => item.id === selectedWordId) : undefined;

  function openBook(id: string) {
    const next = books.find(group => group.bookId === id);
    setBookId(id);
    setSelectedWordId(null);
    setKind(next?.words ? 'word' : 'sentence');
    setError('');
  }

  async function locate(item: Favorite) {
    setLocating(item.id);
    setError('');
    try {
      await onLocate(item);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '原文暂时无法打开。');
    } finally {
      setLocating('');
    }
  }

  return <>
    {(favorites.loading || favorites.status) &&
      <p className="favorite-status" role="status"><LoaderCircle className="animate-spin" size={17}/>{favorites.status || '正在读取收藏…'}</p>}
    {favorites.keyNotice && <p className="favorite-status" role="status">{favorites.keyNotice}</p>}
    {(favorites.error || error) && <div className="analysis-error" role="alert">
      <p>{favorites.error || error}</p>
      <Button variant="outline" size="sm" disabled={favorites.busy}
        onClick={() => void (favorites.failedId ? favorites.translate(favorites.failedId) : favorites.refresh())}>
        {favorites.failedId ? '重试翻译' : '重新读取'}
      </Button>
    </div>}

    {reviewOpen ? <WordReview key={bookId || 'all'} bookId={bookId} bookTitle={book?.title}
      untranslated={favorites.items.filter(item => item.kind === 'word' && !item.meaning.trim() && (!bookId || item.bookId === bookId)).length}
      onBack={() => setReviewOpen(false)}/> : book ? (activeWord ? <FavoriteWordCard
        key={activeWord.id}
        item={activeWord}
        detailView
        onBack={() => setSelectedWordId(null)}
        busy={favorites.busy}
        locating={locating}
        onLocate={locate}
        onRemove={async id => {
          const res = await favorites.remove(id);
          setSelectedWordId(null);
          return res;
        }}
        onTranslate={favorites.translate}
        localDictionary={dictionary}
        onSaveDictionary={favorites.saveDictionary}
      /> : <>
      <div className="favorite-book-detail">
        <Button variant="ghost" size="sm" onClick={() => {setBookId(null);setSelectedWordId(null);setError('');}}>
          <ChevronLeft size={16}/>全部书籍
        </Button>
        <h3>{book.title}</h3>
        {!book.available && <p className="favorite-location">原书已移除，收藏文字与意思仍保留。</p>}
      </div>
      <div className="favorite-tabs" aria-label="这本书的收藏类型">
        {([['word', '单词收藏'], ['sentence', '短语与句子']] as const).map(([id, label]) =>
          <button key={id} className={`setting-choice ${kind === id ? 'active' : ''}`}
            aria-pressed={kind === id} onClick={() => {setKind(id);setSelectedWordId(null);}}>
            {label}<span>{id === 'word' ? book.words : book.sentences}</span>
          </button>)}
      </div>
      <Button variant="outline" className="favorite-book-review" disabled={!book.words} onClick={() => setReviewOpen(true)}>
        <RotateCcw size={17}/>复习这本书的单词
      </Button>
      {!favorites.loading && !items.length &&
        <p className="favorite-empty">{kind === 'word' ? '这本书还没有单词收藏。' : '这本书还没有短语与句子收藏。'}</p>}
      <div className={kind === 'word' ? 'favorite-word-list' : 'favorite-list'}>
        {items.map(item => item.kind === 'word' ?
          <FavoriteWordCard key={item.id} item={item} busy={favorites.busy} locating={locating} onLocate={locate}
            onSelect={() => setSelectedWordId(item.id)}
            onRemove={favorites.remove} onTranslate={favorites.translate} localDictionary={dictionary} onSaveDictionary={favorites.saveDictionary}/> :
          <article key={item.id} className="favorite-sentence-card">
            <h4 lang="en">{item.text}</h4>
            {item.meaning ? <p className="favorite-meaning">{item.meaning}</p> : <p className="favorite-location">意思待补充</p>}
            <p className="favorite-location">{item.chapterTitle}</p>
            <div className="favorite-actions">
              {!item.meaning.trim() && <Button variant="outline" size="sm" disabled={favorites.busy}
                onClick={() => void favorites.translate(item.id)}>补充意思</Button>}
              {item.anchor && <Button variant="outline" size="sm" disabled={!item.available || !!locating}
                onClick={() => void locate(item)}>
                {locating === item.id ? '打开中…' : item.available ? '查看原文' : '书籍已移除'}
              </Button>}
              <Button variant="ghost" size="sm" disabled={favorites.busy} onClick={() => void favorites.remove(item.id)}>取消收藏</Button>
            </div>
          </article>)}
      </div>
    </>) : !favorites.loading && !books.length ?
      <p className="favorite-empty">暂无收藏</p> :
      !books.length ? null : <>
        <button className="favorite-review-entry" onClick={() => setReviewOpen(true)}>
          <RotateCcw size={21}/>
          <span><strong>复习收藏单词</strong></span>
          <span className="review-entry-count">{favorites.items.filter(item => item.kind === 'word' && item.meaning.trim()).length} 词</span>
        </button>
        <p className="favorite-book-count">{books.length} 本书 · {favorites.items.length} 条收藏</p>
        <div className="favorite-books">
          {books.map(group => <button key={group.bookId} className="favorite-book-card"
            aria-label={`查看《${group.title}》的收藏`} onClick={() => openBook(group.bookId)}>
            <span className="favorite-book-icon"><BookOpen size={22}/></span>
            <span className="favorite-book-caption">
              <strong>{group.title}</strong>
              <span>单词 {group.words} · 短语与句子 {group.sentences}</span>
              {!group.available && <small>原书已移除 · 收藏仍保留</small>}
            </span>
          </button>)}
        </div>
      </>}
  </>;
}

export function MobileRecordFavorites({owner, onLocate}: {
  owner: string;
  onLocate: FavoriteContentProps['onLocate'];
}) {
  const favorites = useFavorites(owner ? 'ready' : 'loading');
  const {dictionary} = usePersistedDictionary(owner);
  return <div className="mobile-favorites-content">
    <FavoritesContent favorites={favorites} dictionary={dictionary} onLocate={onLocate}/>
  </div>;
}

export default function FavoritesPanel({open, onOpenChange, favorites, onLocate, dictionary}: FavoriteContentProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mobile = useMobileLayout();

  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent className="favorites-sheet overflow-y-auto p-6" showCloseButton={!mobile}>
      <SheetHeader className={mobile ? 'mobile-favorites-header p-0!' : 'p-0'}>
        {mobile && <Button variant="ghost" className="mobile-favorites-back self-start" onClick={() => onOpenChange(false)}>
          <ChevronLeft size={18}/>返回
        </Button>}
        <SheetTitle><Bookmark size={19}/>我的收藏</SheetTitle>
        <SheetDescription>按书籍整理词句与意思。</SheetDescription>
      </SheetHeader>
      {open && <FavoritesContent favorites={favorites} dictionary={dictionary} onLocate={async item => {
        await onLocate(item);
        onOpenChange(false);
      }}/>}
    </SheetContent>
  </Sheet>;
}
