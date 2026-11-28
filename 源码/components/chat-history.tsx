import {useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {Quote} from 'lucide-react';
import type {ChatQuote} from './question-source';

export function ChatTurnQuoteButton({
  role,
  text,
  onQuote,
  disabled,
}: {
  role: 'user' | 'assistant';
  text: string;
  onQuote?: (quote: ChatQuote) => void;
  disabled?: boolean;
}) {
  if (!onQuote || !text.trim()) return null;
  return (
    <button
      type="button"
      className="chat-turn-quote-btn"
      disabled={disabled}
      title={role === 'user' ? '引用这条提问继续追问（也可先拖选其中部分文字）' : '引用这段回答继续追问（也可先拖选其中部分文字）'}
      aria-label={role === 'user' ? '引用这段提问' : '引用这段回答'}
      onPointerDown={event => event.preventDefault()}
      onClick={event => {
        const container = event.currentTarget.closest('.plot-message, .research-user-turn, .research-result, .research-chat-turn');
        const sel = typeof window !== 'undefined' ? window.getSelection() : null;
        let chosen = '';
        if (
          sel &&
          !sel.isCollapsed &&
          container &&
          sel.anchorNode &&
          sel.focusNode &&
          container.contains(sel.anchorNode) &&
          container.contains(sel.focusNode)
        ) {
          chosen = sel.toString().replace(/\s+/g, ' ').trim();
          sel.removeAllRanges();
        }
        const finalQuote = (chosen || text.replace(/\s+/g, ' ').trim()).slice(0, 1000);
        if (finalQuote) onQuote({role, text: finalQuote});
      }}
    >
      <Quote size={11} aria-hidden="true"/>
      <span>引用</span>
    </button>
  );
}

export function ChatHistory({
  label,
  children,
  className = 'plot-messages',
  onQuote,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  onQuote?: (quote: ChatQuote) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [selectionPopup, setSelectionPopup] = useState<{role: 'user' | 'assistant'; text: string; top: number; left: number} | null>(null);

  useLayoutEffect(() => {
    if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  });

  const updateSelectionPopup = useCallback(() => {
    if (!onQuote || !scroller.current || typeof window === 'undefined') {
      setSelectionPopup(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.anchorNode || !sel.focusNode) {
      setSelectionPopup(null);
      return;
    }
    const host = scroller.current;
    if (!host.contains(sel.anchorNode) || !host.contains(sel.focusNode)) {
      setSelectionPopup(null);
      return;
    }
    const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement;
    if (!anchorEl || anchorEl.closest('button, summary, .reading-answer-activity, .research-thinking-status')) {
      setSelectionPopup(null);
      return;
    }
    const isUser = !!anchorEl.closest('.plot-message-user, .research-user-turn, .research-user-message, [data-chat-role="user"]');
    const isAssistant = !isUser && !!anchorEl.closest('.plot-message-assistant, .research-result, .zh-content-result, .analysis-preview, .zh-content-stopped, .research-chat-turn, [data-chat-role="assistant"]');
    if (!isUser && !isAssistant) {
      setSelectionPopup(null);
      return;
    }
    const text = sel.toString().replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!text) {
      setSelectionPopup(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      setSelectionPopup(null);
      return;
    }
    const rawTop = rect.top - hostRect.top + host.scrollTop - 34;
    const top = rawTop < host.scrollTop + 4 ? rect.bottom - hostRect.top + host.scrollTop + 6 : rawTop;
    const left = Math.max(44, Math.min(host.clientWidth - 56, rect.left - hostRect.left + rect.width / 2));
    setSelectionPopup({role: isUser ? 'user' : 'assistant', text, top, left});
  }, [onQuote]);

  useEffect(() => {
    if (!onQuote) return;
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !scroller.current?.contains(sel.anchorNode)) {
        setSelectionPopup(null);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [onQuote]);

  return (
    <div
      ref={scroller}
      className={className + ' reader-chat-history'}
      role="log"
      aria-label={label}
      aria-live="polite"
      aria-relevant="additions text"
      onMouseUp={updateSelectionPopup}
      onKeyUp={updateSelectionPopup}
      onTouchEnd={() => setTimeout(updateSelectionPopup, 60)}
      onScroll={event => {
        const el = event.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
      }}
    >
      {children}
      {selectionPopup && onQuote && (
        <button
          type="button"
          className="chat-selection-quote-btn"
          style={{top: `${selectionPopup.top}px`, left: `${selectionPopup.left}px`}}
          aria-label={selectionPopup.role === 'user' ? '引用所选提问内容追问' : '引用所选AI回答内容追问'}
          onPointerDown={event => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={() => {
            onQuote({role: selectionPopup.role, text: selectionPopup.text});
            window.getSelection()?.removeAllRanges();
            setSelectionPopup(null);
          }}
        >
          <Quote size={12} aria-hidden="true"/>
          <span>引用追问</span>
        </button>
      )}
    </div>
  );
}
