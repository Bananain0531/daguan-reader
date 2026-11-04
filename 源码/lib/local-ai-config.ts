import {AnalysisError} from './analysis-material';
import {resolveAccountAIConfig,resolveAccountProfileConfig,getAccountConnection} from './ai-connection-config';
import type {ResolvedAIConfig} from './ai-connection-types';
export const localPlatformInfo=getAccountConnection;
export async function resolveLocalAIConfig(owner:string,input?:unknown):Promise<ResolvedAIConfig>{
 if(!owner)throw new AnalysisError('Please sign in.',401);
 if(input==null)return resolveAccountAIConfig(owner);
 if(typeof input!=='object'||Array.isArray(input))throw new AnalysisError('Invalid AI profile.',400);
 const value=input as Record<string,unknown>;
 if(Object.keys(value).some(key=>!['profileId','revision'].includes(key))||typeof value.profileId!=='string'||typeof value.revision!=='string')throw new AnalysisError('Save the AI profile on the server before use.',400);
 return resolveAccountProfileConfig(owner,value.profileId,value.revision);
}
