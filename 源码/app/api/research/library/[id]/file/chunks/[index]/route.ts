import {researchCloudUser,researchCloudFailure} from '@/lib/research-cloud-api';
import {researchFileIndex} from '@/lib/research-file-api';
import {getResearchFileChunk} from '@/lib/research-file-store';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string;index:string}>};
export async function GET(request:Request,context:Context){try{const owner=await researchCloudUser(request),{id,index}=await context.params,file=await getResearchFileChunk(owner,id,new URL(request.url).searchParams.get('generation')||'',researchFileIndex(index));return new Response(Uint8Array.from(file.bytes),{headers:{'Content-Type':'application/octet-stream','Content-Length':String(file.bytes.byteLength),'Cache-Control':'private, no-store','X-Research-Chunk-SHA256':file.sha256,'X-Content-Type-Options':'nosniff'}});}catch(error){return researchCloudFailure(error);}}
