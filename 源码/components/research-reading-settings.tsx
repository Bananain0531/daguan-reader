'use client';
import {Bold,Minus,Plus} from 'lucide-react';
import {useResearchReadingPreferences} from './use-research-reading-preferences';
import {ReadingSettingChoice} from './reading-setting-choice';
import './research-reading-settings.css';
export default function ResearchReadingSettingsSection({ownerId,paperId}:{ownerId?:string;paperId?:string}) {
  const {preferences:p,syncWithLibrary,ready,error,update,setSyncWithLibrary,retry}=useResearchReadingPreferences(ownerId,paperId);
  const disabled=!ready;
  return <div className="research-reading-settings">
    {paperId&&<ReadingSettingChoice inline label="设置范围" ariaLabel="科研阅读设置范围" value={syncWithLibrary?'library':'paper'} disabled={disabled} options={[{value:'library',label:'与论文库同步'},{value:'paper',label:'仅这篇论文'}]} onChange={value=>setSyncWithLibrary(value==='library')}/>}
    <ReadingSettingChoice inline label="默认显示" ariaLabel="PDF 默认显示" disabled={disabled} value={p.defaultFit} options={[{value:'width',label:'适合宽度'},{value:'page',label:'适合整页'}]} onChange={defaultFit=>update({defaultFit})}/>
    <label className="reading-setting-row range-row"><span>页面亮度<output>{Math.round(p.pageBrightness*100)}%</output></span><input aria-label="PDF 页面亮度" type="range" min="65" max="100" value={Math.round(p.pageBrightness*100)} disabled={disabled} onChange={event=>update({pageBrightness:Number(event.target.value)/100})}/></label>
    <h4>重排与译文</h4>
    <div className="reading-setting-row"><span>字号</span><div className="reading-font-controls">
      <div className="reading-font-stepper">
        <button type="button" aria-label="减小科研字号" disabled={disabled||p.fontSize<=14} onClick={()=>update({fontSize:p.fontSize-1})}><Minus size={16}/></button>
        <input type="number" aria-label="科研字号" min={14} max={36} step={1} value={p.fontSize} disabled={disabled} onChange={event=>{const value=Number(event.target.value);if(Number.isInteger(value)&&value>=14&&value<=36)update({fontSize:value});}}/>
        <button type="button" aria-label="增大科研字号" disabled={disabled||p.fontSize>=36} onClick={()=>update({fontSize:p.fontSize+1})}><Plus size={16}/></button>
      </div>
      <label className="reading-font-bold" title="正文加粗" data-checked={p.bold||undefined} data-disabled={disabled||undefined}>
        <input type="checkbox" className="reading-font-bold-input" aria-label="科研正文加粗" checked={p.bold} disabled={disabled} onChange={event=>update({bold:event.target.checked})}/>
        <Bold size={18} aria-hidden="true"/>
      </label>
    </div></div>
    <label className="reading-setting-row range-row"><span>行距<output>{Number(p.lineHeight.toFixed(2))}</output></span><input type="range" aria-label="科研行距" min="1.2" max="2.8" step="0.05" value={p.lineHeight} disabled={disabled} onChange={event=>update({lineHeight:Number(event.target.value)})}/></label>
    <label className="reading-setting-row range-row"><span>左右边距<output>{p.margin}px</output></span><input type="range" aria-label="科研页边距" min="8" max="100" step="2" value={p.margin} disabled={disabled} onChange={event=>update({margin:Number(event.target.value)})}/></label>
    <div className="reading-setting-row"><span>原文与译文联动</span><div className="reading-choice-segments reading-toggle-segments" role="group" aria-label="原文与译文联动">
      <label><input type="checkbox" aria-label="悬停高亮对应句子" checked={p.sentenceHover} disabled={disabled} onChange={event=>update({sentenceHover:event.target.checked})}/><span>悬停高亮</span></label>
      <label><input type="checkbox" aria-label="点击段落聚焦" checked={p.paragraphFocus} disabled={disabled} onChange={event=>update({paragraphFocus:event.target.checked})}/><span>段落聚焦</span></label>
    </div></div>
    {error&&<div className="research-setting-status" role="alert">{error}<button type="button" onClick={()=>void retry()}>重新读取</button></div>}
  </div>;
}
