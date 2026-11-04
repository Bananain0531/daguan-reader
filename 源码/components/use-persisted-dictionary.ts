"use client";
import {useEffect,useRef,useState} from 'react';
import {loadDictionary,type LocalDictionary} from '@/lib/dictionary-import';
import {readSavedDictionary,saveDictionary,removeSavedDictionary,dictionaryStorageError} from '@/lib/dictionary-storage';

type Phase='restoring'|'importing'|'saving'|'clearing'|'ready';
type Snapshot={owner:string;dictionary:LocalDictionary|null;phase:Phase;saved:boolean;error:string};
const initial=(owner:string):Snapshot=>({owner,dictionary:null,phase:owner?'restoring':'ready',saved:false,error:''});
// Dependencies are injectable for deterministic delayed-operation tests.
const defaults={load:loadDictionary,read:readSavedDictionary,save:saveDictionary,remove:removeSavedDictionary};
export function usePersistedDictionary(owner:string,storage=defaults){
  const [snapshot,setSnapshot]=useState<Snapshot>(()=>initial(owner));
  const [attempt,setAttempt]=useState(0);
  const sequence=useRef({value:0});
  const identity=useRef(owner);
  const current=snapshot.owner===owner?snapshot:initial(owner);
  useEffect(()=>{
    identity.current=owner;
    const generation=sequence.current;
    const ticket=++generation.value;
    const active=()=>identity.current===owner&&sequence.current.value===ticket;
    if(owner)void (async()=>{
      try{
        const file=await storage.read(owner);
        if(!active())return;
        const dictionary=file?await storage.load(file):null;
        if(active())setSnapshot({owner,dictionary,phase:'ready',saved:!!file,error:''});
      }catch(error){if(active())setSnapshot({owner,dictionary:null,phase:'ready',saved:false,error:`保存的词典暂未恢复：${dictionaryStorageError(error)} 原文件仍保留，可重试或重新导入。`});}
    })();
    return()=>{generation.value++;};
  },[owner,attempt,storage]);
  async function importFile(file:File){
    const ticket=++sequence.current.value,previous=current;
    const active=()=>identity.current===owner&&sequence.current.value===ticket;
    setSnapshot({...previous,phase:'importing',error:''});
    let dictionary:LocalDictionary;
    try{dictionary=await storage.load(file);}
    catch(error){if(active())setSnapshot({...previous,phase:'ready',error:dictionaryStorageError(error)});return;}
    if(!active())return;
    setSnapshot({owner,dictionary,phase:'saving',saved:false,error:''});
    try{
      await storage.save(owner,file);
      if(active())setSnapshot({owner,dictionary,phase:'ready',saved:true,error:''});
    }catch(error){if(active())setSnapshot({owner,dictionary,phase:'ready',saved:false,error:`当前词典仅本次可用，未能更新本机保存的词典。${dictionaryStorageError(error)}`});}
  }
  async function useBuiltIn(){
    const ticket=++sequence.current.value,previous=current;
    const active=()=>identity.current===owner&&sequence.current.value===ticket;
    setSnapshot({...previous,phase:'clearing',error:''});
    try{
      // Explicit user choice is the only deletion path; hydration never writes.
      await storage.remove(owner);
      if(active())setSnapshot({owner,dictionary:null,phase:'ready',saved:false,error:''});
    }catch(error){if(active())setSnapshot({...previous,phase:'ready',error:`未能切换到内置词典，已保存的词典仍保留。${dictionaryStorageError(error)}`});}
  }
  const busy=current.phase!=='ready';
  const status=current.phase==='restoring'?'正在恢复已保存词典…':current.phase==='importing'?'正在解析词典…':current.phase==='saving'?'正在保存词典…':current.phase==='clearing'?'正在切换到内置词典…':current.saved?'已保存到此浏览器，下次进入自动恢复':current.dictionary?'仅本次使用':'内置示例词典';
  return {...current,busy,status,importFile,useBuiltIn,retry:()=>{setSnapshot(initial(owner));setAttempt(value=>value+1);}};
}
