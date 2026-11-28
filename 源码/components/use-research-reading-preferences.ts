'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {activeLocalWorkspace,archiveMergeKey,subscribeLocalData} from '@/lib/local-data/database';
import {defaultResearchReadingPreferences,readResearchReadingPreferences,researchPaperPreferenceKey,researchReadingPreferenceKey,setResearchReadingPreferenceScope,updateResearchReadingPreferences,type ResearchReadingPreferences} from '@/lib/research-reading-preferences';

export function useResearchReadingPreferences(ownerId?:string,paperId?:string) {
  const owner=ownerId||activeLocalWorkspace();
  const [state,setState]=useState({preferences:defaultResearchReadingPreferences,syncWithLibrary:true,ready:false,saving:false,error:''});
  const current=useRef(state),pending=useRef(0),epoch=useRef(0);current.current=state;
  const reload=useCallback(async()=>{const generation=epoch.current;try{const value=await readResearchReadingPreferences(owner,paperId);if(generation===epoch.current&&!pending.current)setState({...value,ready:true,saving:false,error:''});}catch(error){if(generation===epoch.current)setState(value=>({...value,ready:true,saving:false,error:error instanceof Error?error.message:'科研设置读取失败。'}));}},[owner,paperId]);
  useEffect(()=>{++epoch.current;pending.current=0;setState({preferences:defaultResearchReadingPreferences,syncWithLibrary:true,ready:false,saving:false,error:''});void reload();return subscribeLocalData(event=>{if(event.workspace===owner&&[researchReadingPreferenceKey,paperId?researchPaperPreferenceKey(paperId):'',archiveMergeKey].includes(event.key))void reload();});},[owner,paperId,reload]);
  const save=async(operation:()=>Promise<void>)=>{const generation=epoch.current;++pending.current;setState(value=>({...value,saving:true,error:''}));try{await operation();}catch(error){if(generation===epoch.current)setState(value=>({...value,error:error instanceof Error?error.message:'科研设置尚未保存，请重试。'}));}finally{if(generation===epoch.current){pending.current--;if(!pending.current)setState(value=>({...value,saving:false}));}}};
  const update=(patch:Partial<ResearchReadingPreferences>)=>{const next={...current.current.preferences,...patch};current.current={...current.current,preferences:next};setState(value=>({...value,preferences:next}));void save(()=>updateResearchReadingPreferences(owner,patch,paperId&&!current.current.syncWithLibrary?paperId:undefined));};
  const setSyncWithLibrary=(value:boolean)=>{if(!paperId)return;const preferences=current.current.preferences;current.current={...current.current,syncWithLibrary:value};setState(previous=>({...previous,syncWithLibrary:value}));void save(()=>setResearchReadingPreferenceScope(owner,paperId,value,preferences)).then(()=>reload());};
  return {...state,update,setSyncWithLibrary,retry:reload,reset:()=>update({...defaultResearchReadingPreferences})};
}
