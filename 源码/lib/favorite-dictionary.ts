import type {LocalDictionary} from './dictionary-import';
import type {Favorite,FavoriteDictionary,FavoriteWordAnalysis} from './favorite-types';
import {wordLexemeFromAnalysis} from './word-lexeme';

function confirmedHeadword(analysis:FavoriteWordAnalysis|undefined,word:string){return analysis?wordLexemeFromAnalysis(analysis,word)?.headword.trim().toLowerCase():undefined;}

export function mergeFavoriteDictionaryResponse(current:Favorite,response:Favorite):Favorite{
  if(current.id!==response.id)throw new Error('词典保存响应与当前收藏不匹配。');
  // A dictionary PATCH may finish after a newer AI response. Merge only what
  // this operation writes so an older server snapshot cannot withdraw it.
  return {...current,meaning:current.meaning.trim()?current.meaning:response.meaning,
    details:{...current.details,...(response.details.dictionary?{dictionary:response.details.dictionary}:{})}};
}

export function favoriteDictionaryNeedsRefresh(dictionary:FavoriteDictionary|undefined,localDictionary:LocalDictionary,word:string,analysis?:FavoriteWordAnalysis):boolean{
  if(!dictionary)return true;
  // An imported dictionary should not replace a preserved snapshot from a
  // different wordbook. Only correct a known headword mismatch in this source.
  if(dictionary.name!==localDictionary.name.slice(0,300))return false;
  const headword=confirmedHeadword(analysis,word);
  if(!headword)return false;
  // Older exact-spelling snapshots did not save headword; their source was the
  // selected spelling, rather than an inferred stem.
  return (dictionary.headword||word).trim().toLowerCase()!==headword;
}

export async function lookupFavoriteDictionary(dictionary:LocalDictionary,word:string,analysis?:FavoriteWordAnalysis):Promise<FavoriteDictionary|null>{
  // Context establishes the lexeme before dictionary matching. An exact
  // inflected entry may describe a different usage (used adj. versus use v.).
  // Once a lexeme is confirmed, a missing entry must not fall back to that
  // unrelated spelling; without one, use the original word and never guess.
  const headword=confirmedHeadword(analysis,word)||word.trim().toLowerCase();
  if(!headword)return null;
  const entry=await dictionary.lookup(headword);if(!entry?.meaning.trim())return null;
  return {name:dictionary.name.slice(0,300),headword,meaning:entry.meaning.slice(0,30000),...(entry.phonetic?{phonetic:entry.phonetic.slice(0,200)}:{})};
}
