import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';
import {chineseFailure} from '@/lib/chinese-api';
import {getChineseBookState} from '@/lib/chinese-store';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export async function GET(_request:Request,context:Context){try{return libraryResponse({state:await getChineseBookState(await libraryUser(),(await context.params).id)});}catch(error){return chineseFailure(error);}}
export function PUT(){return localContentOnlyResponse();}
