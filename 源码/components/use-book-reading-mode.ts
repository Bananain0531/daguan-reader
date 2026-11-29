import {useSyncExternalStore} from 'react';

export type BookReadingMode = 'scroll' | 'paged';
const changed = 'transight:reading-mode-change';
const sessionFallback = new Map<string, BookReadingMode>();

function savedMode(key: string): BookReadingMode {
  if (sessionFallback.has(key)) return sessionFallback.get(key)!;
  try {
    return localStorage.getItem(key) === 'scroll' ? 'scroll' : 'paged';
  } catch {
    return 'paged';
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

/** Book layout is shared by both languages on this device. PDFs have their own preference. */
export function useBookReadingMode(mobile: boolean, document: 'book' | 'pdf' = 'book') {
  const key = 'transight.' + (mobile ? 'mobile' : 'desktop') + '.' + document + '-reading-mode';
  const mode = useSyncExternalStore(subscribe, () => savedMode(key), (): BookReadingMode => 'paged');
  function change(next: BookReadingMode) {
    try {
      localStorage.setItem(key, next);
      sessionFallback.delete(key);
    } catch {
      sessionFallback.set(key, next);
    }
    window.dispatchEvent(new Event(changed));
  }
  return [mode, change] as const;
}
