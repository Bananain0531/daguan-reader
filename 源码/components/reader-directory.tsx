'use client';

import {useEffect, type ReactNode} from 'react';
import {Menu, X} from 'lucide-react';
import {MobilePanelExpand} from './mobile-book-toolbar';
import './reader-directory.css';

export type DirectoryTab = 'chapters' | 'search';

export function DirectoryButton({open, onClick, disabled}: {open: boolean; onClick: () => void; disabled?: boolean}) {
  return <button type="button" className={'reader-directory-trigger' + (open ? ' is-active' : '')}
    aria-label="章节目录" title="目录与搜索" aria-expanded={open} aria-controls="reader-directory"
    disabled={disabled} onClick={onClick}><Menu size={19}/></button>;
}

export function ReaderDirectory({mobile, tab, onTab, onClose, children}: {
  mobile: boolean; tab: DirectoryTab; onTab: (tab: DirectoryTab) => void; onClose: () => void; children: ReactNode;
}) {
  function close() {
    onClose();
    const trigger = Array.from(document.querySelectorAll<HTMLButtonElement>('.reader-directory-trigger')).find(button => button.getClientRects().length);
    trigger?.focus({preventScroll: true});
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"]')) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [onClose]);
  return <aside id="reader-directory" className="reader-directory zh-directory zh-drawer" aria-label="目录与搜索">
    <div className="zh-panel-heading"><h2>目录与搜索</h2>{mobile && <MobilePanelExpand/>}
      <button type="button" aria-label="关闭目录" data-research-back-close onClick={close}><X size={18}/></button>
    </div>
    <div className="zh-panel-tabs" role="tablist" aria-label="目录与搜索">
      <button type="button" role="tab" aria-selected={tab === 'chapters'} onClick={() => onTab('chapters')}>目录</button>
      <button type="button" role="tab" aria-selected={tab === 'search'} onClick={() => onTab('search')}>搜索</button>
    </div>
    {children}
  </aside>;
}
