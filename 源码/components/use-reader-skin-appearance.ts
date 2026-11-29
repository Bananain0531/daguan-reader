'use client';
import {useEffect,useLayoutEffect,useState} from 'react';
import {defaultReaderSkinState,readerSkins,readReaderSkins,saveReaderSkinAppearance,subscribeReaderSkins,type ReaderPaper,type ReaderSkin,type ReaderSkinState,type ShelfMotion} from '@/lib/reader-skins';
import {shelfPrintCount, shelfPrintUrl} from '@/lib/shelf-cover';

let cached:{owner:string;value:ReaderSkinState}|undefined;
export function useReaderSkinAppearance(owner:string){
  const [snapshot,setSnapshot]=useState(()=>cached?.owner===owner?cached:undefined);
  const ready=snapshot?.owner===owner;
  const value=ready?snapshot.value:defaultReaderSkinState;
  const image=readerSkins.find(skin=>skin.id===value.skin)?.image;
  useEffect(()=>{
    let active=true,revision=0;
    const read=async()=>{const token=++revision;const saved=await readReaderSkins(owner).catch(()=>defaultReaderSkinState);
      if(active&&token===revision){cached={owner,value:saved};setSnapshot(cached);}};
    const unsubscribe=subscribeReaderSkins(owner,read);void read();
    return()=>{active=false;unsubscribe();};
  },[owner]);
  useLayoutEffect(()=>{
    const root=document.documentElement;
    root.dataset.appSkin=value.skin;root.dataset.shelfMotion=value.shelfMotion;
    root.dataset.readingPaper=value.paper;
    root.toggleAttribute('data-shelf-landscape',Boolean(image));
    if(image)root.style.setProperty('--shelf-landscape-image','url("'+image+'")');else root.style.removeProperty('--shelf-landscape-image');
    const visibility=()=>root.toggleAttribute('data-shelf-paused',document.hidden);
    visibility();document.addEventListener('visibilitychange',visibility);
    return()=>document.removeEventListener('visibilitychange',visibility);
  },[value.skin,value.shelfMotion,value.paper,image]);
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    for (let print = 1; print <= shelfPrintCount; print++) {
      style.setProperty(`--shelf-print-${print}`, `url("${shelfPrintUrl(value.skin, print)}")`);
    }
  }, [value.skin]);
  return {...value,ready,setSkin:(skin:ReaderSkin)=>saveReaderSkinAppearance(owner,{skin}),setPaper:(paper:ReaderPaper)=>saveReaderSkinAppearance(owner,{paper}),setShelfMotion:(shelfMotion:ShelfMotion)=>saveReaderSkinAppearance(owner,{shelfMotion})};
}
