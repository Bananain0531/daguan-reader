import {assistFetch,type AssistFetchOptions} from './local-assist/transport';
import {readerJSON} from './reader-json';
import {researchFigureDetectionRequestSchema, validateFigureDetectionAnswer,
  type ResearchFigureDetectionRequest} from './research-figure-detection-types';

export type {DetectedResearchFigure, ResearchFigureDetectionRequest} from './research-figure-detection-types';

export async function detectResearchPageFigures(owner: string, input: ResearchFigureDetectionRequest, signal: AbortSignal,options?:AssistFetchOptions) {
  signal.throwIfAborted();
  const source = researchFigureDetectionRequestSchema.parse(input);
  const response = await assistFetch({task: 'research-figure-detection', input: source}, {signal}, owner,undefined,options);
  const answer = await readerJSON(response, 'AI 暂时无法识别本页图表。');
  signal.throwIfAborted();
  return validateFigureDetectionAnswer(answer, source);
}
