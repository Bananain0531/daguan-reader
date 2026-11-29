import type {AnalysisResult} from './analysis-types';
type Evidence = NonNullable<AnalysisResult['evidence']>[number];

// Keep all passages available to reasoning; only the display is restricted.
// Primary citations carry more weight than secondary interpretation modules.
export function strongestDepthEvidence(evidence: Evidence[], primary: string[], references: string[]): Evidence[] {
  const weight = new Map<string, number>();
  for (const id of new Set(primary)) weight.set(id, 4);
  for (const id of references) weight.set(id, (weight.get(id) || 0) + 1);
  return evidence.filter(item => item.used).sort((a, b) =>
    (weight.get(b.id) || 0) - (weight.get(a.id) || 0)).slice(0, 3);
}
export function displayEvidence(result: AnalysisResult): Evidence[] {
  const evidence = [...(result.evidence || [])].sort((a, b) => Number(b.used) - Number(a.used));
  // Also bounds older cached/demo responses that contain retrieval candidates.
  return result.task === 'depth' ? evidence.filter(item => item.used).slice(0, 3) : evidence;
}
export function evidenceExcerpt(text: string, explanation: string, limit = 700): string {
  if (text.length <= limit) return text;
  const terms = [...new Set(explanation.match(/[A-Za-z]{4,}/g) || [])];
  const lower = text.toLowerCase();
  let center = 0, best = -1;
  for (const term of terms) {
    const at = lower.indexOf(term.toLowerCase());
    if (at < 0) continue;
    const window = lower.slice(Math.max(0, at - limit / 2), at + limit / 2);
    const score = terms.filter(word => window.includes(word.toLowerCase())).length;
    if (score > best) {center = at; best = score;}
  }
  let start = Math.max(0, Math.min(text.length - limit, center - Math.floor(limit / 3)));
  if (start > 0) {const space = text.indexOf(' ', start); if (space >= start && space < start + 40) start = space + 1;}
  let end = Math.min(text.length, start + limit);
  if (end < text.length) {const space = text.lastIndexOf(' ', end); if (space > end - 40) end = space;}
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}
