'use client';
import {GripHorizontal,AlignHorizontalJustifyCenter} from 'lucide-react';
import type {CSSProperties} from 'react';
import type {ReaderHorizontalPosition} from './use-reader-horizontal-position';
import './reader-horizontal-controls.css';
export default function ReaderHorizontalControls({control,className='',style}:{control:ReaderHorizontalPosition;className?:string;style?:CSSProperties}){
  return <div className={'reader-horizontal-controls '+className} style={style} role="group" aria-label="阅读页位置" data-dragging={control.dragging}>
    <div {...control.handleProps} className="reader-horizontal-handle"><GripHorizontal size={13}/><span>左右拖动</span></div>
    <button type="button" aria-label="阅读页居中" title="阅读页居中" onPointerDown={event=>event.preventDefault()} onClick={control.center}><AlignHorizontalJustifyCenter size={13}/><span>居中</span></button>
  </div>;
}
