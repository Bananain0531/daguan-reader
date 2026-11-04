import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryResponse} from '@/lib/library-api';
import {researchCloudUser,researchCloudFailure} from '@/lib/research-cloud-api';
import {getResearchCloudPaper} from '@/lib/research-cloud-store';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export async function GET(request:Request,context:Context){try{return libraryResponse({paper:await getResearchCloudPaper(await researchCloudUser(request),(await context.params).id)});}catch(error){return researchCloudFailure(error);}}
export function PATCH(){return localContentOnlyResponse();}
export function DELETE(){return localContentOnlyResponse();}
