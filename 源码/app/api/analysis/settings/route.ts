import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';

import {getAnalysisSettings} from '@/lib/analysis-store';

import {analysisFailure} from '@/lib/analysis-api';
import {getAccountConnection} from '@/lib/ai-connection-config';
export const dynamic = 'force-dynamic';
export async function GET() {try {const owner=await libraryUser();const [settings,connection]=await Promise.all([getAnalysisSettings(owner),getAccountConnection(owner)]);return libraryResponse({settings,connection});} catch (error) {return analysisFailure(error);}}
export function PUT(){return localContentOnlyResponse();}
