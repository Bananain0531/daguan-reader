import {testDeepSeekConnection} from '@/lib/deepseek-client';
import {testAIWebSearch} from '@/lib/ai-web-search';
import {testResearchVision} from '@/lib/research-vision';
import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';
import {readAnalysisJson,analysisFailure} from '@/lib/analysis-api';
import {AnalysisError} from '@/lib/analysis-material';
import {accountMode,accountTrustedOrigins} from '@/lib/account-config';
import {aiConnectionInputSchema} from '@/lib/ai-connection-types';
import {saveAccountConnection,saveAccountProfile,resetAccountConnection,clearAccountConnections,resolveTestAIConfig,getAccountConnection,getAccountProfiles} from '@/lib/ai-connection-config';



export const dynamic='force-dynamic';
function requireSameOrigin(request:Request){
  const origin=request.headers.get('origin');
  const trusted=accountMode()==='transight'?accountTrustedOrigins():[new URL(request.url).origin];
  if(!origin||!trusted.includes(origin)||request.headers.get('sec-fetch-site')==='cross-site')throw new AnalysisError('请求来源无效，请从阅读器页面重试。',403);
}
function requireCurrentOwner(request:Request,owner:string){
  const expected=request.headers.get('x-reading-owner');
  if(expected!==null&&expected!==owner)throw new AnalysisError('当前账号已切换，请重新打开 AI 接口设置。',409);
}
function parseInput(value:unknown){const parsed=aiConnectionInputSchema.safeParse(value);if(!parsed.success)throw new AnalysisError('AI 接入设置无效，请检查接口地址、模型名称和密钥。');return parsed.data;}
export async function GET(){try{const owner=await libraryUser();const [connection,profiles]=await Promise.all([getAccountConnection(owner),getAccountProfiles(owner)]);return libraryResponse({connection,profiles});}catch(error){return analysisFailure(error);}}

async function mutate(request:Request,method:string){try{requireSameOrigin(request);const owner=await libraryUser();requireCurrentOwner(request,owner);
 if(method==='DELETE'&&new URL(request.url).searchParams.has('scope')&&new URL(request.url).searchParams.get('scope')!=='all')throw new AnalysisError('Invalid deletion scope.',400);
 if(method==='DELETE')return libraryResponse({connection:await (new URL(request.url).searchParams.get('scope')==='all'?clearAccountConnections(owner):resetAccountConnection(owner)),profiles:await getAccountProfiles(owner)});
 const body=await readAnalysisJson(request,8000) as Record<string,unknown>;const {test,...settings}=body;if((method!=='POST'&&test!==undefined)||(test!==undefined&&!['connection','search','vision'].includes(String(test))))throw new AnalysisError('Invalid connection test.',400);const input=parseInput(settings);
 if(method==='POST'){const config={...await resolveTestAIConfig(owner,input),owner};return libraryResponse(body.test==='vision'?{vision:await testResearchVision(config,request.signal)}:body.test==='search'?{search:await testAIWebSearch(config,request.signal)}:await testDeepSeekConnection(config,request.signal));}
 return libraryResponse(method==='PATCH'?{profile:await saveAccountProfile(owner,input)}:{connection:await saveAccountConnection(owner,input)});
 }catch(error){return analysisFailure(error);}}
export const PUT=(request:Request)=>mutate(request,'PUT');
export const PATCH=(request:Request)=>mutate(request,'PATCH');
export const POST=(request:Request)=>mutate(request,'POST');
export const DELETE=(request:Request)=>mutate(request,'DELETE');
