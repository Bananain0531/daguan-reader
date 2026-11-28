'use client';

import {useEffect, useRef, useSyncExternalStore} from 'react';
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from './ui/select';
import './reader-select.css';

type Choice<T extends string> = {value: T; label: string};
type Props<T extends string> = {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
};

const subscribe = () => () => {};
const supportsPicker = () => typeof CSS !== 'undefined' && CSS.supports('appearance', 'base-select') && CSS.supports('selector(::picker(select))');
const serverPicker = () => true;

export function ReaderSelect<T extends string>({label, value, options, onChange, disabled}: Props<T>) {
  const nativePicker = useSyncExternalStore(subscribe, supportsPicker, serverPicker);
  const field = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!nativePicker) return;
    // Let Escape dismiss just this open picker, before the containing dialog sees it.
    function dismissPicker(event: KeyboardEvent) {
      if (event.key === 'Escape' && field.current?.matches(':open') && field.current.contains(event.target as Node)) {
        event.stopPropagation();
      }
    }
    window.addEventListener('keydown', dismissPicker, true);
    return () => window.removeEventListener('keydown', dismissPicker, true);
  }, [nativePicker]);
  function choose(key: string) {
    const choice = options.find(option => option.value === key);
    if (choice) onChange(choice.value);
  }
  if (nativePicker) {
    return <select ref={field} className="reader-select" aria-label={label} value={value} disabled={disabled}
      onChange={event => choose(event.currentTarget.value)}>
      {options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
    </select>;
  }

  // Radix reserves the empty value for a placeholder. Filters use '' for “all”.
  return <Select value={'choice:' + value} disabled={disabled} onValueChange={key => choose(key.slice(7))}>
    <SelectTrigger aria-label={label} className="reader-select reading-choice-trigger"><SelectValue/></SelectTrigger>
    <SelectContent position="popper" align="start" sideOffset={4} collisionPadding={8} className="reader-select-menu reading-choice-menu">
      {options.map(option => <SelectItem key={option.value} value={'choice:' + option.value}>{option.label}</SelectItem>)}
    </SelectContent>
  </Select>;
}
