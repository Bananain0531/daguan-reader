import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryResponse} from '@/lib/library-api';
import {researchCloudUser,researchCloudFailure} from '@/lib/research-cloud-api';
import {getResearchFileManifest} from '@/lib/research-file-store';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,context:Context){try{return libraryResponse({manifest:await getResearchFileManifest(await researchCloudUser(request),(await context.params).id)});}catch(error){return researchCloudFailure(error);}}
export function POST(){return localContentOnlyResponse();}
