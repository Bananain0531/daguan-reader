// Let Vite resolve the same hot-reload URLs across the backup's module graph.
export * as archive from '../../lib/local-data/backup';
export * as db from '../../lib/local-data/database';
export * as files from '../../lib/local-data/file-store';
export * as library from '../../lib/local-data/disk-library';
export * as dictionaries from '../../lib/dictionary-storage';
export * as ocr from '../../lib/research-ocr-cache';
export * as translations from '../../lib/research-translation-cache';
export * as visual from '../../lib/research-document-cache';
export {RESEARCH_OCR_ENGINE} from '../../lib/research-ocr';
