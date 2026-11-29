import {KeyRound} from 'lucide-react';
import {getAgentModels,type AIConnection} from '@/lib/local-assist/connections';
import {DEEPSEEK_MODEL} from '@/lib/local-assist/settings';
import {providerBrandPaths} from './vendor/provider-brand-paths';

export type ModelIdentity=Pick<AIConnection,'kind'|'id'|'name'|'model'>;

function modelBrand(kind:AIConnection['kind'],connection?:ModelIdentity):keyof typeof providerBrandPaths|undefined {
  const provider=connection?.kind??kind;
  if(provider==='codex')return 'openai';
  if(provider==='kimi')return 'kimi';
  if(provider==='deepseek')return 'deepseek';
  // The OpenAI-compatible protocol is shared by unrelated services. Identify
  // those from the configured identity rather than branding every API OpenAI.
  const identity=connection?[connection.id,connection.name,connection.model].join(' '):'';
  if(/doubao|豆包/i.test(identity))return 'doubao';
  if(/deepseek/i.test(identity))return 'deepseek';
  if(/kimi|moonshot/i.test(identity))return 'kimi';
  if(/(?:^|[\s/._-])(?:gpt|openai)(?:[\s/._-]|\d|$)/i.test(identity))return 'openai';
  return undefined;
}

/** Monochrome service marks from LobeHub Icons; source and license in vendor/. */
export function ModelMark({kind,connection,size=16}:{kind:AIConnection['kind'];connection?:ModelIdentity;size?:number}) {
  const brand=modelBrand(kind,connection);
  if(!brand)return <KeyRound size={size} data-provider="api" aria-hidden="true"/>;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd"
    data-provider={brand} aria-hidden="true" focusable="false" style={{flexShrink:0}}>
    {providerBrandPaths[brand].map((path,index)=><path key={index} d={path.d} fillOpacity={'opacity' in path?path.opacity:undefined}/>)}
  </svg>;
}

export function connectionModelName(connection:AIConnection) {
  if(connection.kind==='deepseek')return DEEPSEEK_MODEL;
  const models=getAgentModels(connection.kind);
  const model=models.find(item=>item.id===connection.model)||(connection.model==='default'?models[0]:undefined);
  return model?.name||model?.id||(connection.model==='default'?connection.name:connection.model==='your-model-id'?'选择模型':connection.model);
}
