// Reuse the real-PDF isolated setup and geometry checks without altering prior evidence.
import path from 'node:path';
process.env.RESEARCH_HOVER_ONLY='1';
process.env.RESEARCH_FOCUS_RESIZE_OUT=path.resolve(import.meta.dirname,'../../../.impeccable/review/research-model-status-hover-20261127/hover');
await import('./test-research-focus-resize-ui.mjs');
