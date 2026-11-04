import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';
import {analysisFailure} from '@/lib/analysis-api';
import {AnalysisError} from '@/lib/analysis-material';


import {getResearchDocumentVisionCacheKey} from '@/lib/research-document-vision';

export const dynamic = 'force-dynamic';
function assertOwner(request: Request, owner: string) {
  const expected = request.headers.get('x-reading-owner');
  if (expected !== null && expected !== owner) throw new AnalysisError('当前账号已切换，请重新打开文献。', 409);
}
export async function GET(request: Request) {
  try {
    const owner = await libraryUser();
    assertOwner(request, owner);
    return libraryResponse({cacheKey: await getResearchDocumentVisionCacheKey(owner)});
  } catch (error) {return analysisFailure(error);}
}
export function POST(){return localContentOnlyResponse();}
