"use client";
import {useEffect,useMemo,useState} from 'react';
import type {LocalDictionary} from '@/lib/dictionary-import';
import type {DictionaryEntry} from '@/lib/analysis-types';
import type {FavoriteDictionary,FavoriteWordAnalysis} from '@/lib/favorite-types';
import {lookupFavoriteDictionary} from '@/lib/favorite-dictionary';
import {readerDictionaryTarget,type ReaderDictionaryTarget} from '@/lib/reader-dictionary';

export type ReaderDictionaryState={definition:FavoriteDictionary|null;busy:boolean;error:string;
  headword:string;pos?:DictionaryEntry['pos'];confirmed:boolean};
type Snapshot={lookup:ReaderDictionaryTarget;definition:FavoriteDictionary|null;error:string};

export function useReaderDictionary(dictionary:LocalDictionary|null,word:string,selectionIdentity:string,analysis?:FavoriteWordAnalysis):ReaderDictionaryState{
  const {dictionary:source,word:selected,headword,pos,confirmed,key}=readerDictionaryTarget(dictionary,word,selectionIdentity,analysis);
  const lookup=useMemo(()=>({dictionary:source,word:selected,headword,pos,confirmed,key}),[source,selected,headword,pos,confirmed,key]);
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  useEffect(()=>{
    let active=true;
    // The contextual identity is already resolved. Supply only that identity
    // to matching; changes in other AI explanation fields do not repeat lookup.
    const lexicalAnalysis:FavoriteWordAnalysis|undefined=lookup.confirmed&&lookup.pos?
      {primary:'词典匹配词头',mode:'demo',modules:[],lexeme:{headword:lookup.headword,pos:lookup.pos}}:undefined;
    if(lookup.word)void lookupFavoriteDictionary(lookup.dictionary,lookup.word,lexicalAnalysis)
      .then(definition=>{if(active)setSnapshot({lookup,definition,error:''});})
      .catch(error=>{if(active)setSnapshot({lookup,definition:null,error:error instanceof Error&&error.message.trim()?error.message:'词典释义暂时无法读取，请重试。'});});
    return()=>{active=false;};
  },[lookup]);
  // Gate the visible snapshot during render, before the effect can run. A new
  // word, book, position, lexeme or dictionary object cannot show an old result.
  const current=snapshot?.lookup===lookup;
  return {definition:current?snapshot.definition:null,busy:!!lookup.word&&!current,
    error:current?snapshot.error:'',headword:lookup.headword,pos:lookup.pos,confirmed:lookup.confirmed};
}
