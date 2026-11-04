import {libraryUser,libraryResponse} from '@/lib/library-api';
import {chineseFailure} from '@/lib/chinese-api';
import {listChineseBooks} from '@/lib/chinese-store';
export const dynamic='force-dynamic';
export async function GET(){try{return libraryResponse(await listChineseBooks(await libraryUser()));}catch(error){return chineseFailure(error);}}
