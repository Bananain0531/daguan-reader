import {AnalysisError} from './analysis-material';
import {researchDocumentLimits,type ResearchVisualPage} from './research-document-types';
import {researchLimits,type ResearchPage,type ResearchRequest} from './research-types';
type Excerpt = ResearchPage & {start: number; end: number};
type ResearchTextMaterial = {
  excerpts: ResearchPage[];
  allowedPages: number[];
  scope: string;
  isComplete: boolean;
};
export type ResearchMaterial = ResearchTextMaterial & {
  visualExcerpts: ResearchVisualPage[];
  visualCoverage: {preparedPages: number; totalPages: number; includedPages: number[]; allPagesPrepared: boolean; summariesComplete: boolean};
};
const stopWords = new Set('a an the and or of to in on for by with from this that these those is are was were be been being as at it its their they them we our which what how why can could would should do does did have has had about paper article study research explain tell please'.split(' '));
const conceptTerms: Array<[RegExp, string[]]> = [
  [/方法|实验|设计|流程|怎么做|如何做/, ['method', 'methods', 'methodology', 'experiment', 'experimental', 'design', 'protocol']],
  [/结果|发现|效果|性能/, ['result', 'results', 'finding', 'findings', 'performance']],
  [/结论|启示|意义/, ['conclusion', 'conclusions', 'discussion', 'implication']],
  [/局限|不足|缺陷|限制/, ['limitation', 'limitations', 'weakness', 'future']],
  [/样本|对象|患者|人数|受试/, ['sample', 'samples', 'participant', 'participants', 'patient', 'patients', 'cohort']],
  [/数据|数据集/, ['data', 'dataset', 'datasets']],
  [/背景|目的|问题|动机/, ['abstract', 'background', 'introduction', 'objective', 'aim']],
  [/机制|原因/, ['mechanism', 'mechanisms', 'pathway']],
  [/对比|比较|基线|对照/, ['comparison', 'compared', 'baseline', 'control']],
  [/统计|显著|可信|置信/, ['statistical', 'significant', 'confidence', 'p-value']],
];
function terms(query: string): string[] {
  const result = new Set((query.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) || []).filter(word => !stopWords.has(word)));
  for (const [pattern, words] of conceptTerms) if (pattern.test(query)) words.forEach(word => result.add(word));
  return [...result].slice(0, 90);
}
function chunks(pages: ResearchPage[]): Excerpt[] {
  const output: Excerpt[] = [];
  for (const page of pages) {
    const text = page.text.trim();
    if (!text) continue;
    for (let start = 0; start < text.length;) {
      let end = Math.min(text.length, start + 1_800);
      if (end < text.length) {
        const boundary = Math.max(text.lastIndexOf('\n', end), text.lastIndexOf('. ', end));
        if (boundary > start + 1_100) end = boundary + 1;
      }
      output.push({page: page.page, text: text.slice(start, end), start, end});
      if (end === text.length) break;
      start = Math.max(start + 1, end - 100);
    }
  }
  return output;
}
function uniqueSorted(values: number[]): number[] {return [...new Set(values)].sort((a, b) => a - b);}
function boundedExcerpts(candidates: Excerpt[], budget: number): ResearchPage[] {
  const chosen: Excerpt[] = [];
  const ranges = new Map<number, Array<{start: number; end: number}>>();
  let remaining = budget;
  for (const candidate of candidates) {
    if (remaining < 150) break;
    // Adjacent chunks overlap a little, but heavily repeated text should not
    // displace another part of the paper from the bounded provider context.
    const existing = ranges.get(candidate.page) || [];
    if (existing.some(range => Math.min(range.end, candidate.end) - Math.max(range.start, candidate.start) > candidate.text.length * 0.6)) continue;
    const text = candidate.text.slice(0, remaining);
    chosen.push({...candidate, text, end: candidate.start + text.length});
    existing.push({start: candidate.start, end: candidate.start + text.length});
    ranges.set(candidate.page, existing);
    remaining -= text.length;
  }
  return chosen.sort((a, b) => a.page - b.page || a.start - b.start).map(({page, text}) => ({page, text}));
}
function overviewCandidates(all: Excerpt[], pages: ResearchPage[]): Excerpt[] {
  const firstPage = pages.find(page => page.text.trim())?.page;
  const section = /(?:^|\n)\s*(?:\d[.\d]*\s*)?(?:abstract|summary|materials? and methods|methods|methodology|results(?: and discussion)?|discussion|conclusions?|limitations?)(?:\s|:|$)/i;
  const main = all.filter(part => section.test(part.text));
  const front = all.filter(part => part.page === firstPage).slice(0, 3);
  const tail = all.filter(part => !/^(?:\s*references\b|\s*bibliography\b)/i.test(part.text)).slice(-2);
  // Cover the document before filling remaining space with nearby chunks.
  const coverage = Array.from({length: Math.min(10, all.length)}, (_, i) => all[Math.round(i * (all.length - 1) / Math.max(1, Math.min(10, all.length) - 1))]);
  return [...front, ...main.slice(0, 12), ...coverage, ...tail, ...all];
}

/** Select bounded source material locally; document text is never a system instruction. */
function prepareResearchTextMaterial(request: ResearchRequest): ResearchTextMaterial {
  const pages = [...request.pages].sort((a, b) => a.page - b.page);
  if (request.action === 'translate' || request.action === 'explain') {
    const selection = request.selection!;
    const segments = selection.segments || [{page: selection.page, text: selection.text}];
    // The complete selected passage plus a bounded shared context budget keeps
    // page-break continuations together without sending whole unrelated pages.
    const padding = Math.floor(2_000 / segments.length);
    const excerpts = segments.map(segment => {
      const page = pages.find(item => item.page === segment.page)!;
      // PDF extraction keeps line breaks; normalize both sides before locating
      // text so a lower-page selection does not fall back to the heading.
      const originalText = page.text.replace(/\s+/g, ' ').trim();
      const selectedText = segment.text.replace(/\s+/g, ' ').trim();
      const selectedAt = originalText.toLowerCase().indexOf(selectedText.toLowerCase());
      // Context always comes from the matching original PDF page, never caller.context.
      const start = selectedAt < 0 ? 0 : Math.max(0, selectedAt - padding);
      const length = selectedText.length + 2 * padding;
      return {page: segment.page, text: originalText.slice(start, Math.min(originalText.length, start + length))};
    });
    const allowedPages = uniqueSorted(segments.map(segment => segment.page));
    return {excerpts, allowedPages, isComplete: false,
      scope: `${allowedPages.length > 1 ? '跨页选文' : '选文'}与附近文字 · PDF 第 ${allowedPages.join('、')} 页`};
  }
  const selectionPages = request.action === 'question' && request.selection
    ? (request.selection.segments ?? [request.selection]).map(part => part.page) : [];
  const total = pages.reduce((length, page) => length + page.text.length, 0);
  const budget = request.action === 'overview' ? researchLimits.overviewCharacters : researchLimits.questionCharacters;
  if (total <= budget) {
    const excerpts = pages.filter(page => page.text.trim());
    if (!excerpts.length && selectionPages.length) return {excerpts, allowedPages: uniqueSorted(selectionPages), isComplete: false,
      scope: '用户所附选文 · PDF 第 ' + uniqueSorted(selectionPages).join('、') + ' 页'};
    return {excerpts, allowedPages: uniqueSorted([...excerpts.map(page => page.page), ...selectionPages]), isComplete: true,
      scope: `全部可提取文字 · ${pages.length} 页 · 图表画面未参与分析`};
  }
  const all = chunks(pages);
  let candidates: Excerpt[];
  if (request.action === 'overview') candidates = overviewCandidates(all, pages);
  else {
    // The current question has the highest weight. Prior user turns allow
    // follow-ups such as “它的局限呢” to retain the actual research subject.
    const currentTerms = terms(request.question || '');
    const historyTerms = terms((request.history || []).filter(turn => turn.role === 'user').slice(-3).map(turn => turn.content).join(' '));
    const previousAnswerTerms = terms((request.history || []).filter(turn => turn.role === 'assistant').slice(-1).map(turn => turn.content.slice(0, 1200)).join(' '));
    const frequencies = new Map<string, number>();
    for (const term of new Set([...currentTerms, ...historyTerms, ...previousAnswerTerms]))
      frequencies.set(term, all.reduce((count, part) => count + Number(part.text.toLowerCase().includes(term)), 0));
    const score = (part: Excerpt) => {
      const lower = part.text.toLowerCase();
      const weighted = (queryTerms: string[], weight: number) => queryTerms.reduce((value, term) => value + (lower.includes(term) ? weight * Math.log(1 + all.length / (1 + (frequencies.get(term) || 0))) : 0), 0);
      return weighted(currentTerms, 4) + weighted(historyTerms, 1.5) + weighted(previousAnswerTerms, 0.3) + (part.page === request.selection?.page ? 1 : 0);
    };
    const ranked = all.map((part, index) => ({part, index, score: score(part)})).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
    const first = all.slice(0, 2);
    candidates = [...ranked.slice(0, 12).map(item => item.part), ...first, ...overviewCandidates(all, pages)];
  }
  const excerpts = boundedExcerpts(candidates, budget);
  const allowedPages = uniqueSorted([...excerpts.map(part => part.page), ...selectionPages]);
  return {excerpts, allowedPages, isComplete: false,
    scope: `跨 ${allowedPages.length} 页文字节选 · 文件共 ${pages.length} 页 · 非全文逐字审阅；图表画面未参与分析`};
}

function visualQueryTerms(query: string): string[] {
  const result = new Set(terms(query));
  // Visual observations are written in Chinese but retain original terms.
  // Match Chinese question phrases as well as the existing English concepts.
  for (const phrase of query.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let index = 0; index < phrase.length - 1; index++) result.add(phrase.slice(index, index + 2));
  }
  return [...result].slice(0, 120);
}
type VisualMatch = {start: number; end: number; label: string; weight: number};
function visualMatches(summary: string, query: string, weight = 1): VisualMatch[] {
  const lower = summary.toLowerCase(), matches: VisualMatch[] = [];
  for (const term of visualQueryTerms(query)) {
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + term.length))
      matches.push({start: at, end: at + term.length, label: term, weight});
  }
  // A question may name “图 9” while the page observation says “Figure 9”.
  // Keep that label and its surrounding explanation ahead of generic terms.
  for (const figure of query.matchAll(/(figure|fig\.?|table|图|表)\s*(s?\d+[a-z]?)/gi)) {
    const label = /^(?:table|表)$/i.test(figure[1]) ? 'table' : 'figure';
    const prefix = label === 'table' ? '(?:table|表)' : '(?:figure|fig\\.?|图)';
    const pattern = new RegExp(`${prefix}\\s*${figure[2]}(?![a-z0-9])`, 'gi');
    for (const match of summary.matchAll(pattern))
      matches.push({start: match.index, end: match.index + match[0].length, label: label + figure[2].toLowerCase(), weight: weight * 30});
  }
  return matches;
}
/** Keep a bounded set of original windows, rather than dropping every detail
 * after the page summary's prefix. Gaps are explicit; no new facts are added. */
function compactVisualSummary(summary: string, limit: number, request: ResearchRequest): string {
  if (summary.length <= limit) return summary;
  const gap = '\n[…]\n', width = Math.max(1, Math.floor((limit - gap.length * 2) / 3));
  const windowAt = (center: number) => {
    const start = Math.max(0, Math.min(summary.length - width, Math.floor(center - width / 2)));
    return {start, end: start + width};
  };
  const balanced = [windowAt(0), windowAt(summary.length / 2), windowAt(summary.length)];
  const matches = request.action === 'question' ? [
    ...visualMatches(summary, request.question || '', 4),
    ...visualMatches(summary, (request.history || []).filter(turn => turn.role === 'user').slice(-3).map(turn => turn.content).join(' ')),
  ] : [];
  const score = (range: {start: number; end: number}) => {
    const labels = new Map<string, number>();
    for (const match of matches) if (match.start >= range.start && match.end <= range.end)
      labels.set(match.label, Math.max(labels.get(match.label) || 0, match.weight));
    return [...labels.values()].reduce((sum, value) => sum + value, 0);
  };
  // Quantize candidate centers so repeated words cannot create thousands of
  // overlapping windows or quadratic ranking work for a single page.
  const stride = Math.max(10, Math.floor(width / 3));
  const candidates = new Map<number, {start: number; end: number}>();
  for (const match of matches) {
    const range = windowAt(Math.round((match.start + match.end) / 2 / stride) * stride);
    candidates.set(range.start, range);
  }
  const ranked = [...candidates.values()].map(range => ({...range, score: score(range)})).sort((a, b) => b.score - a.score || a.start - b.start);
  const selected: Array<{start: number; end: number}> = [];
  for (const range of [...ranked, ...balanced]) {
    if (selected.length === 3) break;
    if (selected.some(previous => Math.min(previous.end, range.end) - Math.max(previous.start, range.start) > width / 2)) continue;
    selected.push(range);
  }
  const merged: Array<{start: number; end: number}> = [];
  for (const range of selected.sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1);
    if (previous && previous.end >= range.start) previous.end = Math.max(previous.end, range.end);
    else merged.push({...range});
  }
  return merged.map(range => summary.slice(range.start, range.end)).join(gap);
}
function selectVisualEvidence(request: ResearchRequest): {pages: ResearchVisualPage[]; complete: boolean} {
  const pages = [...(request.visualPages || [])].sort((a, b) => a.page - b.page);
  const budget = researchDocumentLimits.visualContextCharacters;
  if (pages.reduce((size, page) => size + page.summary.length, 0) <= budget) return {pages, complete: true};
  // Keep every page of a typical short paper represented, even when an
  // unusually verbose visual response needs deterministic shortening.
  if (pages.length <= 20) {
    const perPage = Math.floor(budget / pages.length);
    return {pages: pages.map(page => ({...page, summary: compactVisualSummary(page.summary, perPage, request)})), complete: false};
  }
  const question = request.question || '';
  const previous = (request.history || []).filter(turn => turn.role === 'user').slice(-3).map(turn => turn.content).join(' ');
  const specifiedPages = new Set([...((request.question || '').matchAll(/(?:第\s*)?(\d{1,3})\s*页|\bpage\s*(\d{1,3})\b/gi))].map(match => Number(match[1] || match[2])));
  const score = (page: ResearchVisualPage) => {
    const labels = new Map<string, number>();
    for (const match of [...visualMatches(page.summary, question, 4), ...visualMatches(page.summary, previous)])
      labels.set(match.label, Math.max(labels.get(match.label) || 0, match.weight));
    return (specifiedPages.has(page.page) ? 50 : 0) + (page.hasVisuals ? 3 : 0)
      + [...labels.values()].reduce((sum, value) => sum + value, 0);
  };
  const ranked = pages.map(page => ({page, score: score(page)})).sort((a, b) => b.score - a.score || a.page.page - b.page.page).map(item => item.page);
  const coverage = Array.from({length: Math.min(8, pages.length)}, (_, index) => pages[Math.round(index * (pages.length - 1) / Math.max(1, Math.min(8, pages.length) - 1))]);
  const candidates = request.action === 'question' ? [...ranked, ...coverage] : [...coverage, ...ranked.filter(page => page.hasVisuals), ...ranked];
  const included = new Set<number>(), selected: ResearchVisualPage[] = [];
  let remaining = budget;
  for (const page of candidates) {
    if (included.has(page.page) || remaining < 150) continue;
    const summary = compactVisualSummary(page.summary, Math.min(1200, remaining), request);
    selected.push({...page, summary});included.add(page.page);remaining -= summary.length;
  }
  return {pages: selected.sort((a, b) => a.page - b.page), complete: false};
}

/** Body text and page observations have separate budgets, so a long body
 * cannot silently displace all figures from the answering model's context. */
export function prepareResearchMaterial(request: ResearchRequest): ResearchMaterial {
  const text = prepareResearchTextMaterial(request);
  const available = request.action === 'overview' || request.action === 'question' ? request.visualPages || [] : [];
  const visual = available.length ? selectVisualEvidence(request) : {pages: [], complete: true};
  const visualCoverage = {
    preparedPages: available.length, totalPages: request.pages.length,
    includedPages: visual.pages.map(page => page.page),
    allPagesPrepared: available.length === request.pages.length,
    summariesComplete: visual.complete,
  };
  if (!available.length) return {...text, visualExcerpts: [], visualCoverage};
  const textScope = !text.excerpts.length ? '正文由页面图像读取' : text.isComplete ? '已结合全部可提取正文' : `已结合 ${text.allowedPages.length} 页相关正文`;
  const scope = `图文已读取 ${available.length}/${request.pages.length} 页${visualCoverage.allPagesPrepared ? '' : '（部分覆盖）'} · 本轮结合 ${visual.pages.length} 页图文${visual.complete ? '' : '要点'} · ${textScope}`;
  return {...text, visualExcerpts: visual.pages, visualCoverage,
    allowedPages: uniqueSorted([...text.allowedPages, ...visual.pages.map(page => page.page)]),
    isComplete: text.isComplete && visualCoverage.allPagesPrepared && visual.complete, scope};
}

