import type {ReactNode, Ref, UIEventHandler} from 'react';
import {BookOpen, ChevronRight, Library, Upload} from 'lucide-react';
import './book-shelf.css';

type ShelfProps = {
  className: string;
  title: string;
  description: string;
  count: string;
  loading?: boolean;
  shelfRef: Ref<HTMLElement>;
  onScroll: UIEventHandler<HTMLElement>;
  children: ReactNode;
};

export function ReadingShelf({className, title, description, count, loading, shelfRef, onScroll, children}: ShelfProps) {
  return <section ref={shelfRef} className={`reading-shelf ${className}`} aria-label={title} aria-busy={loading} onScroll={onScroll}>
    <div className="reading-shelf-content">
      <div className="reading-shelf-heading">
        <div>
          <p className="reading-shelf-eyebrow">MY LIBRARY</p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <span className="reading-shelf-count"><Library size={17}/>{count}</span>
      </div>
      {children}
    </div>
  </section>;
}

type ContinueProps = {
  className?: string;
  title: string;
  detail: string;
  action?: string;
  ariaLabel?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onOpen: () => void;
};

export function ShelfContinue({className = '', title, detail, action = '继续阅读', ariaLabel, icon, disabled, onOpen}: ContinueProps) {
  return <button type="button" className={`reading-shelf-continue ${className}`} aria-label={ariaLabel} disabled={disabled} onClick={onOpen}>
    <span className="reading-shelf-continue-icon">{icon ?? <BookOpen size={29}/>}</span>
    <span><small>接着上次读</small><strong title={title}>{title}</strong><span title={detail}>{detail}</span></span>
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
    <span className="text-center leading-relaxed">{research ? 'PDF 原版' : <>EPUB / PDF / TXT<br/>MOBI / AZW3</>}</span>
    <small>{research ? '保留双栏、图表与公式' : '可一次选择多本书'}</small>
  </button>;
}
