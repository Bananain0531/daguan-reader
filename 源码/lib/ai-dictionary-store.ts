import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';
import {aiDictionaryResultSchema,type AIDictionaryResult} from './ai-dictionary-types';

// General lexical definitions belong to the authenticated owner, independently
// of book, context and contextual POS. The reserved scope uses the existing
// cache table without pretending that these entries are reading analyses.
const scope='@ai-dictionary',version='ai-dictionary-v1',lifetime=30*24*60*60*1000;
function db(){if(!env.DB)throw new AnalysisError('AI 词典暂时无法读取，请稍后重试。',503);return env.DB;}
function key(headword:string,model:AIDictionaryResult['model'],providerIdentity?:string){return providerIdentity?`${version}:${providerIdentity}:${headword}`:`${version}:${model}:${headword}`;}
export async function getAIDictionaryCache(owner:string,headword:string,model:AIDictionaryResult['model'],providerIdentity?:string):Promise<AIDictionaryResult|null>{
  const row=await db().prepare('SELECT result_json FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ? AND cache_key = ? AND expires_at > ?')
    .bind(owner,scope,key(headword,model,providerIdentity),Date.now()).first<{result_json:string}>();
  if(!row)return null;
  try{
    const parsed=aiDictionaryResultSchema.safeParse(JSON.parse(row.result_json));
    return parsed.success&&parsed.data.headword===headword&&parsed.data.model===model?parsed.data:null;
  }catch{return null;}
}
export async function saveAIDictionaryCache(owner:string,result:AIDictionaryResult,providerIdentity?:string){
  const now=Date.now(),store=db();
  await store.batch([
    store.prepare('DELETE FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ? AND expires_at <= ?').bind(owner,scope,now),
    store.prepare('INSERT INTO reading_analysis_cache (owner_id, book_id, cache_key, result_json, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(owner_id, book_id, cache_key) DO UPDATE SET result_json = excluded.result_json, expires_at = excluded.expires_at')
      .bind(owner,scope,key(result.headword,result.model,providerIdentity),JSON.stringify(result),now+lifetime),
    store.prepare('DELETE FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ? AND cache_key NOT IN (SELECT cache_key FROM reading_analysis_cache WHERE owner_id = ? AND book_id = ? ORDER BY expires_at DESC, cache_key LIMIT 256)')
      .bind(owner,scope,owner,scope),
  ]);
}
