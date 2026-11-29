import {estimateTokens} from './preprocessing-core';
import type {ResearchGuide} from '../research-guide';
import {researchLimits} from '../research-source-types';
import {researchDocumentLimits} from '../research-document-types';

export type TokenUse = {input: number; output: number};

// RMB per million tokens, off-peak and with fresh input. Peak rates are double.
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ (2026-11-20)
const flashRates = {input: 1, output: 4};

export function preparationEstimate(text: TokenUse, images: TokenUse = {input: 0, output: 0}) {
  const input = text.input + images.input;
  const output = text.output + images.output;
  const low = (input * flashRates.input + output * flashRates.output) / 1_000_000;
  return {tokens: input + output, low, high: low * 2};
}

export function researchPageTokenEstimates(pages: {page: number; text: string}[]) {
  let remaining = researchLimits.overviewCharacters;
  return pages.map(({page, text}) => {
    const excerpt = text.slice(0, remaining);
    remaining -= excerpt.length;
    return {page, context: estimateTokens(text.slice(0, 8000)), overview: estimateTokens(excerpt)};
  });
}

export function researchPreparationEstimate(pages: ReturnType<typeof researchPageTokenEstimates>, guide: ResearchGuide | null) {
  if (guide?.overviewIncludesPageEvidence) return preparationEstimate({input: 0, output: 0});
  const checked = new Set(guide?.pageEvidence?.map(item => item.page));
  const unread = pages.filter(item => !checked.has(item.page));
  // Each remaining page sends a 1600px raster and a bounded native-text excerpt.
  // Allow for the vision prompt and one summary with figure coordinates per page.
  const images = {input: unread.reduce((sum, item) => sum + item.context + 1024 + 550, 0), output: unread.length * 650};
  const savedSummaryTokens = (guide?.pageEvidence || []).reduce((sum, item) => sum + estimateTokens(item.summary), 0);
  const summaryTokens = Math.min(Math.ceil(researchDocumentLimits.visualContextCharacters * .7), savedSummaryTokens + unread.length * 400);
  const text = {input: 1100 + pages.reduce((sum, item) => sum + item.overview, 0) + summaryTokens, output: 1000};
  return preparationEstimate(text, images);
}
