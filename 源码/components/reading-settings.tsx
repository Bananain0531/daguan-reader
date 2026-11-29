'use client';
import {useEffect,useRef,useState} from 'react';
import {useBookReadingMode, type BookReadingMode} from './use-book-reading-mode';
import {useMobileLayout} from './use-mobile-layout';
import {Moon,Sun,Monitor,BookOpen,RotateCcw,X,Minus,Plus,Bold} from 'lucide-react';
import {Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle} from '@/components/ui/sheet';
import {useReadingPreferences} from '@/components/reading-preferences-provider';
import type {ReadingMode,ReadingTheme} from '@/lib/reading-preferences-types';
import {resetResearchReadingPreferences} from '@/lib/research-reading-preferences';
import {activeLocalWorkspace} from '@/lib/local-data/database';
import {ReaderPaperSettings} from './reader-paper-picker';
import {ReaderSkinSettings} from './reader-appearance';
import {Tabs,TabsList,TabsTrigger,TabsContent} from './ui/tabs';
import './reading-settings.css';
import {ReadingSettingChoice} from './reading-setting-choice';
import ReadingAudioSettings from './reading-audio-settings';
import ResearchReadingSettingsSection from './research-reading-settings';
const themes=[{value:'light',label:'明亮',Icon:Sun},{value:'paper',label:'纸色',Icon:BookOpen},{value:'dark',label:'夜间',Icon:Moon},{value:'system',label:'跟随系统',Icon:Monitor}] as const;
export type ReadingSettingsTab = 'reading' | 'appearance';
export default function ReadingSettings({ownerId,mode,tab,onTabChange,onBookModeChange,researchPaperId}:{researchPaperId?:string;onBookModeChange?:(next:BookReadingMode)=>void;ownerId?:string;mode:ReadingMode;tab:ReadingSettingsTab|null;onTabChange:(tab:ReadingSettingsTab|null)=>void}){
  const open=tab!==null;
  const {preferences,ready,error,saving,update,retry,reset,adoptLegacy,legacyAvailable}=useReadingPreferences(ownerId),trigger=useRef<HTMLElement|null>(null);
  const mobile=useMobileLayout();
  const [selectedMode,setSelectedMode]=useState(mode);
  useEffect(()=>{if(open)setSelectedMode(mode);},[open,mode]);
  const editingMode=mobile?selectedMode:mode;
  const pdf = editingMode === 'research';
  const [pageMode, storePageMode] = useBookReadingMode(mobile);
  const changePageMode = onBookModeChange ?? storePageMode;
  const english=preferences.english,chinese=preferences.chinese,research=preferences.research;
  const theme=(value:ReadingTheme)=>update('appearance',{theme:value});
  const disabled=!ready;
  const textMode=editingMode==='chinese'?'chinese':'english';
  const textPrefs=preferences[textMode];
  const language=textMode==='chinese'?'中文':'英文';
  const margin=mobile?textPrefs.mobileMargin:textPrefs.margin;
  return <Sheet open={open} onOpenChange={next=>{if(!next)onTabChange(null);}}><SheetContent className="reading-settings-sheet" showCloseButton={false} onOpenAutoFocus={()=>{trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;}} onCloseAutoFocus={event=>{event.preventDefault();if(trigger.current?.isConnected)trigger.current.focus({preventScroll:true});}} onEscapeKeyDown={event=>event.stopPropagation()}>
    <SheetHeader><div className="reading-settings-title-row"><SheetTitle>阅读设置</SheetTitle><span className="reading-settings-save-state" role="status" aria-live="polite">{error?'':!ready?'读取中…':saving?'保存中…':'已保存'}</span><button type="button" aria-label="关闭阅读设置" className="reading-settings-close" onClick={()=>onTabChange(null)}><X size={18}/></button></div><SheetDescription className="sr-only">调整阅读排版和外观。</SheetDescription></SheetHeader>
    {error&&<div className="reading-settings-status" role="alert"><span>{error}</span><button type="button" onClick={retry}>重试保存</button></div>}
    <Tabs value={tab??'reading'} onValueChange={value=>onTabChange(value as ReadingSettingsTab)} className="reading-settings-tabs">
      <TabsList aria-label="阅读设置分类"><TabsTrigger value="reading">阅读</TabsTrigger><TabsTrigger value="appearance">外观</TabsTrigger></TabsList>
      <TabsContent value="reading" className="reading-settings-scroll">
    {mobile && <ReadingSettingChoice className="reading-settings-mode-picker" label="阅读模式" ariaLabel="设置阅读模式"
      value={editingMode} onChange={setSelectedMode} options={[{value:'english',label:'英语阅读'},{value:'chinese',label:'中文阅读'},{value:'research',label:'科研阅读'}]}/>}
    <section className="reading-settings-group" aria-labelledby="reading-settings-mode"><div className="reading-settings-group-heading"><h3 id="reading-settings-mode">{editingMode==='english'?'英语排版':editingMode==='chinese'?'中文排版':'科研阅读'}</h3><button className="reading-settings-reset" type="button" aria-label="恢复本模式排版" disabled={disabled} onClick={()=>{if(!pdf){changePageMode('paged');reset(editingMode);}else void resetResearchReadingPreferences(ownerId||activeLocalWorkspace(),researchPaperId);}}><RotateCcw size={13}/>恢复默认</button></div>
    {!pdf && <ReadingSettingChoice inline label="翻页方式" value={pageMode} onChange={changePageMode}
      options={[{value:'paged',label:'固定分页'},{value:'scroll',label:'上下滚动'}]}/>}
    {!pdf?<>
      {editingMode==='english'?<ReadingSettingChoice inline label="字体" ariaLabel="英文字体" disabled={disabled} value={english.font}
        options={[{value:'serif',label:'衬线字体'},{value:'sans',label:'无衬线字体'}]} onChange={font=>update('english',{font})}/>:<ReadingSettingChoice inline label="字体" ariaLabel="中文字体" disabled={disabled} value={chinese.font}
        options={[{value:'song',label:'宋体'},{value:'hei',label:'黑体'}]} onChange={font=>update('chinese',{font})}/>}
      <div className="reading-setting-row"><span>字号</span><div className="reading-font-controls">
        <div className="reading-font-stepper"><button type="button" aria-label={'减小'+language+'字号'} disabled={disabled||textPrefs.fontSize<=16} onClick={()=>update(textMode,{fontSize:textPrefs.fontSize-1})}><Minus size={16}/></button><input type="number" aria-label={language+'字号'} min={16} max={textMode==='chinese'?32:30} step={1} value={textPrefs.fontSize} disabled={disabled} onChange={event=>{const value=Number(event.target.value);if(Number.isInteger(value)&&value>=16&&value<=(textMode==='chinese'?32:30))update(textMode,{fontSize:value});}}/><button type="button" aria-label={'增大'+language+'字号'} disabled={disabled||textPrefs.fontSize>=(textMode==='chinese'?32:30)} onClick={()=>update(textMode,{fontSize:textPrefs.fontSize+1})}><Plus size={16}/></button></div>
        <button type="button" className="reading-font-bold" aria-label={language+'正文加粗'} title="正文加粗" aria-pressed={textPrefs.bold} disabled={disabled} onClick={()=>update(textMode,{bold:!textPrefs.bold})}><Bold size={18}/></button>
      </div></div>
      <label className="reading-setting-row range-row"><span>行距<output>{Number(textPrefs.lineHeight.toFixed(2))}</output></span><input aria-label={language+'行距'} type="range" min="1.4" max="2.6" step="0.05" value={textPrefs.lineHeight} disabled={disabled} onChange={event=>update(textMode,{lineHeight:Number(event.target.value)})}/></label>
      <label className="reading-setting-row range-row"><span>正文宽度<output>{textPrefs.width}px</output></span><input aria-label={language+'正文宽度'} type="range" min="560" max="960" step="20" value={textPrefs.width} disabled={disabled} onChange={event=>update(textMode,{width:Number(event.target.value)})}/></label>
      <label className="reading-setting-row range-row"><span>左右边距<output>{margin}px</output></span><input aria-label={language+'左右边距'} type="range" min="12" max={mobile?40:64} step="2" value={margin} disabled={disabled} onChange={event=>update(textMode,mobile?{mobileMargin:Number(event.target.value)}:{margin:Number(event.target.value)})}/></label>
      {editingMode==='chinese'&&<ReadingSettingChoice inline label="首行缩进" disabled={disabled} value={chinese.indent?'on':'off'} options={[{value:'on',label:'开启'},{value:'off',label:'关闭'}]} onChange={value=>update('chinese',{indent:value==='on'})}/>}
    </>:<>
      <ResearchReadingSettingsSection ownerId={ownerId} paperId={researchPaperId}/>
    </>}
    </section>
    <ReadingAudioSettings/>
      </TabsContent>
      <TabsContent value="appearance" className="reading-settings-scroll">
    <section className="reading-settings-group" aria-labelledby="reading-settings-appearance"><div className="reading-settings-group-heading"><h3 id="reading-settings-appearance">主题</h3><button type="button" className="reading-settings-reset" aria-label="恢复外观默认" disabled={disabled} onClick={()=>reset('appearance')}><RotateCcw size={13}/>恢复默认</button></div><div className="reading-theme-choices">{themes.map(({value,label,Icon})=><button key={value} type="button" className={preferences.appearance.theme===value?'selected':''} aria-pressed={preferences.appearance.theme===value} disabled={disabled} onClick={()=>theme(value)}><span className={`reading-theme-swatch swatch-${value}`}><Icon size={18}/></span><span>{label}</span></button>)}</div>
    </section>
    {open&&ownerId&&<ReaderSkinSettings key={ownerId} owner={ownerId}/>}
    {open&&ownerId&&(mobile||mode!=='research')&&<section className="reading-settings-group"><ReaderPaperSettings owner={ownerId}/></section>}
    {ownerId&&legacyAvailable&&<section className="reading-settings-group reading-legacy"><h3>本机旧设置</h3><p>将此设备原有的英语阅读外观与排版保存到当前资料库。</p><button className="reading-legacy-button" type="button" disabled={disabled} onClick={adoptLegacy}>沿用本机外观</button></section>}
      </TabsContent>
    </Tabs>
  </SheetContent></Sheet>;
}
