import {env} from 'cloudflare:workers';
import {LibraryError} from './library-store';
import {freshReadingPreferences,validateReadingPreferences,validateReadingPreferencePatch,applyReadingPreferenceChanges,ReadingPreferenceValidationError,type ReadingPreferencesSnapshot,type ReadingPreferences} from './reading-preferences-types';
type Row={preferences_json:string;revision:number;legacy_adopted:number};
function db(){if(!env.DB)throw new LibraryError('阅读设置暂时无法连接，请稍后重试。',503);return env.DB;}
async function row(owner:string){return db().prepare('SELECT preferences_json,revision,legacy_adopted FROM reading_preferences WHERE owner_id=?').bind(owner).first<Row>();}
function snapshot(saved:Row):ReadingPreferencesSnapshot{
  try{return {preferences:validateReadingPreferences(JSON.parse(saved.preferences_json)),revision:saved.revision,legacyAdopted:saved.legacy_adopted===1};}
  catch{throw new LibraryError('阅读设置暂时无法读取，请重试。',503);}
}
export class ReadingPreferenceConflict extends ReadingPreferenceValidationError{constructor(public snapshot:ReadingPreferencesSnapshot){super('阅读设置已更新，正在合并本次调整。',409);}}
export async function getReadingPreferences(owner:string):Promise<ReadingPreferencesSnapshot>{
  if(!owner)throw new LibraryError('请先登录，再保存阅读设置。',401);
  const saved=await row(owner);if(saved)return snapshot(saved);
  // A missing old row is different from the old GET endpoint returning defaults.
  const old=await db().prepare('SELECT preferences_json FROM chinese_reading_preferences WHERE owner_id=?').bind(owner).first<{preferences_json:string}>();
  const preferences=freshReadingPreferences();
  if(old){
    try{const value=JSON.parse(old.preferences_json) as ReadingPreferences['chinese']&{theme:unknown};
      const candidate={...preferences,chinese:{font:value.font,fontSize:value.fontSize,lineHeight:value.lineHeight,width:value.width,indent:value.indent},appearance:{theme:value.theme}};
      Object.assign(preferences,validateReadingPreferences(candidate));
    }catch{throw new LibraryError('已有中文阅读设置暂时无法迁移，请重试。',503);}
    await db().prepare('INSERT OR IGNORE INTO reading_preferences(owner_id,preferences_json,revision,legacy_adopted,updated_at) VALUES(?,?,1,0,?)').bind(owner,JSON.stringify(preferences),Date.now()).run();
    const migrated=await row(owner);if(!migrated)throw new LibraryError('阅读设置尚未保存，请重试。',503);return snapshot(migrated);
  }
  return {preferences,revision:0,legacyAdopted:false};
}
export async function patchReadingPreferences(owner:string,input:unknown):Promise<ReadingPreferencesSnapshot>{
  const {group,patch,expectedRevision,adoptLegacy}=validateReadingPreferencePatch(input),current=await getReadingPreferences(owner);
  if(current.revision!==expectedRevision)throw new ReadingPreferenceConflict(current);
  const preferences=validateReadingPreferences(applyReadingPreferenceChanges(current.preferences,{[group]:patch}));
  const revision=expectedRevision+1,legacyAdopted=current.legacyAdopted||adoptLegacy;
  const result=await db().prepare(`INSERT INTO reading_preferences(owner_id,preferences_json,revision,legacy_adopted,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(owner_id) DO UPDATE SET preferences_json=excluded.preferences_json,revision=excluded.revision,legacy_adopted=excluded.legacy_adopted,updated_at=excluded.updated_at WHERE reading_preferences.revision=?`)
    .bind(owner,JSON.stringify(preferences),revision,legacyAdopted?1:0,Date.now(),expectedRevision).run();
  if(!result.meta.changes)throw new ReadingPreferenceConflict(await getReadingPreferences(owner));
  return {preferences,revision,legacyAdopted};
}
