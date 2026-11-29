// A bounded, tab-local cache. It deliberately never writes conversation text,
// source images or credentials to browser storage or a server.
type Entry={value:unknown;size:number;updatedAt:number;owner:string};
const entries=new Map<string,Entry>();
const MAX_ENTRIES=28,MAX_BYTES=32*1024*1024;
function key(owner:string,mode:string,material:string,revision:string){return JSON.stringify([owner,mode,material,revision]);}
function clone<T>(value:T):T{try{return structuredClone(value);}catch{return value;}}
function sizeOf(value:unknown){try{return JSON.stringify(value).length*2;}catch{return 1024;}}
function trim(){let bytes=[...entries.values()].reduce((sum,entry)=>sum+entry.size,0);for(const [id,entry] of entries){if(entries.size<=MAX_ENTRIES&&bytes<=MAX_BYTES)break;entries.delete(id);bytes-=entry.size;}}
export function getWorkspaceSession<T>(owner:string,mode:string,material:string,revision:string):T|undefined{
  if(!owner)return;const id=key(owner,mode,material,revision),entry=entries.get(id);if(!entry)return;
  entries.delete(id);entries.set(id,entry);return clone(entry.value as T);
}
export function setWorkspaceSession<T>(owner:string,mode:string,material:string,revision:string,value:T):void{
  if(!owner)return;const id=key(owner,mode,material,revision),size=sizeOf(value);if(size>MAX_BYTES){entries.delete(id);return;}
  entries.delete(id);entries.set(id,{value:clone(value),size,updatedAt:Date.now(),owner});trim();
}
export function clearWorkspaceSessions(owner?:string){for(const [id,entry]of entries)if(!owner||entry.owner===owner)entries.delete(id);}
export function clearWorkspaceMaterial(owner:string,mode:string,material:string){for(const id of entries.keys()){const parts=JSON.parse(id) as string[];if(parts[0]===owner&&parts[1]===mode&&parts[2]===material)entries.delete(id);}}
export function workspaceBookRevision(book:{chapters:Array<{id?:string;title:string;paragraphs:string[]}>}):string{
  // Include all text so a revised source never reattaches an old selection.
  let hash=2166136261,length=0;for(const chapter of book.chapters){const text=JSON.stringify([chapter.id,chapter.title,chapter.paragraphs]);length+=text.length;for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619);}}
  return `${length}-${(hash>>>0).toString(16)}`;
}
