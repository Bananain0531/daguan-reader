import {useSyncExternalStore} from 'react';

const changed = 'transight:native-route';
const listeners = new Set<() => void>();
const publish = () => {for (const listener of listeners) listener();};
window.addEventListener('popstate', publish);
window.addEventListener(changed, publish);

export function locationSnapshot() {return window.location.pathname + window.location.search;}
export function useLocation() {
  return useSyncExternalStore(listener => {listeners.add(listener);return () => {listeners.delete(listener);};}, locationSnapshot, () => '/');
}

export function showNativeService() {window.dispatchEvent(new Event('transight:native-service'));}
export function showNativeSettings() {window.dispatchEvent(new Event('transight:native-settings'));}

export function navigate(href: string, replace = false) {
  const target = new URL(href, window.location.href);
  if (target.origin !== window.location.origin) {showNativeService();return;}
  if (target.pathname === '/local') {
    const mode = target.searchParams.get('mode');
    target.pathname = mode === 'chinese' ? '/chinese' : mode === 'research' ? '/research' : '/';
    target.searchParams.delete('mode');
  }
  if (target.pathname.startsWith('/api/')) {showNativeService();return;}
  if (target.pathname === '/settings/updates') {window.dispatchEvent(new Event('transight:native-updates'));return;}
  if (target.pathname.startsWith('/settings/')) {showNativeService();return;}
  if (target.pathname === '/device') {showNativeSettings();return;}
  if (!['/', '/chinese', '/research', '/login', '/wallet', '/admin'].includes(target.pathname)) {showNativeService();return;}
  window.history[replace ? 'replaceState' : 'pushState']({}, '', target.pathname + target.search + target.hash);
  window.dispatchEvent(new Event(changed));
}

export const nativeRouter = {
  push: (href: string) => navigate(href),
  replace: (href: string) => navigate(href, true),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  refresh: () => window.dispatchEvent(new Event(changed)),
  prefetch: (_href: string) => {},
};
