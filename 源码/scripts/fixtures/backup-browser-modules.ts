// Let Vite resolve the same hot-reload URLs across the backup's module graph.
export * as archive from '../../lib/local-data/backup';
export {workspaceBookRevision} from '../../lib/reading-workspace-session';
export {planArchiveMerge} from '../../lib/local-data/archive-merge';
export * as sessions from '../../lib/local-data/reader-session';
export * as db from '../../lib/local-data/database';
export * as files from '../../lib/local-data/file-store';
export * as library from '../../lib/local-data/disk-library';
export * as dictionaries from '../../lib/dictionary-storage';
export * as ocr from '../../lib/research-ocr-cache';
export * as translations from '../../lib/research-translation-cache';
export * as visual from '../../lib/research-document-cache';
export * as research from '../../lib/local-data/research';
export {saveResearchGuide} from '../../lib/research-guide-store';
export {RESEARCH_OCR_ENGINE} from '../../lib/research-ocr';
export * as zip from '../../lib/local-data/archive-zip';
export * as english from '../../lib/local-data/library';
export * as chinese from '../../lib/local-data/chinese';
export * as ai from '../../lib/local-assist/settings';
