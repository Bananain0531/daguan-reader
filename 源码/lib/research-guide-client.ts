import {localGet} from './local-data/database';
import {saveResearchGuide} from './research-guide-store';
import {readResearchFile, type ResearchPaper} from './research-storage';
import {readerJSON} from './reader-json';
import {researchLimits} from './research-source-types';
import {assistResearchFetch} from './local-assist/research-client';
import {indexFigureReferences, researchGuideKey, researchGuideSchema, type ResearchGuide} from './research-guide';
import {detectResearchPageFigures} from './research-figure-detection-client';
import {notifyPreparationSettled} from './ai-connection-events';
import type {AssistFetchOptions} from './local-assist/transport';

export type ResearchGuidePreparationOptions=AssistFetchOptions&{
  onCheckpoint?:(guide:ResearchGuide)=>void;
};

export async function loadResearchGuide(owner: string, paperId: string) {
  const stored = await localGet(owner, researchGuideKey(paperId));
  if (!stored) return null;
  const parsed = researchGuideSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

export async function prepareResearchGuide(owner: string, paper: ResearchPaper, signal: AbortSignal,
  progress: (label: string) => void,options:ResearchGuidePreparationOptions={}) {
  let requested = false;
  async function work() {
    const cached = await loadResearchGuide(owner, paper.id);
    if(cached)options.onCheckpoint?.(cached);
    if (cached?.overviewIncludesPageEvidence) return cached;
    progress('正在打开 PDF');
    const file = await readResearchFile(owner, paper.id);
    signal.throwIfAborted();
    const {extractResearchFigures, indexResearchPageImages} = await import('./research-figures');
    const {figures, pages, scannedPages} = await extractResearchFigures(file, {signal, includeFigures: !cached,
      onProgress: (page, total) => progress('读取正文 · 第 ' + page + ' / ' + total + ' 页')});
    if (pages.some(page => page.text.length > researchLimits.pageCharacters) ||
        pages.reduce((count, page) => count + page.text.length, 0) > researchLimits.documentCharacters)
      throw new Error('论文文字量超过 AI 分析上限，请拆分 PDF 后预处理。');
    if (cached && cached.pageCount !== pages.length) throw new Error('预处理记录的页数与当前 PDF 不符。');
    const guide: ResearchGuide = cached || {version: 1, figures: indexFigureReferences(figures, pages), pageCount: pages.length,
      scannedPages, hasText: pages.some(page => page.text.trim()), overview: null};
    let indexed = cached || await saveResearchGuide(owner, paper.id, guide, signal);
    const title = paper.userTitle || paper.title;
    const checked = new Set(indexed.pageEvidence?.map(item => item.page));
    if (checked.size < indexed.pageCount) {
      await indexResearchPageImages(file, {signal, checked, layoutFigures: indexed.figures,
        detect: (page, image) => {
          progress('AI 阅读图文 · 第 ' + page + ' / ' + indexed.pageCount + ' 页');
          requested = true;
          return detectResearchPageFigures(owner, {
            title, documentId: paper.id, page, image, context: pages[page-1].text.slice(0, 8000),
          }, signal,options);
        },
        checkpoint: async (evidence, figures) => {
          const page = evidence.page;
          // Existing layout candidates stay available until this page's visual
          // request succeeds. Empty detections count as completed pages.
          indexed = await saveResearchGuide(owner, paper.id, {...indexed,
            visionPages: [...new Set([...(indexed.visionPages ?? []), page])],
            pageEvidence: [...(indexed.pageEvidence ?? []), evidence],
            figures: [...indexed.figures.filter(item => item.page !== page), ...indexFigureReferences(figures, pages)],
          }, signal);
          for (const done of indexed.pageEvidence || []) checked.add(done.page);
          options.onCheckpoint?.(indexed);
        },
      });
    }
    if (indexed.overviewIncludesPageEvidence) return indexed;
    if (indexed.pageEvidence?.length !== indexed.pageCount) throw new Error('图文页尚未读完，请继续预处理。');

    progress('正在汇总全文图文');
    requested = true;
    const response = await assistResearchFetch('/api/research', {method: 'POST', signal,
      headers: {'Content-Type': 'application/json', 'X-Reading-Owner': owner},
      body: JSON.stringify({action: 'overview', title, pages, visualPages: indexed.pageEvidence, visualSource: 'saved-guide'})},undefined,{...options,scope:options.scope??'research-preprocess'});
    const answer = await readerJSON(response, 'AI 导读未生成，请重试。') as {result?: unknown; error?: string};
    if (!response.ok || !answer.result) throw new Error(answer.error || 'AI 导读未生成。');
    const ready = researchGuideSchema.parse({...indexed, overview: answer.result, overviewIncludesPageEvidence: true});
    const saved=await saveResearchGuide(owner, paper.id, ready, signal);
    options.onCheckpoint?.(saved);
    return saved;
  }
  try {
    if (!navigator.locks) return await work();
    return await navigator.locks.request('transight-research-guide:' + owner + ':' + paper.id, {ifAvailable: true}, lock => {
      if (!lock) throw new Error('另一个窗口正在预处理这篇论文。');
      return work();
    });
  } finally {
    if (requested) notifyPreparationSettled();
  }
}
