"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {z} from 'zod/v3';
import {favoriteSchema,type Favorite,type FavoriteInput,type FavoriteDictionary} from '@/lib/favorite-types';
import {isMissingAIKeyError,missingAIKeyMessage} from '@/lib/analysis-material';
import {readerErrorMessage} from '@/lib/reader-error-message';
import {mergeFavoriteDictionaryResponse} from '@/lib/favorite-dictionary';
import {localFavoriteRequest} from '@/lib/local-data/favorites';
import {activeLocalWorkspace,archiveMergeKey,subscribeLocalData} from '@/lib/local-data/database';

async function request(url:string,init?:RequestInit){return localFavoriteRequest(url,init);}
export function useFavorites(access:string){
  const [items,setItems]=useState<Favorite[]>([]),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [status,setStatus]=useState(''),[failedId,setFailedId]=useState('');
  const [keyNotice,setKeyNotice]=useState('');
  const keyNoticeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const showKeyNotice=useCallback((message:string)=>{
    clearTimeout(keyNoticeTimer.current);
    setKeyNotice(message);
    keyNoticeTimer.current=setTimeout(()=>setKeyNotice(''),3000);
  },[]);
  useEffect(()=>()=>clearTimeout(keyNoticeTimer.current),[]);
  const working=useRef(false),dictionaryWrites=useRef(new Map<string,Promise<Favorite>>());
  const refresh=useCallback(async(signal?:AbortSignal)=>{if(access!=='ready')return;setLoading(true);setError('');setFailedId('');try{const data=await request('/api/favorites',{signal});if(!signal?.aborted)setItems(z.array(favoriteSchema).parse(data.favorites));}catch(error){if(!signal?.aborted)setError(readerErrorMessage(error,'收藏无法读取。'));}finally{if(!signal?.aborted)setLoading(false);}},[access]);
  useEffect(()=>{const abort=new AbortController();if(access==='ready')void refresh(abort.signal);else {setItems([]);setLoading(false);}return()=>abort.abort();},[access,refresh]);
  useEffect(()=>{
    const stop=subscribeLocalData(event=>{
      if(event.workspace===activeLocalWorkspace()&&(event.key===archiveMergeKey||event.key.startsWith('favorites:')))void refresh();
    });
    const onError=(event:Event)=>{
      const detail=(event as CustomEvent<{id:string;workspace:string;code?:string;error:string}>).detail;
      if(detail.workspace!==activeLocalWorkspace())return;
      if(isMissingAIKeyError(detail)){
        showKeyNotice('收藏已保存。'+missingAIKeyMessage);
        return;
      }
      setFailedId(detail.id);
      setError('已保存在本机，AI 释义尚未补充：'+detail.error);
    };
    window.addEventListener('transight-favorite-enrichment-error',onError);
    return()=>{stop();window.removeEventListener('transight-favorite-enrichment-error',onError);};
  },[refresh,showKeyNotice]);
  function find(input:FavoriteInput){return items.find(item=>item.bookId===input.bookId&&item.kind===input.kind&&JSON.stringify(item.anchor)===JSON.stringify(input.anchor||null)&&(input.kind!=='word'||item.text.toLowerCase()===input.word?.toLowerCase()));}
  function receive(data:Record<string,unknown>){const item=favoriteSchema.parse(data.favorite);setItems(values=>[item,...values.filter(value=>value.id!==item.id)]);if(typeof data.translationError==='string'){setFailedId(item.id);setError((item.kind==='word'?'已收藏，AI 释义暂未补充：':'已收藏原文，意思尚未保存：')+readerErrorMessage(data.translationError));}return item;}
  function begin(message:string){if(working.current)return false;working.current=true;setBusy(true);setError('');setFailedId('');clearTimeout(keyNoticeTimer.current);setKeyNotice('');setStatus(message);return true;}
  function finish(){working.current=false;setBusy(false);setStatus('');}
  async function remove(id:string){if(!begin(''))return false;try{await request('/api/favorites/'+encodeURIComponent(id),{method:'DELETE'});setItems(values=>values.filter(item=>item.id!==id));return true;}catch(error){setError(readerErrorMessage(error,'取消收藏失败。'));return false;}finally{finish();}}
  const translate=useCallback(async(id:string)=>{
    if(access!=='ready'||!begin('正在补充收藏意思与词头…'))return;
    try{
      return receive(await request('/api/favorites/'+encodeURIComponent(id)+'/translate',{method:'POST'}));
    }catch(error){
      if(isMissingAIKeyError(error)){
        showKeyNotice(missingAIKeyMessage);
      }else{
        setFailedId(id);
        setError(readerErrorMessage(error,'翻译失败，原文收藏仍保留。'));
      }
    }finally{
      finish();
    }
  },[access,showKeyNotice]);
  async function enrich(input:FavoriteInput){if(access!=='ready'||!find(input)||!begin('正在保存词典与 AI 内容…'))return;try{receive(await request('/api/favorites',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}));}catch(error){setError(readerErrorMessage(error,'收藏详情暂未更新，已有收藏仍保留。'));}finally{finish();}}
  const saveDictionary=useCallback(async(id:string,dictionary:FavoriteDictionary)=>{
    if(access!=='ready')throw new Error('请先登录。');
    const previous=dictionaryWrites.current.get(id);
    const pending=(previous?previous.catch(()=>undefined):Promise.resolve()).then(async()=>{
      const data=await request('/api/favorites/'+encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(dictionary)}),item=favoriteSchema.parse(data.favorite);
      setItems(values=>values.map(value=>value.id===id?mergeFavoriteDictionaryResponse(value,item):value));return item;
    });
    dictionaryWrites.current.set(id,pending);
    try{return await pending;}finally{if(dictionaryWrites.current.get(id)===pending)dictionaryWrites.current.delete(id);}
  },[access]);
  async function toggle(input:FavoriteInput){if(access!=='ready'){setError('请先登录，再收藏词句。');return;}const existing=find(input);if(existing){await remove(existing.id);return;}if(!begin(input.meaning.trim()?'正在收藏…':'正在自动翻译并收藏…'))return;try{return receive(await request('/api/favorites',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}));}catch(error){setError(readerErrorMessage(error,'收藏连接中断，请重新读取收藏确认保存状态。'));}finally{finish();}}
  return {items,loading,busy,error,status,keyNotice,failedId,find,refresh,remove,toggle,translate,enrich,saveDictionary};
}
