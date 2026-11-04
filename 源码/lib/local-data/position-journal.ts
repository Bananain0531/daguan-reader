'use client';
import type {ReadingPosition} from '../library-types';

type Draft={version:1;token:string;workspace:string;bookId:string;position:ReadingPosition};
const prefix='transight:pending-reading-position:';
const key=(workspace:string,bookId:string)=>prefix+encodeURIComponent(workspace)+':'+encodeURIComponent(bookId);

/** A small recovery journal for the debounce window. It contains only the
 * workspace, book ID and numeric position; never a book body or credential. */
export function stagePendingPosition(workspace:string,bookId:string,position:ReadingPosition){
  const token=crypto.randomUUID();
  try{localStorage.setItem(key(workspace,bookId),JSON.stringify({version:1,token,workspace,bookId,position} satisfies Draft));}catch{/* The ordinary IDB save still runs and reports its own outcome. */}
  return token;
}
export function pendingPositions(workspace:string):Draft[]{
  const records:Draft[]=[];
  try{
    const start=prefix+encodeURIComponent(workspace)+':';
    for(let index=0;index<localStorage.length;index++){
      const name=localStorage.key(index);if(!name?.startsWith(start))continue;
      try{const value=JSON.parse(localStorage.getItem(name)||'null') as Draft;
        if(value?.version===1&&value.workspace===workspace&&typeof value.bookId==='string'&&value.bookId.length<=1000&&typeof value.token==='string'&&value.position&&Number.isSafeInteger(value.position.chapter)&&value.position.chapter>=0&&Number.isSafeInteger(value.position.page)&&value.position.page>=0)records.push(value);
      }catch{/* An invalid recovery hint must not prevent opening real records. */}
    }
  }catch{}
  return records;
}
export function clearPendingPosition(workspace:string,bookId:string,token:string){
  try{const name=key(workspace,bookId),value=JSON.parse(localStorage.getItem(name)||'null') as Draft|null;if(value?.token===token)localStorage.removeItem(name);}catch{}
}
