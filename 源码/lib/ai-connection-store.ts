import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';
import type {AIServiceId,AISearchProtocol} from './ai-connection-types';

export type StoredAIConnection={owner_id:string;endpoint:string;model:string;encrypted_key:string;revision:string;updated_at:number;service?:AIServiceId;web_search?:number;search_protocol?:AISearchProtocol;vision_model?:string|null};
function database(){if(!env.DB)throw new AnalysisError('AI 接入设置暂时无法读取，请稍后重试。',503);return env.DB;}
function secret(){
  const value=env.AI_CONFIG_SECRET?.trim()||env.AUTH_SECRET?.trim();
  if(!value||value.length<32)throw new AnalysisError('当前服务尚未启用密钥加密保存，请联系管理员配置后重试。',503);
  return value;
}
export function canEncryptAIConnections(){try{secret();return true;}catch{return false;}}
async function encryptionKey(){
  const material=new TextEncoder().encode('transight-ai-connection-v1\0'+secret());
  const digest=await crypto.subtle.digest('SHA-256',material);
  return crypto.subtle.importKey('raw',digest,'AES-GCM',false,['encrypt','decrypt']);
}
function aad(owner:string,endpoint:string){return new TextEncoder().encode(JSON.stringify(['transight-ai-connection-v1',owner,endpoint]));}
function encode(bytes:Uint8Array){return btoa(Array.from(bytes,value=>String.fromCharCode(value)).join(''));}
function decode(value:string){return Uint8Array.from(atob(value),character=>character.charCodeAt(0));}
export async function encryptAIKey(owner:string,endpoint:string,key:string){
  const nonce=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:aad(owner,endpoint)},await encryptionKey(),new TextEncoder().encode(key));
  return JSON.stringify({v:1,iv:encode(nonce),data:encode(new Uint8Array(ciphertext))});
}
export async function decryptAIKey(row:StoredAIConnection){
  const key=await encryptionKey();
  try{
    const stored:unknown=JSON.parse(row.encrypted_key);
    if(!stored||typeof stored!=='object')throw new Error('invalid');
    const sealed=stored as Record<string,unknown>;
    if(sealed.v!==1||typeof sealed.iv!=='string'||typeof sealed.data!=='string'||sealed.data.length>6000)throw new Error('invalid');
    const iv=decode(sealed.iv),data=decode(sealed.data);
    if(iv.length!==12||data.length<17)throw new Error('invalid');
    const result=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(row.owner_id,row.endpoint)},key,data);
    const value=new TextDecoder('utf-8',{fatal:true}).decode(result);
    if(!/^[\x21-\x7e]{1,4096}$/.test(value))throw new Error('invalid');
    return value;
  }catch{throw new AnalysisError('保存的 API 密钥无法读取，请重新填写并保存。',503);}
}
export async function readAccountAIConnection(owner:string):Promise<StoredAIConnection|null>{
  try{return await database().prepare('SELECT owner_id, endpoint, model, encrypted_key, revision, updated_at, service, web_search, search_protocol, vision_model FROM reading_ai_connections WHERE owner_id = ?').bind(owner).first<StoredAIConnection>();}
  catch{throw new AnalysisError('AI 接入设置暂时无法读取，请稍后重试。',503);}
}
export async function readAccountAIProfiles(owner:string):Promise<StoredAIConnection[]>{
  try{const result=await database().prepare('SELECT owner_id, endpoint, model, encrypted_key, revision, updated_at, service, web_search, search_protocol, vision_model FROM reading_ai_connection_profiles WHERE owner_id = ? ORDER BY service').bind(owner).all<StoredAIConnection>();return result.results;}
  catch{throw new AnalysisError('已保存的 AI 服务商设置暂时无法读取，请稍后重试。',503);}
}
export async function readAccountAIProfile(owner:string,service:AIServiceId):Promise<StoredAIConnection|null>{
  try{return await database().prepare('SELECT owner_id, endpoint, model, encrypted_key, revision, updated_at, service, web_search, search_protocol, vision_model FROM reading_ai_connection_profiles WHERE owner_id = ? AND service = ?').bind(owner,service).first<StoredAIConnection>();}
  catch{throw new AnalysisError('已保存的 AI 服务商设置暂时无法读取，请稍后重试。',503);}
}
function writeStatement(table:'reading_ai_connections'|'reading_ai_connection_profiles',row:StoredAIConnection){
  const conflict=table==='reading_ai_connections'?'owner_id':'owner_id, service';
  return database().prepare(`INSERT INTO ${table} (owner_id, endpoint, model, encrypted_key, revision, updated_at, service, web_search, search_protocol, vision_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(${conflict}) DO UPDATE SET endpoint = excluded.endpoint, model = excluded.model, encrypted_key = excluded.encrypted_key, revision = excluded.revision, updated_at = excluded.updated_at, service = excluded.service, web_search = excluded.web_search, search_protocol = excluded.search_protocol, vision_model = excluded.vision_model`)
    .bind(row.owner_id,row.endpoint,row.model,row.encrypted_key,row.revision,row.updated_at,row.service??'generic',row.web_search??0,row.search_protocol??'none',row.vision_model||null);
}
export async function writeAccountAIConnection(row:StoredAIConnection,profile:StoredAIConnection=row){
  try{
    if(row.owner_id!==profile.owner_id||(row.service??'generic')!==(profile.service??'generic'))throw new Error('Connection/profile identity mismatch');
    // D1 batch is transactional: an activation never loses its saved provider slot.
    await database().batch([writeStatement('reading_ai_connection_profiles',profile),writeStatement('reading_ai_connections',row)]);
  }
  catch{throw new AnalysisError('AI 接入设置暂时无法保存，请稍后重试。',503);}
}
export async function writeAccountAIProfile(row:StoredAIConnection){
  try{await writeStatement('reading_ai_connection_profiles',row).run();}
  catch{throw new AnalysisError('AI 服务商设置暂时无法保存，请稍后重试。',503);}
}
export async function deleteAccountAIConnection(owner:string){
  try{await database().prepare('DELETE FROM reading_ai_connections WHERE owner_id = ?').bind(owner).run();}
  catch{throw new AnalysisError('AI 接入设置暂时无法重置，请稍后重试。',503);}
}
export async function deleteAccountAIConnections(owner:string){
  try{await database().batch([
    database().prepare('DELETE FROM reading_ai_connections WHERE owner_id = ?').bind(owner),
    database().prepare('DELETE FROM reading_ai_connection_profiles WHERE owner_id = ?').bind(owner),
  ]);}
  catch{throw new AnalysisError('AI 接入设置暂时无法清空，请稍后重试。',503);}
}
