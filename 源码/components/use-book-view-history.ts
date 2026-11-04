'use client';
import {useEffect,useLayoutEffect,useRef} from 'react';

type Options={path:'/'|'/chinese';ready:boolean;activeId:string|null;onOpen:(id:string)=>Promise<boolean>;onShelf:()=>Promise<boolean>;onError:(message:string)=>void};
const samePath=(value:string,path:string)=>(value.replace(/\/$/,'')||'/')===(path.replace(/\/$/,'')||'/');
function bookId(url:URL){const value=url.searchParams.get('book');if(!value)return null;if(value.length>200||/[\u0000-\u001f]/.test(value))throw new Error('阅读链接中的书籍标识无效。');return value;}
function viewUrl(href:string,id:string|null){const url=new URL(href);if(id)url.searchParams.set('book',id);else url.searchParams.delete('book');return url.pathname+url.search+url.hash;}
function historyIndex(state:unknown,path:string){const record=(state as {transightBookView?:{path?:unknown;index?:unknown}}|null)?.transightBookView;return record?.path===path&&Number.isSafeInteger(record.index)?Number(record.index):null;}
function markedState(path:string,index:number){return {...window.history.state,transightBookView:{path,index}};}

/** Keeps native back/forward and refresh aligned with the actual saved reader view. */
export function useBookViewHistory(options:Options){
  const latest=useRef(options),initialized=useRef(false),replaying=useRef(false),committedId=useRef<string|null>(null),committedUrl=useRef(''),token=useRef(0),queue=useRef(Promise.resolve());
  const committedIndex=useRef(0),repairingPop=useRef(false);
  useLayoutEffect(()=>{latest.current=options;});
  useEffect(()=>{
    if(!options.ready||initialized.current)return;
    initialized.current=true;committedUrl.current=window.location.href;committedIndex.current=historyIndex(window.history.state,options.path)??0;
    window.history.replaceState(markedState(options.path,committedIndex.current),'',window.location.href);
    const captured=++token.current;
    const restore=async()=>{
      replaying.current=true;
      try{
        const url=new URL(window.location.href);if(!samePath(url.pathname,latest.current.path))return;
        const id=bookId(url);
        if(id){const opened=await latest.current.onOpen(id);if(captured!==token.current)return;if(opened){committedId.current=id;committedUrl.current=url.href;}}
        else{committedId.current=null;committedUrl.current=url.href;}
      }catch(error){if(captured===token.current)latest.current.onError(error instanceof Error?error.message:'阅读链接暂时无法打开，请从书架重试。');}
      finally{if(captured===token.current)replaying.current=false;}
    };
    queue.current=queue.current.then(restore);
  },[options.ready,options.path]);
  useEffect(()=>{
    const invalidate=()=>{token.current++;};
    const pop=(event:PopStateEvent)=>{
      if(repairingPop.current){repairingPop.current=false;return;}
      const target=new URL(window.location.href);if(!samePath(target.pathname,latest.current.path)||!initialized.current)return;
      const previous=committedUrl.current,previousIndex=committedIndex.current,targetIndex=historyIndex(event.state,latest.current.path),captured=++token.current;replaying.current=true;
      const restorePrevious=()=>{if(targetIndex!==null&&targetIndex!==previousIndex){repairingPop.current=true;window.history.go(previousIndex-targetIndex);}else window.history.replaceState(markedState(latest.current.path,previousIndex),'',previous);};
      queue.current=queue.current.then(async()=>{
        if(captured!==token.current)return;
        try{
          const id=bookId(target),saved=id?await latest.current.onOpen(id):await latest.current.onShelf();
          if(captured!==token.current)return;
          if(!saved){restorePrevious();latest.current.onError('阅读位置或笔记尚未保存，已保留当前页面，请重试保存后再返回。');return;}
          committedId.current=id;committedUrl.current=target.href;committedIndex.current=targetIndex??previousIndex;
        }catch(error){if(captured===token.current){restorePrevious();latest.current.onError(error instanceof Error?error.message:'阅读链接暂时无法打开，已保留当前页面。');}}
        finally{if(captured===token.current)replaying.current=false;}
      });
    };
    window.addEventListener('popstate',pop);
    return()=>{invalidate();window.removeEventListener('popstate',pop);};
  },[]);
  useEffect(()=>{
    if(!options.ready||!initialized.current||replaying.current||!samePath(window.location.pathname,options.path)||committedId.current===options.activeId)return;
    committedIndex.current++;window.history.pushState(markedState(options.path,committedIndex.current),'',viewUrl(window.location.href,options.activeId));
    committedId.current=options.activeId;committedUrl.current=window.location.href;
  },[options.ready,options.activeId,options.path]);
}
