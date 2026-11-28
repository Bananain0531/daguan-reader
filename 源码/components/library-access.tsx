'use client';
import {useSyncExternalStore} from 'react';
import {canSelectDiskLibrary,getDiskLibraryState,subscribeDiskLibrary} from '@/lib/local-data/disk-library';
const browserState={status:'browser'} as const;
export function useDiskLibraryState(){
  return useSyncExternalStore(subscribeDiskLibrary,getDiskLibraryState,()=>browserState);
}
export function libraryAccessError(error:unknown){
  if(error instanceof DOMException&&error.name==='AbortError'&&!error.message.includes('未保存'))return '未选择文件夹。你可以重新选择。';
  return error instanceof Error?error.message:'无法打开资料库，请重试。';
}
export function prefersFolderLibrary(){
  return typeof window!=='undefined'&&canSelectDiskLibrary()&&matchMedia('(pointer: fine)').matches;
}
