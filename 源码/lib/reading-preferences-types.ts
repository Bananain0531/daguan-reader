export type ReadingTheme='paper'|'light'|'dark'|'system';
export type ReadingMode='english'|'chinese'|'research';
export type ReadingPreferences={
  appearance:{theme:ReadingTheme};
  english:{font:'serif'|'sans';fontSize:number;lineHeight:number;width:number;bold:boolean;margin:number;mobileMargin:number};
  chinese:{font:'song'|'hei';fontSize:number;lineHeight:number;width:number;indent:boolean;bold:boolean;margin:number;mobileMargin:number};
  research:{defaultFit:'width'|'page';pageBrightness:number};
};
export type ReadingPreferenceGroup=keyof ReadingPreferences;
export type ReadingPreferencePatch<G extends ReadingPreferenceGroup=ReadingPreferenceGroup>=Partial<ReadingPreferences[G]>;
export type ReadingPreferenceChanges={ [G in ReadingPreferenceGroup]?:Partial<ReadingPreferences[G]> };
export type ReadingPreferencesSnapshot={preferences:ReadingPreferences;revision:number;legacyAdopted:boolean};
export const defaultReadingPreferences:ReadingPreferences={
  appearance:{theme:'paper'},english:{font:'serif',fontSize:20,lineHeight:1.9,width:740,bold:false,margin:36,mobileMargin:18},
  chinese:{font:'song',fontSize:20,lineHeight:1.9,width:740,indent:true,bold:false,margin:36,mobileMargin:18},
  research:{defaultFit:'width',pageBrightness:1},
};
export function freshReadingPreferences():ReadingPreferences{return structuredClone(defaultReadingPreferences);}
const groups:ReadingPreferenceGroup[]=['appearance','english','chinese','research'];
const fields:Record<ReadingPreferenceGroup,readonly string[]>={appearance:['theme'],english:['font','fontSize','lineHeight','width','bold','margin','mobileMargin'],chinese:['font','fontSize','lineHeight','width','indent','bold','margin','mobileMargin'],research:['defaultFit','pageBrightness']};
const addedFields:Partial<Record<ReadingPreferenceGroup,readonly string[]>>={english:['width','bold','margin','mobileMargin'],chinese:['bold','margin','mobileMargin']};
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
export class ReadingPreferenceValidationError extends Error{constructor(message='阅读设置无效。',public status=400){super(message);}}
export function validateReadingPreferencePatch(input:unknown):{group:ReadingPreferenceGroup;patch:Record<string,unknown>;expectedRevision:number;adoptLegacy:boolean}{
  if(!object(input)||Object.keys(input).some(k=>!['group','patch','expectedRevision','adoptLegacy'].includes(k))||!groups.includes(input.group as ReadingPreferenceGroup)||!object(input.patch)||!Number.isSafeInteger(input.expectedRevision)||Number(input.expectedRevision)<0||input.adoptLegacy!==undefined&&typeof input.adoptLegacy!=='boolean')throw new ReadingPreferenceValidationError();
  const group=input.group as ReadingPreferenceGroup,patch=input.patch;
  if(!Object.keys(patch).length||Object.keys(patch).some(key=>!fields[group].includes(key)))throw new ReadingPreferenceValidationError();
  const merged={...defaultReadingPreferences[group],...patch};validateGroup(group,merged);
  return {group,patch,expectedRevision:Number(input.expectedRevision),adoptLegacy:input.adoptLegacy===true};
}
function validateGroup(group:ReadingPreferenceGroup,value:Record<string,unknown>){
  const range=(key:string,min:number,max:number)=>typeof value[key]==='number'&&Number.isFinite(value[key])&&Number(value[key])>=min&&Number(value[key])<=max;
  const valid=group==='appearance'?['paper','light','dark','system'].includes(String(value.theme)):
    group==='english'?['serif','sans'].includes(String(value.font))&&range('fontSize',16,30)&&range('lineHeight',1.4,2.6)&&range('width',560,960)&&range('margin',12,64)&&range('mobileMargin',12,40)&&typeof value.bold==='boolean':
    group==='chinese'?['song','hei'].includes(String(value.font))&&range('fontSize',16,32)&&range('lineHeight',1.4,2.6)&&range('width',560,960)&&typeof value.indent==='boolean'&&range('margin',12,64)&&range('mobileMargin',12,40)&&typeof value.bold==='boolean':
    ['width','page'].includes(String(value.defaultFit))&&range('pageBrightness',.65,1);
  if(!valid)throw new ReadingPreferenceValidationError();
}
export function validateReadingPreferences(input:unknown):ReadingPreferences{
  if(!object(input)||Object.keys(input).some(key=>!groups.includes(key as ReadingPreferenceGroup)))throw new ReadingPreferenceValidationError();
  const result=freshReadingPreferences();
  for(const group of groups){
    const value=input[group];
    if(!object(value)||Object.keys(value).some(key=>!fields[group].includes(key))||fields[group].some(key=>!(key in value)&&!addedFields[group]?.includes(key)))throw new ReadingPreferenceValidationError();
    const normalized={...defaultReadingPreferences[group],...value};
    validateGroup(group,normalized);Object.assign(result[group],normalized);
  }
  return result;
}
export function applyReadingPreferenceChanges(base:ReadingPreferences,changes:ReadingPreferenceChanges):ReadingPreferences{
  const value=freshReadingPreferences();for(const group of groups)Object.assign(value[group],base[group],changes[group]);return value;
}
export function legacyReadingPreferences(input:unknown):ReadingPreferenceChanges|null{
  if(!object(input))return null;
  const appearance:ReadingPreferences['appearance']={theme:input.theme==='night'?'dark':input.theme==='white'?'light':'paper'};
  if(!['paper','white','night'].includes(String(input.theme)))return null;
  const english={...defaultReadingPreferences.english};
  if(['serif','sans'].includes(String(input.font)))english.font=input.font as 'serif'|'sans';
  if(typeof input.fontSize==='number'&&Number.isFinite(input.fontSize))english.fontSize=Math.max(16,Math.min(30,input.fontSize));
  if(typeof input.lineHeight==='number'&&[1.6,1.9,2.2].includes(input.lineHeight))english.lineHeight=input.lineHeight;
  return {appearance,english};
}
