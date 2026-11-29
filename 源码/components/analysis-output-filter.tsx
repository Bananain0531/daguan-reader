"use client";
import {ListFilter} from 'lucide-react';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import type {AnalysisSettings} from '@/lib/analysis-types';

type Props = {
  panel: 'word' | 'sentence';
  settings: AnalysisSettings;
  disabled?: boolean;
  onChange: (next: AnalysisSettings) => void;
};

export default function AnalysisOutputFilter({panel, settings, disabled, onChange}: Props) {
  const wordOptions = [
    {
      id: 'form',
      label: '原型及词性',
      checked: Boolean(settings.word.form),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        word: {...settings.word, form: checked},
      }),
    },
    {
      id: 'derivatives',
      label: '单词派生',
      checked: Boolean(settings.word.derivatives),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        word: {...settings.word, derivatives: checked},
      }),
    },
    {
      id: 'collocations',
      label: '词组搭配',
      checked: Boolean(settings.word.collocations),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        word: {...settings.word, collocations: checked},
      }),
    },
    {
      id: 'confusables',
      label: '易混淆单词',
      checked: Boolean(settings.word.confusables),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        word: {...settings.word, confusables: checked},
      }),
    },
    {
      id: 'synonyms-antonyms',
      label: '近义词反义词',
      checked: Boolean(settings.word.synonyms || settings.word.antonyms),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        word: {...settings.word, synonyms: checked, antonyms: checked},
      }),
    },
  ];

  const sentenceOptions = [
    {
      id: 'grammar',
      label: '语法解析',
      checked: Boolean(settings.sentence.grammar || settings.sentence.tense || settings.sentence.clauses),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        sentence: {...settings.sentence, grammar: checked, tense: false, clauses: false},
      }),
    },
    {
      id: 'expressions',
      label: '重点表达',
      checked: Boolean(settings.sentence.expressions),
      toggle: (checked: boolean): AnalysisSettings => ({
        ...settings,
        sentence: {...settings.sentence, expressions: checked},
      }),
    },
  ];

  const options = panel === 'word' ? wordOptions : sentenceOptions;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="analysis-filter-trigger"
          disabled={disabled}
          aria-label="输出筛选"
          title="输出筛选"
        >
          <ListFilter size={14} />
          <span>输出筛选</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="analysis-filter-popover">
        <div className="analysis-filter-list" role="group" aria-label={panel === 'word' ? '单词输出筛选' : '句子输出筛选'}>
          {options.map(option => (
            <label key={option.id} className={`analysis-filter-option ${option.checked ? 'is-checked' : ''}`}>
              <input
                type="checkbox"
                checked={option.checked}
                disabled={disabled}
                onChange={event => onChange(option.toggle(event.target.checked))}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
