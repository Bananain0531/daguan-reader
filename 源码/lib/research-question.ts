import type {ResearchVisualPage} from './research-document-types';
import {figureMentions, type IndexedFigure, type ResearchGuide} from './research-guide';
import {prepareResearchMaterial} from './research-material';
import type {ResearchImageSelection} from './research-ocr';
import type {ResearchImageSource} from './research-storage';
import type {ResearchPage, ResearchRequest, ResearchResult, ResearchSelection} from './research-types';
import {researchVisionImageBytes, researchVisionLimits, type ResearchVisionRequest} from './research-vision-types';

type FigureAttachment = {image: ResearchImageSelection; entry?: IndexedFigure; citation?: ResearchPage};
type QuestionMessage = {question: string; result: ResearchResult; sources?: ResearchImageSource[]; selection?: ResearchSelection | null; chatQuote?: {role: 'user' | 'assistant'; text: string} | null};
type QuestionInput = {
  title: string;
  pages: ResearchPage[];
  question: string;
  selection?: ResearchSelection | null;
  figure?: FigureAttachment | null;
  figures?: FigureAttachment[] | null;
  messages?: QuestionMessage[];
  guide?: ResearchGuide | null;
  visualPages?: ResearchVisualPage[];
};
type QuestionRequest =
  | {path: '/api/research'; body: ResearchRequest}
  | {path: '/api/research/vision'; body: ResearchVisionRequest};

function conversationHistory(messages: QuestionMessage[] = []): NonNullable<ResearchVisionRequest['history']> {
  // Only the active thread supplies history. Previous attachment bytes and
  // selected passages stay local, even when the reader continues on a new topic.
  return messages.slice(-3).flatMap(message => {
    const anchors = [...(message.sources || []), ...(message.selection?.segments ?? (message.selection ? [message.selection] : []))];
    const pages = [...new Set(anchors.map(source => source.page))];
    const context = pages.length ? '此前附加材料所在页：' + pages.join('、') + '。\n' : '';
    const quoteNote = message.chatQuote ? `\n当时引用的${message.chatQuote.role === 'user' ? '提问' : '回答'}：${message.chatQuote.text}` : '';
    return [
      {role:'user' as const,content:(message.question + quoteNote).slice(0,1500)},
      {role:'assistant' as const,content:(context+[message.result.answer,...message.result.sections.map(part=>part.heading+'\n'+part.content)].join('\n')).slice(0,2500)},
    ];
  });
}

function preparationNotes(input: QuestionInput) {
  const guide = input.guide;
  if (!guide) return undefined;
  const prior = input.messages?.at(-1)?.question || '';
  const query = [input.question, input.selection?.text.slice(0,400), prior].filter(Boolean).join(' ').toLowerCase();
  const labels = new Set(figureMentions(query).map(mention => mention.key));
  const activeFigures = input.figures?.length ? input.figures : (input.figure ? [input.figure] : []);
  const primaryFigure = activeFigures.at(-1);
  const page = primaryFigure?.image.page ?? input.selection?.page;
  const terms = new Set(query.match(/[a-z0-9]{3,}|[\u4e00-\u9fff]{2}/g) || []);
  const score = (text:string) => [...terms].reduce((value,term) => value + Number(text.toLowerCase().includes(term)),0);
  const overviewQuestion=/概览|总结|梳理|主要发现|研究要点|overview|summar(?:y|ize)/i.test(input.question);
  const sections=(guide.overview?.sections||[]).map(section=>({section,rank:score(section.heading+' '+section.content)+(page&&section.pages.includes(page)?4:0)}))
    .filter(item=>overviewQuestion||item.rank>0).sort((a,b)=>b.rank-a.rank).slice(0,3);
  const selectedIds = new Set(activeFigures.map(f => f.entry?.id).filter(Boolean));
  const figures=guide.figures.map(figure=>({figure,rank: (selectedIds.has(figure.id)?100:0)
    + (figureMentions(figure.label).some(mention=>labels.has(mention.key))?50:0)
    + (page===figure.page?3:0) + score(figure.caption)})).filter(item=>item.rank>0).sort((a,b)=>b.rank-a.rank).slice(0,3);
  const notes=[
    ...(guide.overview ? [guide.overview.title+'\n'+guide.overview.answer.slice(0,850)] : []),
    ...figures.map(({figure})=>figure.label+' · 第 '+figure.page+' 页\n'+figure.caption.slice(0,400)),
    ...sections.map(({section})=>section.heading+'\n'+section.content.slice(0,420)),
  ].join('\n\n').slice(0,3500);
  return notes || undefined;
}

function paperExcerpts(request: ResearchRequest, figures: FigureAttachment[]) {
  const indexedPages = new Set(request.pages.map(page => page.page));
  const figureCandidates = figures.flatMap(figure => {
    const references = figure.entry?.references ?? [];
    const nearby = request.pages.find(page => page.page === figure.image.page);
    return [
      ...(figure.citation ? [figure.citation] : []),
      ...references,
      ...(nearby ? [{page: nearby.page, text: nearby.text.slice(0, 1600)}] : []),
    ];
  });
  const candidates = [
    ...figureCandidates,
    ...prepareResearchMaterial(request).excerpts,
  ];
  const result: ResearchPage[] = [];
  let remaining = researchVisionLimits.paperCharacters;
  for (const source of candidates) {
    if (!remaining || result.length >= researchVisionLimits.paperExcerpts) break;
    const text = source.text.trim().slice(0, remaining);
    if (!text || !indexedPages.has(source.page) || result.some(item => item.page === source.page && item.text.includes(text))) continue;
    result.push({page: source.page, text});
    remaining -= text.length;
  }
  return result;
}

/** Build one explicit question from the attachments still visible in the composer. */
export function buildResearchQuestionRequest(input: QuestionInput): QuestionRequest {
  const selected = input.selection;
  const selection = selected && {page: selected.page, text: selected.text,
    ...(selected.segments ? {segments: selected.segments.map(({page, text}) => ({page, text}))} : {})};
  const notes=preparationNotes(input);
  const visualPages = input.visualPages ?? input.guide?.pageEvidence;
  const paper: ResearchRequest = {
    action: 'question', title: input.title, pages: input.pages, question: input.question, history: conversationHistory(input.messages), ...(notes?{preparationNotes:notes}:{}),
    ...(selection ? {selection} : {}), ...(visualPages?.length ? {visualPages, ...(!input.visualPages ? {visualSource: 'saved-guide' as const} : {})} : {}),
  };
  const figureList = (input.figures?.length ? input.figures : (input.figure ? [input.figure] : [])).slice(0, researchVisionLimits.images);
  const figure = figureList.at(-1);
  if (!figure) return {path: '/api/research', body: paper};

  const perFigureContextLimit = Math.min(researchVisionLimits.contextCharacters, Math.floor(researchVisionLimits.totalContextCharacters / Math.max(1, figureList.length)));
  const figureContext = (item: FigureAttachment) =>
    item.entry ? [item.entry.label, item.entry.caption].filter(Boolean).join('\n').slice(0, perFigureContextLimit) : '';
  const toVisionImage = (item: FigureAttachment) => {
    const {dataUrl, width, height, region} = item.image;
    const img = {dataUrl, width, height, region};
    if (researchVisionImageBytes(img) > researchVisionLimits.imageBytes)
      throw new Error('这张图超过 4 MB，请选择较小的图表后重试。');
    return img;
  };
  const image = toVisionImage(figure);
  const previousImages = figureList.slice(0, -1).map(item => {
    const ctx = figureContext(item);
    return {
      page: item.image.page,
      image: toVisionImage(item),
      ...(ctx ? {context: ctx} : {}),
    };
  });
  const totalBytes = [image, ...previousImages.map(p => p.image)].reduce((sum, img) => sum + researchVisionImageBytes(img), 0);
  if (totalBytes > researchVisionLimits.imageBytes)
    throw new Error('所选图表合计超过 4 MB，请减少同时选择的图表数量后重试。');
  const context = figureContext(figure);
  const body: ResearchVisionRequest = {
    title: input.title, page: figure.image.page, image, context,
    ...(previousImages.length ? {previousImages} : {}),
    question: input.question, history: paper.history, ...(notes?{preparationNotes:notes}:{}), sourceExcerpts: paperExcerpts(paper, figureList),
    ...(selection ? {selection} : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > researchVisionLimits.requestBytes)
    throw new Error('本次图文提问超过容量，请缩短选文或选择较小的图表后重试。');
  return {path: '/api/research/vision', body};
}
