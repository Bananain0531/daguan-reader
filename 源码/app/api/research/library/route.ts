import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryResponse} from '@/lib/library-api';
import {researchCloudUser,researchCloudFailure} from '@/lib/research-cloud-api';
import {listResearchCloudPapers} from '@/lib/research-cloud-store';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{return libraryResponse({papers:await listResearchCloudPapers(await researchCloudUser(request))});}catch(error){return researchCloudFailure(error);}}
export function POST(){return localContentOnlyResponse();}
