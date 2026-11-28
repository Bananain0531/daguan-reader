import {Children, createContext, useContext, useEffect, type CSSProperties, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type Ref} from 'react';
import {BookOpen, ChevronRight, Ellipsis, LayoutGrid, List, LoaderCircle, Upload} from 'lucide-react';
import {getWorkspaceSession, setWorkspaceSession} from '@/lib/reading-workspace-session';
import {useMobileLayout} from './use-mobile-layout';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from './ui/sheet';
import {shelfCoverAssignments} from '@/lib/shelf-cover';
import './book-shelf.css';
import {PreprocessButton} from './preprocess-button';

type ShelfMode = 'english' | 'chinese' | 'research';
type ShelfPosition = {scrollTop: number; bookId?: string; offset?: number};
type ShelfView = {query: string; sort: string; preview?: boolean; position?: ShelfPosition};

export function getShelfView(owner: string, mode: ShelfMode) {
  return getWorkspaceSession<ShelfView>(owner, mode, 'shelf-view', 'v1');
}

function readPosition(shelf: HTMLElement): ShelfPosition {
  const {scrollTop} = shelf;
  if (scrollTop <= 0) return {scrollTop: 0};
  const top = shelf.getBoundingClientRect().top;
  const slots = shelf.querySelector('.reading-shelf-grid')?.children;
  if (!slots) return {scrollTop};
  let low = 0, high = slots.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (slots[mid].getBoundingClientRect().bottom <= top) low = mid + 1;
    else high = mid;
  }
  const slot = slots[low];
  const card = slot?.querySelector<HTMLElement>('.reading-shelf-card[data-book-id]');
  if (card && slot.getBoundingClientRect().top < top + shelf.clientHeight) {
    return {scrollTop, bookId: card.dataset.bookId, offset: slot.getBoundingClientRect().top - top};
  }
  return {scrollTop};
}

function restorePosition(shelf: HTMLElement, position: ShelfPosition) {
  const card = position.bookId && shelf.querySelector(
    '.reading-shelf-card[data-book-id="' + CSS.escape(position.bookId) + '"]',
  );
  const scrollTop = card && position.offset !== undefined
    ? shelf.scrollTop + card.parentElement!.getBoundingClientRect().top - shelf.getBoundingClientRect().top - position.offset
    : position.scrollTop;
  shelf.scrollTop = scrollTop;
}

const ShelfPrints = createContext<ReadonlyMap<string, number>>(new Map());
type ShelfLayout = 'cards' | 'table';
const ShelfLayoutContext = createContext<{layout: ShelfLayout; change: (layout: ShelfLayout) => void}>({layout:'cards',change:()=>{}});
const layoutKey = (owner:string,mode:ShelfMode) => 'transight.shelf-layout.v1:'+encodeURIComponent(owner)+':'+mode;
function readShelfLayout(owner:string,mode:ShelfMode):ShelfLayout {
  try { return localStorage.getItem(layoutKey(owner,mode)) === 'table' ? 'table' : 'cards'; } catch { return 'cards'; }
}
export function ShelfViewToggle() {
  const {layout,change}=useContext(ShelfLayoutContext);
  return <div className="shelf-view-toggle" role="group" aria-label="书架视图">
    <button type="button" aria-label="卡片视图" title="卡片视图" aria-pressed={layout==='cards'} onClick={()=>change('cards')}><LayoutGrid size={18}/></button>
    <button type="button" aria-label="表格视图" title="表格视图" aria-pressed={layout==='table'} onClick={()=>change('table')}><List size={19}/></button>
  </div>;
}

type ShelfProps = {
  className: string;
  title: string;
  owner: string;
  mode: ShelfMode;
  view: ShelfView;
  items?: readonly {id: string}[];
  loading?: boolean;
  messages?: ReactNode;
  onImport: () => void;
  importDisabled?: boolean;
  titleAction?: ReactNode;
  children: ReactNode;
};

export function ReadingShelf({className, title, owner, mode, view, items, loading, messages, onImport, importDisabled, titleAction, children}: ShelfProps) {
  const mobile = useMobileLayout();
  const [layout,setLayout]=useState<ShelfLayout>(()=>readShelfLayout(owner,mode));
  useLayoutEffect(()=>setLayout(readShelfLayout(owner,mode)),[owner,mode]);
  const layoutValue=useMemo(()=>({layout,change:(next:ShelfLayout)=>{
    setLayout(next);
    try {localStorage.setItem(layoutKey(owner,mode),next);} catch {/* The current view remains available without browser storage. */}
  }}),[layout,owner,mode]);
  const prints = useMemo(() => shelfCoverAssignments(items), [items]);
  const shelfRef = useRef<HTMLElement>(null);
  const saved = useMemo(() => getShelfView(owner, mode)?.position, [owner, mode]);
  const position = useRef<ShelfPosition>({scrollTop: 0});
  const ready = useRef(false);
  const restoredScroll = useRef<number | null>(null);
  const {query, sort, preview} = view;

  useLayoutEffect(() => {
    position.current = saved ?? {scrollTop: 0};
    ready.current = false;
  }, [saved, owner, mode]);

  useLayoutEffect(() => {
    const shelf = shelfRef.current;
    if (!shelf || items === undefined || loading) {
      ready.current = false;
      return;
    }
    // The whole shelf (including the continue card and toolbar) is in the DOM
    // by this commit. Restore before the browser can display a default offset.
    ready.current = false;
    restorePosition(shelf, position.current);
    restoredScroll.current = shelf.scrollTop;
    ready.current = true;
    position.current = readPosition(shelf);
    setWorkspaceSession(owner, mode, 'shelf-view', 'v1', {query, sort, preview, position: position.current});
  }, [owner, mode, items, loading, query, sort, preview, layout]);

  return <section ref={shelfRef} className={'reading-shelf ' + className} aria-label={title} aria-busy={loading} data-shelf-view={layout} data-empty={items?.length===0?'':undefined} onScroll={event => {
    if (!ready.current) return;
    const shelf = event.currentTarget;
    if (shelf.scrollTop === restoredScroll.current) return;
    restoredScroll.current = null;
    position.current = readPosition(shelf);
    setWorkspaceSession(owner, mode, 'shelf-view', 'v1', {query, sort, preview, position: position.current});
  }}>
    <div className="reading-shelf-content">
      {messages && <div className="reading-shelf-messages"><div>{messages}</div></div>}
      <div className="reading-shelf-heading" data-compact={mobile || undefined}>
        <div className="reading-shelf-title-group">
          <h1 className="library-shelf-title">{title}</h1>
          {titleAction}
        </div>
        <div className="shelf-heading-actions">
          {mobile && <PreprocessButton research={mode === 'research'} disabled={loading || !owner}/>}
          <button type="button" className="shelf-heading-import" onClick={onImport}
            disabled={loading || !owner || importDisabled}><Upload size={16} aria-hidden="true"/>导入</button>
        </div>
      </div>
      {loading ? <>
        <div className="reading-shelf-loading" role="status"><LoaderCircle className="animate-spin" size={17}/>正在读取本机书架…</div>
        <div className="reading-shelf-placeholder-grid" aria-hidden="true"><span/><span/><span/><span/></div>
      </> : <ShelfPrints.Provider value={prints}><ShelfLayoutContext.Provider value={layoutValue}>{children}</ShelfLayoutContext.Provider></ShelfPrints.Provider>}
    </div>
  </section>;
}
const shelfBatchSize = 24;

/** Build card controls near the viewport. Search and sorting always run on the
 * whole catalog, and revisiting a shelf includes the previous scroll anchor. */
export function ShelfBookGrid<T extends {id: string}>({items, owner, mode, className = '', renderCard, onRenderedCount, children}: {
  items: readonly T[]; owner: string; mode: ShelfMode; className?: string;
  renderCard: (item: T) => ReactNode; onRenderedCount?: (count: number) => void; children: ReactNode;
}) {
  const {layout}=useContext(ShelfLayoutContext);
  const [limit, setLimit] = useState(() => {
    const anchor = getShelfView(owner, mode)?.position?.bookId;
    const index = anchor ? items.findIndex(item => item.id === anchor) : -1;
    return Math.max(shelfBatchSize, index + shelfBatchSize);
  });
  useEffect(()=>{onRenderedCount?.(limit);},[limit,onRenderedCount]);
  const more = useRef<HTMLButtonElement>(null);
  const remaining = limit < items.length;
  useEffect(() => {
    if (!remaining || !more.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(value => value + shelfBatchSize);
    }, {root: more.current.closest('.reading-shelf'), rootMargin: '450px 0px'});
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [remaining,limit]);
  return <>
    <div className={'reading-shelf-grid ' + className}>
      {layout==='table'&&items.length>0&&<div className="shelf-table-heading" aria-hidden="true"><span>书名</span><span>{mode==='research'?'文件名':'作者'}</span><span>格式</span><span>阅读进度</span><span>操作</span></div>}
      {items.slice(0, limit).map(renderCard)}
      {remaining && <button type="button" ref={more} className="reading-shelf-more" onClick={()=>setLimit(value=>value+shelfBatchSize)}>显示更多</button>}
    </div>
    <div className="reading-shelf-add">{children}</div>
  </>;
}

/** The stationary grid slot owns the hover area and scroll anchor. */
type ShelfTableEntry={title:string;author?:string;format:string;progress:string;disabled?:boolean;onOpen:()=>void};
export function ShelfBookCard({bookId, className = '', table, children}: {
  bookId: string;
  className?: string;
  table?: ShelfTableEntry;
  children: ReactNode;
}) {
  const {layout}=useContext(ShelfLayoutContext);
  const print = useContext(ShelfPrints).get(bookId) ?? 1;
  const printStyle = {'--shelf-print': `var(--shelf-print-${print})`} as CSSProperties;
  return <div className="reading-shelf-slot">
    <article data-book-id={bookId} data-cover-print={print} style={printStyle} className={`reading-shelf-card ${layout==='table'?'shelf-table-row ':''}${className}`}>
      {layout==='table'&&table?<><button type="button" className="shelf-table-open" aria-label={'阅读 '+table.title} disabled={table.disabled} onClick={table.onOpen}>
        <strong title={table.title}>{table.title}</strong><span className="shelf-table-author" title={table.author}>{table.author||'—'}</span><span className="shelf-table-format">{table.format}</span><span className="shelf-table-progress">{table.progress}</span>
      </button>{Children.toArray(children).slice(1)}</>:children}
    </article>
  </div>;
}

export function ShelfRestoringBook() {
  return <div className="reading-shelf-resolving" role="status">
    <LoaderCircle className="animate-spin" size={19}/>正在打开本机书籍…
  </div>;
}

type ContinueProps = {
  className?: string;
  title?: string;
  detail?: string;
  action?: string;
  ariaLabel?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onOpen?: () => void;
  empty?: boolean;
};

export function ShelfContinue({className = '', title, detail, action = '继续阅读', ariaLabel, icon, disabled, onOpen,empty}: ContinueProps) {
  if(!title || !onOpen)return <div className={`reading-shelf-continue is-empty ${className}`}>
    <span className="reading-shelf-continue-icon" aria-hidden="true"/>
    <span><strong>{empty?'当前书架为空':'选择一本书，开始阅读'}</strong></span><span className="shelf-continue-placeholder-action" aria-hidden="true"/>
  </div>;
  return <button type="button" className={`reading-shelf-continue ${className}`} aria-label={ariaLabel} disabled={disabled} onClick={onOpen}>
    <span className="reading-shelf-continue-icon" aria-hidden="true">{icon ?? <BookOpen size={29}/>}</span>
    <span><strong title={title}>{title}</strong><span title={detail}>{detail}</span></span>
    <span>{action}<ChevronRight size={16}/></span>
  </button>;
}

type AddProps = {
  buttonRef?: Ref<HTMLButtonElement>;
  onImport: () => void;
  disabled?: boolean;
  busy?: boolean;
  research?: boolean;
  ariaLabel: string;
};

export function ShelfAdd({buttonRef, onImport, disabled, busy, research, ariaLabel}: AddProps) {
  return <button type="button" ref={buttonRef} className="shelf-import" onClick={onImport} disabled={disabled} aria-label={ariaLabel}>
    <Upload size={26}/>
    <strong>{busy ? '正在导入…' : research ? '添加文献' : '添加书籍'}</strong>
    <span className="text-center leading-relaxed">{research ? 'PDF 原版' : <>EPUB / PDF / TXT<br/>{' '}MOBI / AZW3</>}</span>
  </button>;
}

/** Mobile books use a readable title beside the compact cover. */
export function ShelfBookSummary({title,author}:{title:string;author?:string}) {
  return <span className="reading-shelf-mobile-summary"><strong>{title}</strong><small>{author || '作者未注明'}</small></span>;
}
type ShelfAction={label:string;ariaLabel?:string;icon:ReactNode;disabled?:boolean;destructive?:boolean;onClick:(event:MouseEvent<HTMLButtonElement>)=>void};
export function ShelfBookActions({title,actions}:{title:string;actions:ShelfAction[]}) {
  const mobile=useMobileLayout();
  const [open,setOpen]=useState(false);
  const handoff=useRef(false);
  const menuTrigger=useRef<HTMLButtonElement>(null);
  const buttons=actions.map(action=><button key={action.label} type="button" disabled={action.disabled} aria-label={action.ariaLabel || action.label+' '+title} className={action.destructive?'is-destructive':undefined} onClick={event=>{if(mobile){handoff.current=true;setOpen(false);}action.onClick(event);}}>{action.icon}<span>{action.label}</span></button>);
  if(!mobile)return <div className="reading-shelf-card-actions">{buttons}</div>;
  return <div className="mobile-shelf-actions">
    <button type="button" ref={menuTrigger} className="mobile-shelf-more" aria-label={'书籍操作 '+title} aria-haspopup="dialog" aria-expanded={open} onClick={()=>{handoff.current=false;setOpen(true);}}><Ellipsis size={20}/></button>
    <Sheet open={open} onOpenChange={setOpen}><SheetContent side="bottom" className="mobile-shelf-action-sheet" onCloseAutoFocus={event=>{event.preventDefault();if(!handoff.current)menuTrigger.current?.focus({preventScroll:true});}}>
      <SheetHeader><SheetTitle>{title}</SheetTitle><SheetDescription className="sr-only">书籍操作</SheetDescription></SheetHeader>
      <div className="mobile-shelf-action-list">{buttons}</div>
    </SheetContent></Sheet>
  </div>;
}
