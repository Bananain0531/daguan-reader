import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse,libraryFailure} from '@/lib/library-api';
import {listBooks} from '@/lib/library-store';
import {listEnglishBooks} from '@/lib/chinese-store';
export const dynamic = 'force-dynamic';
export async function GET(request?:Request) {
  try {const owner=await libraryUser();return libraryResponse({entries: request&&new URL(request.url).searchParams.get('profile')==='english'?await listEnglishBooks(owner):await listBooks(owner)});}
  catch (error) {return libraryFailure(error);}
}
export function POST(){return localContentOnlyResponse();}
