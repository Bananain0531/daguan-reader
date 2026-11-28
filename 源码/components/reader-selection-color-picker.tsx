'use client';

import {useRef, useState, type KeyboardEvent} from 'react';
import {Check, Highlighter} from 'lucide-react';
import {Popover} from 'radix-ui';
import type {ChineseColor} from '@/lib/chinese-types';
import {highlightColors} from './research-highlights';
import './reader-selection-color-picker.css';

type Props = {
  color: ChineseColor;
  savedColor?: ChineseColor;
  disabled?: boolean;
  onChoose: (color: ChineseColor) => void;
};

function navigateColors(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index === -1) return;
  event.preventDefault();
  event.stopPropagation();
  let next = (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = buttons.length - 1;
  buttons[next].focus({preventScroll: true});
}

export function ReaderSelectionColorPicker({color, savedColor, disabled, onChoose}: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const initialChoice = useRef<HTMLButtonElement>(null);
  const chosen = useRef(false);
  const [side, setSide] = useState<'top' | 'bottom' | null>(null);

  function changeOpen(open: boolean) {
    if (!open) {
      setSide(null);
      return;
    }
    chosen.current = false;
    const above = trigger.current?.closest('[data-selection-placement="above"]');
    setSide(above ? 'top' : 'bottom');
  }
  return <Popover.Root open={side !== null} onOpenChange={changeOpen}>
    <Popover.Trigger asChild>
      <button ref={trigger} type="button" disabled={disabled}><Highlighter aria-hidden="true"/><span>划线</span></button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="reader-selection-color-picker" aria-label="划线颜色" side={side ?? 'bottom'}
        sideOffset={6} collisionPadding={8} hideWhenDetached onKeyDown={navigateColors}
        onCloseAutoFocus={event => { if (chosen.current) event.preventDefault(); }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          initialChoice.current?.focus({preventScroll: true});
        }}>
        {highlightColors.map(({value, label}) =>
          <button key={value} type="button" ref={value === (savedColor ?? color) ? initialChoice : undefined}
            aria-pressed={value === savedColor} onClick={() => {
              chosen.current = true;
              setSide(null);
              onChoose(value);
            }}>
            <span className="reader-selection-swatch" data-color={value} aria-hidden="true">
              {value === savedColor && <Check size={12} strokeWidth={3}/>}
            </span>
            {label}
          </button>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
