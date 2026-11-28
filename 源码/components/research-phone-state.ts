import type {ResearchTranslationDisplayMode} from './research-translation-panel';

export type ResearchPhoneZoom = number | 'fit' | 'page';
export type ResearchComparisonLayout = 'stacked' | 'side-by-side';
type Layout = {open: boolean; mode: ResearchTranslationDisplayMode; collapsed: boolean; arrangement?: ResearchComparisonLayout; legacyInline?: true};
type Split = {portrait: number; landscape: number};
type Translation = {page: number; zoom: ResearchPhoneZoom; top: number; left: number};
type PhoneState = {layout: Layout; split: Split; translation: Translation; viewport: Translation};
export function restoredTranslationMode(value: unknown, fallback: ResearchTranslationDisplayMode): ResearchTranslationDisplayMode {
  if (value === 'bilingual') return 'translation';
  return value === 'original' || value === 'translation' || value === 'comparison' || value === 'reflow' ? value : fallback;
}

function key(owner: string, paper: string, part: keyof PhoneState) {
  return 'transight-research-phone:' + JSON.stringify([owner, paper, part]);
}

function fraction(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

export function readResearchPhoneState(owner: string, paper: string, part: 'layout'): Layout | undefined;
export function readResearchPhoneState(owner: string, paper: string, part: 'split'): Split | undefined;
export function readResearchPhoneState(owner: string, paper: string, part: 'translation' | 'viewport'): Translation | undefined;
export function readResearchPhoneState(owner: string, paper: string, part: keyof PhoneState): PhoneState[keyof PhoneState] | undefined {
  if (!owner || !paper) return;
  try {
    const raw = localStorage.getItem(key(owner, paper, part));
    if (!raw) return;
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return;
    switch (part) {
      case 'layout':
        return {
          open: value.open === true,
          mode: restoredTranslationMode(value.mode, 'original'),
          ...(value.open===true&&value.mode==='bilingual'?{legacyInline:true as const}:{}),
          collapsed: value.collapsed === true,
          arrangement: value.arrangement === 'stacked' || value.arrangement === 'side-by-side' ? value.arrangement : undefined,
        };
      case 'split':
        return {portrait: fraction(value.portrait, .5), landscape: fraction(value.landscape, .5)};
      case 'translation':
      case 'viewport':
        return {
          page: Number.isSafeInteger(value.page) && value.page > 0 ? value.page : 1,
          zoom: value.zoom === 'fit' || value.zoom === 'page' ? value.zoom
            : typeof value.zoom === 'number' && value.zoom >= .2 && value.zoom <= 3 ? value.zoom : 'fit',
          top: fraction(value.top, 0),
          left: fraction(value.left, 0),
        };
    }
  } catch {/* Reading remains available when device preferences are inaccessible. */}
}

export function saveResearchPhoneState<K extends keyof PhoneState>(owner: string, paper: string, part: K, value: PhoneState[K]) {
  if (!owner || !paper) return;
  try {
    localStorage.setItem(key(owner, paper, part), JSON.stringify(value));
  } catch {/* Optional device UI preferences never block document reads or writes. */}
}
