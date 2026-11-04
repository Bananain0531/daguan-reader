'use client';

import {useLayoutEffect} from 'react';
import {activeLocalWorkspace,setActiveLocalWorkspace} from '@/lib/local-data/database';
import {setLocalAIAccount} from '@/lib/local-assist/connection';
import {useDiskLibraryState} from './library-access';

export function useReaderWorkspace(accountId?:string){
  const selected=useDiskLibraryState().id;
  const owner=selected||accountId||activeLocalWorkspace();
  useLayoutEffect(()=>{
    setLocalAIAccount(accountId||null);
    if(activeLocalWorkspace()!==owner)setActiveLocalWorkspace(owner);
  },[accountId,owner]);
  return owner;
}
