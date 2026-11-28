'use client';

import {useRef, useState, type ReactNode, type MouseEvent, type PointerEvent, type Ref, type UIEvent} from 'react';
import {flushSync} from 'react-dom';
import {ChevronLeft, Ellipsis, List, Maximize, Minimize, Settings2, Sparkles, X} from 'lucide-react';
import {Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle} from './ui/sheet';
import './mobile-book-reader.css';

export type MobileReadingAction = {label: string; run: () => void; disabled?: boolean};
type Props = {
  title: string;
  jumpActions?: ReactNode;
  directoryButton?: ReactNode;
  backLabel?: string;
  onBack: () => void;
  onAssist: () => void;
  assistantOpen: boolean;
  assistRef?: Ref<HTMLButtonElement>;
  immersive: boolean;
  onImmersiveChange: (value: boolean) => void;
  actions: MobileReadingAction[];
  mode?: 'scroll' | 'paged';
  onOpenContents?: () => void;
  onOpenSettings?: () => void;
  onOpenMore?: () => void;
  progress?: {chapterLabel: string; percent: number};
};

const surfaceSelector = '[data-mobile-book-surface], .paged-reader-viewport';
const controlsSelector = 'a, button, input, select, textarea, label, [role=button], [role=link], [role=slider], [contenteditable], mark[data-annotation-id]';

function tapSurface(event: PointerEvent<HTMLElement> | MouseEvent<HTMLElement>) {
  if (!(event.target instanceof Element) || event.target.closest(controlsSelector)) return null;
  return event.target.closest(surfaceSelector);
}

function hasTextSelection() {
  const selection = window.getSelection();
  return selection && !selection.isCollapsed;
}

/** A page tap is distinct from a word lookup, long press or native scroll. */
export function useMobileBookChromeGesture(enabled: boolean, onToggle: () => void) {
  const start = useRef<{id: number; x: number; y: number; time: number; surface: Element} | null>(null);
  const released = useRef(false);
  const lastScroll = useRef(-Infinity);

  function onPointerDownCapture(event: PointerEvent<HTMLElement>) {
    start.current = null;
    released.current = false;
    if (!enabled || !event.isPrimary || event.button !== 0 || hasTextSelection()) return;
    const surface = tapSurface(event);
    if (!surface) return;
    const phase = surface.closest('.paged-reader')?.getAttribute('data-selection-phase');
    if (phase === 'awaiting-start' || phase === 'extending') return;
    start.current = {id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), surface};
  }

  function onPointerMoveCapture(event: PointerEvent<HTMLElement>) {
    const point = start.current;
    if (point?.id === event.pointerId && Math.hypot(event.clientX - point.x, event.clientY - point.y) > 8) {
      start.current = null;
    }
  }

  function onPointerUpCapture(event: PointerEvent<HTMLElement>) {
    const point = start.current;
    released.current = !!point && point.id === event.pointerId &&
      performance.now() - point.time < 350 &&
      Math.hypot(event.clientX - point.x, event.clientY - point.y) <= 8;
  }

  function onPointerCancelCapture(event: PointerEvent<HTMLElement>) {
    if (start.current?.id === event.pointerId) start.current = null;
    released.current = false;
  }

  function onScrollCapture(event: UIEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.matches(surfaceSelector)) {
      lastScroll.current = performance.now();
      start.current = null;
    }
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    const point = start.current;
    start.current = null;
    if (!enabled || !released.current || !point || event.defaultPrevented || hasTextSelection() ||
      performance.now() - lastScroll.current < 150 || tapSurface(event) !== point.surface) return;

    const rect = point.surface.getBoundingClientRect();
    const x = (point.x - rect.left) / rect.width;
    const y = (point.y - rect.top) / rect.height;
    if (x >= 0.14 && x <= 0.86 && y >= 0.15 && y <= 0.85) onToggle();
  }

  return {onPointerDownCapture, onPointerMoveCapture, onPointerUpCapture, onPointerCancelCapture, onScrollCapture, onClickCapture};
}

export default function MobileBookToolbar({
  title, jumpActions, directoryButton, backLabel = '返回书架', onBack, onAssist, assistantOpen, assistRef, immersive, onImmersiveChange, actions,
  mode = 'paged', onOpenContents, onOpenSettings, onOpenMore, progress,
}: Props) {
  const percent = Math.min(100, Math.max(0, Math.round(progress?.percent ?? 0)));

  if (immersive) {
    return <>{jumpActions && <div className="mobile-book-peek-tools">{jumpActions}</div>}<button type="button" className="mobile-book-reveal" aria-label="显示阅读工具" onClick={() => onImmersiveChange(false)}>
      <Ellipsis size={18} aria-hidden="true"/>
    </button></>;
  }

  return <>
    <header className="mobile-book-toolbar" aria-label="阅读工具">
      <button type="button" aria-label={backLabel} onClick={onBack}><ChevronLeft size={24}/></button>
      {!jumpActions && directoryButton}
      {jumpActions ?? <strong title={title}>{title}</strong>}
      {!jumpActions && <button type="button" ref={assistRef} aria-label={assistantOpen ? '收起 AI 助读' : '打开 AI 助读'} aria-pressed={assistantOpen} onPointerDown={event=>event.preventDefault()} onClick={onAssist}><Sparkles size={19}/></button>}
      <MobileReadingMenu title={title} onOpen={onOpenMore} actions={[...actions, {label: '沉浸阅读', run: () => onImmersiveChange(true)}]}/>
    </header>
    {mode === 'scroll' && <section className="mobile-book-bottom" aria-label="阅读进度和快捷操作">
      {progress && <>
        <div className="mobile-book-progress"><span>{progress.chapterLabel}</span><span>{percent}%</span></div>
        <progress aria-label="全书阅读进度" max={100} value={percent}/>
      </>}
      <nav className="mobile-book-shortcuts" aria-label="阅读快捷操作">
        {onOpenContents && <button type="button" onPointerDown={event=>event.preventDefault()} onClick={onOpenContents}><List size={20}/><span>目录</span></button>}
        {onOpenSettings && <button type="button" onPointerDown={event=>event.preventDefault()} onClick={onOpenSettings}><Settings2 size={19}/><span>设置</span></button>}
        <button type="button" onClick={() => onImmersiveChange(true)}><Maximize size={18}/><span>沉浸</span></button>
      </nav>
    </section>}
  </>;
}

export function MobileReadingMenu({title, actions, onOpen}: {title: string; actions: MobileReadingAction[]; onOpen?: () => void}) {
  const [more, setMore] = useState(false);
  return <>
    <button type="button" aria-label="更多阅读操作" onPointerDown={event=>event.preventDefault()} onClick={() => {onOpen?.();setMore(true);}}><Ellipsis size={22}/></button>
    <Sheet open={more} onOpenChange={setMore}>
      <SheetContent side="bottom" showCloseButton={false} className="mobile-book-sheet mobile-book-menu">
        <SheetHeader>
          <SheetTitle>阅读工具</SheetTitle>
          <SheetDescription>{title}</SheetDescription>
          <button type="button" className="mobile-book-sheet-close" aria-label="关闭阅读工具" onClick={() => setMore(false)}><X size={21}/></button>
        </SheetHeader>
        <div className="mobile-book-menu-actions">
          {actions.map(action =>
            <button type="button" key={action.label} disabled={action.disabled} onClick={() => {
              flushSync(() => setMore(false));
              action.run();
            }}>{action.label}</button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  </>;
}

export function MobilePanelExpand() {
  const [expanded, setExpanded] = useState(false);
  return <button type="button" className="mobile-book-panel-expand" aria-label={expanded ? '恢复半屏' : '展开至全屏'} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
    {expanded ? <Minimize size={18}/> : <Maximize size={18}/>}
  </button>;
}
