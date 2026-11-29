'use client';
import {localGet,localSet} from './database';
import type {ResearchImageSelection} from '../research-ocr';
import type {ReadingConversations} from '../reading-conversations';

type ImageRef = Omit<ResearchImageSelection, 'dataUrl'> & {key: string};
type ChatImage = {imageSelection?: ResearchImageSelection | null; imageSelectionRef?: ImageRef};
type ResearchSessionImages = ChatImage & {imageMemory?: ResearchImageSelection[]; conversations?: ReadingConversations<ChatImage>};
type SessionRecord={version:1;revision:string;value:unknown;imageSelection?:string;imageMemory?:string[]};
const queues=new Map<string,Promise<void>>();
const queueOwners=new Map<string,string>();
const failures=new Map<string,{owner:string;error:unknown}>();
const imageIds=new WeakMap<ResearchImageSelection,Promise<string>>();
function imageId(image:ResearchImageSelection){let pending=imageIds.get(image);if(!pending){pending=crypto.subtle.digest('SHA-256',new TextEncoder().encode(image.dataUrl)).then(digest=>'research:session-image:'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join(''));imageIds.set(image,pending);}return pending;}
/** Large image bytes are content-addressed once, separate from frequently edited
 * conversation drafts. No request or credential is persisted for automatic replay. */
export function saveLocalReaderSession<T>(owner:string,mode:'research'|'chinese',id:string,revision:string,value:T):Promise<void>{
  const key=`${mode}:session:${id}`,scope=JSON.stringify([owner,key]);
  const save=async()=>{
    const parent=await localGet(owner,mode==='research'?'research:paper:'+id:'chinese:state:'+id);if(!parent)return false;
    const record:SessionRecord={version:1,revision,value};
    if(mode==='research'){
      const {imageSelection, imageMemory, conversations, ...small}=value as T & ResearchSessionImages;
      const checked=new Set<string>();
      const remember=async(image:ResearchImageSelection)=>{
        const key=await imageId(image);
        if(!checked.has(key)){
          if(!await localGet(owner,key))await localSet(owner,key,image);
          checked.add(key);
        }
        return key;
      };
      record.value=small;
      if(conversations){
        const threads=[];
        for(const thread of conversations.threads){
          const {imageSelection: crop, ...data}=thread.data;
          if(crop){
            const {dataUrl, ...position}=crop;
            data.imageSelectionRef={...position,key:await remember(crop)};
          }
          threads.push({...thread,data});
        }
        record.value={...small,conversations:{...conversations,threads}};
      }
      if(imageSelection)record.imageSelection=await remember(imageSelection);
      record.imageMemory=[];
      for(const image of imageMemory||[])record.imageMemory.push(await remember(image));
    }
    await localSet(owner,key,record);
    return true;
  };
  const pending=(queues.get(scope)||Promise.resolve()).catch(()=>{}).then(async()=>{if(await save())failures.delete(scope);}).catch(error=>{failures.set(scope,{owner,error});throw error;});
  queues.set(scope,pending);queueOwners.set(scope,owner);
  void pending.finally(()=>{if(queues.get(scope)===pending){queues.delete(scope);queueOwners.delete(scope);}}).catch(()=>{});return pending;
}
/** Wait for committed session writes, including failures which settled before
 * this barrier was requested. Only a later successful save in that same scope
 * clears its failure; a successful write to another paper/owner cannot hide it. */
export async function flushLocalReaderSessions(owner?:string):Promise<void>{
  for(;;){const pending=[...queues.entries()].filter(([scope])=>owner===undefined||queueOwners.get(scope)===owner).map(([,value])=>value);if(!pending.length)break;await Promise.allSettled(pending);}
  const failed=[...failures.values()].find(value=>owner===undefined||value.owner===owner);
  if(failed)throw new Error('阅读会话尚未保存，请重试保存后再继续。',{cause:failed.error});
}
export async function loadLocalReaderSession<T>(owner:string,mode:'research'|'chinese',id:string,revision:string):Promise<T|undefined>{const record=await localGet<SessionRecord>(owner,`${mode}:session:${id}`);if(!record||record.version!==1||record.revision!==revision)return;
  if(mode==='research'){
    const saved=record.value as ResearchSessionImages;
    const loads=new Map<string,Promise<ResearchImageSelection|undefined>>();
    function loadImage(key:string){
      if(!/^research:session-image:[a-f0-9]{64}$/.test(key))return Promise.resolve(undefined);
      let found=loads.get(key);
      if(!found){found=localGet<ResearchImageSelection>(owner,key);loads.set(key,found);}
      return found;
    }
    const images=(await Promise.all((record.imageMemory||[]).map(loadImage))).filter((value):value is ResearchImageSelection=>!!value);
    const result={...saved,imageMemory:images,imageSelection:record.imageSelection?await loadImage(record.imageSelection)||null:null};
    if(Array.isArray(saved.conversations?.threads)){
      const threads=await Promise.all(saved.conversations.threads.map(async thread=>{
        const {imageSelectionRef,...data}=thread.data||{};
        if(imageSelectionRef){
          const {key,...position}=imageSelectionRef, image=await loadImage(key);
          data.imageSelection=image?{...image,...position}:null;
        }
        return {...thread,data};
      }));
      result.conversations={...saved.conversations,threads};
    }
    return result as T;
  }
  return record.value as T;
}
