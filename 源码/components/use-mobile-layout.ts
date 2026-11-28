import {useSyncExternalStore} from 'react';

function subscribe(listener: () => void) {
  window.addEventListener('transight:mobile-layout-change', listener);
  return () => window.removeEventListener('transight:mobile-layout-change', listener);
}

export function useMobileLayout() {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.hasAttribute('data-mobile-layout'),
    () => false,
  );
}
