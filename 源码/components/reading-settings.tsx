'use client';
import {useRef} from 'react';
import {Moon,Sun,Monitor,BookOpen,RotateCcw,X} from 'lucide-react';
import {Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle} from '@/components/ui/sheet';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import type {ReadingMode,ReadingTheme} from '@/lib/reading-preferences-types';
import './reading-settings.css';
const themes=[{value:'light',label:'明亮',Icon:Sun},{value:'paper',label:'纸色',Icon:BookOpen},{value:'dark',label:'夜间',Icon:Moon},{value:'system',label:'跟随系统',Icon:Monitor}] as const;
export default function ReadingSettings({ownerId,mode,open,onOpenChange}:{ownerId?:string;mode:ReadingMode;open:boolean;onOpenChange:(open:boolean)=>void}){
  const {preferences,ready,error,saving,update,retry,reset,adoptLegacy,legacyAvailable}=useReadingPreferences(ownerId),trigger=useRef<HTMLElement|null>(null);
  const english=preferences.english,chinese=preferences.chinese,research=preferences.research;
  const theme=(value:ReadingTheme)=>update('appearance',{theme:value});
  const disabled=!ready;
  return <Sheet open={open} onOpenChange={onOpenChange}><SheetContent className="reading-settings-sheet" showCloseButton={false} onOpenAutoFocus={()=>{trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;}} onCloseAutoFocus={event=>{event.preventDefault();if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});}} onEscapeKeyDown={event=>event.stopPropagation()}>
    <button type="button" aria-label="关闭阅读设置" className="reading-settings-close" onClick={()=>onOpenChange(false)}><X size={18}/></button>
    <SheetHeader><SheetTitle>阅读设置</SheetTitle><SheetDescription>外观在三个模式共用，排版按模式保存。</SheetDescription></SheetHeader>
    <div className="reading-settings-status" role="status" aria-live="polite">{error?<><span>{error}</span><button type="button" onClick={retry}>重试保存</button></>:!ready?'正在读取阅读设置…':saving?'正在保存…':'设置已保存在本机'}</div>
    <section className="reading-settings-group" aria-labelledby="reading-settings-appearance"><h3 id="reading-settings-appearance">全局外观</h3><p>适用于书架、阅读页和阅读助手。</p><div className="reading-theme-choices">{themes.map(({value,label,Icon})=><button key={value} type="button" className={preferences.appearance.theme===value?'selected':''} aria-pressed={preferences.appearance.theme===value} disabled={disabled} onClick={()=>theme(value)}><span className={`reading-theme-swatch swatch-${value}`}><Icon size={18}/></span><span>{label}</span></button>)}</div>
      <button type="button" className="reading-settings-reset" disabled={disabled} onClick={()=>reset('appearance')}><RotateCcw size={13}/>恢复外观默认</button>
    </section>
    <section className="reading-settings-group" aria-labelledby="reading-settings-mode"><h3 id="reading-settings-mode">{mode==='english'?'英语排版':mode==='chinese'?'中文排版':'PDF 显示'}</h3><p>仅调整当前模式。</p>
    {mode==='english'?<>
      <label className="reading-setting-row"><span>字体</span><select aria-label="英文字体" disabled={disabled} value={english.font} onChange={event=>update('english',{font:event.target.value as typeof english.font})}><option value="serif">衬线字体</option><option value="sans">无衬线字体</option></select></label>
      <label className="reading-setting-row range-row"><span>字号<output>{english.fontSize}px</output></span><input aria-label="英文字号" type="range" min="16" max="30" step="1" value={english.fontSize} disabled={disabled} onChange={event=>update('english',{fontSize:Number(event.target.value)})}/></label>
      <label className="reading-setting-row"><span>行距</span><select aria-label="英文行距" disabled={disabled} value={english.lineHeight} onChange={event=>update('english',{lineHeight:Number(event.target.value)})}>{[1.6,1.9,2.2].map((value,i)=><option key={value} value={value}>{['紧凑','标准','宽松'][i]} · {value}</option>)}</select></label>
    </>:mode==='chinese'?<>
      <label className="reading-setting-row"><span>字体</span><select aria-label="中文字体" value={chinese.font} disabled={disabled} onChange={event=>update('chinese',{font:event.target.value as typeof chinese.font})}><option value="song">宋体</option><option value="hei">黑体</option></select></label>
      <label className="reading-setting-row range-row"><span>字号<output>{chinese.fontSize}px</output></span><input aria-label="中文字号" type="range" min="16" max="32" value={chinese.fontSize} disabled={disabled} onChange={event=>update('chinese',{fontSize:Number(event.target.value)})}/></label>
      <label className="reading-setting-row range-row"><span>行距<output>{chinese.lineHeight.toFixed(1)}</output></span><input aria-label="中文行距" type="range" min="1.4" max="2.6" step="0.1" value={chinese.lineHeight} disabled={disabled} onChange={event=>update('chinese',{lineHeight:Number(event.target.value)})}/></label>
      <label className="reading-setting-row range-row"><span>正文宽度<output>{chinese.width}px</output></span><input aria-label="中文正文宽度" type="range" min="560" max="960" step="20" value={chinese.width} disabled={disabled} onChange={event=>update('chinese',{width:Number(event.target.value)})}/></label>
      <label className="reading-setting-row"><span>首行缩进</span><input aria-label="首行缩进" type="checkbox" checked={chinese.indent} disabled={disabled} onChange={event=>update('chinese',{indent:event.target.checked})}/></label>
    </>:<>
      <label className="reading-setting-row"><span>默认显示</span><select aria-label="PDF 默认显示" value={research.defaultFit} disabled={disabled} onChange={event=>update('research',{defaultFit:event.target.value as 'width'|'page'})}><option value="width">适合宽度</option><option value="page">适合整页</option></select></label>
      <label className="reading-setting-row range-row"><span>页面亮度<output>{Math.round(research.pageBrightness*100)}%</output></span><input aria-label="PDF 页面亮度" type="range" min="65" max="100" value={Math.round(research.pageBrightness*100)} disabled={disabled} onChange={event=>update('research',{pageBrightness:Number(event.target.value)/100})}/></label>
      <p className="reading-pdf-colour-note">PDF 默认保留原始色彩。亮度仅调整显示，不改变原文和图表。</p>
    </>}
      <button className="reading-settings-reset" type="button" disabled={disabled} onClick={()=>reset(mode)}><RotateCcw size={13}/>恢复本模式排版</button>
    </section>
    {ownerId&&legacyAvailable&&<section className="reading-settings-group reading-legacy"><h3>本机旧设置</h3><p>将此浏览器原有的英语阅读外观与排版保存到当前账号。</p><button className="reading-legacy-button" type="button" disabled={disabled} onClick={adoptLegacy}>沿用本机外观</button></section>}
  </SheetContent></Sheet>;
}
