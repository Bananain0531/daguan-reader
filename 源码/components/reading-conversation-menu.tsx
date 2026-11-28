"use client";

import {useState} from 'react';
import {Check, ChevronDown, MessageSquare, Pencil, Plus, Trash2} from 'lucide-react';
import {activeReadingConversation, type ReadingConversations} from '@/lib/reading-conversations';
import {Popover, PopoverContent, PopoverTrigger} from './ui/popover';
import './reading-conversation-menu.css';

type Props<T> = {
  conversations: ReadingConversations<T>;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  getPreview?: (data: T) => string | undefined;
  disabled?: boolean;
};

type Edit = {kind: 'rename' | 'delete'; id: string; name: string};

export function ReadingConversationMenu<T>({conversations, onSelect, onCreate, onRename, onDelete, getPreview, disabled}: Props<T>) {
  const active = activeReadingConversation(conversations);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const name = active.title || '新对话';
  const ordered = [...conversations.threads].sort((a, b) => b.updatedAt - a.updatedAt);

  function changeOpen(value: boolean) {
    setOpen(value);
    setEdit(null);
  }

  return <div className="reading-conversation-bar">
    <Popover open={open && !disabled} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <button className="reading-conversation-current" type="button" aria-label="切换对话" title={name} disabled={disabled}>
          <MessageSquare size={15} aria-hidden="true"/><span>{name}</span><ChevronDown size={14} aria-hidden="true"/>
        </button>
      </PopoverTrigger>
      <PopoverContent className="reading-conversation-popover" align="start" collisionPadding={12} aria-label="对话列表"
        onEscapeKeyDown={event => {event.stopPropagation(); if (edit) {event.preventDefault(); setEdit(null);}}}>
        <h3>对话列表</h3>
        <ul>{ordered.map(thread => {
          const label = thread.title || '新对话';
          const preview = getPreview?.(thread.data)?.trim();
          const selected = thread.id === active.id;
          return <li key={thread.id} data-current={selected || undefined}>
            {edit?.id === thread.id ? (edit.kind === 'rename' ?
              <form className="reading-conversation-edit" onSubmit={event => {
                event.preventDefault();
                if (edit.name.trim()) {onRename(thread.id, edit.name); setEdit(null);}
              }}>
                <input autoFocus aria-label="对话名称" maxLength={80} value={edit.name} onFocus={event => event.currentTarget.select()}
                  onChange={event => setEdit({...edit, name: event.target.value})}/>
                <button type="submit" disabled={!edit.name.trim()}>保存</button><button type="button" onClick={() => setEdit(null)}>取消</button>
              </form> :
              <div className="reading-conversation-confirm" role="group" aria-label="删除对话">
                <p>删除「{label}」及其中的问答？</p>
                <button type="button" autoFocus onClick={() => setEdit(null)}>取消</button>
                <button type="button" className="reading-conversation-destructive" onClick={() => {onDelete(thread.id); setEdit(null);}}>确认删除</button>
              </div>) : <>
              <button type="button" className="reading-conversation-choice" aria-label={'打开对话 '+label} aria-pressed={selected}
                onClick={() => {onSelect(thread.id); changeOpen(false);}}>
                <span><strong>{label}</strong>{preview && preview !== label && <small>{preview}</small>}</span>
                {selected && <Check size={15} aria-hidden="true"/>}
              </button>
              <button className="reading-conversation-icon" type="button" aria-label={'重命名 '+label} title="重命名"
                onClick={() => setEdit({kind: 'rename', id: thread.id, name: label})}><Pencil size={14}/></button>
              <button className="reading-conversation-icon" type="button" aria-label={'删除 '+label} title="删除"
                onClick={() => setEdit({kind: 'delete', id: thread.id, name: label})}><Trash2 size={14}/></button>
            </>}
          </li>;
        })}</ul>
      </PopoverContent>
    </Popover>
    <button className="reading-conversation-new" type="button" aria-label="新建对话" title="新建对话" disabled={disabled}
      onClick={() => {changeOpen(false); onCreate();}}><Plus size={15} aria-hidden="true"/>新建</button>
  </div>;
}
