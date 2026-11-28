import {localGet,localMutate,subscribeLocalData} from './local-data/database';

export const readerSkins=[
  {id:'ink-study',name:'墨色书房',image:null},
  {id:'xijie-print',name:'西街花信',image:'/skins/xijie/scene.webp'},
  {id:'neon-dusk',name:'霓虹暮色',image:'/skins/neon-dusk/scene.webp'},
  {id:'jade-ferry',name:'青山渡',image:'/skins/jade-ferry/scene.webp'},
  {id:'ink-wash',name:'水墨远山',image:'/skins/ink-wash.webp'},
  {id:'mucha-garden',name:'穆夏花园',image:'/skins/mucha-garden.webp'},
  {id:'summer-coast',name:'海街盛夏',image:'/skins/summer-coast/scene.webp'},
  {id:'cyber-port',name:'雨港夜线',image:'/skins/cyber-port/scene.webp'},
] as const;
export type ReaderSkin=typeof readerSkins[number]['id'];
export type ShelfMotion='auto'|'on'|'off';
export const readerPapers=[
  {id:'default',name:'默认'},
  {id:'xijie-letter',name:'刺桐笺'},
  {id:'dusk-letter',name:'暮光笺'},
  {id:'mist-paper',name:'岚笺'},
  {id:'sea-salt-paper',name:'海盐笺'},
  {id:'nightline-paper',name:'夜航笺'},
  {id:'xuan',name:'素宣'},
  {id:'parchment',name:'暖羊皮'},
  {id:'pale-jade',name:'淡青'},
  {id:'mist',name:'薄雾'},
  {id:'lemon-cream',name:'柠檬奶油'},
  {id:'pine-xuan',name:'松白宣'},
  {id:'journal-ivory',name:'米白手账'},
  {id:'cloud-berry',name:'云莓粉'},
  {id:'ice-silver',name:'冰蓝银'},
] as const;
export type ReaderPaper=typeof readerPapers[number]['id'];
export type ReaderSkinState={version:1;skin:ReaderSkin;shelfMotion:ShelfMotion;paper:ReaderPaper};
const key='preferences:skin';
export const defaultReaderSkinState:ReaderSkinState={version:1,skin:'ink-study',shelfMotion:'auto',paper:'default'};

function normalize(value?:Partial<ReaderSkinState>):ReaderSkinState{
  return {version:1,skin:readerSkins.find(item=>item.id===value?.skin)?.id??defaultReaderSkinState.skin,
    shelfMotion:value?.shelfMotion==='on'||value?.shelfMotion==='off'?value.shelfMotion:'auto',
    paper:readerPapers.find(item=>item.id===value?.paper)?.id??'default'};
}
export async function readReaderSkins(libraryId:string){
  return normalize(await localGet<ReaderSkinState>(libraryId,key));
}
export async function saveReaderSkinAppearance(libraryId:string,patch:Partial<ReaderSkinState>){
  await localMutate<ReaderSkinState>(libraryId,key,value=>normalize({...value,...patch}));
}
export function subscribeReaderSkins(libraryId:string,onChange:()=>void){
  return subscribeLocalData(event=>{if(event.workspace===libraryId&&(event.key===key||event.key==='archive:merged'))onChange();});
}
