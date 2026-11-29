const pending = new Map<string, Promise<unknown>>();

/** Serialize a cache scope's changes, including across tabs of the same origin. */
export function runCacheTask<T>(scope: string, task: () => Promise<T>): Promise<T> {
  const previous = pending.get(scope) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(async () => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    return locks ? await locks.request('transight:local-cache:' + scope, task) : await task();
  });
  pending.set(scope, current);
  void current.finally(() => {
    if (pending.get(scope) === current) pending.delete(scope);
  }).catch(() => undefined);
  return current;
}

export const ocrCachePrefix = (paper: string) => `research:ocr:${encodeURIComponent(paper)}:`;
export const ocrCacheKey = (paper: string, page: number, region: string, engine: string) =>
  ocrCachePrefix(paper) + encodeURIComponent(JSON.stringify([page, region, engine]));
export const visualCachePrefix = (paper: string) => `research:visual:${paper}:`;
export const visualVariantPrefix = (paper: string, variant: string) => visualCachePrefix(paper) + encodeURIComponent(variant) + ':';
export const visualCacheKey = (paper: string, variant: string, page: number) => visualVariantPrefix(paper, variant) + page;
export const translationCachePrefix = (paper: string) => `research:translation:${paper}:`;
export const translationBlockPrefix = (paper: string, variant: string) =>
  translationCachePrefix(paper) + 'blocks:' + encodeURIComponent(variant) + ':';
export const translationBlockKey = (paper: string, variant: string, page: number) => translationBlockPrefix(paper, variant) + page;
export const translationEmptyKey = (paper: string) => translationCachePrefix(paper) + 'empty';
export const translationModelKey = (paper: string) => translationCachePrefix(paper) + 'model';
export const dictionarySelectionKey = 'dictionary:selection';
