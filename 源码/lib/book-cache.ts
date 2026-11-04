import type {ReaderBook} from './sample-book';
type CachedBook={key:string;owner:string;bookId:string;version:string;book:ReaderBook;characters:number;savedAt:number};
// Cached text is an optional, account-scoped copy. A fresh server manifest must
// confirm ownership and version before a cached body is displayed.
const NAME='transight-book-cache',STORE='books';
async function database():Promise<IDBDatabase|null>{
  if(typeof indexedDB==='undefined')return null;
  return await new Promise(resolve=>{let settled=false;const finish=(db:IDBDatabase|null)=>{if(settled){db?.close();return;}settled=true;resolve(db);};const open=indexedDB.open(NAME,1);open.onupgradeneeded=()=>{const store=open.result.createObjectStore(STORE,{keyPath:'key'});store.createIndex('owner','owner');};open.onsuccess=()=>finish(open.result);open.onerror=()=>finish(null);open.onblocked=()=>finish(null);});
}
export async function cachedBook(owner:string,id:string,version:string):Promise<ReaderBook|null>{
  if(!owner)return null;const db=await database();if(!db)return null;
  return await new Promise(resolve=>{const transaction=db.transaction(STORE,'readonly'),request=transaction.objectStore(STORE).get(owner+':'+id);request.onsuccess=()=>{const row=request.result as CachedBook|undefined;resolve(row?.owner===owner&&row.bookId===id&&row.version===version&&row.book?.id===id?row.book:null);};request.onerror=()=>resolve(null);transaction.oncomplete=()=>db.close();transaction.onabort=()=>{db.close();resolve(null);};});
}
export async function cacheBook(owner:string,book:ReaderBook,version:string){
  if(!owner||!version)return;const db=await database();if(!db)return;
  await new Promise<void>(resolve=>{const transaction=db.transaction(STORE,'readwrite'),store=transaction.objectStore(STORE),characters=book.chapters.reduce((n,c)=>n+c.paragraphs.reduce((m,p)=>m+p.length,0),0)+(book.assets?.reduce((n,image)=>n+image.data.length,0)||0),row:CachedBook={key:owner+':'+book.id,owner,bookId:book.id,version,book,characters,savedAt:Date.now()};store.put(row);
    const all=store.index('owner').getAll(owner);all.onsuccess=()=>{const rows=(all.result as CachedBook[]).sort((a,b)=>b.savedAt-a.savedAt);let size=0;rows.forEach((item,index)=>{size+=item.characters;if(index>=10||size>25_000_000)store.delete(item.key);});};transaction.oncomplete=()=>{db.close();resolve();};transaction.onabort=()=>{db.close();resolve();};transaction.onerror=()=>{db.close();resolve();};});
}
export async function forgetCachedBook(owner:string,id:string){const db=await database();if(!db)return;await new Promise<void>(resolve=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(owner+':'+id);tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();resolve();};});}
