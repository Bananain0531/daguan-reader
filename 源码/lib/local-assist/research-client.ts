import {prepareResearchMaterial} from '../research-material';
import {researchRequestSchema} from '../research-types';
import {activeLocalWorkspace} from '../local-data/database';
import {assistFetch} from './transport';
export const assistResearchFetch:typeof fetch=async(url,init={})=>{
 const path=String(url),headers=new Headers(init.headers),owner=headers.get('X-Reading-Owner')||activeLocalWorkspace();
 const input=init.body?JSON.parse(String(init.body)):undefined;
 const task=path.endsWith('/translation')?'research-translation':path.endsWith('/document-vision')?'research-document':path.endsWith('/vision')?'research-vision':'research';
 if((init.method||'GET')==='GET')return assistFetch({task:'research-identity',kind:task==='research-translation'?'translation':'vision'},init,owner);
 let coverage:unknown;
 if(task==='research'){
   const parsed=researchRequestSchema.parse(input),material=prepareResearchMaterial(parsed),texts=new Map(material.excerpts.map(page=>[page.page,page.text]));
   input.pages=parsed.pages.map(page=>({page:page.page,text:texts.get(page.page)||''}));
   if(parsed.visualPages)input.visualPages=material.visualExcerpts;
   coverage={scope:material.scope,isComplete:material.isComplete,visualCoverage:material.visualCoverage};
 }
 return assistFetch({task,input,...(coverage?{coverage}:{}),...(headers.get('X-Research-Cache-Key')?{visualCacheKey:headers.get('X-Research-Cache-Key')}:{})},init,owner);
};
