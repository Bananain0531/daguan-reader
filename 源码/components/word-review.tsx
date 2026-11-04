"use client";
import {useCallback, useEffect, useRef, useState} from 'react';
import {z} from 'zod/v3';
import {ChevronLeft, Check, RotateCcw, LoaderCircle, BookOpen} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {readerJSON} from '@/lib/reader-json';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {listLocalReviews,saveLocalReview} from '@/lib/local-data/favorites';
import {activeLocalWorkspace} from '@/lib/local-data/database';
import {wordReviewItemSchema, wordReviewStateSchema, scheduleWordReview, reviewDelay, type WordReviewItem, type ReviewRating} from '@/lib/word-review';

export default function WordReview({bookId, bookTitle, untranslated, onBack}: {
  bookId: string | null; bookTitle?: string; untranslated: number; onBack: () => void;
}) {
  const [items, setItems] = useState<WordReviewItem[]>([]), [now, setNow] = useState(0);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [phase, setPhase] = useState<'intro' | 'practice' | 'done'>('intro');
  const [queue, setQueue] = useState<string[]>([]), [total, setTotal] = useState(0), [finished, setFinished] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false), [hint, setHint] = useState(false);
  const [notice, setNotice] = useState('');
  const active = useRef(true), working = useRef(false), postController = useRef<AbortController | null>(null);
  const pending = useRef<{favoriteId: string; rating: ReviewRating; expectedVersion: number; eventId: string} | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError('');
    try {
      const data = {items:await listLocalReviews(activeLocalWorkspace(),bookId||undefined),now:Date.now()};
      const parsed = z.array(wordReviewItemSchema).parse(data.items), time = z.number().int().min(0).parse(data.now);
      if (!signal?.aborted && active.current) {setItems(parsed); setNow(time); setPhase('intro'); setQueue([]); pending.current = null;}
    } catch (error) {if (!signal?.aborted && active.current) setError(readerErrorMessage(error,'复习列表暂时无法读取。'));}
    finally {if (!signal?.aborted && active.current) setLoading(false);}
  }, [bookId]);
  useEffect(() => {
    active.current = true; const abort = new AbortController(); void load(abort.signal);
    return () => {active.current = false; abort.abort(); postController.current?.abort();};
  }, [load]);
  const due = items.filter(item => item.review.dueAt <= now).sort((a, b) =>
    Number(a.review.lastReviewedAt === null) - Number(b.review.lastReviewedAt === null) || a.review.dueAt - b.review.dueAt || a.favorite.createdAt - b.favorite.createdAt);
  const current = items.find(item => item.favorite.id === queue[0]), word = current?.favorite;
  const mark = word?.contextHighlight;
  function resetCard() {setRevealed(false); setHint(false); pending.current = null;}
  function start() {
    const next = due.slice(0, 20).map(item => item.favorite.id);
    setQueue(next); setTotal(next.length); setFinished([]); setNotice(''); resetCard(); setPhase(next.length ? 'practice' : 'done');
  }
  async function rate(rating: ReviewRating) {
    if (!current || !revealed || working.current) return;
    working.current = true; setBusy(true); setError('');
    const input = pending.current?.favoriteId === current.favorite.id && pending.current.rating === rating && pending.current.expectedVersion === current.review.version
      ? pending.current : {favoriteId: current.favorite.id, rating, expectedVersion: current.review.version, eventId: crypto.randomUUID()};
    pending.current = input;
    const abort = new AbortController(); postController.current = abort;
    try {
      const data = {review:await saveLocalReview(activeLocalWorkspace(),input),now:Date.now()};
      const review = wordReviewStateSchema.parse(data.review), time = z.number().int().min(0).parse(data.now);
      if (!active.current || abort.signal.aborted) return;
      setItems(values => values.map(item => item.favorite.id === current.favorite.id ? {...item, review} : item)); setNow(time);
      const rest = queue.slice(1);
      if (rating === 'again') rest.splice(Math.min(2, rest.length), 0, current.favorite.id);
      else setFinished(values => [...new Set([...values, current.favorite.id])]);
      setNotice(rating === 'again' ? '这个单词会在本轮稍后再出现；若退出，10 分钟后可继续复习。' : `${current.favorite.text} · 下次复习 ${reviewDelay(review)}`);
      setQueue(rest); resetCard(); if (!rest.length) setPhase('done');
    } catch (error) {if (active.current && !abort.signal.aborted) setError(readerErrorMessage(error,'复习进度保存失败，请重试同一评价。'));}
    finally {working.current = false; if (active.current) setBusy(false);}
  }
  return <section className="word-review" aria-label="收藏单词复习">
    <Button variant="ghost" size="sm" disabled={busy} onClick={onBack}><ChevronLeft size={16}/>返回收藏</Button>
    <div className="review-heading"><span><RotateCcw size={20}/></span><h3>单词复习</h3><p>{bookTitle || '全部书籍的收藏单词'}</p></div>
    {loading && <p className="favorite-status" role="status"><LoaderCircle size={17} className="animate-spin"/>正在读取复习进度…</p>}
    {error && <div className="analysis-error" role="alert"><p>{error}</p><Button variant="outline" size="sm" disabled={busy || loading} onClick={() => void load()}>重新读取复习列表</Button>{phase === 'practice' && <p>当前卡片仍保留，可重试刚才的评价。</p>}</div>}
    {!loading && phase === 'intro' && <>
      <div className="review-stats"><div><strong>{due.length}</strong><span>待复习</span></div><div><strong>{items.filter(item => item.review.lastReviewedAt === null).length}</strong><span>首次回忆</span></div><div><strong>{items.length}</strong><span>收藏单词</span></div></div>
      <p className="analysis-help">先回忆，再展开答案。根据“不认识 / 模糊 / 认识”安排下次复习；不认识的词在本轮穿插重练。每轮最多 20 个。</p>
      {untranslated > 0 && <p className="favorite-location">另有 {untranslated} 个单词尚无释义，可先返回收藏补充意思。</p>}
      <Button className="review-start" disabled={!due.length || !!error} onClick={start}>{due.length ? `开始复习 · ${Math.min(due.length, 20)} 个词` : items.length ? '当前没有到期单词' : '还没有可复习的单词'}</Button>
      {!!items.length && !due.length && <p className="analysis-help">最近一次计划：{new Date(Math.min(...items.map(item => item.review.dueAt))).toLocaleString('zh-CN', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'})}。到期后再来复习。</p>}
    </>}
    {!loading && phase === 'practice' && word && current && <>
      <div className="review-progress"><span>本轮完成 {finished.length} / {total}</span><progress max={Math.max(1, total)} value={finished.length} aria-label="本轮复习进度"/></div>
      <article className="review-card" key={word.id}>
        <p className="review-card-label">回想这个词在原文中的意思</p>
        <h4 lang="en">{word.text}</h4>
        {!revealed && word.context && <><Button variant="ghost" size="sm" aria-expanded={hint} onClick={() => setHint(value => !value)}><BookOpen size={16}/>{hint ? '收起原句提示' : '查看原句提示'}</Button>{hint && <blockquote lang="en">{word.context}</blockquote>}</>}
        {revealed && <div className="review-answer" aria-live="polite">
          <p className="favorite-meaning">{word.meaning}</p>
          {!!word.context && <blockquote lang="en">{mark && mark.end <= word.context.length ? <>{word.context.slice(0, mark.start)}<strong className="favorite-word-highlight">{word.context.slice(mark.start, mark.end)}</strong>{word.context.slice(mark.end)}</> : word.context}</blockquote>}
        </div>}
        <p className="favorite-location">{word.bookTitle} · {word.chapterTitle}{!word.available ? ' · 原书已移除' : ''}</p>
      </article>
      {!revealed ? <Button className="review-reveal" onClick={() => setRevealed(true)}>查看答案</Button> : <div className="review-ratings" aria-label="评价掌握程度">{([['again', '不认识'], ['hard', '模糊'], ['good', '认识']] as const).map(([id, label]) => <Button key={id} variant={id === 'good' ? 'default' : 'outline'} disabled={busy} onClick={() => void rate(id)}>{label}<small>{reviewDelay(scheduleWordReview(current.review, id, now))}</small></Button>)}</div>}
      {busy && <p role="status" className="favorite-status"><LoaderCircle size={16} className="animate-spin"/>正在保存复习进度…</p>}
      <p role="status" className="review-notice">{notice}</p>
    </>}
    {!loading && phase === 'done' && <div className="review-done"><Check size={32}/><h4>本轮复习完成</h4><p>已完成 {finished.length} 个单词，复习进度已保存。</p>{due.length > 0 ? <Button onClick={start}>继续下一轮 · {Math.min(20, due.length)} 个词</Button> : <p className="analysis-help">到期单词会自动加入后续复习。</p>}<Button variant="outline" onClick={onBack}>返回收藏</Button></div>}
  </section>;
}
