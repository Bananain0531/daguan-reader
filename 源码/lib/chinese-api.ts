import {libraryFailure,libraryResponse} from './library-api';
import {ChineseValidationError} from './chinese-types';
import {ChineseStateConflict} from './chinese-store';

export async function readChineseJson(request:Request){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ChineseValidationError('请提交有效的阅读记录。',415);
  const reader=request.body?.getReader();if(!reader)throw new ChineseValidationError('提交内容为空。');
  const parts:Uint8Array[]=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2000000){await reader.cancel();throw new ChineseValidationError('笔记内容过多，请先导出整理。',413);}parts.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
  try{return JSON.parse(new TextDecoder().decode(bytes)) as unknown;}catch{throw new ChineseValidationError('阅读记录无法解析。');}
}
export function chineseFailure(error:unknown){
  if(error instanceof ChineseStateConflict)return libraryResponse({error:error.message,state:error.state},409);
  if(error instanceof ChineseValidationError)return libraryResponse({error:error.message},error.status);
  return libraryFailure(error);
}
