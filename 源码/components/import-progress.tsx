import {LoaderCircle} from 'lucide-react';
import type {ImportProgress} from '@/lib/book-import';
export default function ImportProgressNotice({progress}:{progress:ImportProgress|null}){
  if(!progress)return null;const known=progress.total>0,percent=known?Math.floor(progress.completed/progress.total*100):0;
  return <div className="import-progress" role="status"><LoaderCircle size={17} className="animate-spin"/><div><strong>{progress.phase==='parsing'?'正在解析书籍':progress.phase==='saving'?'正在保存正文':'正在打开书籍'}{known?` · ${percent}%`:''}</strong><span title={progress.name}>{progress.name}{progress.files>1?` · 第 ${progress.file} / ${progress.files} 本`:''}</span>{known&&<progress value={progress.completed} max={progress.total} aria-label={progress.phase==='parsing'?'书籍解析进度':'正文加载进度'}/>}<small>{progress.phase==='saving'?'正文保存成功即可阅读，检索准备会在后台继续。':progress.phase==='opening'?'已缓存的正文会直接复用。':known?`已处理 ${progress.completed} / ${progress.total} ${/\.pdf$/i.test(progress.name)?'页':'节'}`:'正在读取文件和目录…'}</small></div></div>;
}
