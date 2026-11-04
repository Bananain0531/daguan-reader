'use client';

type BrowserLibrary = {id: string; name: string};
const key = 'transight:known-browser-libraries';

export function browserLibraries(): BrowserLibrary[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(values) ? values.filter(value =>
      value && typeof value.id === 'string' && typeof value.name === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberBrowserLibrary(id: string, name: string) {
  const libraries = browserLibraries();
  if (libraries.some(library => library.id === id)) return;
  try { localStorage.setItem(key, JSON.stringify([...libraries, {id, name}])); } catch { /* The library remains available in the current session. */ }
}
