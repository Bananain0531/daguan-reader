import type {ReadingTheme} from './reading-preferences-types';

const nativeAppearanceKey = 'transight:native-appearance:v1';

// This device cache contains only the theme choice. The library preference remains authoritative.
export function nativeReadingAppearance(): ReadingTheme | null {
  try {
    const value = localStorage.getItem(nativeAppearanceKey);
    if (value === 'paper' || value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {/* The theme still works when the device cache is unavailable. */}
  return null;
}

export function applyReadingAppearance(theme: ReadingTheme, darkSystem: boolean, rememberNative = false) {
  const resolved = theme === 'system' ? darkSystem ? 'dark' : 'light' : theme;
  const root = document.documentElement;
  root.dataset.appTheme = resolved;
  root.dataset.readerTheme = resolved === 'dark' ? 'night' : resolved === 'light' ? 'white' : 'paper';
  root.style.colorScheme = resolved === 'dark' ? 'dark' : 'light';
  if (rememberNative) {
    try {localStorage.setItem(nativeAppearanceKey, theme);} catch {/* No persistent cache. */}
  }
}