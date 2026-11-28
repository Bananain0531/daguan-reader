'use client';

import type {ReactNode} from 'react';
import {Check, ChevronDown} from 'lucide-react';
import {Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue} from './ui/select';

export type ProviderDeckValue = string;
export type ProviderDeckItem = {
  id: ProviderDeckValue;
  name: string;
  status: string;
  icon: ReactNode;
  active: boolean;
  draft?: boolean;
  group?: 'agent' | 'api';
};

/** Scalable connection selector supporting any number of agent tools & API key services. */
export function ProviderDeck({
  items,
  value,
  onChange,
  disabled = false,
}: {
  items: ProviderDeckItem[];
  value: ProviderDeckValue;
  onChange: (value: ProviderDeckValue) => void;
  disabled?: boolean;
}) {
  const current = items.find(item => item.id === value) || items[0];
  const agentItems = items.filter(item => item.group !== 'api' && item.id !== 'api');
  const apiItems = items.filter(item => item.group === 'api' || item.id === 'api');

  function renderOption(item: ProviderDeckItem) {
    return (
      <SelectItem key={item.id} value={item.id} textValue={item.name} className="ai-provider-select-item">
        <div className="ai-provider-option-row">
          <span className="ai-provider-mark">{item.icon}</span>
          <div className="ai-provider-name">
            <strong>{item.name}</strong>
            <span className={item.draft ? 'is-draft' : undefined}>{item.draft ? '待保存' : item.status}</span>
          </div>
          {item.active && (
            <span className="ai-provider-badge" title="当前生效连接">
              <Check className="ai-provider-current" size={12} aria-label="当前翻译连接" />
              <span>当前使用</span>
            </span>
          )}
        </div>
      </SelectItem>
    );
  }

  return (
    <div className="ai-provider-selector-wrap" role="group" aria-label="AI 连接方式">
      <Select value={current?.id ?? value} onValueChange={next => { if (!disabled && next && next !== value) onChange(next); }} disabled={disabled}>
        <SelectTrigger className="ai-provider-trigger" aria-label="选择 AI 连接方式">
          {current ? (
            <div className="ai-provider-trigger-content">
              <span className="ai-provider-mark">{current.icon}</span>
              <div className="ai-provider-name">
                <div className="ai-provider-title-line">
                  <strong>{current.name}</strong>
                  {current.active && (
                    <span className="ai-provider-badge" title="当前生效连接">
                      <Check className="ai-provider-current" size={12} />
                      <span>当前使用</span>
                    </span>
                  )}
                </div>
                <span className={current.draft ? 'is-draft' : undefined}>
                  {current.draft ? '待保存' : current.status}
                </span>
              </div>
            </div>
          ) : (
            <SelectValue placeholder="选择连接方式" />
          )}
          <ChevronDown size={15} className="ai-provider-chevron" />
        </SelectTrigger>
        <SelectContent className="ai-provider-select-menu" position="popper" align="start" sideOffset={6}>
          {agentItems.length > 0 && (
            <SelectGroup>
              <SelectLabel className="ai-provider-group-label">Agent 客户端登录</SelectLabel>
              {agentItems.map(renderOption)}
            </SelectGroup>
          )}
          {agentItems.length > 0 && apiItems.length > 0 && <SelectSeparator />}
          {apiItems.length > 0 && (
            <SelectGroup>
              <SelectLabel className="ai-provider-group-label">API 密钥直连</SelectLabel>
              {apiItems.map(renderOption)}
            </SelectGroup>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
