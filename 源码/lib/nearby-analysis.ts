import type {ReaderBook} from './sample-book';
import {AnalysisError, nearbyContextRadius, readSelection, type AnalysisMaterial} from './analysis-material';
import {cutoffLabel, type AnalysisRequest, type NearbyContext} from './analysis-types';

export function nearbyContext(book: ReaderBook, anchor: NonNullable<AnalysisRequest['anchor']>, task: 'word'|'sentence' = 'sentence'): NearbyContext {
  const selection = readSelection(book, anchor);
  const radius = nearbyContextRadius(task);
  return {text: selection.text,
    before: selection.context.slice(Math.max(0, selection.contextStart - radius), selection.contextStart),
    after: selection.context.slice(selection.contextEnd, selection.contextEnd + radius)};
}

export function nearbyMaterial(input: AnalysisRequest): AnalysisMaterial {
  if (input.task !== 'word' && input.task !== 'sentence') throw new AnalysisError('这项查询需要完整的内容梳理流程。');
  if (!input.nearby || !input.anchor) return {task: input.task, selection: null};
  const {start, end} = input.anchor, {text} = input.nearby;
  const radius = nearbyContextRadius(input.task), before = input.nearby.before.slice(-radius), after = input.nearby.after.slice(0, radius);
  if (start.chapter !== end.chapter || start.paragraph > end.paragraph || end.paragraph - start.paragraph > 20 ||
    (start.paragraph === end.paragraph && start.offset >= end.offset)) throw new AnalysisError('选中文字的位置无效，请重新选择。');
  return {task: input.task, selection: {text, context: before + text + after, contextStart: before.length,
    contextEnd: before.length + text.length, paragraphs: [],
    cutoff: {chapter: end.chapter, paragraph: end.offset === 0 && end.paragraph > start.paragraph ? end.paragraph - 1 : end.paragraph},
    range: cutoffLabel(start)}};
}

// Only inputs that affect this explanation belong in its cache key. Changing
// a summary option or a click/automatic-analysis preference must not discard it.
export function nearbyIdentity(material: AnalysisMaterial, input: AnalysisRequest) {
  if (material.task !== 'word' && material.task !== 'sentence') throw new AnalysisError('词句缓存不能用于内容梳理。');
  const selection = material.selection;
  const radius = nearbyContextRadius(input.task);
  return {version: input.task==='word'?'nearby-word-lexeme-5':'nearby-sentence-modules-4', task: input.task, model: input.model, mode: input.mode,
    anchor: input.anchor, text: selection?.text || input.word || '',
    before: selection?.context.slice(Math.max(0, selection.contextStart - radius), selection.contextStart) || '',
    after: selection?.context.slice(selection.contextEnd, selection.contextEnd + radius) || '',
    detail: input.settings.detail, options: input.task === 'word' ? input.settings.word : input.settings.sentence};
}
