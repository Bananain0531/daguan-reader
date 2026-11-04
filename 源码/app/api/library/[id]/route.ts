import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse,libraryFailure} from '@/lib/library-api';
import {getBook,getLibraryEntry,getLibraryTransfer,getLibraryTransferPart} from '@/lib/library-store';
export const dynamic = 'force-dynamic';
type Context = {params: Promise<{id: string}>};
export async function GET(request: Request, context: Context) {
  try {const owner = await libraryUser(),id=(await context.params).id,params=new URL(request.url).searchParams,view=params.get('view');
    if(view==='transfer')return libraryResponse(await getLibraryTransfer(owner,id));
    if(view==='part')return libraryResponse(await getLibraryTransferPart(owner,id,params.get('version')||'',Number(params.get('part')??NaN),Number(params.get('segment')??NaN)));
    return libraryResponse(view==='entry'?await getLibraryEntry(owner,id):await getBook(owner,id));}
  catch (error) {return libraryFailure(error);}
}
export function PATCH(){return localContentOnlyResponse();}
export function DELETE(){return localContentOnlyResponse();}
export function PUT(){return localContentOnlyResponse();}
