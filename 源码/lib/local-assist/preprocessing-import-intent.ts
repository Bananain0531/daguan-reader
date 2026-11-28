import type {ReaderBook} from '../sample-book';
import type {TextShelf} from './preprocessing-target';
import {captureAssistModelSnapshot,type AssistModelSnapshot} from './connection';
import {preprocessingSelectionScope} from './selection-scope';
import {enqueueImportedPreprocessing} from './preprocessing';
import {ensureBookLocalIndex} from './book-local-index';

export type TextImportIntent={owner:string;shelf:TextShelf;model:Promise<AssistModelSnapshot|Error>|null};
/** Capture the menu choice synchronously before opening the native file picker. */
export function createTextImportIntent(owner:string,shelf:TextShelf,preprocess:boolean):TextImportIntent{
  return {owner,shelf,model:preprocess?captureAssistModelSnapshot(owner,preprocessingSelectionScope(shelf)).catch(error=>error instanceof Error?error:new Error('预处理配置读取失败。')):null};
}
export async function queueImportedTextBook(intent:TextImportIntent,book:ReaderBook){
  // Import saves the book first. Local indexing never depends on an AI account,
  // and a failed model configuration must not prevent the local queue running.
  const local=ensureBookLocalIndex(intent.owner,book,intent.shelf);
  const ai=(async()=>{
    if(!intent.model)return false;
    const snapshot=await intent.model;if(snapshot instanceof Error)throw snapshot;
    await enqueueImportedPreprocessing(intent.owner,book,intent.shelf,snapshot);
    return true;
  })();
  const [localResult,aiResult]=await Promise.allSettled([local,ai]);
  if(aiResult.status==='rejected')throw aiResult.reason;
  if(localResult.status==='rejected')throw localResult.reason;
  return aiResult.value;
}
