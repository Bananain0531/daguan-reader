import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';
import {chineseFailure} from '@/lib/chinese-api';
import {getChinesePreferences} from '@/lib/chinese-store';
export const dynamic='force-dynamic';
export async function GET(){try{return libraryResponse({preferences:await getChinesePreferences(await libraryUser())});}catch(error){return chineseFailure(error);}}
export function PUT(){return localContentOnlyResponse();}
