import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';

import {analysisFailure} from '@/lib/analysis-api';

import {listFavorites} from '@/lib/favorite-store';

export const dynamic='force-dynamic';
export async function GET(){try{return libraryResponse({favorites:await listFavorites(await libraryUser())});}catch(error){return analysisFailure(error);}}
export function PUT(){return localContentOnlyResponse();}
