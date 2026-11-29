import {useState} from 'react';
import {Maximize2, Minus, Plus, X} from 'lucide-react';
import {Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger} from './ui/dialog';
import type {ResearchImageSelection} from '@/lib/research-ocr';

export function ResearchFigureImage({image, label}: {image: ResearchImageSelection; label: string}) {
  const [zoom, setZoom] = useState(1);
  return <Dialog onOpenChange={open => {if (open) setZoom(1);}}>
    <DialogTrigger asChild><button type="button" className="research-figure-zoom-trigger" aria-label={'放大查看 ' + label}>
      <img src={image.dataUrl} width={image.width} height={image.height} alt={label}/><Maximize2 size={16}/>
    </button></DialogTrigger>
    <DialogContent className="research-figure-lightbox" showCloseButton={false} aria-describedby={undefined}>
      <header><DialogTitle>{label}</DialogTitle><div>
        <button type="button" aria-label="缩小图表" disabled={zoom <= 1} onClick={() => setZoom(value => value - .5)}><Minus size={18}/></button>
        <span aria-live="polite">{zoom * 100}%</span>
        <button type="button" aria-label="放大图表" disabled={zoom >= 3} onClick={() => setZoom(value => value + .5)}><Plus size={18}/></button>
        <DialogClose asChild><button type="button" aria-label="关闭大图"><X size={18}/></button></DialogClose>
      </div></header>
      <div className="research-figure-zoom-scroll"><img src={image.dataUrl} alt={label} style={{width:zoom * 100+'%', maxWidth:'none'}}/></div>
    </DialogContent>
  </Dialog>;
}
