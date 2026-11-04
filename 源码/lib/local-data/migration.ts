'use client';
import {localSet} from './database';
export async function migratePreviousCloudData(owner:string,onProgress?:(message:string)=>void){
  const response=await fetch('/api/account',{cache:'no-store'}),account=await response.json() as {user?:{id:string}};
  if(!response.ok||!account.user)throw new Error('迁移旧云端资料需要登录。');
  if(account.user.id!==owner)throw new Error('当前登录账号与本机资料空间不同，请切回原账号后迁移。');
  const journal={startedAt:Date.now(),completed:[] as string[],errors:[] as string[],status:'running'};
  const save=()=>localSet(owner,'migration:cloud-readonly-v1',journal);
  await save();
  const steps:Array<[string,()=>Promise<unknown>]>=[
    ['英语书架',async()=>{const {migrateCloudEnglishLibrary}=await import('./library');const result=await migrateCloudEnglishLibrary(owner);if(result.errors.length)throw new Error(result.errors.join('；'));return result.count;}],
    ['中文书架与笔记',async()=>{const {migrateChineseFromCloud}=await import('./chinese');return migrateChineseFromCloud(owner);}],
    ['科研文献与笔记',async()=>{const {migrateResearchFromCloud}=await import('../research-storage');return migrateResearchFromCloud(owner);}],
    ['收藏、复习与设置',async()=>{const {migrateCloudCollections}=await import('./favorites');const result=await migrateCloudCollections(owner);if(result.errors.length)throw new Error(result.errors.join('；'));return result.count;}],
  ];
  for(const [label,work]of steps){onProgress?.('正在读取旧'+label+'…');try{await work();journal.completed.push(label);}catch(error){journal.errors.push(label+'：'+(error instanceof Error?error.message:'读取未完成'));}await save();}
  journal.status=journal.errors.length?'partial':'complete';await save();
  return journal;
}
