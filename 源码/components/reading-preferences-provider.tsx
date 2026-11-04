'use client';
import {useEffect,useLayoutEffect,useMemo,useSyncExternalStore} from 'react';
import {usePathname} from 'next/navigation';
import {applyReadingAppearance,nativeReadingAppearance} from '@/lib/reading-appearance';
import {activateReadingOwner,activeReadingOwner,clearReadingOwner,readingPreferencesController,subscribeReadingOwner} from '@/lib/reading-preferences-client';
export function useReadingPreferences(ownerId?:string){
  const controller=useMemo(()=>readingPreferencesController(ownerId),[ownerId]);
  const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getServerSnapshot);
  useLayoutEffect(()=>{activateReadingOwner(ownerId);},[ownerId]);
  return {...state,update:controller.update,retry:controller.retry,adoptLegacy:controller.adoptLegacy,reset:controller.reset};
}
export default function ReadingPreferencesProvider({children}:{children:React.ReactNode}){
  const pathname=usePathname(),owner=useSyncExternalStore(subscribeReadingOwner,activeReadingOwner,()=>''),controller=useMemo(()=>readingPreferencesController(owner),[owner]);
  const {preferences}=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getServerSnapshot);
  const theme=preferences.appearance.theme;
  useLayoutEffect(()=>{
    const native = document.documentElement.classList.contains('transight-native');
    const selected = native && !owner ? nativeReadingAppearance() ?? theme : theme;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => applyReadingAppearance(selected, media.matches, native && Boolean(owner));
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme, owner]);
  useEffect(()=>{if(pathname==='/login'||pathname?.startsWith('/signout'))clearReadingOwner();},[pathname]);
  useEffect(()=>{const clear=(event:Event)=>clearReadingOwner((event as CustomEvent<{ownerId?:string}>).detail?.ownerId);window.addEventListener('transight:account-cleared',clear);return()=>window.removeEventListener('transight:account-cleared',clear);},[]);
  return children;
}
