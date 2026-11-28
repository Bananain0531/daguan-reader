'use client';

import {useState} from 'react';
import {readerPapers,type ReaderPaper} from '@/lib/reader-skins';
import {useReaderSkinAppearance} from './use-reader-skin-appearance';

type PaperAppearance=Pick<ReturnType<typeof useReaderSkinAppearance>,'paper'|'ready'|'setPaper'>;

export function ReaderPaperPicker({appearance}:{appearance:PaperAppearance}){
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');

  async function choose(paper:ReaderPaper){
    if(paper===appearance.paper)return;
    setSaving(true);
    setError('');
    try{
      await appearance.setPaper(paper);
    }catch{
      setError('纸张未能保存，请重试。');
    }finally{
      setSaving(false);
    }
  }

  return <fieldset className="reader-paper-picker" disabled={!appearance.ready||saving}>
    <legend className="reader-appearance-label">阅读纸张<span className="reading-setting-scope">中英文正文</span></legend>
    <div className="reader-paper-choices">
      {readerPapers.map(({id,name})=><button key={id} type="button" aria-pressed={id===appearance.paper}
        onClick={()=>void choose(id)}>
        <span className="reader-paper-swatch" data-paper-option={id} aria-hidden="true">文</span>
        {name}
      </button>)}
    </div>
    {error&&<p role="alert">{error}</p>}
  </fieldset>;
}

export function ReaderPaperSettings({owner}:{owner:string}){
  const appearance=useReaderSkinAppearance(owner);
  return <ReaderPaperPicker appearance={appearance}/>;
}
