import {libraryUser,libraryResponse,libraryFailure} from './library-api';
import {ResearchCloudError,researchCloudLimits} from './research-cloud-types';
import {ResearchCloudConflict} from './research-cloud-store';
export async function researchCloudUser(request:Request){const owner=await libraryUser(),expected=request.headers.get('X-Reading-Owner');if(expected&&expected!==owner)throw new ResearchCloudError('登录账号已变化，请刷新后重试。',403);return owner;}
export async function readResearchCloudJson(request:Request){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ResearchCloudError('请提交有效的科研记录。',415);
  if(Number(request.headers.get('content-length')||0)>researchCloudLimits.requestBytes)throw new ResearchCloudError('科研记录过大，请先导出整理。',413);
  const reader=request.body?.getReader();if(!reader)throw new ResearchCloudError('提交内容为空。');const parts:Uint8Array[]=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>researchCloudLimits.requestBytes){await reader.cancel();throw new ResearchCloudError('科研记录过大，请先导出整理。',413);}parts.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes)) as unknown;}catch{throw new ResearchCloudError('科研记录无法解析。');}
}
export function researchCloudFailure(error:unknown){if(error instanceof ResearchCloudConflict)return libraryResponse({error:error.message,paper:error.paper,...(error.deleted?{deleted:true,paperId:error.paperId}:{})},409);if(error instanceof ResearchCloudError)return libraryResponse({error:error.message},error.status);return libraryFailure(error);}
