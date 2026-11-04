import {env} from 'cloudflare:workers';
import {AnalysisError} from './analysis-material';
import {normalizeAIEndpoint} from './ai-endpoint';
import {getAIServicePreset,validateAIServiceEndpoint} from './ai-provider-presets';
import {aiConnectionInputSchema,customAIModelSchema,aiServiceSchema,aiSearchProtocolSchema,type AIConnectionInput,type AccountAIConnection,type ResolvedAIConfig,type AIServiceId,type AISearchProtocol} from './ai-connection-types';
import {readAccountAIConnection,readAccountAIProfiles,readAccountAIProfile,writeAccountAIConnection,writeAccountAIProfile,deleteAccountAIConnection,deleteAccountAIConnections,encryptAIKey,decryptAIKey,canEncryptAIConnections,type StoredAIConnection} from './ai-connection-store';

type SearchSelection={service:AIServiceId;webSearch:boolean;searchProtocol:AISearchProtocol};
function authenticate(owner:string){if(!owner)throw new AnalysisError('请先登录，再设置 AI 接入。',401);}
function platformModel(){return env.DEEPSEEK_MODEL==='deepseek-v4-pro'?'deepseek-v4-pro':'deepseek-flash';}
function platformConfigured(){return Boolean(env.DEEPSEEK_API_KEY?.trim());}
function platformSearch():Pick<ResolvedAIConfig,'webSearch'|'searchProtocol'>{
  const webSearch=env.APP_SERVICE_MODE!=='live'&&env.APP_SERVICE_MODE!=='setup';
  return {webSearch,searchProtocol:webSearch?'deepseek':'none'};
}
function platformConnection():AccountAIConnection{return {source:'platform',configured:platformConfigured(),model:platformModel(),visionModel:'deepseek-flash',hasKey:platformConfigured(),revision:'platform',platformConfigured:platformConfigured(),service:'deepseek',...platformSearch()};}
function searchSelection(endpoint:string,input:Partial<SearchSelection>):SearchSelection{
  const service=input.service??'generic';
  if(!aiServiceSchema.safeParse(service).success)throw new AnalysisError('请选择有效的 AI 服务商。');
  const preset=getAIServicePreset(service),searchProtocol=input.searchProtocol??preset.searchProtocol,webSearch=input.webSearch??false;
  if(!aiSearchProtocolSchema.safeParse(searchProtocol).success||typeof webSearch!=='boolean')throw new AnalysisError('联网搜索设置无效，请重新选择。');
  try{validateAIServiceEndpoint(service,endpoint);}catch(error){throw new AnalysisError(error instanceof Error?error.message:'服务商与接口地址不匹配，请检查设置。');}
  if(service!=='generic'&&searchProtocol!==preset.searchProtocol)throw new AnalysisError('联网协议与服务商不匹配，请重新选择服务商。');
  if(webSearch&&searchProtocol==='none')throw new AnalysisError('当前接口尚未选择支持的联网协议，请关闭联网搜索或选择其他服务商。');
  return {service,webSearch,searchProtocol};
}
function storedSelection(row:StoredAIConnection){
  if(row.web_search!==undefined&&row.web_search!==0&&row.web_search!==1)throw new AnalysisError('保存的联网搜索设置无效，请重新填写并保存。',503);
  return searchSelection(row.endpoint,{service:row.service??'generic',webSearch:row.web_search===1,searchProtocol:row.search_protocol??'none'});
}
function validateStored(row:StoredAIConnection){
  try{
    if(normalizeAIEndpoint(row.endpoint)!==row.endpoint||!customAIModelSchema.safeParse(row.model).success||!/^[a-f\d-]{36}$/i.test(row.revision)||(row.vision_model!=null&&!customAIModelSchema.safeParse(row.vision_model).success))throw new Error('invalid');
    storedSelection(row);
  }catch{throw new AnalysisError('保存的 AI 接入设置无法读取，请重新填写并保存。',503);}
  return row;
}
function publicCustom(row:StoredAIConnection):AccountAIConnection{return {source:'custom',configured:Boolean(row.encrypted_key)&&canEncryptAIConnections(),model:row.model,baseUrl:row.endpoint,hasKey:Boolean(row.encrypted_key),revision:row.revision,platformConfigured:platformConfigured(),...storedSelection(row),...(row.vision_model?{visionModel:row.vision_model}:{})};}
function parse(input:AIConnectionInput){const parsed=aiConnectionInputSchema.safeParse(input);if(!parsed.success)throw new AnalysisError('AI 接入设置无效，请检查接口地址、模型名称和密钥。');return parsed.data;}
async function endpointIdentity(endpoint:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(endpoint))),value=>value.toString(16).padStart(2,'0')).join('').slice(0,32);}
function platformConfig(requestedModel?:string):ResolvedAIConfig{
  const model=requestedModel||platformModel();
  if(model!=='deepseek-flash'&&model!=='deepseek-v4-pro')throw new AnalysisError('平台模型选项无效。');
  const key=env.DEEPSEEK_API_KEY?.trim();
  if(!key)throw new AnalysisError('平台 AI 尚未配置，请使用自定义接口或联系管理员。',503);
  if(!/^[\x21-\x7e]+$/.test(key))throw new AnalysisError('平台 AI 配置无效，请联系管理员。',503);
  return {key,model,visionModel:'deepseek-flash',url:'https://api.deepseek.com/chat/completions',provider:'platform',cacheIdentity:`platform:${model}`,revision:'platform',service:'deepseek',...platformSearch()};
}
async function customConfig(row:StoredAIConnection,key?:string):Promise<ResolvedAIConfig>{
  validateStored(row);
  return {key:key||await decryptAIKey(row),model:row.model,url:row.endpoint,provider:'custom',cacheIdentity:`custom:${await endpointIdentity(row.endpoint)}:${row.revision}:${row.model}`,revision:row.revision,...storedSelection(row),...(row.vision_model?{visionModel:row.vision_model}:{})};
}
async function prepareCustom(owner:string,input:Extract<AIConnectionInput,{source:'custom'}>){
  const endpoint=normalizeAIEndpoint(input.baseUrl),selection=searchSelection(endpoint,input);
  let key=input.apiKey?.trim();
  if(!key){
    let existing=await readAccountAIProfile(owner,selection.service);
    // The migration copies active settings into profiles. Also accept a legacy
    // active row for this same service without ever borrowing another vendor's key.
    if(!existing){const active=await readAccountAIConnection(owner);if(active&&(active.service??'generic')===selection.service)existing=active;}
    if(!existing||existing.endpoint!==endpoint)throw new AnalysisError(existing?'更换接口地址后，请重新填写 API 密钥。':'请填写 API 密钥。');
    key=await decryptAIKey(validateStored(existing));
  }
  // Older clients omit this field. Preserve the same service+endpoint's choice;
  // an explicit empty string clears it without changing the text model.
  let visionModel=input.visionModel;
  if(visionModel===undefined){const saved=await readAccountAIProfile(owner,selection.service);if(saved?.endpoint===endpoint)visionModel=saved.vision_model||'';}
  return {endpoint,key,model:input.model,...selection,...(visionModel?{visionModel}:{})};
}
async function customRow(owner:string,input:Extract<AIConnectionInput,{source:'custom'}>):Promise<StoredAIConnection>{
  const prepared=await prepareCustom(owner,input);
  return {owner_id:owner,endpoint:prepared.endpoint,model:prepared.model,encrypted_key:await encryptAIKey(owner,prepared.endpoint,prepared.key),revision:crypto.randomUUID(),updated_at:Date.now(),service:prepared.service,web_search:prepared.webSearch?1:0,search_protocol:prepared.searchProtocol,vision_model:prepared.visionModel||null};
}
export async function getAccountConnection(owner:string):Promise<AccountAIConnection>{
  authenticate(owner);const row=await readAccountAIConnection(owner);return row?publicCustom(validateStored(row)):platformConnection();
}
export async function getAccountProfiles(owner:string):Promise<AccountAIConnection[]>{
  authenticate(owner);return (await readAccountAIProfiles(owner)).map(row=>publicCustom(validateStored(row)));
}
export async function resolveAccountAIConfig(owner:string,requestedModel?:string):Promise<ResolvedAIConfig>{
  authenticate(owner);const row=await readAccountAIConnection(owner);return row?customConfig(row):platformConfig(requestedModel);
}
export async function saveAccountConnection(owner:string,input:AIConnectionInput):Promise<AccountAIConnection>{
  authenticate(owner);const value=parse(input);if(value.source==='platform')return resetAccountConnection(owner);
  const profile=await customRow(owner,value),row={...profile};
  await writeAccountAIConnection(row,profile);return publicCustom(row);
}
export async function saveAccountProfile(owner:string,input:AIConnectionInput):Promise<AccountAIConnection>{
  authenticate(owner);const value=parse(input);if(value.source!=='custom')throw new AnalysisError('请选择自定义接口，再保存服务商设置。');
  const profile=await customRow(owner,value);await writeAccountAIProfile(profile);return publicCustom(profile);
}
// Selecting platform defaults only changes the active connection; saved vendor
// credentials remain available until the user explicitly clears every profile.
export async function resetAccountConnection(owner:string):Promise<AccountAIConnection>{authenticate(owner);await deleteAccountAIConnection(owner);return platformConnection();}
export async function clearAccountConnections(owner:string):Promise<AccountAIConnection>{authenticate(owner);await deleteAccountAIConnections(owner);return platformConnection();}
export async function resolveTestAIConfig(owner:string,input:AIConnectionInput):Promise<ResolvedAIConfig>{
  authenticate(owner);const value=parse(input);if(value.source==='platform')return platformConfig();
  const prepared=await prepareCustom(owner,value);
  // Tests use the submitted configuration but never persist or modify it.
  return {key:prepared.key,model:prepared.model,url:prepared.endpoint,provider:'custom',cacheIdentity:'unsaved-connection-test',revision:'unsaved',service:prepared.service,webSearch:prepared.webSearch,searchProtocol:prepared.searchProtocol,...(prepared.visionModel?{visionModel:prepared.visionModel}:{})};
}
export async function resolveAccountVisionConfig(owner:string):Promise<ResolvedAIConfig>{
  const config=await resolveAccountAIConfig(owner);
  return requireVisionConfig(config);
}
export function requireVisionConfig(config:ResolvedAIConfig):ResolvedAIConfig{
  // Platform image requests always use Flash, independently of the text model.
  // Never take an endpoint or image model from a client/vendor profile here.
  if(config.provider==='platform')return {...config,model:'deepseek-flash',visionModel:'deepseek-flash',url:'https://api.deepseek.com/chat/completions',service:'deepseek',webSearch:false,searchProtocol:'none',cacheIdentity:'platform:vision:deepseek-flash'};
  if(!config.visionModel)throw new AnalysisError('请先在 AI 接口设置中填写图像理解模型并保存。',400);
  return {...config,model:config.visionModel,webSearch:false,cacheIdentity:`${config.cacheIdentity}:vision:${config.visionModel}`};
}
export function assertAIConnectionRevision(config:Pick<ResolvedAIConfig,'revision'>,revision?:string){
  if(revision&&revision!==config.revision)throw new AnalysisError('AI 接口设置已更新，请刷新后重试。',409);
}

export async function resolveAccountProfileConfig(owner:string,profileId:string,revision:string):Promise<ResolvedAIConfig>{
 authenticate(owner);const service=aiServiceSchema.safeParse(profileId);if(!service.success)throw new AnalysisError('Invalid AI profile.',400);
 const active=await readAccountAIConnection(owner);
 const row=active&&(active.service??'generic')===service.data&&active.revision===revision?active:await readAccountAIProfile(owner,service.data);if(!row)throw new AnalysisError('AI profile not found.',404);
 if(row.revision!==revision)throw new AnalysisError('AI profile changed. Refresh and retry.',409);
 return customConfig(row);
}
