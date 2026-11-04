import {libraryUser,libraryResponse} from '@/lib/library-api';
import {readAnalysisJson} from '@/lib/analysis-api';
import {localPlatformInfo,resolveLocalAIConfig} from '@/lib/local-ai-config';
import {testDeepSeekConnection} from '@/lib/deepseek-client';
import {testAIWebSearch} from '@/lib/ai-web-search';
import {testResearchVision} from '@/lib/research-vision';
export const dynamic='force-dynamic';
export async function GET(){try{const owner=await libraryUser();return libraryResponse({connection:await localPlatformInfo(owner)});}catch(error){return failure(error);}}
export async function POST(request:Request){try{const owner=await libraryUser(),body=await readAnalysisJson(request,12000) as {connection?:unknown;test?:string};const config={...await resolveLocalAIConfig(owner,body.connection),owner};return libraryResponse(body.test==='vision'?{vision:await testResearchVision(config,request.signal)}:body.test==='search'?{search:await testAIWebSearch(config,request.signal)}:await testDeepSeekConnection(config,request.signal));}catch(error){return failure(error);}}
function failure(error:unknown){const value=error as {status?:number;message?:string};return libraryResponse({error:value.status&&value.status<500?value.message:'AI 接口暂时无法连接，请核对设置。'},value.status||503);}
