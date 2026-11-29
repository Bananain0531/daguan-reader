import type {AISelectionScope} from './connections';

export function preprocessingSelectionScope(shelf:'english'|'chinese'|'research'):AISelectionScope{return `${shelf}-preprocess`;}

/** Route by the actual operation, not whichever model menu was edited last. */
export function assistSelectionScope(payload:Record<string,unknown>):AISelectionScope {
  const input=payload.input&&typeof payload.input==='object'?payload.input as Record<string,unknown>:{};
  switch(payload.task){
    case 'reading':return input.task==='word'||input.task==='sentence'?'translation':'english-chat';
    case 'reading-summary-merge':return 'english-chat';
    case 'chinese':return 'chinese-chat';
    case 'research':return input.action==='translate'||input.action==='explain'?'translation':'research-chat';
    case 'research-vision':return 'research-chat';
    case 'preprocess':return preprocessingSelectionScope(payload.shelf==='chinese'?'chinese':'english');
    case 'research-document':case 'research-figure-detection':case 'research-translation':case 'research-identity':return 'research-preprocess';
    default:return 'translation';
  }
}
