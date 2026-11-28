'use client';

import {useId} from 'react';
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from './ui/select';

type Props<T extends string> = {
  label: string;
  ariaLabel?: string;
  value: T;
  options: readonly {value: T; label: string}[];
  onChange: (value: T) => void;
  disabled?: boolean;
  inline?: boolean;
  className?: string;
};

export function ReadingSettingChoice<T extends string>({label, ariaLabel = label, value, options, onChange, disabled, inline, className = ''}: Props<T>) {
  const id = useId();
  return <div className={'reading-setting-row reading-choice-row ' + className}>
    <span>{label}</span>
    {inline ? <div role="radiogroup" aria-label={ariaLabel} className="reading-choice-segments">
      {options.map(option => <label key={option.value}>
        <input type="radio" name={id} value={option.value} checked={option.value === value} disabled={disabled} onChange={() => onChange(option.value)}/>
        <span>{option.label}</span>
      </label>)}
    </div> : <Select value={value} disabled={disabled} onValueChange={key => {
      const option = options.find(item => item.value === key);
      if (option) onChange(option.value);
    }}>
      <SelectTrigger className="reading-choice-trigger" aria-label={ariaLabel}><SelectValue/></SelectTrigger>
      <SelectContent position="popper" align="end" sideOffset={3} collisionPadding={12} className="reading-choice-menu">
        {options.map(option => <SelectItem key={option.value} value={option.value} data-choice={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>}
  </div>;
}
