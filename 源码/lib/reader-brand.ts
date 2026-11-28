// Native Vite builds set the edition at compile time. Shared web readers keep the standard name.
export const isZhidu = import.meta.env?.MODE === 'zhidu' || import.meta.env?.MODE === 'zhidu-public';
export const readerName = isZhidu ? '大观智读' : '大观阅读器';
