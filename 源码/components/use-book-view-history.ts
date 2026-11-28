'use client';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';

type Options={path:'/'|'/chinese';ready:boolean;activeId:string|null;mobile?:boolean;recordPreview?:boolean;onOpen:(id:string)=>Promise<boolean>;onShelf:()=>Promise<boolean>;onError:(message:string)=>void};
const samePath=(value:string,path:string)=>(value.replace(/\/$/,'')||'/')===(path.replace(/\/$/,'')||'/');
function bookId(url:URL){const value=url.searchParams.get('book');if(!value)return null;if(value.length>200||/[\u0000-\u001f]/.test(value))throw new Error('阅读链接中的书籍标识无效。');return value;}
function viewUrl(href:string,id:string|null){const url=new URL(href);if(url.searchParams.get('book')!==id)url.searchParams.delete('record');if(id)url.searchParams.set('book',id);else url.searchParams.delete('book');return url.pathname+url.search+url.hash;}
function historyIndex(state:unknown,path:string){const record=(state as {transightBookView?:{path?:unknown;index?:unknown}}|null)?.transightBookView;return record?.path===path&&Number.isSafeInteger(record.index)?Number(record.index):null;}
function markedState(path:string,index:number){return {...window.history.state,transightBookView:{path,index}};}
function belongsToRecordPreview(url:URL,options:Options){
  return options.mobile&&!options.recordPreview&&!!url.searchParams.get('book')&&!!url.searchParams.get('record');
}

/** Keeps native back/forward and refresh aligned with the actual saved reader view. */
export function useBookViewHistory(options:Options){
  const [restoring, setRestoring] = useState(() =>
    typeof window !== 'undefined' &&
    samePath(window.location.pathname, options.path) &&
    new URLSearchParams(window.location.search).has('book')
  );
  const latest=useRef(options),initialized=useRef(false),replaying=useRef(false),committedId=useRef<string|null>(null),committedUrl=useRef(''),token=useRef(0),queue=useRef(Promise.resolve());
  const committedIndex=useRef(0),repairingPop=useRef(false);
  useLayoutEffect(()=>{latest.current=options;});
  useEffect(()=>{
    if(!options.ready||initialized.current)return;
    if(belongsToRecordPreview(new URL(window.location.href),options))return;
    initialized.current=true;committedUrl.current=window.location.href;committedIndex.current=historyIndex(window.history.state,options.path)??0;
    if(!options.recordPreview)window.history.replaceState(markedState(options.path,committedIndex.current),'',window.location.href);
    const captured=++token.current;
    const restore=async()=>{
      if(captured!==token.current)return;
      replaying.current=true;
      try{
        const url=new URL(window.location.href);if(!samePath(url.pathname,latest.current.path)||belongsToRecordPreview(url,latest.current))return;
        const id=bookId(url);
        if(id){const opened=await latest.current.onOpen(id);if(captured!==token.current)return;if(opened){committedId.current=id;committedUrl.current=url.href;}}
        else{committedId.current=null;committedUrl.current=url.href;}
      }catch(error){if(captured===token.current)latest.current.onError(error instanceof Error?error.message:'阅读链接暂时无法打开，请从书架重试。');}
      finally {
        if (captured === token.current) {
          replaying.current = false;
          setRestoring(false);
        }
      }
    };
    queue.current=queue.current.then(restore);
  },[options.ready,options.path,options.mobile,options.recordPreview]);
  useEffect(()=>{
    const cancelRestore=()=>{token.current++;initialized.current=false;replaying.current=false;};
    if(options.recordPreview)return cancelRestore;
    const pop=()=>{
      if(repairingPop.current){repairingPop.current=false;return;}
      const target=new URL(window.location.href);if(!samePath(target.pathname,latest.current.path)||!initialized.current||belongsToRecordPreview(target,latest.current))return;
      const previous=committedUrl.current,previousIndex=committedIndex.current,targetIndex=historyIndex(window.history.state,latest.current.path),captured=++token.current;replaying.current=true;
      const restorePrevious=()=>{if(targetIndex!==null&&targetIndex!==previousIndex){repairingPop.current=true;window.history.go(previousIndex-targetIndex);}else window.history.replaceState(markedState(latest.current.path,previousIndex),'',previous);};
      queue.current=queue.current.then(async()=>{
        if(captured!==token.current)return;
        try{
          if(belongsToRecordPreview(new URL(window.location.href),latest.current))return;
          const id=bookId(target),saved=id===latest.current.activeId?true:id?await latest.current.onOpen(id):await latest.current.onShelf();
          if(captured!==token.current||belongsToRecordPreview(new URL(window.location.href),latest.current))return;
          if(!saved){restorePrevious();latest.current.onError('阅读位置或笔记尚未保存，已保留当前页面，请重试保存后再返回。');return;}
          committedId.current=id;committedUrl.current=target.href;committedIndex.current=targetIndex??previousIndex;
        }catch(error){if(captured===token.current&&!belongsToRecordPreview(new URL(window.location.href),latest.current)){restorePrevious();latest.current.onError(error instanceof Error?error.message:'阅读链接暂时无法打开，已保留当前页面。');}}
        finally{if(captured===token.current)replaying.current=false;}
      });
    };
    window.addEventListener('popstate',pop);
    window.addEventListener('transight:native-route',pop);
    return()=>{cancelRestore();window.removeEventListener('popstate',pop);window.removeEventListener('transight:native-route',pop);};
  },[options.recordPreview]);
  useEffect(()=>{
    if(options.recordPreview||!options.ready||!initialized.current||replaying.current||!samePath(window.location.pathname,options.path)||committedId.current===options.activeId||belongsToRecordPreview(new URL(window.location.href),options))return;
    committedIndex.current++;window.history.pushState(markedState(options.path,committedIndex.current),'',viewUrl(window.location.href,options.activeId));
    committedId.current=options.activeId;committedUrl.current=window.location.href;
  },[options.ready,options.activeId,options.path,options.mobile,options.recordPreview]);
  return restoring;
}
