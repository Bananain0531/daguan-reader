import type {LocalDictionary} from './dictionary-import';
import type {DictionaryEntry} from './analysis-types';
import type {FavoriteWordAnalysis} from './favorite-types';
import {sampleDictionary} from './sample-book';
import {wordLexemeFromAnalysis} from './word-lexeme';

// Keep one object across renders so choosing the sample dictionary does not
// invalidate an otherwise current result on every state update.
export const builtInReaderDictionary:LocalDictionary={name:'内置示例词典',
  async lookup(word){return sampleDictionary[word.toLowerCase()]||null;}};

export type ReaderDictionaryTarget={dictionary:LocalDictionary;word:string;headword:string;
  pos?:DictionaryEntry['pos'];confirmed:boolean;key:string};

export function readerDictionaryTarget(dictionary:LocalDictionary|null,word:string,selectionIdentity:string,analysis?:FavoriteWordAnalysis):ReaderDictionaryTarget{
  const selected=word.trim().toLowerCase(),lexeme=selected?wordLexemeFromAnalysis(analysis,selected):null;
  const headword=lexeme?.headword||selected,pos=lexeme?.pos,confirmed=!!lexeme;
  return {dictionary:dictionary||builtInReaderDictionary,word:selected,headword,pos,confirmed,
    key:JSON.stringify([selectionIdentity,selected,headword,pos||'',confirmed])};
}
