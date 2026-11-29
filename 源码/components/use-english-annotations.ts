"use client";
import {useEffect,useMemo,useRef,useState} from 'react';
import type {ReaderBook} from '@/lib/sample-book';
import type {ChineseAnnotation} from '@/lib/chinese-types';
import {workspaceBookRevision} from '@/lib/reading-workspace-session';
import {loadEnglishAnnotations,mutateEnglishAnnotations,type EnglishAnnotations} from '@/lib/local-data/english-annotations';
import {registerReaderSaveBarrier} from '@/lib/reader-save-lifecycle';
import {subscribeLocalData,archiveMergeKey} from '@/lib/local-data/database';

export function useEnglishAnnotations(owner:string,book:ReaderBook,enabled:boolean){
  const [state,setState]=useState<EnglishAnnotations|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[hasPending,setHasPending]=useState(false);
  const revision=useMemo(()=>workspaceBookRevision(book),[book]),identity=owner+'\0'+book.id+'\0'+revision,current=useRef(identity);current.current=identity;
  const pending=useRef<{identity:string;promise:Promise<boolean>}|null>(null);
  const failed=useRef<{identity:string;change:(items:ChineseAnnotation[])=>ChineseAnnotation[];revision:string}|null>(null);
  async function refresh(){const key=identity;if(failed.current?.identity===key){await retry();return;}try{const value=await loadEnglishAnnotations(owner,book);if(current.current===key){setState(value);setError('');}}catch(e){if(current.current===key){setState(null);setError(e instanceof Error?e.message:'批注读取失败。');}}}
  useEffect(()=>{setState(null);setBusy(false);setError('');setHasPending(false);if(failed.current?.identity!==identity)failed.current=null;if(!enabled)return;void refresh();return subscribeLocalData(event=>{if(event.workspace===owner&&event.key===archiveMergeKey)void refresh();});},[owner,book,enabled]);
  async function flush(){const operation=pending.current;if(operation?.identity===identity)await operation.promise;return failed.current?.identity!==identity;}
  useEffect(()=>registerReaderSaveBarrier(flush),[identity]);
  async function commit(change:(items:ChineseAnnotation[])=>ChineseAnnotation[],contentRevision:string){
    if(pending.current?.identity===identity)return false;const key=identity;setBusy(true);setError('');
    const operation={identity:key,promise:Promise.resolve(false)};
    operation.promise=mutateEnglishAnnotations(owner,book,contentRevision,change).then(value=>{if(failed.current?.identity===key)failed.current=null;if(current.current===key){setState(value);setHasPending(false);}return true;}).catch(e=>{if(current.current===key){failed.current={identity:key,change,revision:contentRevision};setHasPending(true);setError(e instanceof Error?e.message:'批注保存失败，请重试。');}return false;}).finally(()=>{if(current.current===key)setBusy(false);if(pending.current===operation)pending.current=null;});
    pending.current=operation;return operation.promise;
  }
  async function update(change:(items:ChineseAnnotation[])=>ChineseAnnotation[]){if(!state||busy)return false;return commit(change,state.contentRevision);}
  async function retry(){const value=failed.current;if(value?.identity!==identity)return false;return commit(value.change,value.revision);}
  return {state,busy,error,hasPending,refresh,update,retry,flush};
}
