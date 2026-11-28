'use client';
import {activeLocalWorkspace} from '@/lib/local-data/database';
import {useDiskLibraryState} from './library-access';

export function useReaderWorkspace(){
  return useDiskLibraryState().id||activeLocalWorkspace();
}
