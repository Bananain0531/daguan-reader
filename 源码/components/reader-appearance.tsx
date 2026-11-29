'use client';
import {useId,useRef,useState} from 'react';
import {BookOpen,Check,ChevronDown} from 'lucide-react';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {ReadingSettingChoice} from './reading-setting-choice';
import {readerSkins} from '@/lib/reader-skins';
import {ReaderPaperPicker} from './reader-paper-picker';
import {useReaderSkinAppearance} from './use-reader-skin-appearance';
import './reader-appearance.css';
type Appearance=ReturnType<typeof useReaderSkinAppearance>;
function ReaderSkinControls({appearance}:{appearance:Appearance}){
  const titleId=useId(),saving=useRef(false),retryAction=useRef<(()=>Promise<void>)|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
  const selected=readerSkins.find(item=>item.id===appearance.skin)!;
  async function save(action:()=>Promise<void>){
    if(saving.current||!appearance.ready)return;
    saving.current=true;retryAction.current=action;setBusy(true);setError('');setSaved(false);
    try{await action();setSaved(true);retryAction.current=null;}catch{setError('外观未能保存，请重试。');}finally{saving.current=false;setBusy(false);}
  }
  return <details className="reading-skins-disclosure">
    <summary><span className="reading-skin-current-preview" aria-hidden="true">{selected.image?<img src={selected.image} alt=""/>:<BookOpen size={24} strokeWidth={1.6}/>}</span><span className="reading-skin-current-copy"><strong id={titleId}>界面皮肤</strong><small>{selected.name}</small></span><ChevronDown size={18} className="reading-skins-chevron" aria-hidden="true"/></summary>
    <div className="reading-skins-content">
      <div className="reading-skin-options" aria-labelledby={titleId}>{readerSkins.map(({id,name,image})=><button key={id} type="button" data-skin-option={id} aria-pressed={id===appearance.skin} disabled={busy||!appearance.ready} onClick={()=>void save(()=>appearance.setSkin(id))}><span className="reading-skin-option-preview" aria-hidden="true">{image?<img src={image} alt=""/>:<BookOpen size={27} strokeWidth={1.5}/>}</span><span className="reading-skin-option-name">{name}{id===appearance.skin&&<Check size={14} aria-hidden="true"/>}</span></button>)}</div>
      <ReadingSettingChoice className="reading-skin-motion-row" label="书架动效" disabled={busy||!appearance.ready}
        value={appearance.shelfMotion} options={[{value:'auto',label:'跟随系统'},{value:'on',label:'开启'},{value:'off',label:'关闭'}]}
        onChange={motion=>void save(()=>appearance.setShelfMotion(motion))}/>
      <div className="reading-skin-save-status" role="status" aria-live="polite">{error?<><span>{error}</span><button type="button" onClick={()=>{if(retryAction.current)void save(retryAction.current);}}>重试保存</button></>:!appearance.ready?'正在读取皮肤…':busy?'正在保存皮肤…':saved?'已保存':''}</div>
    </div>
  </details>;
}
export function ReaderSkinSettings({owner}:{owner:string}){const appearance=useReaderSkinAppearance(owner);return <section className="reading-settings-group reading-settings-skins"><ReaderSkinControls appearance={appearance}/></section>;}
export default function ReaderAppearance({appearance,onClose}:{appearance:Appearance;onClose:()=>void}){return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="reader-appearance-dialog max-h-[90vh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>阅读器外观</DialogTitle><DialogDescription className="sr-only">界面皮肤与阅读纸张</DialogDescription></DialogHeader><ReaderSkinControls appearance={appearance}/><ReaderPaperPicker appearance={appearance}/></DialogContent></Dialog>;}
