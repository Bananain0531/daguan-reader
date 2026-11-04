import {env} from 'cloudflare:workers';
import type {ConnectionInfo} from './analysis-types';
import {AnalysisError} from './analysis-material';
import type {EmbeddingConfig} from './embedding-client';
export function getEmbeddingConfig():EmbeddingConfig|undefined {
  const url=env.EMBEDDING_API_URL?.trim(),key=env.EMBEDDING_API_KEY?.trim(),model=env.EMBEDDING_MODEL?.trim();
  if(!url||!key||!model)return undefined;
  try{const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password||/[\r\n]/.test(key))return undefined;}catch{return undefined;}
  return {url,key,model};
}
export function getConnectionInfo(): ConnectionInfo {
  return {configured: Boolean(env.DEEPSEEK_API_KEY?.trim()), model: env.DEEPSEEK_MODEL === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash'};
}
export function getDeepSeekConfig(model?: ConnectionInfo['model']) {
  const key = env.DEEPSEEK_API_KEY?.trim();
  if (!key) throw new AnalysisError('当前环境还未配置 DeepSeek 密钥。本地请填写 .dev.vars；线上需要单独配置站点密钥。', 503);
  if (/[\r\n]/.test(key)) throw new AnalysisError('DeepSeek 密钥格式有误，请检查本地或站点配置。', 503);
  return {key, model: model || getConnectionInfo().model};
}
