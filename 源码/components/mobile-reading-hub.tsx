import {ReaderSelect} from './reader-select';
import {useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {BookOpen, Bookmark, ChevronLeft, ChevronRight, Highlighter, Languages, NotebookPen, Settings2} from 'lucide-react';
import {useRouter} from 'next/navigation';
import {useMobileBack} from './mobile-back';
import {MobileRecordFavorites} from './favorites-panel';
import {MobileRecordNavigation, type MobileRecordListState, type RecordKind} from './mobile-record-navigation';
import {Button} from './ui/button';
import type {Favorite} from '@/lib/favorite-types';
import {cachedRecordDetails, readingRecordDetails, readingRecordIndex, type ReadingRecord, type RecordBook, type RecordMode} from '@/lib/local-data/reading-record-index';
import {getLocalBook} from '@/lib/local-data/library';
import {loadLocalChineseBook} from '@/lib/local-data/chinese';
import type {ReaderBook} from '@/lib/sample-book';
import {BookmarkNameEditor} from './bookmark-name-editor';
import type {ChineseColor} from '@/lib/chinese-types';
import type {ReadingMode} from './reader-app-header';

import './mobile-settings.css';
import './reading-records.css';

const colorNames: Record<ChineseColor, string> = {yellow: '黄色', green: '绿色', blue: '蓝色', pink: '粉色'};
const modes = {all: '全部', english: '英文', chinese: '中文', research: '科研'};
const routes = {english: '/', chinese: '/chinese', research: '/research'};
type Page = 'shelf' | 'records' | 'settings' | 'favorites';
// Preserve navigation independently from data, which always belongs to exactly one library.
const savedLists = new Map<string, MobileRecordListState>();
const emptyRows: ReadingRecord[] = [];
const noSubscription = () => () => {};

function RecordColor({color}: {color?: ChineseColor}) {
  return color ? <i className="record-color-dot" data-color={color} role="img" aria-label={colorNames[color]} title={colorNames[color]}/> : null;
}

function recordButtonId(item: {kind: RecordKind; id: string}) {
  return 'reading-record-' + encodeURIComponent(item.kind + ':' + item.id);
}
function bookButtonId(key: string) {return 'record-book-' + encodeURIComponent(key);}

function withBookmarkExcerpt(record: ReadingRecord, book?: ReaderBook): ReadingRecord {
  const point = record.bookmarkPoint;
  if (!point || !book) return record;
  const chapter = book.chapters[point.chapter];
  if (!chapter) return record;
  const paragraph = chapter.paragraphs[point.paragraph] ?? '';
  const source = paragraph.slice(point.offset).trim() || chapter.paragraphs[point.paragraph + 1]?.trim() || paragraph.trim().slice(-100);
  let excerpt = source;
  if (source.length > 120) {
    const prefix = source.slice(0, 120);
    const sentence = prefix.match(/^.*(?:[。！？]|[.!?](?=\s))/su)?.[0];
    const words = /[a-z0-9]/i.test(source[120]) ? prefix.replace(/\s+[a-z0-9'’-]+$/i, '') : prefix;
    excerpt = sentence ?? words.trimEnd() + '…';
  }
  return {...record, location: chapter.title || record.location, quote: excerpt, text: record.note || excerpt || record.location};
}

type Props = {
  mode: ReadingMode;
  desktop?: boolean;
  onClose?: () => void;
  owner: string;
  settings: {label: string; open: () => void; badge?: boolean}[];
  beforeNavigate: () => Promise<boolean>;
};

export default function MobileReadingHub({mode, owner, settings, beforeNavigate, desktop = false, onClose}: Props) {
  const router = useRouter();
  const navigation = useContext(MobileRecordNavigation);
  const viewKey = owner + '\0' + (desktop ? 'desktop' : mode);
  const [initial] = useState(() => navigation?.returnList ?? savedLists.get(viewKey));
  const restored = navigation?.returnList;
  const [page, setPage] = useState<Page>(restored?.page ?? (desktop ? 'records' : 'shelf'));
  const [recordMode, setRecordMode] = useState<RecordMode>(initial?.mode ?? (desktop ? 'all' : mode));
  const [color, setColor] = useState<ChineseColor | 'none' | ''>(initial?.color ?? '');
  const [kind, setKind] = useState<RecordKind | ''>(initial?.kind ?? '');
  const [limit, setLimit] = useState(initial?.limit ?? 40);
  const [booksLimit, setBooksLimit] = useState(initial?.booksLimit ?? 40);
  const [openedBook, setOpenedBook] = useState(initial?.openedBook ?? '');
  const [openedRecord, setOpenedRecord] = useState(initial?.openedRecord);
  const recordView = openedRecord ? 'detail' : openedBook ? 'book' : 'books';
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');
  const recordsPage = useRef<HTMLElement>(null);
  const booksScroll = useRef(initial?.booksScroll ?? 0);
  const entriesScroll = useRef(initial?.entriesScroll ?? 0);
  const destination = useRef<{top: number; focus: string} | null>(
    initial ? {top: initial.scrollTop, focus: 'mobile-record-title'} : null
  );

  useEffect(() => {
    if (restored) navigation?.clearReturnList();
  }, [restored, navigation]);

  const inRecords = page === 'records' || page === 'favorites';
  const index = useMemo(() => readingRecordIndex(owner), [owner]);
  const version = useSyncExternalStore(page === 'records' ? index.subscribe : noSubscription, index.snapshot, index.snapshot);
  useEffect(() => page === 'records' ? index.observe(recordMode) : undefined, [index, recordMode, page]);
  const view = useMemo(() => index.view(recordMode, kind, color), [index, recordMode, kind, color, version]);
  const groups = view.groups;
  const selected = openedBook && groups.find(({book}) => book.mode + ':' + book.id === openedBook)?.book || undefined;
  const [detailRows, setDetailRows] = useState<{owner:string; book:RecordBook; rows: ReadingRecord[]; error?:boolean}>();
  useEffect(() => {
    if (page !== 'records' || !selected || cachedRecordDetails(selected)) return;
    let active = true;
    void readingRecordDetails(owner, selected).then(rows => {
      if (active) setDetailRows({owner, book:selected, rows});
    }, () => {if (active) setDetailRows({owner, book:selected, rows:[], error:true});});
    return () => {active = false;};
  }, [owner, page, selected]);
  const priorRows = detailRows?.owner === owner && detailRows.book.id === selected?.id && detailRows.book.mode === selected?.mode ? detailRows : undefined;
  const records = cachedRecordDetails(selected) ?? priorRows?.rows;
  const pending = view.pending || index.waitingForBook(openedBook) || !!selected && !records;
  const readError = view.error || priorRows?.book === selected && !!priorRows?.error;
  const top = useRef(initial?.scrollTop ?? 0);
  useLayoutEffect(() => {
    if (page !== 'records') return;
    const current = listState('records');
    current.scrollTop = top.current;
    savedLists.set(viewKey, current);
    if (savedLists.size > 12) savedLists.delete(savedLists.keys().next().value!);
  }, [viewKey, page, recordMode, kind, color, booksLimit, limit, openedBook, openedRecord]);

  useLayoutEffect(() => {
    const target = destination.current;
    if (page !== 'records' || pending || !target || !recordsPage.current) return;
    destination.current = null;
    recordsPage.current.scrollTop = target.top;
    const element = document.getElementById(target.focus) ?? document.getElementById('mobile-record-title');
    element?.focus({preventScroll: true});
  }, [page, recordView, pending]);

  function openPage(target: Page) {
    if (desktop && target === 'shelf') {onClose?.(); return;}
    if (target === 'records') {
      if (page === 'records') {
        if (openedBook) destination.current = {top: booksScroll.current, focus: bookButtonId(openedBook)};
        setOpenedBook('');
        setOpenedRecord(undefined);
      } else {
        destination.current = {top: top.current, focus: 'mobile-record-title'};
      }
    }
    setError('');
    setPage(target);
  }

  function selectMode(target: RecordMode) {
    if (target === recordMode) return;
    setRecordMode(target);
    setOpenedBook('');
    setOpenedRecord(undefined);
    setColor('');
    setKind('');setBooksLimit(40);
    setLimit(40);
    setError('');
  }

  useMobileBack(page === 'shelf' ? undefined : () => {
    if (page === 'records' && openedBook) return backToList();
    openPage(page === 'favorites' ? 'records' : 'shelf');
    return true;
  });

  async function go(target: string, list?: MobileRecordListState) {
    if (moving) return false;
    setMoving(true);
    try {
      if (!await beforeNavigate()) {
        setError('阅读状态尚未保存，请重试保存后再打开。');
        return false;
      }
      if (list && navigation) {
        navigation.openRecord(target, list);
      } else {
        openPage('shelf');
        router.push(target);
      }
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '暂时无法打开，请重试。');
      return false;
    } finally {
      setMoving(false);
    }
  }

  function listState(source: MobileRecordListState['page']): MobileRecordListState {
    return {
      page: source, mode: recordMode, kind, color, limit, booksLimit, openedBook, openedRecord,
      booksScroll: booksScroll.current, entriesScroll: entriesScroll.current,
      scrollTop: recordsPage.current?.scrollTop ?? 0,
    };
  }

  function locate(record: ReadingRecord) {
    const key = record.mode === 'research' ? 'paper' : 'book';
    const query = new URLSearchParams({[key]: record.bookId, record: record.id});
    void go(routes[record.mode] + '?' + query, listState('records'));
  }

  async function locateFavorite(item: Favorite) {
    if (!item.available || !item.anchor) throw new Error('这条收藏没有可打开的原文位置。');
    const query = new URLSearchParams({book: item.bookId, record: 'favorite:' + item.id});
    if (!await go('/?' + query, listState('favorites'))) throw new Error('暂时无法打开原文，请重试。');
  }

  const settingGroups = [
    {title:'阅读与外观',items:settings.filter(item=>/阅读设置|词典/.test(item.label))},
    {title:'本地资料',items:settings.filter(item=>/资料|备份/.test(item.label))},
    {title:'应用',items:settings.filter(item=>!/阅读设置|词典|资料|备份/.test(item.label))},
  ];
  const kinds: RecordKind[] = ['笔记', '高亮', '书签'];
  const activeFilters = Number(!!kind) + Number(!!color);
  const bookRecords = useMemo(() => (records ?? emptyRows).filter(item => {
    const matchesType = !kind || item.kind === kind || (kind === '笔记' && item.kind === '高亮' && !!item.note);
    return matchesType && (!color || (item.color ?? 'none') === color);
  }), [records, kind, color]);
  const visible = useMemo(() => bookRecords.slice(0, limit), [bookRecords, limit]);
  const activeRecord = openedRecord && bookRecords.find(item => item.kind === openedRecord.kind && item.id === openedRecord.id);
  const bookmark = activeRecord?.bookmarkPoint ? activeRecord : visible.find(record => record.bookmarkPoint);
  const bookmarkMode = bookmark?.mode, bookmarkBookId = bookmark?.bookId;
  const [bookmarkSource, setBookmarkSource] = useState<{owner: string; mode: ReadingMode; book: ReaderBook} | null>(null);
  useEffect(() => {
    let active = true;
    setBookmarkSource(null);
    if (!bookmarkBookId || (bookmarkMode !== 'english' && bookmarkMode !== 'chinese')) return;
    const load = bookmarkMode === 'english' ? getLocalBook(owner, bookmarkBookId)
      : loadLocalChineseBook(owner, bookmarkBookId).then(value => value.book);
    void load.then(book => {if (active) setBookmarkSource({owner, mode: bookmarkMode, book});}).catch(() => {});
    return () => {active = false;};
  }, [owner, bookmarkBookId, bookmarkMode]);
  const sourceBook = bookmarkSource?.owner === owner && bookmarkSource.mode === bookmarkMode
    && bookmarkSource.book.id === bookmarkBookId ? bookmarkSource.book : undefined;
  const entries = useMemo(() => visible.map(record => withBookmarkExcerpt(record, sourceBook)), [visible, sourceBook]);
  const detail = activeRecord && withBookmarkExcerpt(activeRecord, sourceBook);

  function enterBook(key: string) {
    booksScroll.current = recordsPage.current?.scrollTop ?? 0;
    entriesScroll.current = 0;
    destination.current = {top: 0, focus: 'mobile-record-title'};
    setLimit(40);
    setOpenedBook(key);
  }

  function enterRecord(record: ReadingRecord) {
    entriesScroll.current = recordsPage.current?.scrollTop ?? 0;
    destination.current = {top: 0, focus: 'mobile-record-title'};
    setOpenedRecord({id: record.id, kind: record.kind});
    setError('');
  }

  function backToList() {
    if (moving) return true;
    setError('');
    if (openedRecord) {
      destination.current = {top: entriesScroll.current, focus: recordButtonId(openedRecord)};
      setOpenedRecord(undefined);
    } else {
      destination.current = {top: booksScroll.current, focus: bookButtonId(openedBook)};
      setOpenedBook('');
    }
    return true;
  }

  function clearFilters() {setColor('');setKind('');setLimit(40);setBooksLimit(40);}
  const pageTitle = openedRecord?.kind ?? (openedBook ? selected?.title ?? '本书记录' : '笔记与摘录');

  const DetailIcon = openedRecord?.kind === '书签' ? Bookmark : openedRecord?.kind === '高亮' ? Highlighter : NotebookPen;

  return <>
    {inRecords && <section ref={recordsPage} onScroll={event => {
      top.current = event.currentTarget.scrollTop;
      const saved = savedLists.get(viewKey);
      if (saved) saved.scrollTop = top.current;
    }} className={desktop ? "desktop-records-page" : "mobile-hub-page"} data-hub-page="records" data-record-view={recordView} aria-labelledby="mobile-record-title" hidden={page !== 'records'}>
      <header key={'heading-' + recordView} className={recordView === 'detail' ? 'record-entry-nav' : 'mobile-hub-heading records-page-heading'}>
        {openedBook && <button type="button" className="records-back" onClick={backToList} disabled={moving}><ChevronLeft size={16} aria-hidden="true"/>{openedRecord ? '返回本书记录' : '返回笔记与摘录'}</button>}
        {(recordView !== 'detail' || pending || !detail) && <div className="records-page-title-row">
          <h1 id="mobile-record-title" tabIndex={-1}>{pageTitle}</h1>
          {recordView === 'book' && !pending && <span className="records-book-summary-badge">{selected && recordMode === 'all' ? `${modes[selected.mode]} · ` : ''}共 {bookRecords.length} 条记录</span>}
        </div>}
        {desktop && !openedBook && <button type="button" className="records-back" onClick={() => openPage('shelf')}><ChevronLeft size={16} aria-hidden="true"/>返回书库</button>}
      </header>
      <div key={recordView} className="mobile-hub-content">
        {recordView === 'books' && <>
          <div className="records-toolbar">
            <div className="mobile-hub-segments" role="group" aria-label="记录模式">
              {(Object.keys(modes) as RecordMode[]).map(value => <button type="button" key={value} aria-pressed={recordMode === value} onClick={() => selectMode(value)}>{modes[value]}</button>)}
            </div>
          </div>
          <div id="record-filters" className="mobile-record-filters">
            <ReaderSelect label="按记录类型筛选" value={kind} disabled={!view.hasRecords}
              onChange={value => {setKind(value);setLimit(40);setBooksLimit(40);}}
              options={[{value: '', label: '全部类型'}, ...kinds.map(value => ({value, label: value}))]}/>
            <ReaderSelect label="按标记颜色筛选" value={color} disabled={!view.hasRecords}
              onChange={value => {setColor(value);setLimit(40);setBooksLimit(40);}}
              options={[{value: '', label: '全部颜色'}, ...(Object.keys(colorNames) as ChineseColor[]).map(value => ({value, label: colorNames[value]})), {value: 'none', label: '无颜色'}]}/>
            {activeFilters>0&&<Button variant="ghost" onClick={clearFilters}>清除筛选</Button>}
          </div>
          {!desktop && recordMode === 'english' && <button type="button" className="mobile-favorites-entry records-favorites" onClick={() => openPage('favorites')}><Languages size={16} aria-hidden="true"/><span>词句收藏与复习</span><ChevronRight size={15} aria-hidden="true"/></button>}
        </>}
        {recordView === 'book' && ((records?.length ?? 0) > 1 || activeFilters > 0) && (
          <div className="mobile-record-filters records-inbook-filters">
            <ReaderSelect label="按记录类型筛选" value={kind}
              onChange={value => {setKind(value);setLimit(40);}}
              options={[{value: '', label: '全部类型'}, ...kinds.map(value => ({value, label: value}))]}/>
            <ReaderSelect label="按标记颜色筛选" value={color}
              onChange={value => {setColor(value);setLimit(40);}}
              options={[{value: '', label: '全部颜色'}, ...(Object.keys(colorNames) as ChineseColor[]).map(value => ({value, label: colorNames[value]})), {value: 'none', label: '无颜色'}]}/>
            {activeFilters>0&&<Button variant="ghost" onClick={clearFilters}>清除筛选</Button>}
          </div>
        )}
        {error && <p className="mobile-hub-error" role="alert">{error}</p>}
        {readError && !error && <p className="mobile-hub-error" role="alert">暂时无法读取阅读记录，请切换页面后重试。</p>}
        {pending && <p className="mobile-hub-empty" role="status">正在读取记录…</p>}
        {!pending && recordView === 'books' && (groups.length ? <div className="records-book-groups">
            {groups.slice(0,booksLimit).map(({book,stat}) => {const key = book.mode + ':' + book.id;return <section className="records-book-group" key={key}>
              <h2 className="records-book-heading"><button type="button" className="records-book-toggle" id={bookButtonId(key)} onClick={() => enterBook(key)}>
                <span className="records-book-icon"><BookOpen size={19} aria-hidden="true"/></span>
                <span className="records-book-name"><strong>{book.title}</strong>{recordMode === 'all' && <small>{modes[book.mode]}</small>}</span>
                <span className="records-book-count">{stat.count} 条记录</span><ChevronRight size={17} aria-hidden="true"/>
              </button></h2>
            </section>;})}
            {groups.length > booksLimit && <button type="button" className="mobile-hub-action records-show-more" onClick={() => setBooksLimit(value => value + 40)}>显示更多书籍</button>}
          </div> : !readError && !error && <div className="mobile-record-empty"><BookOpen size={24} aria-hidden="true"/>
            <strong>{view.hasRecords ? '没有符合筛选的记录' : '还没有' + (recordMode === 'all' ? '' : modes[recordMode]) + '阅读记录'}</strong>
          </div>)}
        {!pending && recordView === 'book' && <>
            <ul className="mobile-record-list">{entries.map(record => {
              const primaryQuote = record.quote || record.text;
              const secondaryNote = record.note && record.quote && record.note.trim() !== record.quote.trim() ? record.note.trim() : '';
              return <li key={recordButtonId(record)}><button type="button" className="record-card-button" id={recordButtonId(record)} onClick={() => enterRecord(record)}>
                <span className="mobile-record-copy">
                  <span className="record-card-meta">
                    <span className="record-card-badge" data-kind={record.kind}><RecordColor color={record.color}/><b>{record.kind}</b></span>
                    {record.location && <span className="record-card-location">{record.location}</span>}
                    {record.time > 0 && <time className="record-card-time" dateTime={new Date(record.time).toISOString()}>{new Date(record.time).toLocaleDateString('zh-CN')}</time>}
                  </span>
                  <strong className="record-card-quote">{primaryQuote}</strong>
                  {secondaryNote && <span className="record-card-note">{secondaryNote}</span>}
                </span>
                <ChevronRight size={17} className="record-card-chevron" aria-hidden="true"/>
              </button></li>;
            })}</ul>
            {bookRecords.length > limit && <button type="button" className="mobile-hub-action records-show-more" onClick={() => setLimit(value => value + 40)}>显示更多记录</button>}
            {!entries.length && !readError && !error && <p className="mobile-record-empty">这本书目前没有符合条件的记录。</p>}
          </>}
        {!pending && recordView === 'detail' && (detail ? <article className="record-entry-detail">
            <header className="record-entry-header">
              <h1 id="mobile-record-title" tabIndex={-1}><DetailIcon size={23} strokeWidth={1.6} aria-hidden="true"/>{detail.kind}</h1>
              <time dateTime={new Date(detail.time).toISOString()}>{new Date(detail.time).toLocaleDateString('zh-CN')}</time>
            </header>
            <div className="record-entry-source">
              <p>{detail.book}</p>
              {detail.location && <span className="record-entry-location"><RecordColor color={detail.color}/>{detail.location}</span>}
            </div>
            {detail.quote && <blockquote>{detail.quote}</blockquote>}
            {detail.note && <p className="record-entry-note">{detail.note}</p>}
            <footer className="record-entry-actions">
              <Button className="record-source-action" type="button" disabled={moving} onClick={() => locate(detail)}>查看原文<ChevronRight size={16} aria-hidden="true"/></Button>
              {detail.kind === '书签' &&
                <BookmarkNameEditor key={detail.id} owner={owner} mode={detail.mode} bookId={detail.bookId} id={detail.id} name={detail.note ?? ''}/>}
            </footer>
          </article> : !readError && !error && <p className="mobile-record-empty">这条记录已不在当前资料库中。</p>)}
      </div>
    </section>}
    {page === 'favorites' && <section className="mobile-hub-page mobile-favorites-page" data-hub-page="favorites" aria-labelledby="mobile-favorites-title">
      <header className="mobile-hub-heading mobile-favorites-header">
        <button type="button" className="mobile-favorites-back" onClick={() => openPage('records')}><ChevronLeft size={20} aria-hidden="true"/>返回</button>
        <h1 id="mobile-favorites-title">词句收藏与复习</h1>
      </header>
      <MobileRecordFavorites owner={owner} onLocate={locateFavorite}/>
    </section>}
    {page === 'settings' && <section className="mobile-hub-page" data-hub-page="settings" aria-labelledby="mobile-settings-title">
      <header className="mobile-hub-heading">
        <h1 id="mobile-settings-title">设置</h1>
        
      </header>
      <div className="mobile-hub-content">
        {error && <p className="mobile-hub-error" role="alert">{error}</p>}
        <div className="mobile-settings-groups">{settingGroups.map((group,index)=><section className="mobile-settings-group" key={group.title} aria-labelledby={'mobile-setting-group-'+index}>
          <h2 id={'mobile-setting-group-'+index}>{group.title}</h2>
          {group.items.map(item=><button type="button" className="mobile-hub-action" key={item.label} aria-label={item.label} onClick={item.open}><span className="mobile-hub-action-label"><strong>{item.label}</strong>{item.badge&&<i className="reader-update-red-dot" aria-hidden="true"/>}</span><ChevronRight size={17}/></button>)}
          {index===0&&!settings.some(item=>item.label==='词典管理')&&<button type="button" className="mobile-hub-action" onClick={()=>void go('/?tool=dictionary')} disabled={moving}><span><strong>词典管理</strong></span><ChevronRight size={17}/></button>}
        </section>)}</div>
      </div>
    </section>}
    {!desktop && <nav className="mobile-library-nav" aria-label="手机主导航">
      <button type="button" aria-current={page === 'shelf' ? 'page' : undefined} onClick={() => openPage('shelf')}><BookOpen size={19}/>书库</button>
      <button type="button" aria-current={inRecords ? 'page' : undefined} onClick={() => openPage('records')}><Bookmark size={19}/>记录</button>
      <button type="button" aria-current={page === 'settings' ? 'page' : undefined} onClick={() => openPage('settings')}><span className="mobile-nav-icon-wrap"><Settings2 size={19}/>{settings.some(item=>item.badge)&&<i className="reader-update-red-dot" aria-hidden="true"/>}</span>设置</button>
    </nav>}
  </>;
}
