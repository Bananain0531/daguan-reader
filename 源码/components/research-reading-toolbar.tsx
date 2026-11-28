"use client";

import type {ReactNode} from 'react';
import {Languages} from 'lucide-react';
import type {ResearchTranslationDisplayMode} from './research-translation-panel';
import './research-reading-toolbar.css';

type Props = {
  navigation: ReactNode;
  zoomControls: ReactNode;
  assistant: ReactNode;
  translation: ReactNode;
  settings: ReactNode;
};

export function ResearchTranslationToggle({disabled,expanded,onToggle}: {disabled:boolean;expanded:boolean;onToggle:()=>void}) {
  return <button type="button" aria-label="翻译" aria-expanded={expanded} aria-pressed={expanded} disabled={disabled} onClick={onToggle}>
    <Languages size={17}/><span>翻译</span>
  </button>;
}
export function ResearchDisplayModes({value,disabled,onChange}:{value:ResearchTranslationDisplayMode;disabled:boolean;onChange:(value:ResearchTranslationDisplayMode)=>void}) {
  return <div className="research-display-modes" role="group" aria-label="科研阅读显示模式">{([['original','原文'],['comparison','对照'],['reflow','重排'],['translation','译文']] as const).map(([mode,label])=><button key={mode} type="button" aria-pressed={value===mode} disabled={disabled} onClick={()=>onChange(mode)}>{label}</button>)}</div>;
}

export default function ResearchReadingToolbar(props: Props) {
  return <div className="rpv-toolbar research-reading-toolbar" aria-label="科研阅读工具栏">
    <div className="rpv-navigation-tools reader-nav-start">{props.navigation}</div>
    {props.zoomControls}
    <div className="research-toolbar-actions">
      <div className="rpv-translation-tools research-toolbar-display">{props.translation}</div>
      <div className="rpv-assistant-tools">{props.assistant}</div>
      {props.settings}
    </div>
  </div>;
}
