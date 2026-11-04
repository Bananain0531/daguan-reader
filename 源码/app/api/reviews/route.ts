import {localContentOnlyResponse} from '@/lib/local-content-policy';
import {libraryUser,libraryResponse} from '@/lib/library-api';
import {AnalysisError} from '@/lib/analysis-material';
import {analysisFailure} from '@/lib/analysis-api';

import {listWordReviews} from '@/lib/word-review-store';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try {
    const owner = await libraryUser(), bookId = new URL(request.url).searchParams.get('bookId') || undefined;
    if (bookId && bookId.length > 100) throw new AnalysisError('书籍标识无效。');
    return libraryResponse({items: await listWordReviews(owner, bookId), now: Date.now()});
  } catch (error) {return analysisFailure(error);}
}
export function POST(){return localContentOnlyResponse();}
