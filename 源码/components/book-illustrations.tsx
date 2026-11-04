"use client";
/* eslint-disable @next/next/no-img-element -- Local imported raster data must display without a remote image service. */
import {useState} from 'react';
import {Expand, Minus, Plus, RotateCcw} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription} from '@/components/ui/dialog';
import type {ReaderBook, BookImageAsset} from '@/lib/sample-book';

function Illustration({asset, alt, page}: {asset: BookImageAsset; alt: string; page: boolean}) {
  const [open, setOpen] = useState(false), [zoom, setZoom] = useState(1), [failed, setFailed] = useState(false);
  if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(asset.data)) return null;
  return <figure className={`reader-illustration ${page ? 'reader-page-preview' : ''}`} onMouseUp={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()}>
    {failed ? <figcaption role="status">这张插图无法显示，请重新导入书籍后重试。</figcaption> : <>
      <button type="button" className="reader-image-button" aria-label={`放大${page ? '原页预览' : '插图'}：${alt}`} onClick={() => {setZoom(1); setOpen(true);}}>
        <img src={asset.data} alt={alt} width={asset.width} height={asset.height} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)}/>
        <span className="reader-image-hint"><Expand size={14}/>{page ? '查看原页' : '点击放大'}</span>
      </button>
      <figcaption>{page ? '原页预览 · 保留图片、图表与排版' : alt || '正文插图'}</figcaption>
    </>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="reader-image-dialog">
        <DialogHeader><DialogTitle>{page ? '原页预览' : '正文插图'}</DialogTitle><DialogDescription>{alt} · 放大后可滚动查看。</DialogDescription></DialogHeader>
        <div className="reader-image-tools"><Button variant="outline" size="sm" disabled={zoom <= 1} aria-label="缩小图片" onClick={() => setZoom(Math.max(1, zoom - 0.5))}><Minus size={15}/></Button><span>{Math.round(zoom * 100)}%</span><Button variant="outline" size="sm" disabled={zoom >= 3} aria-label="放大图片" onClick={() => setZoom(Math.min(3, zoom + 0.5))}><Plus size={15}/></Button><Button variant="ghost" size="sm" onClick={() => setZoom(1)}><RotateCcw size={14}/>适合窗口</Button></div>
        <div className="reader-image-viewport"><img src={asset.data} alt={alt} style={{width: zoom === 1 ? undefined : asset.width * zoom, maxWidth: zoom === 1 ? '100%' : 'none'}}/></div>
      </DialogContent>
    </Dialog>
  </figure>;
}
export default function BookIllustrations({book, chapter, beforeParagraph}: {book: ReaderBook; chapter: number; beforeParagraph: number}) {
  const images = book.chapters[chapter]?.illustrations?.filter(image => image.beforeParagraph === beforeParagraph) || [];
  if (!images.length || !book.assets?.length) return null;
  return images.map((reference, index) => {
    const asset = book.assets!.find(image => image.id === reference.imageId);
    return asset ? <Illustration key={`${book.id}-${chapter}-${beforeParagraph}-${index}-${asset.id}`} asset={asset} alt={reference.alt || `第 ${chapter + 1} 节插图`} page={reference.kind === 'pdf-page'}/> : null;
  });
}
