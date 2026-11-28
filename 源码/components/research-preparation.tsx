import {useEffect, useState} from 'react';
import {ArrowRight, BookOpenCheck, ChartNoAxesCombined, Check, LoaderCircle, Table2} from 'lucide-react';
import {Button} from './ui/button';
import {getResearchPaper, type ResearchPaper} from '@/lib/research-storage';
import {archiveMergeKey, localGet, subscribeLocalData} from '@/lib/local-data/database';
import {hasVisionIndex, researchGuideKey, researchGuideSchema, type IndexedFigure, type ResearchGuide} from '@/lib/research-guide';
import {getResearchPreparationSnapshot,loadResearchPreparationHistory,loadResearchPreparationSnapshot,subscribeResearchPreparation,startResearchPreparation,pauseResearchPreparation,type ResearchPreparationSnapshot} from '@/lib/research-preparation-service';
import './research-guide.css';

export const openResearchPreparation = () => window.dispatchEvent(new Event('transight-research-preparation'));

export function useResearchGuide(owner: string, paperId: string) {
  const [data, setData] = useState<{owner: string; paperId: string; guide: ResearchGuide | null}>();
  useEffect(() => {
    if (!owner || !paperId) return;
    let revision = 0;
    const key = researchGuideKey(paperId);
    const refresh = async () => {
      const token = ++revision;
      try {
        const value = await localGet(owner, key);
        const parsed = researchGuideSchema.safeParse(value);
        if (token === revision) setData({owner, paperId, guide: parsed.success ? parsed.data : null});
      } catch {
        if (token === revision) setData({owner, paperId, guide: null});
      }
    };
    void refresh();
    const unsubscribe = subscribeLocalData(event => {if (event.workspace === owner && (event.key === key || event.key === archiveMergeKey)) void refresh();});
    return () => {revision++; unsubscribe();};
  }, [owner, paperId]);
  return data?.owner === owner && data.paperId === paperId ? data.guide : null;
}

export function useResearchPreparationSnapshot(owner: string, paperId?: string) {
  const [progress, setProgress] = useState<ResearchPreparationSnapshot>();
  useEffect(() => {
    let alive = true;
    const refresh = () => {if (alive) setProgress(getResearchPreparationSnapshot(owner, paperId));};
    refresh();
    if (!owner) return;
    const unsubscribe = subscribeResearchPreparation(owner, paperId, refresh);
    void (paperId ? loadResearchPreparationSnapshot(owner, paperId) : loadResearchPreparationHistory(owner)).then(refresh).catch(() => {});
    return () => {alive = false; unsubscribe();};
  }, [owner, paperId]);
  return progress?.owner === owner && (!paperId || progress.paperId === paperId) ? progress : undefined;
}

export function useResearchPreparation(owner: string) {
  const progress = useResearchPreparationSnapshot(owner);
  return {progress, start: (paper: ResearchPaper) => startResearchPreparation(owner, paper),
    stop: (paperId?: string) => pauseResearchPreparation(owner, paperId || progress?.paperId)};
}

export function ResearchPreparationControls({owner, paperId, preparation, onAsk, onConfigure}: {
  owner: string; paperId: string; preparation: ReturnType<typeof useResearchPreparation>;
  onAsk?: (id: string) => void; onConfigure?: () => void;
}) {
  const [loaded, setLoaded] = useState<{owner: string; id: string; paper?: ResearchPaper; error?: string}>();
  const progress = useResearchPreparationSnapshot(owner, paperId);
  useEffect(() => {
    let active = true;
    void getResearchPaper(owner, paperId).then(paper => {
      if (active) setLoaded({owner, id: paperId, paper});
    }).catch(error => {
      if (active) setLoaded({owner, id: paperId, error: error instanceof Error ? error.message : '文献读取失败，请重新打开。'});
    });
    return () => {active = false;};
  }, [owner, paperId]);
  const selection = loaded?.owner === owner && loaded.id === paperId ? loaded : undefined;
  const paper = selection?.paper;
  const done = progress?.phase === 'complete';
  const failure = selection?.error || progress?.failure;
  return <div className="research-guide-controls">
    <p>在后台翻译全文、整理图表并生成论文导读。</p>
    {paper?.localFileAvailable === false && <p>请先补回这篇论文的原始 PDF。</p>}
    <div role="status">{progress?.running && <LoaderCircle size={16} className="animate-spin"/>}{progress?.status || ''}</div>
    {!!progress?.totalBlocks && <p>全文翻译 {progress.translatedBlocks} / {progress.totalBlocks} 段 · 图文整理 {progress.visualPages} / {progress.pageCount} 页</p>}
    {failure && <><p role="alert">{failure}</p>
      {onConfigure && /接口|模型|API Key|密钥|登录/i.test(failure) && <Button variant="outline" onClick={onConfigure}>AI 设置</Button>}</>}
    {progress?.running ? <Button variant="outline" onClick={() => preparation.stop(paperId)}>暂停处理</Button>
      : done ? onAsk && <Button onClick={() => onAsk(paperId)}>去提问<ArrowRight size={16}/></Button>
      : <Button disabled={!paper || paper.localFileAvailable === false} onClick={() => {if (paper) void preparation.start(paper);}}>{progress?.updatedAt ? '继续处理' : '开始处理'}</Button>}
  </div>;
}

export function ResearchFigureDirectory({guide, onChoose, loadingId, error, selectedIds = [], onDone}: {
  guide: ResearchGuide | null; onChoose: (figure: IndexedFigure) => void; loadingId: string; error: string;
  selectedIds?: string[]; onDone?: () => void;
}) {
  return <section className="research-figure-directory" aria-label="图表目录">
    <div className="research-figure-directory-head">
      <h2>图表目录 <small>{selectedIds.length ? `已选 ${selectedIds.length} / 9 张` : '可多选（最多 9 张）'}</small></h2>
      {onDone && selectedIds.length > 0 && <Button size="sm" variant="outline" onClick={onDone}>完成选择</Button>}
    </div>
    {!guide ? <><p>预处理后，可以在这里查看原图、图注和引用它的正文。</p>
      <Button variant="outline" onClick={openResearchPreparation}><BookOpenCheck size={16}/>AI 深度预处理</Button></>
      : guide.figures.length ? <div className="research-figure-list">{guide.figures.map(figure => {
          const isSelected = selectedIds.includes(figure.id);
          return <button type="button" key={figure.id} className={isSelected ? 'is-selected' : undefined} aria-pressed={isSelected} onClick={() => onChoose(figure)} aria-label={(isSelected ? '取消选择 ' : '选择 ') + figure.label + ' · 第 ' + figure.page + ' 页'}>
            {figure.thumbnail ? <img src={figure.thumbnail} alt="" loading="lazy"/> :
              <span className="research-figure-icon">{figure.kind === 'table' ? <Table2/> : <ChartNoAxesCombined/>}</span>}
            <span><strong>{figure.label}</strong><small>第 {figure.page} 页</small><span>{figure.caption}</span></span>
            {loadingId === figure.id ? <LoaderCircle className="animate-spin" size={15}/> : isSelected ? <Check size={16}/> : <ArrowRight size={15}/>}
          </button>;
        })}</div> : <p>{hasVisionIndex(guide) ? '这篇论文里没有识别出能单独定位的图表。' : '目前还没有提取到图表。'}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
