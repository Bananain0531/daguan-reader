import type {KeyboardEvent, PointerEvent, ReactNode} from 'react';
import './chat-composer.css';

type ChatInputProps = {
  id: string;
  label?: string;
  value: string;
  maxLength: number;
  disabled?: boolean;
  context?: ReactNode;
  onChange: (value: string) => void;
  onDesktopEnter?: () => void;
};

export function ChatInput({id, label, value, maxLength, disabled, context, onChange, onDesktopEnter}: ChatInputProps) {
  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!onDesktopEnter || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229 || document.documentElement.hasAttribute('data-mobile-layout')) return;
    event.preventDefault();
    onDesktopEnter();
  }

  return <div className="reader-chat-input">
    {context && <div className="reader-chat-context">{context}</div>}
    <div className="reader-chat-editor">
    <span aria-hidden="true" className="reader-chat-input-measure">{value + ' '}</span>
    <textarea id={id} aria-label={label} value={value} maxLength={maxLength} rows={1} disabled={disabled}
      placeholder="输入问题…" onChange={event => onChange(event.target.value)} onKeyDown={handleKey}/>
    </div>
  </div>;
}

// Tapping send keeps the same editor and soft keyboard available for the next message.
export function keepChatInputFocus(event: PointerEvent<HTMLFormElement>) {
  if (event.pointerType === 'touch' && event.target instanceof Element &&
      event.target.closest('button[type="submit"]') && document.activeElement === event.currentTarget.querySelector('textarea')) {
    event.preventDefault();
  }
}
