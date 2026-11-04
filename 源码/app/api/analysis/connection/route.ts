import {localContentOnlyResponse} from '@/lib/local-content-policy';


import {libraryUser,libraryResponse} from '@/lib/library-api';
import {analysisFailure} from '@/lib/analysis-api';

import {getAccountConnection} from '@/lib/ai-connection-config';

export const dynamic='force-dynamic';
export async function GET(){try{const owner=await libraryUser();return libraryResponse({connection:await getAccountConnection(owner)});}catch(error){return analysisFailure(error);}}
export function POST(){return localContentOnlyResponse();}
