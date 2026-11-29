'use client';

import {Copy, Languages, MessageSquare, NotebookPen, TextSelect, X} from 'lucide-react';
import {ReaderSelectionColorPicker} from './reader-selection-color-picker';
import type {ChineseColor} from '@/lib/chinese-types';
import {SelectionActionStrip} from './selection-action-strip';
import './reader-selection-actions.css';

type Props = {
  color: ChineseColor;
  savedColor?: ChineseColor;
  onExtend: () => void;
  onHighlight: (color: ChineseColor) => void;
  onNote: () => void;
  onAsk: () => void;
  onTranslate: () => void;
  onExplain?: () => void;
  onCopy: () => void;
  onClose: () => void;
  lexical?: boolean;
  highlightDisabled?: boolean;
  noteDisabled?: boolean;
};

export function ReaderSelectionActions(props: Props) {
  const translation = props.lexical ? '解释字词' : '翻译 / 解析';
  return <SelectionActionStrip>
    <button type="button" aria-label="跨页选择" onClick={props.onExtend}><TextSelect/><span>跨页选择</span></button>
    <ReaderSelectionColorPicker color={props.color} savedColor={props.savedColor}
      disabled={props.highlightDisabled} onChoose={props.onHighlight}/>
    <button type="button" disabled={props.noteDisabled} onClick={props.onNote}><NotebookPen/><span>批注</span></button>
    <button type="button" aria-label="围绕选文提问" onClick={props.onAsk}><MessageSquare/><span>提问</span></button>
    <button type="button" onClick={props.onTranslate}><Languages/><span>{translation}</span></button>
    <button type="button" aria-label="复制原文" onClick={props.onCopy}><Copy/><span>复制</span></button>
    <button type="button" aria-label="关闭选文操作" title="关闭选文操作" onClick={props.onClose}><X/></button>
  </SelectionActionStrip>;
}
