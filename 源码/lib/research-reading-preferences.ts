import {localGet,localMutate} from './local-data/database';

export type ResearchReadingPreferences = {
  defaultFit:'width'|'page';pageBrightness:number;
  fontSize:number;lineHeight:number;margin:number;bold:boolean;
  sentenceHover:boolean;paragraphFocus:boolean;autoTranslate:boolean;autoTranslatePageLimit:number;
};
export const defaultResearchReadingPreferences:ResearchReadingPreferences={defaultFit:'width',pageBrightness:1,fontSize:19,lineHeight:1.8,margin:32,bold:false,sentenceHover:true,paragraphFocus:false,autoTranslate:true,autoTranslatePageLimit:50};
export const researchReadingPreferenceKey='preferences:research-reading:v1';
export const researchPaperPreferenceKey=(paperId:string)=>researchReadingPreferenceKey+':'+paperId;
export type ResearchPaperReadingPreferences={syncWithLibrary:boolean;preferences:ResearchReadingPreferences};
export function normalizeResearchReadingPreferences(value:unknown):ResearchReadingPreferences {
  const source=value&&typeof value==='object'?value as Record<string,unknown>:{};
  const number=(key:keyof ResearchReadingPreferences,min:number,max:number)=>typeof source[key]==='number'&&Number.isFinite(source[key])?Math.max(min,Math.min(max,Number(source[key]))):Number(defaultResearchReadingPreferences[key]);
  const boolean=(key:keyof ResearchReadingPreferences)=>typeof source[key]==='boolean'?source[key] as boolean:defaultResearchReadingPreferences[key] as boolean;
  return {defaultFit:source.defaultFit==='page'?'page':'width',pageBrightness:number('pageBrightness',.65,1),fontSize:number('fontSize',14,36),lineHeight:number('lineHeight',1.2,2.8),margin:number('margin',8,100),bold:boolean('bold'),sentenceHover:boolean('sentenceHover'),paragraphFocus:boolean('paragraphFocus'),autoTranslate:boolean('autoTranslate'),autoTranslatePageLimit:Math.round(number('autoTranslatePageLimit',0,500))};
}
export async function readResearchReadingPreferences(owner:string,paperId?:string) {
  const [library,paper,legacy]=await Promise.all([localGet<Record<string,unknown>>(owner,researchReadingPreferenceKey),paperId?localGet<ResearchPaperReadingPreferences>(owner,researchPaperPreferenceKey(paperId)):undefined,localGet<{preferences?:{research?:{defaultFit?:string;pageBrightness?:number}}}>(owner,'preferences:reading')]);
  const syncWithLibrary=paper?.syncWithLibrary!==false;
  return {preferences:normalizeResearchReadingPreferences({...legacy?.preferences?.research,...(syncWithLibrary?library:paper?.preferences)}),syncWithLibrary};
}
export async function updateResearchReadingPreferences(owner:string,patch:Partial<ResearchReadingPreferences>,paperId?:string) {
  const fallback=(await readResearchReadingPreferences(owner,paperId)).preferences;
  const key=paperId?researchPaperPreferenceKey(paperId):researchReadingPreferenceKey;
  await localMutate(owner,key,(stored:unknown)=>{
    if(paperId){const paper=stored as ResearchPaperReadingPreferences|undefined;return {syncWithLibrary:false,preferences:normalizeResearchReadingPreferences({...fallback,...paper?.preferences,...patch})};}
    return normalizeResearchReadingPreferences({...fallback,...(stored&&typeof stored==='object'?stored:{}),...patch});
  });
}
export async function resetResearchReadingPreferences(owner:string,paperId?:string){const current=await readResearchReadingPreferences(owner,paperId);await updateResearchReadingPreferences(owner,{...defaultResearchReadingPreferences},paperId&&!current.syncWithLibrary?paperId:undefined);}
export async function setResearchReadingPreferenceScope(owner:string,paperId:string,syncWithLibrary:boolean,current:ResearchReadingPreferences) {
  await localMutate<ResearchPaperReadingPreferences>(owner,researchPaperPreferenceKey(paperId),stored=>({syncWithLibrary,preferences:stored?.preferences??{...current}}));
}
/** Never infer English from a filename, and do not send an unreadable scan automatically. */
export function isEnglishResearchText(pages:ReadonlyArray<{text:string}>) {
  const sample=pages.slice(0,4).map(page=>page.text).join(' ').slice(0,12000);
  const words=sample.match(/[A-Za-z]{2,}/g)?.length??0,latin=sample.match(/[A-Za-z]/g)?.length??0,cjk=sample.match(/[\u3400-\u9fff]/g)?.length??0;
  return words>=12&&latin>cjk*3;
}
