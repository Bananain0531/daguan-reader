import {ResearchCloudError} from './research-cloud-types';
import {RESEARCH_FILE_CHUNK_BYTES} from './research-file-types';
export function researchFileIndex(value:string){if(!/^(?:0|[1-9]\d{0,2})$/.test(value))throw new ResearchCloudError('PDF 分块编号无效。');return Number(value);}
export async function readResearchFileChunkBody(request:Request){
 if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/octet-stream'))throw new ResearchCloudError('请提交 PDF 二进制分块。',415);
 if(Number(request.headers.get('content-length')||0)>RESEARCH_FILE_CHUNK_BYTES)throw new ResearchCloudError('PDF 分块过大。',413);
 const reader=request.body?.getReader();if(!reader)throw new ResearchCloudError('PDF 分块为空。');const pieces:Uint8Array[]=[];let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>RESEARCH_FILE_CHUNK_BYTES){await reader.cancel();throw new ResearchCloudError('PDF 分块过大。',413);}pieces.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const piece of pieces){bytes.set(piece,offset);offset+=piece.byteLength;}return bytes;
}
