import {AnalysisError} from './analysis-material';
import {resolveAccountAIConfig} from './ai-connection-config';
import {getFavorite,saveFavorite,updateFavoriteMeaning,updateFavoriteAI} from './favorite-store';
import {translateFavoriteContent} from './favorite-translation';
import type {FavoriteInput} from './favorite-types';
import {wordLexemeResolved} from './word-lexeme';

export async function completeFavoriteMeaning(owner:string,id:string,signal?:AbortSignal,includeWordAI=false){
  const favorite=await getFavorite(owner,id);
  const needsWordIdentity=includeWordAI&&favorite.kind==='word'&&!wordLexemeResolved(favorite.details.ai,favorite.text);
  if(favorite.meaning.trim()&&!needsWordIdentity)return {favorite};
  let content:Awaited<ReturnType<typeof translateFavoriteContent>>;
  let config:Awaited<ReturnType<typeof resolveAccountAIConfig>>&{owner:string};
  try{config={...await resolveAccountAIConfig(owner),owner};content=await translateFavoriteContent(favorite,config,signal);}
  catch(error){return {favorite,translationError:error instanceof AnalysisError?error.message:'自动翻译暂时无法连接，请稍后重试。'};}
  // Update only a surviving, untranslated record. Never recreate a cancelled
  // favorite or overwrite a meaning supplied while translation was in flight.
  return {favorite:favorite.kind==='word'?await updateFavoriteAI(owner,id,{primary:content.meaning,mode:'deepseek',model:config.model,modules:[],lexeme:'lexeme' in content?content.lexeme:null}):await updateFavoriteMeaning(owner,id,content.meaning)};
}
export async function saveFavoriteWithMeaning(owner:string,input:FavoriteInput,signal?:AbortSignal){
  // Persist the original excerpt before contacting AI so a translation failure
  // or browser disconnection cannot lose the user's collection.
  const favorite=await saveFavorite(owner,input);
  if(input.kind==='word')return completeFavoriteMeaning(owner,favorite.id,signal,true);
  return favorite.meaning.trim()?{favorite}:completeFavoriteMeaning(owner,favorite.id,signal);
}
