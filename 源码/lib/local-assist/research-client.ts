import {prepareResearchMaterial} from '../research-material';
import {researchRequestSchema} from '../research-types';
import {activeLocalWorkspace} from '../local-data/database';
import {assistFetch,type AssistFetchOptions} from './transport';
import type {ProviderActivity} from './provider-activity';
export async function assistResearchFetch(url:Parameters<typeof fetch>[0],init:RequestInit={},onActivity?:(activity:ProviderActivity)=>void,options?:AssistFetchOptions):Promise<Response>{
 const path=String(url),headers=new Headers(init.headers),owner=headers.get('X-Reading-Owner')||activeLocalWorkspace();
 const input=init.body?JSON.parse(String(init.body)):undefined;
 const task=path.endsWith('/translation')?'research-translation':path.endsWith('/document-vision')?'research-document':path.endsWith('/vision')?'research-vision':'research';
 if((init.method||'GET')==='GET')return assistFetch({task:'research-identity',kind:task==='research-translation'?'translation':'vision'},init,owner,onActivity,options);
 let coverage:unknown;
 if(task==='research'){
   const parsed=researchRequestSchema.parse(input),material=prepareResearchMaterial(parsed),texts=new Map<number,string>();
   for (const excerpt of material.excerpts) {
     const earlier=texts.get(excerpt.page);
     texts.set(excerpt.page,earlier ? earlier+'\n[…]\n'+excerpt.text : excerpt.text);
   }
   input.pages=parsed.pages.map(page=>({page:page.page,text:texts.get(page.page)||''}));
   if(parsed.visualPages)input.visualPages=material.visualExcerpts;
   coverage={scope:material.scope,isComplete:material.isComplete,visualCoverage:material.visualCoverage};
 }
 const translationCacheKey=headers.get('X-Research-Translation-Key');
 return assistFetch({task,input,...(translationCacheKey?{translationCacheKey}:{}),...(coverage?{coverage}:{}),...(headers.get('X-Research-Cache-Key')?{visualCacheKey:headers.get('X-Research-Cache-Key')}:{})},init,owner,onActivity,options);
};
